"""Rota até o ponto de encontro pela Google Routes API (ADR-26, STY029).

A chave de cobrança fica só aqui, no servidor: o app manda a origem e recebe a polyline já
decodificada em pontos `{lat, lng}`.
"""

import logging
import re
from dataclasses import dataclass

import httpx

from app.core.config import Settings
from app.core.errors import ProblemError

logger = logging.getLogger(__name__)

MODES = ("DRIVE", "WALK", "TRANSIT")
FIELD_MASK = (
    "routes.distanceMeters,routes.duration,routes.polyline.encodedPolyline,"
    "routes.legs.steps.distanceMeters,routes.legs.steps.navigationInstruction"
)
_DURATION = re.compile(r"^(\d+(?:\.\d+)?)s$")


@dataclass(frozen=True)
class RouteStep:
    instruction: str
    distance_meters: int


@dataclass(frozen=True)
class Route:
    distance_meters: int
    duration_seconds: int
    mode: str
    polyline: list[dict[str, float]]
    steps: list[RouteStep]


def decode_polyline(encoded: str) -> list[dict[str, float]]:
    """Algoritmo de polyline codificada do Google (precisão 5)."""
    points, index, lat, lng = [], 0, 0, 0
    while index < len(encoded):
        for axis in (0, 1):
            shift = result = 0
            while True:
                chunk = ord(encoded[index]) - 63
                index += 1
                result |= (chunk & 0x1F) << shift
                shift += 5
                if chunk < 0x20:
                    break
            delta = ~(result >> 1) if result & 1 else result >> 1
            if axis == 0:
                lat += delta
            else:
                lng += delta
        points.append({"lat": round(lat / 1e5, 5), "lng": round(lng / 1e5, 5)})
    return points


def _unavailable() -> ProblemError:
    return ProblemError(
        503, "ROUTES_UNAVAILABLE",
        "Não foi possível calcular a rota agora. Abra o endereço no mapa do aparelho.",
        headers={"Retry-After": "30"},
    )


class RoutesClient:
    def __init__(self, settings: Settings, http_client: httpx.AsyncClient | None = None) -> None:
        self.settings = settings
        self._http = http_client

    async def _post(self, body: dict) -> httpx.Response:
        headers = {
            "X-Goog-Api-Key": self.settings.google_routes_api_key,
            "X-Goog-FieldMask": FIELD_MASK,
        }
        timeout = self.settings.google_routes_timeout_seconds
        url = self.settings.google_routes_url
        if self._http is not None:
            return await self._http.post(url, json=body, headers=headers, timeout=timeout)
        async with httpx.AsyncClient(timeout=timeout) as client:
            return await client.post(url, json=body, headers=headers)

    async def compute(
        self, origin_lat: float, origin_lng: float, destination: str, mode: str
    ) -> Route:
        if not self.settings.google_routes_api_key:
            raise _unavailable()
        body = {
            "origin": {"location": {"latLng": {"latitude": origin_lat, "longitude": origin_lng}}},
            "destination": {"address": destination},
            "travelMode": mode, "languageCode": "pt-BR", "units": "METRIC",
        }
        if mode == "DRIVE":
            body["routingPreference"] = "TRAFFIC_AWARE"
        try:
            response = await self._post(body)
        except httpx.HTTPError as exc:
            logger.warning("Routes API sem resposta (%s)", type(exc).__name__)
            raise _unavailable() from exc
        if response.status_code in (400, 404):  # origem ou destino que o Google não resolve
            raise ProblemError(
                422, "ROUTE_NOT_FOUND", "Não há rota entre a sua posição e o local do encontro."
            )
        if response.is_error:
            # Nunca registra o corpo: pode repetir a chave ou a posição da pessoa.
            logger.warning("Routes API respondeu HTTP %s", response.status_code)
            raise _unavailable()
        try:
            route = response.json()["routes"][0]
            polyline = decode_polyline(route["polyline"]["encodedPolyline"])
            duration = _DURATION.match(str(route.get("duration", "")))
            steps = [
                RouteStep(s["navigationInstruction"]["instructions"], int(s.get("distanceMeters", 0)))
                for leg in route.get("legs", []) for s in leg.get("steps", [])
                if s.get("navigationInstruction", {}).get("instructions")
            ]
            return Route(
                int(route.get("distanceMeters", 0)), round(float(duration.group(1))) if duration else 0,
                mode, polyline, steps,
            )
        except (KeyError, IndexError, TypeError, ValueError) as exc:
            logger.warning("Resposta inesperada da Routes API (%s)", type(exc).__name__)
            raise ProblemError(
                422, "ROUTE_NOT_FOUND", "Não há rota entre a sua posição e o local do encontro."
            ) from exc

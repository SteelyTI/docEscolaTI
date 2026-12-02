"""Cliente HTTP do Supabase Auth (GoTrue). Só a API fala com ele (ADR-13, ADR-18, ADR-21).

A chave publicável identifica o projeto nas chamadas de quem está entrando. A chave secreta só é
usada para criar conta já confirmada (modo local) e para desfazer um cadastro incompleto.
"""

from dataclasses import dataclass
from typing import Any

import httpx


class AuthProviderError(Exception):
    """Recusa do Supabase Auth. `code` é o `error_code` dele; nunca carrega chave nem senha."""

    def __init__(self, status: int, code: str, message: str = "") -> None:
        super().__init__(f"{status} {code}: {message}")
        self.status = status
        self.code = code


@dataclass(frozen=True)
class AuthSession:
    access_token: str
    refresh_token: str
    expires_in: int
    user_id: str
    email: str


def _session(data: dict[str, Any]) -> AuthSession:
    return AuthSession(
        access_token=data["access_token"],
        refresh_token=data["refresh_token"],
        expires_in=int(data["expires_in"]),
        user_id=data["user"]["id"],
        email=data["user"].get("email", ""),
    )


class SupabaseAuth:
    def __init__(
        self,
        url: str,
        publishable_key: str,
        client: httpx.AsyncClient,
        *,
        service_key: str = "",
    ) -> None:
        self.base = f"{url.strip().rstrip('/')}/auth/v1"
        self.client = client
        self._key = publishable_key.strip()
        self._service_key = service_key.strip()

    @property
    def can_administer(self) -> bool:
        return bool(self._service_key)

    async def _call(
        self,
        method: str,
        path: str,
        *,
        body: dict[str, Any] | None = None,
        params: dict[str, str] | None = None,
        token: str | None = None,
        admin: bool = False,
    ) -> dict[str, Any]:
        key = self._service_key if admin else self._key
        headers = {"apikey": key}
        if admin or token:
            headers["Authorization"] = f"Bearer {key if admin else token}"
        try:
            response = await self.client.request(
                method, f"{self.base}{path}", json=body, params=params, headers=headers
            )
        except httpx.HTTPError as exc:
            raise AuthProviderError(503, "unavailable", type(exc).__name__) from exc
        try:
            data = response.json() if response.content else {}
        except ValueError:
            data = {}
        if response.is_error:
            code = data.get("error_code") or data.get("error") or "unknown"
            raise AuthProviderError(response.status_code, str(code), str(data.get("msg", ""))[:200])
        return data

    async def password_login(self, email: str, password: str) -> AuthSession:
        data = await self._call(
            "POST",
            "/token",
            params={"grant_type": "password"},
            body={"email": email, "password": password},
        )
        return _session(data)

    async def refresh(self, refresh_token: str) -> AuthSession:
        data = await self._call(
            "POST",
            "/token",
            params={"grant_type": "refresh_token"},
            body={"refresh_token": refresh_token},
        )
        return _session(data)

    async def logout(self, access_token: str, scope: str = "local") -> None:
        await self._call("POST", "/logout", params={"scope": scope}, token=access_token)

    async def sign_up(self, email: str, password: str, full_name: str) -> str:
        """Cadastro com confirmação por e-mail. Devolve o id da conta."""
        data = await self._call(
            "POST",
            "/signup",
            body={"email": email, "password": password, "data": {"full_name": full_name}},
        )
        user = data.get("user") or data
        # Para e-mail já confirmado o Supabase responde 200 com um usuário sem identidades.
        if user.get("identities") == []:
            raise AuthProviderError(422, "user_already_exists")
        return user["id"]

    async def create_confirmed_user(self, email: str, password: str, full_name: str) -> str:
        data = await self._call(
            "POST",
            "/admin/users",
            admin=True,
            body={
                "email": email,
                "password": password,
                "email_confirm": True,
                "user_metadata": {"full_name": full_name},
            },
        )
        return data["id"]

    async def delete_user(self, user_id: str) -> None:
        await self._call("DELETE", f"/admin/users/{user_id}", admin=True)

    async def verify_signup(self, email: str, code: str) -> AuthSession:
        data = await self._call(
            "POST", "/verify", body={"type": "signup", "email": email, "token": code}
        )
        return _session(data)

    async def resend_signup(self, email: str) -> None:
        await self._call("POST", "/resend", body={"type": "signup", "email": email})

    async def recover(self, email: str, redirect_to: str) -> None:
        await self._call(
            "POST", "/recover", params={"redirect_to": redirect_to}, body={"email": email}
        )

    async def verify_recovery(self, token_hash: str) -> AuthSession:
        data = await self._call(
            "POST", "/verify", body={"type": "recovery", "token_hash": token_hash}
        )
        return _session(data)

    async def update_password(self, access_token: str, password: str) -> None:
        await self._call("PUT", "/user", body={"password": password}, token=access_token)

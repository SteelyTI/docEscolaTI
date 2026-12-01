"""Fotos no Supabase Storage (ADR-11): envio, remoção e link público.

O bucket `offers-media` tem leitura pública (migration 0009): o catálogo usa o link direto,
sem chave. Só a API envia e apaga, com a chave secreta. Os caminhos têm a forma
`bucket/pasta/arquivo`.
"""

import httpx

OFFERS_BUCKET = "offers-media"


def public_url(supabase_url: str, path: str) -> str:
    """Link de leitura de um arquivo em bucket público."""
    return f"{supabase_url.strip().rstrip('/')}/storage/v1/object/public/{path}"


class StorageError(Exception):
    """O Storage recusou o pedido ou não respondeu. A mensagem nunca inclui a chave."""


class SupabaseStorage:
    def __init__(self, url: str, key: str, client: httpx.AsyncClient) -> None:
        self.base = f"{url.strip().rstrip('/')}/storage/v1"
        self.client = client
        key = key.strip()
        # O Storage exige `Authorization`. Com a chave nova (`sb_secret_…`), que não é um JWT,
        # o Supabase só o aceita se for idêntico ao `apikey`.
        self._headers = {"apikey": key, "Authorization": f"Bearer {key}"}

    async def _send(self, method: str, url: str, **options) -> httpx.Response:
        headers = {**self._headers, **options.pop("headers", {})}
        try:
            response = await self.client.request(method, url, headers=headers, **options)
        except httpx.HTTPError as exc:
            raise StorageError(f"sem resposta ({type(exc).__name__})") from exc
        if response.is_error:
            raise StorageError(f"HTTP {response.status_code}: {response.text[:200]}")
        return response

    async def upload(self, path: str, data: bytes, content_type: str = "image/webp") -> None:
        await self._send(
            "POST",
            f"{self.base}/object/{path}",
            content=data,
            headers={"Content-Type": content_type},
        )

    async def remove(self, paths: list[str]) -> None:
        by_bucket: dict[str, list[str]] = {}
        for path in paths:
            bucket, _, name = path.partition("/")
            by_bucket.setdefault(bucket, []).append(name)
        for bucket, names in by_bucket.items():
            await self._send("DELETE", f"{self.base}/object/{bucket}", json={"prefixes": names})

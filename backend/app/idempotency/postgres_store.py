"""Chaves de idempotência em `public.idempotency_keys` (ADR-14).

Com o armazenamento em memória, reiniciar a API ou subir uma segunda instância fazia uma
repetição de pagamento, lance ou checkout passar como se fosse nova. Aqui a decisão é do
banco: o `INSERT ... ON CONFLICT` é atômico, então duas requisições com a mesma chave ao mesmo
tempo nunca executam as duas.
"""

import json
import uuid

import asyncpg

from app.idempotency.store import BeginResult, Outcome, StoredResponse

# Uma requisição que começou e nunca terminou (a API caiu no meio) não pode bloquear a chave
# pelo prazo inteiro: depois disso, outra tentativa assume.
ABANDONED_AFTER_SECONDS = 120

_BEGIN = """
INSERT INTO public.idempotency_keys
       (scope, key, user_id, request_hash, response_snapshot, status_code, expires_at, created_at)
VALUES ($1, $2, (SELECT id FROM public.users WHERE id = $3::uuid), $4, NULL, 0,
        now() + make_interval(secs => $5), now())
ON CONFLICT (scope, key) DO UPDATE
   SET user_id = EXCLUDED.user_id, request_hash = EXCLUDED.request_hash,
       response_snapshot = NULL, status_code = 0,
       expires_at = EXCLUDED.expires_at, created_at = now()
 WHERE public.idempotency_keys.expires_at <= now()
    OR (public.idempotency_keys.response_snapshot IS NULL
        AND public.idempotency_keys.created_at < now() - make_interval(secs => $6))
RETURNING true
"""


def _split(scope: str) -> tuple[str, str]:
    """`usuário:caminho:chave` vira (`usuário:caminho`, `chave`)."""
    head, _, key = scope.rpartition(":")
    return head, key


def _user_of(scope: str) -> uuid.UUID | None:
    try:
        return uuid.UUID(scope.split(":", 1)[0])
    except ValueError:
        return None


class PostgresIdempotencyStore:
    def __init__(self, pool: asyncpg.Pool, ttl_seconds: float) -> None:
        self.pool = pool
        self.ttl = float(ttl_seconds)

    async def begin(self, scope: str, request_hash: str) -> BeginResult:
        head, key = _split(scope)
        async with self.pool.acquire() as conn:
            took = await conn.fetchval(
                _BEGIN, head, key, _user_of(scope), request_hash, self.ttl,
                float(ABANDONED_AFTER_SECONDS),
            )
            if took:
                return BeginResult(Outcome.NEW)
            row = await conn.fetchrow(
                "SELECT request_hash, response_snapshot, status_code"
                "  FROM public.idempotency_keys WHERE scope = $1 AND key = $2",
                head, key,
            )
        if row is None:  # apagada entre o INSERT e a leitura: quem chegou agora é a nova
            return await self.begin(scope, request_hash)
        if row["request_hash"] != request_hash:
            return BeginResult(Outcome.MISMATCH)
        snapshot = row["response_snapshot"]
        if snapshot is None:
            return BeginResult(Outcome.IN_PROGRESS)
        data = json.loads(snapshot) if isinstance(snapshot, str) else snapshot
        return BeginResult(
            Outcome.REPLAY,
            StoredResponse(row["status_code"], data["body"].encode(), data["contentType"]),
        )

    async def complete(self, scope: str, response: StoredResponse) -> None:
        head, key = _split(scope)
        snapshot = json.dumps(
            {"contentType": response.content_type, "body": response.body.decode("utf-8", "replace")}
        )
        await self.pool.execute(
            "UPDATE public.idempotency_keys SET response_snapshot = $3::jsonb, status_code = $4"
            " WHERE scope = $1 AND key = $2",
            head, key, snapshot, response.status,
        )

    async def abort(self, scope: str) -> None:
        head, key = _split(scope)
        await self.pool.execute(
            "DELETE FROM public.idempotency_keys"
            " WHERE scope = $1 AND key = $2 AND response_snapshot IS NULL",
            head, key,
        )

    async def purge_expired(self) -> int:
        """Apaga as chaves vencidas; roda junto da varredura de prazos."""
        status = await self.pool.execute(
            "DELETE FROM public.idempotency_keys WHERE expires_at <= now()"
        )
        return int(status.rsplit(" ", 1)[-1])

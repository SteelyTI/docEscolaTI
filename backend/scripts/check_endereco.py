"""Confere o endereço aproximado do vendedor (`user_addresses`) no banco real, sem gravar nada.

Tudo roda numa transação que é desfeita no fim. Uso, dentro de `backend/`:

    python scripts/check_endereco.py
"""

import asyncio
import pathlib
import sys
import uuid
from contextlib import asynccontextmanager

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent.parent))

import asyncpg

from app.core.config import Settings
from app.core.database import normalize_dsn
from app.repositories.listings import SellerAddress
from app.repositories.listings_postgres import PostgresListingRepository


class _OneConnection:
    """Faz o repositório usar a conexão da transação que será desfeita."""

    def __init__(self, conn: asyncpg.Connection) -> None:
        self.conn = conn

    @asynccontextmanager
    async def acquire(self):
        yield self.conn

    def __getattr__(self, name: str):
        return getattr(self.conn, name)


def check(ok: bool, label: str) -> None:
    print(("OK    " if ok else "FALHOU"), label)
    if not ok:
        raise SystemExit(1)


async def new_user(conn, label: str) -> str:
    uid = uuid.uuid4()
    await conn.execute(
        "INSERT INTO auth.users (id, instance_id, aud, role, email, raw_user_meta_data,"
        " created_at, updated_at) VALUES ($1, '00000000-0000-0000-0000-000000000000',"
        " 'authenticated', 'authenticated', $2, '{}'::jsonb, now(), now())",
        uid, f"{label}-{uid.hex[:8]}@steely.test",
    )
    return str(uid)


async def main() -> None:
    url = Settings().database_url
    url = url.get_secret_value() if hasattr(url, "get_secret_value") else url
    conn = await asyncpg.connect(normalize_dsn(str(url)), statement_cache_size=0)
    outer = conn.transaction()
    await outer.start()
    try:
        repo = PostgresListingRepository(_OneConnection(conn))
        user, other = await new_user(conn, "vendedor"), await new_user(conn, "outro")

        check(await repo.address_of(user) is None, "sem endereço antes de cadastrar")
        first = SellerAddress("Zona 7", "Maringá", "PR", -23.42, -51.93)
        await repo.set_address(user, None, first)
        got = await repo.address_of(user)
        check(got == first, "endereço gravado e lido de volta (bairro, cidade, UF e posição)")
        rows = await conn.fetch(
            "SELECT is_default FROM public.user_addresses WHERE user_id = $1", uuid.UUID(user)
        )
        check(len(rows) == 1 and rows[0]["is_default"], "uma linha, marcada como padrão")

        second = SellerAddress("Sarandi centro", "Sarandi", "PR", -23.44, -51.87)
        await repo.set_address(user, None, second)
        check(await repo.address_of(user) == second, "trocar o endereço substitui o anterior")
        check(await conn.fetchval(
            "SELECT count(*) FROM public.user_addresses WHERE user_id = $1", uuid.UUID(user)
        ) == 1, "continua uma linha só")

        # Linhas antigas com mais de um endereço: o novo vira o único padrão.
        await conn.execute(
            "INSERT INTO public.user_addresses (user_id, label, city, state, is_default)"
            " VALUES ($1, 'Trabalho', 'Maringá', 'PR', true)", uuid.UUID(user),
        )
        third = SellerAddress("Zona 3", "Maringá", "PR", -23.41, -51.92)
        await repo.set_address(user, None, third)
        defaults = await conn.fetchval(
            "SELECT count(*) FROM public.user_addresses WHERE user_id = $1 AND is_default",
            uuid.UUID(user),
        )
        check(defaults == 1 and await repo.address_of(user) == third,
              "só um endereço padrão, mesmo com linhas antigas")

        check(await repo.address_of(other) is None, "o endereço é de cada pessoa")
        # Sem posição (linha antiga sem coordenada) não serve para anunciar.
        await conn.execute(
            "INSERT INTO public.user_addresses (user_id, city, state, is_default)"
            " VALUES ($1, 'Maringá', 'PR', true)", uuid.UUID(other),
        )
        check(await repo.address_of(other) is None, "endereço sem posição não conta")
    finally:
        await outer.rollback()
        await conn.close()
    print("Tudo desfeito (rollback).")


asyncio.run(main())

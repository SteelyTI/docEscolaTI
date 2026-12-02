"""Conta mínima em `public.users`, `profiles` e `wallets`, exigida pelas chaves estrangeiras."""

import uuid

import asyncpg

from app.core.errors import ProblemError


def user_uuid(user_id: str) -> uuid.UUID:
    try:
        return uuid.UUID(user_id)
    except ValueError as exc:
        raise ProblemError(
            422,
            "VALIDATION_ERROR",
            "O banco exige que o id do usuário no token (sub) seja um UUID.",
        ) from exc


async def ensure_account(conn: asyncpg.Connection, user_id: uuid.UUID, email: str | None) -> None:
    """Cria usuário, perfil e carteira se ainda não existirem.

    Contas do Supabase Auth já nascem pelo gatilho da migration 0010; isto cobre as demais.
    """
    if not await conn.fetchval("SELECT 1 FROM public.users WHERE id = $1", user_id):
        await _insert_user(conn, user_id, email)
    await conn.execute(
        "INSERT INTO public.profiles (user_id, display_name)"
        " SELECT id, left(split_part(email, '@', 1), 120) FROM public.users WHERE id = $1"
        " ON CONFLICT (user_id) DO NOTHING",
        user_id,
    )
    await conn.execute(
        "INSERT INTO public.wallets (user_id) VALUES ($1) ON CONFLICT (user_id) DO NOTHING",
        user_id,
    )


async def _insert_user(conn: asyncpg.Connection, user_id: uuid.UUID, email: str | None) -> None:
    if not email:
        raise ProblemError(422, "VALIDATION_ERROR", "O token precisa informar o e-mail.")
    try:
        await conn.execute(
            "INSERT INTO public.users (id, email) VALUES ($1, $2) ON CONFLICT (id) DO NOTHING",
            user_id,
            email,
        )
    except asyncpg.UniqueViolationError as exc:
        raise ProblemError(
            409, "CONFLICT", "Já existe outra conta com o e-mail deste token."
        ) from exc

"""Testa o login de ponta a ponta no Supabase do `.env`, com uma conta descartável.

    python scripts/check_auth.py

ESCREVE no projeto: cria uma conta com dados inventados, entra, renova, sai e apaga a conta no
final. O registro de acesso na trilha de auditoria permanece, porque ela não permite exclusão.
Exige ENVIRONMENT=local, AUTH_SKIP_EMAIL_CONFIRMATION=true e a chave de teste do Turnstile.
"""

import random
import sys
import uuid
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from fastapi.testclient import TestClient

from app.core.config import Settings
from app.main import create_app

AUTH = "/api/v1/auth"
CAPTCHA = {"X-Turnstile-Token": "XXXX.DUMMY.TOKEN.XXXX"}


def random_cpf() -> str:
    digits = [random.randint(0, 9) for _ in range(9)]
    for size in (9, 10):
        total = sum(n * (size + 1 - i) for i, n in enumerate(digits[:size]))
        digits.append((total * 10) % 11 % 10)
    return "".join(map(str, digits))


def expect(response, status: int, step: str) -> dict:
    if response.status_code != status:
        raise AssertionError(f"{step}: HTTP {response.status_code} {response.text[:300]}")
    print(f"OK  {step}")
    return response.json() if response.content else {}


def main() -> int:
    settings = Settings()
    missing = [
        name
        for name, ok in [
            ("DATABASE_URL", settings.database_url),
            ("SUPABASE_URL", settings.supabase_url),
            ("SUPABASE_PUBLISHABLE_KEY", settings.supabase_publishable_key),
            ("SUPABASE_SERVICE_ROLE_KEY", settings.supabase_service_role_key),
            ("CPF_HASH_PEPPER", settings.cpf_hash_pepper),
            ("AUTH_SKIP_EMAIL_CONFIRMATION=true", settings.auth_skip_email_confirmation),
            ("ENVIRONMENT=local", settings.environment == "local"),
        ]
        if not ok
    ]
    if missing:
        print("Falta no backend/.env:", ", ".join(missing))
        return 1

    email = f"verificacao-{uuid.uuid4().hex[:12]}@steely.test"
    password = f"Teste@{uuid.uuid4().hex}"
    cpf = random_cpf()
    user_id = None
    origin = (settings.cors_origin_list or ["http://localhost:5173"])[0]
    with TestClient(create_app(settings), headers={"Origin": origin}) as client:
        try:
            created = client.post(
                f"{AUTH}/signup",
                headers=CAPTCHA,
                json={
                    "fullName": "Conta de Verificação",
                    "email": email,
                    "cpf": cpf,
                    "birthDate": "1990-01-01",
                    "password": password,
                    "acceptTerms": True,
                },
            )
            expect(created, 201, "criar conta")

            login = {"identifier": email, "password": password}
            session = expect(client.post(f"{AUTH}/login", json=login), 200, "entrar por e-mail")
            user_id = session["user"]["id"]
            by_cpf = {"identifier": cpf, "password": password}
            session = expect(client.post(f"{AUTH}/login", json=by_cpf), 200, "entrar por CPF")
            bearer = {"Authorization": f"Bearer {session['accessToken']}"}
            expect(client.get("/api/v1/me", headers=bearer), 200, "a API aceita o token (JWKS)")
            expect(
                client.get("/api/v1/anuncios/favoritos/meus", headers=bearer),
                200,
                "usar o token numa rota protegida",
            )
            session = expect(client.post(f"{AUTH}/refresh"), 200, "renovar pelo cookie")
            wrong = {"identifier": email, "password": "errada"}
            expect(client.post(f"{AUTH}/login", json=wrong), 401, "recusar senha errada")
            bearer = {"Authorization": f"Bearer {session['accessToken']}"}
            expect(client.post(f"{AUTH}/logout", headers=bearer), 204, "sair")
            expect(client.post(f"{AUTH}/refresh"), 401, "sessão encerrada não renova")

            # O app não manda `Origin`: o token de renovação vai e volta no corpo.
            app = client.headers.pop("Origin")
            client.cookies.clear()
            session = expect(client.post(f"{AUTH}/login", json=login), 200, "app: entrar")
            old = session["refreshToken"]
            session = expect(
                client.post(f"{AUTH}/refresh", json={"refreshToken": old}), 200, "app: renovar"
            )
            assert session["refreshToken"] != old, "o token de renovação não girou"
            expect(
                client.post(f"{AUTH}/logout", json={"refreshToken": session["refreshToken"]}),
                204,
                "app: sair",
            )
            expect(
                client.post(f"{AUTH}/refresh", json={"refreshToken": session["refreshToken"]}),
                401,
                "app: sessão encerrada não renova",
            )
            client.headers["Origin"] = app

            # Conta na carência de exclusão (como `request_account_deletion` deixa): o login
            # avisa a data, a reativação entra e cancela a exclusão no banco.
            pool = client.app.state.auth.accounts.pool
            client.portal.call(
                pool.execute,
                "UPDATE public.users SET status = 'PENDING_DELETION', deletion_requested_at = now(),"
                " grace_period_until = now() + interval '10 days' WHERE id = $1::uuid",
                user_id,
            )
            client.portal.call(
                pool.execute,
                "INSERT INTO public.account_deletion_requests (user_id, requested_at, effective_at,"
                " status) VALUES ($1::uuid, now(), now() + interval '10 days', 'EM_CARENCIA')"
                " ON CONFLICT (user_id) DO UPDATE SET status = 'EM_CARENCIA'",
                user_id,
            )
            blocked = client.post(f"{AUTH}/login", json=login)
            expect(blocked, 403, "login da conta em exclusão avisa")
            assert "effectiveAt" in blocked.json(), "o aviso não traz a data (effectiveAt)"
            wrong = {"identifier": email, "password": "errada"}
            expect(client.post(f"{AUTH}/reactivate", json=wrong), 401, "reativar com senha errada")
            expect(client.post(f"{AUTH}/reactivate", json=login), 200, "reativar a conta")
            state = client.portal.call(
                pool.fetchrow,
                "SELECT u.status::text AS user_status, r.status AS request_status"
                "  FROM public.users u JOIN public.account_deletion_requests r ON r.user_id = u.id"
                " WHERE u.id = $1::uuid",
                user_id,
            )
            assert (state["user_status"], state["request_status"]) == (
                "ACTIVE", "CANCELADA_POR_LOGIN",
            ), f"estado no banco: {dict(state)}"
            print("OK  banco: conta ativa e pedido de exclusão cancelado")
            print("Tudo certo.")
            return 0
        except AssertionError as exc:
            print(f"FALHOU: {exc}")
            return 1
        finally:
            service = client.app.state.auth
            client.portal.call(service.gate.attempts.reset, email)
            if user_id is None:
                profile_id = client.portal.call(
                    client.app.state.auth.accounts.pool.fetchval,
                    "SELECT id::text FROM public.users WHERE email = $1",
                    email,
                )
                user_id = profile_id
            if user_id:
                client.portal.call(service.provider.delete_user, user_id)
                print("Conta de teste apagada.")


if __name__ == "__main__":
    raise SystemExit(main())

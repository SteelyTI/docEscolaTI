"""Cadastro, login e recuperação (STY001, STY002, STY005; ADR-21), com Supabase Auth simulado.

Sem rede e sem banco. O SQL é conferido por `scripts/check_database.py` e o fluxo completo
com o Supabase por `scripts/check_auth.py`.
"""

import json
import uuid

import httpx
import pytest
from fastapi.testclient import TestClient

from app.core.config import Settings
from app.main import create_app
from app.repositories.accounts import AccountProfile, InMemoryAccountRepository
from app.services.supabase_auth import AuthProviderError, AuthSession, SupabaseAuth

AUTH = "/api/v1/auth"
CAPTCHA = {"X-Turnstile-Token": "token-de-teste"}
SENHA = "Senha@Forte2026"
CPF = "529.982.247-25"  # CPF fictício com dígitos válidos


class FakeAuth:
    can_administer = True

    def __init__(self, accounts: InMemoryAccountRepository) -> None:
        self.accounts = accounts
        self.users: dict[str, dict] = {}  # e-mail -> dados
        self.sessions: dict[str, str] = {}  # refresh token -> e-mail
        self.calls: list[str] = []

    def _create(self, email: str, password: str, confirmed: bool) -> str:
        if email in self.users:
            raise AuthProviderError(422, "user_already_exists")
        user_id = str(uuid.uuid4())
        self.users[email] = {"id": user_id, "password": password, "confirmed": confirmed}
        self.accounts.emails[user_id] = email
        return user_id

    def _session(self, email: str) -> AuthSession:
        refresh = f"refresh-{uuid.uuid4()}"
        self.sessions[refresh] = email
        return AuthSession(f"access-{email}", refresh, 3600, self.users[email]["id"], email)

    async def sign_up(self, email, password, full_name):
        self.calls.append("sign_up")
        return self._create(email, password, confirmed=False)

    async def create_confirmed_user(self, email, password, full_name):
        self.calls.append("create_confirmed_user")
        return self._create(email, password, confirmed=True)

    async def delete_user(self, user_id):
        self.calls.append("delete_user")

    async def password_login(self, email, password):
        user = self.users.get(email)
        if not user or user["password"] != password:
            raise AuthProviderError(400, "invalid_credentials")
        if not user["confirmed"]:
            raise AuthProviderError(400, "email_not_confirmed")
        return self._session(email)

    async def refresh(self, refresh_token):
        email = self.sessions.pop(refresh_token, None)
        if email is None:
            raise AuthProviderError(400, "refresh_token_not_found")
        return self._session(email)

    async def logout(self, access_token, scope="local"):
        self.calls.append(f"logout:{scope}")
        email = access_token.removeprefix("access-")
        self.sessions = {k: v for k, v in self.sessions.items() if v != email}

    async def mfa_factors(self, access_token):
        return []

    async def verify_signup(self, email, code):
        if email not in self.users or code != "123456":
            raise AuthProviderError(403, "otp_expired")
        self.users[email]["confirmed"] = True
        return self._session(email)

    async def resend_signup(self, email):
        self.calls.append("resend")

    async def recover(self, email, redirect_to):
        self.calls.append(f"recover:{redirect_to}")
        if email not in self.users:
            raise AuthProviderError(400, "user_not_found")

    async def verify_recovery(self, token_hash):
        if not token_hash.startswith("link-"):
            raise AuthProviderError(403, "otp_expired")
        return self._session(token_hash.removeprefix("link-"))

    async def update_password(self, access_token, password):
        user = self.users[access_token.removeprefix("access-")]
        if user["password"] == password:
            raise AuthProviderError(422, "same_password")
        user["password"] = password


def _app(**over):
    settings = Settings(
        _env_file=None,
        turnstile_secret_key="teste",
        cpf_hash_pepper="segredo-de-teste",
        cors_origins="http://localhost:5173",
        **over,
    )
    accounts = InMemoryAccountRepository()
    provider = FakeAuth(accounts)
    captcha = httpx.AsyncClient(
        transport=httpx.MockTransport(lambda r: httpx.Response(200, json={"success": True}))
    )
    app = create_app(settings, auth_provider=provider, accounts=accounts, http_client=captcha)
    # O navegador sempre manda `Origin`; o cliente do app (sem `Origin`) é `_app_client`.
    return TestClient(app, headers={"Origin": "http://localhost:5173"}), provider, accounts


def _app_client(client: TestClient) -> TestClient:
    return TestClient(client.app)


def _cadastro(**over) -> dict:
    return {
        "fullName": "Pessoa de Teste",
        "email": "pessoa@exemplo.com",
        "cpf": CPF,
        "birthDate": "1995-03-10",
        "password": SENHA,
        "acceptTerms": True,
        **over,
    }


def _criar(client, **over):
    return client.post(f"{AUTH}/signup", headers=CAPTCHA, json=_cadastro(**over))


def _entrar(client, identifier="pessoa@exemplo.com", password=SENHA, headers=None):
    return client.post(
        f"{AUTH}/login", headers=headers, json={"identifier": identifier, "password": password}
    )


@pytest.fixture
def local():
    """Modo local sem e-mail: a conta nasce confirmada."""
    return _app(auth_skip_email_confirmation=True)


def test_cadastro_local_nasce_confirmado_e_guarda_so_o_hash_do_cpf(local):
    client, provider, accounts = local

    resposta = _criar(client)

    assert resposta.status_code == 201, resposta.text
    assert resposta.json()["emailConfirmed"] is True
    assert provider.calls == ["create_confirmed_user"]
    assert all("52998224725" not in chave and len(chave) == 64 for chave in accounts.cpfs)
    assert [p.display_name for p in accounts.profiles.values()] == ["Pessoa T."]


def test_fora_do_modo_local_sempre_confirma_por_email():
    client, provider, _ = _app(auth_skip_email_confirmation=True, environment="production")

    resposta = _criar(client)

    assert resposta.json()["emailConfirmed"] is False
    assert provider.calls == ["sign_up"]


def test_cadastro_valida_campos_captcha_e_duplicidade(local):
    client, _, _ = local

    sem_captcha = client.post(f"{AUTH}/signup", json=_cadastro())
    assert sem_captcha.json()["code"] == "CAPTCHA_REQUIRED"

    invalido = _criar(
        client,
        fullName="Pessoa",
        cpf="11111111111",
        birthDate="2020-01-01",
        password="fraca",
        acceptTerms=False,
    )
    assert invalido.status_code == 422
    assert {e["field"] for e in invalido.json()["errors"]} == {
        "fullName", "cpf", "birthDate", "password", "acceptTerms",
    }

    assert _criar(client).status_code == 201
    mesmo_cpf = _criar(client, email="outra@exemplo.com")
    assert (mesmo_cpf.status_code, mesmo_cpf.json()["code"]) == (409, "EMAIL_OR_CPF_IN_USE")
    mesmo_email = _criar(client, cpf="111.444.777-35")
    assert mesmo_email.json()["code"] == "EMAIL_OR_CPF_IN_USE"


@pytest.mark.parametrize("identificador", ["pessoa@exemplo.com", CPF, "52998224725"])
def test_login_por_email_ou_cpf_entrega_token_e_cookie_httponly(local, identificador):
    client, _, accounts = local
    _criar(client)

    resposta = _entrar(client, identificador)

    assert resposta.status_code == 200, resposta.text
    corpo = resposta.json()
    assert corpo["status"] == "AUTHENTICATED"
    assert corpo["user"]["displayName"] == "Pessoa T."
    assert "refresh" not in json.dumps(corpo)
    cookie = resposta.headers["set-cookie"].lower()
    assert "httponly" in cookie and "path=/api/v1/auth" in cookie and "samesite=lax" in cookie
    assert accounts.accesses == [corpo["user"]["id"]]


def test_renova_pelo_cookie_e_sai(local):
    client, provider, _ = local
    _criar(client)
    token = _entrar(client).json()["accessToken"]

    assert client.post(f"{AUTH}/refresh").status_code == 200
    saida = client.post(f"{AUTH}/logout", headers={"Authorization": f"Bearer {token}"})

    assert saida.status_code == 204
    assert "logout:local" in provider.calls
    assert client.post(f"{AUTH}/refresh").status_code == 401


def test_captcha_na_terceira_falha_e_bloqueio_na_quinta(local):
    client, _, _ = local
    _criar(client)

    for _ in range(3):
        assert _entrar(client, password="errada").json()["code"] == "INVALID_CREDENTIALS"
    assert _entrar(client).json()["code"] == "CAPTCHA_REQUIRED"
    assert _entrar(client, password="errada", headers=CAPTCHA).status_code == 401
    quinta = _entrar(client, password="errada", headers=CAPTCHA)
    assert (quinta.status_code, quinta.json()["code"]) == (429, "LOGIN_LOCKED")
    assert quinta.headers["retry-after"] == "900"
    # Nem a senha certa entra durante o bloqueio, por e-mail ou por CPF.
    assert _entrar(client, CPF, headers=CAPTCHA).json()["code"] == "LOGIN_LOCKED"


def test_falha_nao_revela_se_a_conta_existe(local):
    client, _, _ = local
    _criar(client)

    errada = _entrar(client, password="errada").json()
    inexistente = _entrar(client, "ninguem@exemplo.com").json()
    cpf_inexistente = _entrar(client, "11144477735").json()

    assert {(r["code"], r["detail"]) for r in (errada, inexistente, cpf_inexistente)} == {
        ("INVALID_CREDENTIALS", "E-mail, CPF ou senha incorretos.")
    }


@pytest.mark.parametrize(
    ("situacao", "codigo"),
    [("SUSPENDED", "ACCOUNT_SUSPENDED"), ("PENDING_DELETION", "ACCOUNT_IN_GRACE_PERIOD")],
)
def test_conta_bloqueada_nao_entra_e_a_sessao_e_encerrada(local, situacao, codigo):
    client, provider, accounts = local
    _criar(client)
    [user_id] = accounts.profiles
    accounts.profiles[user_id] = AccountProfile("Pessoa T.", None, situacao)

    resposta = _entrar(client)

    assert (resposta.status_code, resposta.json()["code"]) == (403, codigo)
    assert "set-cookie" not in resposta.headers
    assert "logout:local" in provider.calls


def test_codigo_por_email_com_tres_tentativas_e_reenvio():
    client, _, _ = _app()
    _criar(client)
    pendente = _entrar(client).json()
    assert (pendente["code"], pendente["email"]) == ("ACCOUNT_NOT_VERIFIED", "pessoa@exemplo.com")

    def conferir(code):
        return client.post(
            f"{AUTH}/verify-email", json={"email": "pessoa@exemplo.com", "code": code}
        )

    assert [conferir("000000").json()["code"] for _ in range(3)] == [
        "CODE_INVALID", "CODE_INVALID", "CODE_EXPIRED",
    ]
    assert conferir("123456").json()["code"] == "CODE_EXPIRED"
    client.post(f"{AUTH}/verify-email/resend", json={"email": "pessoa@exemplo.com"})
    assert conferir("123456").status_code == 200


def test_recuperacao_e_neutra_e_o_link_troca_a_senha(local):
    client, provider, _ = local
    _criar(client)

    for email in ("pessoa@exemplo.com", "ninguem@exemplo.com"):
        pedido = client.post(f"{AUTH}/recover", headers=CAPTCHA, json={"email": email})
        assert (pedido.status_code, pedido.content) == (202, b"")
    assert "recover:http://localhost:5173/redefinir-senha" in provider.calls

    def redefinir(token, password):
        return client.post(f"{AUTH}/reset-password", json={"token": token, "password": password})

    assert redefinir("vencido-123", "Outra@Senha2026").json()["code"] == "LINK_INVALID"
    link = "link-pessoa@exemplo.com"
    assert redefinir(link, SENHA).json()["code"] == "PASSWORD_REUSED"
    assert redefinir(link, "Outra@Senha2026").status_code == 204
    assert "logout:global" in provider.calls
    assert _entrar(client, password="Outra@Senha2026").status_code == 200


def test_recusa_pedido_de_outra_origem(local):
    client, _, _ = local

    resposta = client.post(f"{AUTH}/refresh", headers={"Origin": "https://outro.exemplo.com"})

    assert (resposta.status_code, resposta.json()["code"]) == (403, "FORBIDDEN")


def test_sem_configuracao_o_login_avisa():
    client = TestClient(create_app(Settings(_env_file=None)))

    assert _entrar(client).json()["code"] == "AUTH_NOT_CONFIGURED"


async def test_cliente_do_supabase_usa_a_chave_certa_em_cada_chamada():
    seen: list[httpx.Request] = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append(request)
        if request.url.path.endswith("/token"):
            return httpx.Response(400, json={"error_code": "invalid_credentials"})
        return httpx.Response(200, json={"id": "abc"})

    client = httpx.AsyncClient(transport=httpx.MockTransport(handler))
    auth = SupabaseAuth(
        "https://exemplo.supabase.co/", "sb_publishable_x", client, service_key="sb_secret_y"
    )

    with pytest.raises(AuthProviderError) as error:
        await auth.password_login("pessoa@exemplo.com", SENHA)
    await auth.create_confirmed_user("pessoa@exemplo.com", SENHA, "Pessoa de Teste")

    assert error.value.code == "invalid_credentials" and SENHA not in str(error.value)
    assert seen[0].headers["apikey"] == "sb_publishable_x"
    assert "authorization" not in seen[0].headers
    assert seen[1].headers["authorization"] == "Bearer sb_secret_y"
    assert json.loads(seen[1].content)["email_confirm"] is True


def test_chave_publicavel_liga_o_jwks_do_projeto():
    settings = Settings(
        _env_file=None,
        supabase_url="https://exemplo.supabase.co",
        supabase_publishable_key="sb_publishable_x",
    )

    assert settings.supabase_jwks_url == (
        "https://exemplo.supabase.co/auth/v1/.well-known/jwks.json"
    )


# ---------- app: o token de renovação vai no corpo ----------

def test_app_recebe_o_token_de_renovacao_no_corpo_e_nao_no_cookie(local):
    client, _, _ = local
    _criar(client)
    app = _app_client(client)

    resposta = _entrar(app)

    assert resposta.status_code == 200, resposta.text
    corpo = resposta.json()
    assert corpo["refreshToken"].startswith("refresh-") and corpo["status"] == "AUTHENTICATED"
    assert "set-cookie" not in resposta.headers


def test_app_renova_pelo_corpo_e_o_token_antigo_deixa_de_valer(local):
    client, _, _ = local
    _criar(client)
    app = _app_client(client)
    antigo = _entrar(app).json()["refreshToken"]

    renovado = app.post(f"{AUTH}/refresh", json={"refreshToken": antigo})

    assert renovado.status_code == 200, renovado.text
    novo = renovado.json()["refreshToken"]
    assert novo != antigo and "set-cookie" not in renovado.headers
    assert app.post(f"{AUTH}/refresh", json={"refreshToken": antigo}).status_code == 401
    assert app.post(f"{AUTH}/refresh", json={"refreshToken": novo}).status_code == 200


def test_app_sai_pelo_corpo_e_a_sessao_nao_renova_mais(local):
    client, provider, _ = local
    _criar(client)
    app = _app_client(client)
    sessao = _entrar(app).json()

    saida = app.post(f"{AUTH}/logout", json={"refreshToken": sessao["refreshToken"]})

    assert saida.status_code == 204 and "logout:local" in provider.calls
    assert app.post(f"{AUTH}/refresh", json={"refreshToken": sessao["refreshToken"]}).status_code == 401


def test_app_sem_token_nao_renova(local):
    client, _, _ = local
    app = _app_client(client)

    assert app.post(f"{AUTH}/refresh").status_code == 401
    assert app.post(f"{AUTH}/refresh", json={"refreshToken": "curto"}).status_code == 422


def test_navegador_nunca_recebe_o_token_de_renovacao_no_corpo(local):
    client, _, _ = local
    _criar(client)

    login = _entrar(client)
    assert "refresh" not in json.dumps(login.json()) and "set-cookie" in login.headers
    # Mesmo mandando o token no corpo, a resposta é a do navegador: cookie e nada no corpo.
    token = client.cookies.get("steely_refresh")
    renovado = client.post(f"{AUTH}/refresh", json={"refreshToken": token})
    assert renovado.status_code == 200
    assert "refresh" not in json.dumps(renovado.json()) and "set-cookie" in renovado.headers


# ---------- conta em exclusão: aviso no login e reativação ----------

def _em_carencia(client, accounts, dias=10):
    """Cadastra a conta e a põe na carência de exclusão, como `request_account_deletion` faz."""
    from datetime import UTC, datetime, timedelta

    _criar(client)
    user_id = next(iter(accounts.profiles))
    atual = accounts.profiles[user_id]
    fim = datetime.now(UTC) + timedelta(days=dias)
    accounts.profiles[user_id] = AccountProfile(
        atual.display_name, atual.avatar_url, "PENDING_DELETION", fim
    )
    return user_id, fim


def test_login_de_conta_em_exclusao_avisa_quando_a_exclusao_vale(local):
    client, _, accounts = local
    _, fim = _em_carencia(client, accounts)

    resposta = _entrar(client)

    assert (resposta.status_code, resposta.json()["code"]) == (403, "ACCOUNT_IN_GRACE_PERIOD")
    assert resposta.json()["effectiveAt"] == fim.isoformat()


def test_reativar_cancela_a_exclusao_e_entra(local):
    client, _, accounts = local
    user_id, _ = _em_carencia(client, accounts)

    resposta = client.post(f"{AUTH}/reactivate", json={"identifier": "pessoa@exemplo.com", "password": SENHA})

    assert resposta.status_code == 200, resposta.text
    assert resposta.json()["status"] == "AUTHENTICATED" and "set-cookie" in resposta.headers
    assert accounts.profiles[user_id].status == "ACTIVE"
    assert _entrar(client).status_code == 200  # o login volta a funcionar


def test_reativar_pelo_app_devolve_o_token_de_renovacao(local):
    client, _, accounts = local
    _em_carencia(client, accounts)

    resposta = _app_client(client).post(
        f"{AUTH}/reactivate", json={"identifier": CPF, "password": SENHA}
    )

    assert resposta.status_code == 200 and resposta.json()["refreshToken"].startswith("refresh-")


def test_reativar_com_senha_errada_nao_reativa(local):
    client, _, accounts = local
    user_id, _ = _em_carencia(client, accounts)

    resposta = client.post(
        f"{AUTH}/reactivate", json={"identifier": "pessoa@exemplo.com", "password": "errada"}
    )

    assert (resposta.status_code, resposta.json()["code"]) == (401, "INVALID_CREDENTIALS")
    assert accounts.profiles[user_id].status == "PENDING_DELETION"


def test_reativar_conta_ativa_so_entra(local):
    client, _, accounts = local
    _criar(client)

    resposta = client.post(f"{AUTH}/reactivate", json={"identifier": "pessoa@exemplo.com", "password": SENHA})

    assert resposta.status_code == 200 and next(iter(accounts.profiles.values())).status == "ACTIVE"


def test_reativar_conta_suspensa_e_recusado(local):
    client, _, accounts = local
    _criar(client)
    user_id = next(iter(accounts.profiles))
    atual = accounts.profiles[user_id]
    accounts.profiles[user_id] = AccountProfile(atual.display_name, atual.avatar_url, "SUSPENDED")

    resposta = client.post(f"{AUTH}/reactivate", json={"identifier": "pessoa@exemplo.com", "password": SENHA})

    assert (resposta.status_code, resposta.json()["code"]) == (403, "ACCOUNT_SUSPENDED")

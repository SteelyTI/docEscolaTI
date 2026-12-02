"""2FA por aplicativo, troca de senha e sessões (STY007 a STY009), com Supabase Auth simulado."""

import re
import uuid
from datetime import UTC, datetime

import jwt
import pytest

from app.repositories.security import AuthSessionInfo
from app.services.supabase_auth import AuthProviderError, MfaEnrollment, MfaFactor
from tests.conftest import SECRET, make_token
from tests.test_auth import (
    AUTH,
    CAPTCHA,
    SENHA,
    FakeAuth,
    _app,
    _criar,
    _entrar,
)

TOTP = "654321"
NOVA = "Outra@Senha2027"
CODIGO = re.compile(r"^[A-Z2-9]{5}-[A-Z2-9]{5}$")


class MfaAuth(FakeAuth):
    """Aceita o JWT que a API recebe e o token curto do login; TOTP válido: 654321."""

    def __init__(self, accounts) -> None:
        super().__init__(accounts)
        self.factors: dict[str, list[dict]] = {}
        self.logouts: list[str] = []

    def _user(self, token: str) -> dict:
        if token.startswith("access-"):
            return self.users[token.removeprefix("access-")]
        sub = jwt.decode(token, SECRET, algorithms=["HS256"], audience="authenticated")["sub"]
        return next(u for u in self.users.values() if u["id"] == sub)

    def _email(self, user: dict) -> str:
        return next(e for e, u in self.users.items() if u is user)

    async def mfa_factors(self, access_token):
        found = self.factors.get(self._user(access_token)["id"], [])
        return [MfaFactor(f["id"], f["status"]) for f in found]

    async def mfa_enroll(self, access_token, friendly_name):
        uid = self._user(access_token)["id"]
        factor = {"id": str(uuid.uuid4()), "status": "unverified"}
        self.factors.setdefault(uid, []).append(factor)
        return MfaEnrollment(factor["id"], "JBSWY3DPEHPK3PXP", f"otpauth://totp/Steely:{uid}?secret=JBSWY3DPEHPK3PXP")

    async def mfa_verify(self, access_token, factor_id, code):
        user = self._user(access_token)
        if code != TOTP:
            raise AuthProviderError(400, "mfa_verification_failed")
        for f in self.factors[user["id"]]:
            if f["id"] == factor_id:
                f["status"] = "verified"
        return self._session(self._email(user))

    async def mfa_unenroll(self, access_token, factor_id):
        uid = self._user(access_token)["id"]
        self.factors[uid] = [f for f in self.factors.get(uid, []) if f["id"] != factor_id]

    async def update_password(self, access_token, password):
        user = self._user(access_token)
        if user["password"] == password:
            raise AuthProviderError(422, "same_password")
        user["password"] = password

    async def logout(self, access_token, scope="local"):
        self.logouts.append(scope)


@pytest.fixture
def conta():
    client, provider, _ = _app(auth_skip_email_confirmation=True, supabase_jwt_secret=SECRET)
    provider.__class__ = MfaAuth
    provider.factors, provider.logouts = {}, []
    assert _criar(client).status_code == 201
    user = provider.users["pessoa@exemplo.com"]["id"]
    headers = {"Authorization": f"Bearer {make_token(sub=user, email='pessoa@exemplo.com', session_id='sess-atual')}"}
    return client, provider, user, headers


def ativar(client, headers) -> list[str]:
    assert client.post("/api/v1/me/2fa/setup", headers=headers, json={"method": "APP"}).status_code == 200
    r = client.post("/api/v1/me/2fa/enable", headers=headers, json={"code": TOTP})
    assert r.status_code == 200, r.text
    return r.json()["codes"]


def test_setup_e_ativacao_devolvem_a_chave_e_8_codigos(conta):
    client, _, _, h = conta
    setup = client.post("/api/v1/me/2fa/setup", headers=h, json={"method": "APP"})
    assert setup.status_code == 200 and setup.json()["secret"] and setup.json()["otpauthUrl"].startswith("otpauth://")
    errado = client.post("/api/v1/me/2fa/enable", headers=h, json={"code": "000000"})
    assert errado.status_code == 422 and errado.json()["code"] == "CODE_INVALID"
    ok = client.post("/api/v1/me/2fa/enable", headers=h, json={"code": TOTP})
    codes = ok.json()["codes"]
    assert len(codes) == 8 and all(CODIGO.match(c) for c in codes) and len(set(codes)) == 8
    assert client.get("/api/v1/me/security", headers=h).json()["twoFactor"] == {"enabled": True, "method": "APP"}
    again = client.post("/api/v1/me/2fa/setup", headers=h, json={"method": "APP"})
    assert again.status_code == 409


def test_ativar_sem_comecar_e_409_e_codigo_precisa_de_6_numeros(conta):
    client, _, _, h = conta
    assert client.post("/api/v1/me/2fa/enable", headers=h, json={"code": TOTP}).status_code == 409
    assert client.post("/api/v1/me/2fa/enable", headers=h, json={"code": "12ab"}).status_code == 422


def test_login_com_2fa_pede_o_codigo_e_entrega_a_sessao(conta):
    client, _, _, h = conta
    ativar(client, h)
    r = _entrar(client)
    assert r.status_code == 200 and r.json()["status"] == "TWO_FACTOR_REQUIRED"
    assert "accessToken" not in r.json() and r.json()["method"] == "APP"
    challenge = r.json()["challengeId"]
    errado = client.post(f"{AUTH}/login/2fa", json={"challengeId": challenge, "code": "111111"})
    assert errado.status_code == 422 and errado.json()["code"] == "CODE_INVALID"
    ok = client.post(f"{AUTH}/login/2fa", json={"challengeId": challenge, "code": TOTP})
    assert ok.status_code == 200 and ok.json()["status"] == "AUTHENTICATED" and ok.json()["accessToken"]
    reuso = client.post(f"{AUTH}/login/2fa", json={"challengeId": challenge, "code": TOTP})
    assert reuso.status_code == 401 and reuso.json()["code"] == "TWO_FACTOR_CHALLENGE_EXPIRED"


def test_codigo_de_recuperacao_vale_uma_vez(conta):
    client, _, _, h = conta
    codes = ativar(client, h)
    for esperado in (200, 422):
        challenge = _entrar(client).json()["challengeId"]
        r = client.post(f"{AUTH}/login/2fa", json={"challengeId": challenge, "code": codes[0].lower()})
        assert r.status_code == esperado, r.text
    challenge = _entrar(client).json()["challengeId"]
    outro = client.post(f"{AUTH}/login/2fa", json={"challengeId": challenge, "code": codes[1]})
    assert outro.status_code == 200


def test_cinco_erros_derrubam_o_desafio(conta):
    client, _, _, h = conta
    ativar(client, h)
    challenge = _entrar(client).json()["challengeId"]
    for _ in range(4):
        assert client.post(f"{AUTH}/login/2fa", json={"challengeId": challenge, "code": "111111"}).status_code == 422
    quinto = client.post(f"{AUTH}/login/2fa", json={"challengeId": challenge, "code": "111111"})
    assert quinto.status_code == 401
    certo = client.post(f"{AUTH}/login/2fa", json={"challengeId": challenge, "code": TOTP})
    assert certo.status_code == 401


def test_desafio_expira_em_5_minutos(conta):
    client, _, _, h = conta
    ativar(client, h)
    challenge = _entrar(client).json()["challengeId"]
    client.app.state.auth.clock = lambda: datetime(2099, 1, 1, tzinfo=UTC)
    r = client.post(f"{AUTH}/login/2fa", json={"challengeId": challenge, "code": TOTP})
    assert r.status_code == 401 and r.json()["code"] == "TWO_FACTOR_CHALLENGE_EXPIRED"


def test_desativar_pede_senha_e_codigo_e_apaga_os_codigos(conta):
    client, provider, user, h = conta
    ativar(client, h)
    url = "/api/v1/me/2fa/disable"
    assert client.post(url, headers=h, json={"password": "errada", "code": TOTP}).json()["code"] == "CURRENT_PASSWORD_INVALID"
    assert client.post(url, headers=h, json={"password": SENHA, "code": "000000"}).json()["code"] == "CODE_INVALID"
    assert client.post(url, headers=h, json={"password": SENHA, "code": TOTP}).status_code == 204
    assert provider.factors[user] == []
    assert client.app.state.auth.security.codes.get(user) is None
    assert _entrar(client).json()["status"] == "AUTHENTICATED"
    assert client.post(url, headers=h, json={"password": SENHA, "code": TOTP}).status_code == 409


def test_novos_codigos_invalidam_os_antigos_e_exigem_2fa(conta):
    client, _, _, h = conta
    url = "/api/v1/me/2fa/recovery-codes"
    r = client.post(url, headers=h)
    assert r.status_code == 409 and r.json()["code"] == "TWO_FACTOR_DISABLED"
    antigos = ativar(client, h)
    novos = client.post(url, headers=h).json()["codes"]
    assert len(novos) == 8 and not set(novos) & set(antigos)
    challenge = _entrar(client).json()["challengeId"]
    r = client.post(f"{AUTH}/login/2fa", json={"challengeId": challenge, "code": antigos[0]})
    assert r.status_code == 422


def test_trocar_a_senha(conta):
    client, provider, _, h = conta
    url = "/api/v1/me/password"
    erro = client.put(url, headers=h, json={"currentPassword": "errada", "newPassword": NOVA})
    assert erro.status_code == 422 and erro.json()["code"] == "CURRENT_PASSWORD_INVALID"
    fraca = client.put(url, headers=h, json={"currentPassword": SENHA, "newPassword": "fraca"})
    assert fraca.status_code == 422 and fraca.json()["code"] == "VALIDATION_ERROR"
    igual = client.put(url, headers=h, json={"currentPassword": SENHA, "newPassword": SENHA})
    assert igual.status_code == 422 and igual.json()["code"] == "PASSWORD_REUSED"
    assert client.get("/api/v1/me/security", headers=h).json()["passwordChangedAt"] is None
    ok = client.put(url, headers=h, json={"currentPassword": SENHA, "newPassword": NOVA})
    assert ok.status_code == 204
    assert "others" in provider.logouts  # STY008
    assert provider.users["pessoa@exemplo.com"]["password"] == NOVA
    assert client.get("/api/v1/me/security", headers=h).json()["passwordChangedAt"]


def test_listar_e_encerrar_sessoes(conta):
    client, provider, user, h = conta
    agora = datetime(2026, 12, 1, 10, tzinfo=UTC)
    client.app.state.auth.security.session_list[user] = [
        AuthSessionInfo("sess-atual", "Mozilla/5.0 (Windows NT 10.0) Chrome/120", agora, agora),
        AuthSessionInfo("sess-celular", "Dalvik/2.1 (Linux; Android 14)", agora, agora),
    ]
    body = client.get("/api/v1/me/security", headers=h).json()
    por_id = {s["id"]: s for s in body["sessions"]}
    assert por_id["sess-atual"]["current"] is True and por_id["sess-atual"]["kind"] == "desktop"
    assert por_id["sess-atual"]["device"] == "Chrome no Windows"
    assert por_id["sess-celular"] == {
        "id": "sess-celular", "device": "Android", "kind": "mobile", "location": "",
        "lastActiveAt": "2026-12-01T10:00:00Z", "current": False,
    }
    assert client.delete("/api/v1/me/sessions/sess-atual", headers=h).json()["code"] == "CURRENT_SESSION"
    assert client.delete("/api/v1/me/sessions/nao-existe", headers=h).status_code == 404
    assert client.delete("/api/v1/me/sessions/sess-celular", headers=h).status_code == 204
    assert [s["id"] for s in client.get("/api/v1/me/security", headers=h).json()["sessions"]] == ["sess-atual"]
    assert client.delete("/api/v1/me/sessions", headers=h).status_code == 204
    assert "global" in provider.logouts


def test_rotas_pedem_login(conta):
    client, _, _, _ = conta
    for method, path in (("get", "/me/security"), ("put", "/me/password"), ("delete", "/me/sessions"),
                         ("post", "/me/2fa/setup"), ("post", "/me/2fa/enable"),
                         ("post", "/me/2fa/disable"), ("post", "/me/2fa/recovery-codes")):
        assert getattr(client, method)(f"/api/v1{path}").status_code == 401, path
    _ = CAPTCHA


def test_reativar_conta_com_2fa_exige_o_codigo_antes(conta):
    from app.repositories.accounts import AccountProfile

    client, _, user, h = conta
    ativar(client, h)
    accounts = client.app.state.auth.accounts
    accounts.profiles[user] = AccountProfile(
        "Pessoa T.", None, "PENDING_DELETION", datetime(2099, 1, 1, tzinfo=UTC)
    )
    r = client.post(f"{AUTH}/reactivate", json={"identifier": "pessoa@exemplo.com", "password": SENHA})
    assert r.status_code == 200 and r.json()["status"] == "TWO_FACTOR_REQUIRED", r.text
    assert accounts.profiles[user].status == "PENDING_DELETION"  # ainda não reativou
    ok = client.post(f"{AUTH}/login/2fa", json={"challengeId": r.json()["challengeId"], "code": TOTP})
    assert ok.status_code == 200 and accounts.profiles[user].status == "ACTIVE"

"""Regras de cadastro, login e recuperação (STY001, STY002, STY005; ADR-21).

O Supabase Auth guarda senha e sessões; aqui ficam as regras do Steely: captcha, bloqueio após
cinco falhas, CPF, idade mínima, situação da conta e mensagens que não revelam o que falhou.
"""

import hashlib
import hmac
import logging
import re
import secrets
from dataclasses import dataclass
from datetime import date, datetime, timedelta

from app.core.config import Settings
from app.core.errors import ProblemError
from app.repositories.accounts import AccountProfile, AccountRepository, DuplicateAccount
from app.repositories.security import InMemorySecurityStore, SecurityStore, hash_code
from app.security.turnstile import CaptchaGate
from app.services.base import Clock
from app.services.supabase_auth import AuthProviderError, AuthSession, SupabaseAuth

logger = logging.getLogger(__name__)

PASSWORD_MIN = 10  # STY001-RN03; mesmos critérios de packages/schemas
MIN_AGE = 18
MAX_FAILURES = 5  # ADR-21
LOCK_SECONDS = 15 * 60
MAX_CODE_ERRORS = 3  # STY001-RN06
RESEND_SECONDS = 60
EMAIL_PATTERN = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")


@dataclass(frozen=True)
class SignupData:
    full_name: str
    email: str
    cpf: str
    birth_date: date
    password: str
    accept_terms: bool


@dataclass(frozen=True)
class CodeSent:
    email: str
    expires_at: object
    resend_available_at: object
    email_confirmed: bool


@dataclass(frozen=True)
class SignedIn:
    session: AuthSession
    profile: AccountProfile


@dataclass(frozen=True)
class TwoFactorRequired:
    """Senha certa, mas a conta tem 2FA: falta o código (`POST /auth/login/2fa`)."""

    challenge_id: str
    method: str = "APP"


@dataclass
class _Challenge:
    signed: SignedIn
    factor_id: str
    expires_at: datetime
    reactivate: bool
    correlation_id: str
    failures: int = 0


CHALLENGE_MINUTES = 5
MAX_2FA_FAILURES = 5
_RECOVERY_SHAPE = re.compile(r"^[A-Za-z0-9]{5}-[A-Za-z0-9]{5}$")


def only_digits(value: str) -> str:
    return re.sub(r"\D", "", value)


def valid_cpf(value: str) -> bool:
    cpf = only_digits(value)
    if len(cpf) != 11 or cpf == cpf[0] * 11:
        return False
    for size in (9, 10):
        total = sum(int(n) * (size + 1 - i) for i, n in enumerate(cpf[:size]))
        if (total * 10) % 11 % 10 != int(cpf[size]):
            return False
    return True


def password_problems(password: str) -> list[str]:
    checks = [
        (len(password) >= PASSWORD_MIN, f"{PASSWORD_MIN}+ caracteres"),
        (re.search(r"[A-ZÀ-Ý]", password), "letra maiúscula"),
        (re.search(r"\d", password), "número"),
        (re.search(r"[^A-Za-zÀ-ÿ0-9\s]", password), "caractere especial"),
    ]
    return [label for ok, label in checks if not ok]


def _invalid(errors: dict[str, str]) -> ProblemError:
    return ProblemError(
        422,
        "VALIDATION_ERROR",
        "Confira os campos informados.",
        errors=[{"field": field, "message": message} for field, message in errors.items()],
    )


def _bad_credentials() -> ProblemError:
    # Mensagem genérica: não diz se o erro foi no e-mail, no CPF ou na senha (STY002-RN02).
    return ProblemError(401, "INVALID_CREDENTIALS", "E-mail, CPF ou senha incorretos.")


def _in_use() -> ProblemError:
    return ProblemError(409, "EMAIL_OR_CPF_IN_USE", "Já existe uma conta com este e-mail ou CPF.")


def _locked(seconds: int) -> ProblemError:
    return ProblemError(
        429,
        "LOGIN_LOCKED",
        "Acesso bloqueado temporariamente por excesso de tentativas.",
        headers={"Retry-After": str(seconds)},
    )


def _provider_problem(error: AuthProviderError) -> ProblemError:
    """Falhas do Supabase Auth que não são culpa do que a pessoa digitou."""
    if error.status == 429:
        return ProblemError(
            429,
            "RATE_LIMITED",
            "Muitos pedidos em pouco tempo. Aguarde alguns minutos.",
            headers={"Retry-After": "60"},
        )
    if error.code in ("email_address_not_authorized", "email_address_invalid"):
        return ProblemError(
            503,
            "AUTH_UNAVAILABLE",
            "O servidor não consegue enviar e-mail para este endereço.",
        )
    logger.warning("Falha no Supabase Auth: HTTP %s %s", error.status, error.code)
    return ProblemError(503, "AUTH_UNAVAILABLE", "O serviço de contas não respondeu. Tente de novo.")


class AuthService:
    def __init__(
        self,
        settings: Settings,
        provider: SupabaseAuth,
        accounts: AccountRepository,
        gate: CaptchaGate,
        clock: Clock,
        security: SecurityStore | None = None,
    ) -> None:
        self.settings = settings
        self.provider = provider
        self.accounts = accounts
        self.gate = gate
        self.clock = clock
        self.security: SecurityStore = security or InMemorySecurityStore()
        self._challenges: dict[str, _Challenge] = {}

    @property
    def skips_email(self) -> bool:
        """Conta já confirmada, sem e-mail: só quando pedido e só no modo local."""
        return (
            self.settings.environment == "local"
            and self.settings.auth_skip_email_confirmation
            and self.provider.can_administer
        )

    def cpf_hash(self, cpf: str) -> str:
        # HMAC com segredo: o CPF tem poucas combinações e um hash puro seria revertido.
        pepper = self.settings.cpf_hash_pepper
        if not pepper:
            raise ProblemError(
                503, "AUTH_NOT_CONFIGURED", "Defina CPF_HASH_PEPPER no backend/.env."
            )
        return hmac.new(pepper.encode(), only_digits(cpf).encode(), hashlib.sha256).hexdigest()

    def origin_hash(self, ip: str) -> str:
        return hmac.new(
            self.settings.cpf_hash_pepper.encode() or b"origin", ip.encode(), hashlib.sha256
        ).hexdigest()

    def _code_sent(self, email: str, *, confirmed: bool = False) -> CodeSent:
        now = self.clock()
        return CodeSent(
            email,
            now + timedelta(minutes=self.settings.auth_code_ttl_minutes),
            now + timedelta(seconds=RESEND_SECONDS),
            confirmed,
        )

    async def _signed_in(self, session: AuthSession) -> SignedIn:
        profile = await self.accounts.profile(session.user_id)
        if profile is None or profile.status == "DELETED":
            await self._drop(session)
            raise _bad_credentials()
        if profile.status == "SUSPENDED":
            await self._drop(session)
            raise ProblemError(403, "ACCOUNT_SUSPENDED", "Sua conta está suspensa.")
        if profile.status == "PENDING_DELETION":
            await self._drop(session)
            extensions = (
                {"effectiveAt": profile.effective_at.isoformat()} if profile.effective_at else None
            )
            raise ProblemError(
                403, "ACCOUNT_IN_GRACE_PERIOD", "Sua conta está em processo de exclusão.",
                extensions=extensions,
            )
        return SignedIn(session, profile)

    async def _drop(self, session: AuthSession) -> None:
        try:
            await self.provider.logout(session.access_token)
        except AuthProviderError as exc:
            logger.warning("Sessão recusada não foi encerrada: %s", exc.code)

    async def signup(self, data: SignupData, captcha: str | None, ip: str) -> CodeSent:
        await self.gate.require(captcha, ip)
        name = " ".join(data.full_name.split())
        email = data.email.strip().lower()
        errors: dict[str, str] = {}
        if len(name.split()) < 2 or len(name) > 120:
            errors["fullName"] = "Informe nome e sobrenome, com até 120 caracteres."
        if not EMAIL_PATTERN.match(email) or len(email) > 254:
            errors["email"] = "Informe um e-mail válido."
        if not valid_cpf(data.cpf):
            errors["cpf"] = "Informe um CPF válido."
        today = self.clock().date()
        born = data.birth_date
        age = today.year - born.year - ((today.month, today.day) < (born.month, born.day))
        if age < MIN_AGE:
            errors["birthDate"] = f"É preciso ter {MIN_AGE} anos ou mais."
        missing = password_problems(data.password)
        if missing or len(data.password) > 128:
            errors["password"] = f"A senha precisa de: {', '.join(missing) or 'até 128 caracteres'}."
        if not data.accept_terms:
            errors["acceptTerms"] = "Aceite os Termos de Uso e a Política de Privacidade."
        if errors:
            raise _invalid(errors)

        cpf_hash = self.cpf_hash(data.cpf)
        if await self.accounts.taken(email, cpf_hash):
            raise _in_use()
        create = self.provider.create_confirmed_user if self.skips_email else self.provider.sign_up
        try:
            user_id = await create(email, data.password, name)
        except AuthProviderError as exc:
            if exc.code in ("user_already_exists", "email_exists"):
                raise _in_use() from exc
            if exc.code == "weak_password":
                raise _invalid({"password": "Escolha uma senha mais forte."}) from exc
            raise _provider_problem(exc) from exc

        parts = name.split()
        try:
            await self.accounts.complete_signup(user_id, cpf_hash, f"{parts[0]} {parts[-1][0]}.")
        except DuplicateAccount as exc:
            # Outro cadastro usou o CPF entre a conferência e a gravação: desfaz a conta.
            if self.provider.can_administer:
                await self.provider.delete_user(user_id)
            raise _in_use() from exc
        return self._code_sent(email, confirmed=self.skips_email)

    async def verify_email(self, email: str, code: str) -> SignedIn:
        email = email.strip().lower()
        key = f"verify:{email}"
        if await self.gate.attempts.failures(key) >= MAX_CODE_ERRORS:
            raise ProblemError(
                400, "CODE_EXPIRED", "Você errou o código 3 vezes. Peça um novo código."
            )
        try:
            session = await self.provider.verify_signup(email, code.strip())
        except AuthProviderError as exc:
            if exc.status >= 500 or exc.status == 429:
                raise _provider_problem(exc) from exc
            total = await self.gate.attempts.register_failure(key)
            if total >= MAX_CODE_ERRORS:
                raise ProblemError(
                    400, "CODE_EXPIRED", "Você errou o código 3 vezes. Peça um novo código."
                ) from exc
            raise ProblemError(
                400,
                "CODE_INVALID",
                f"Código incorreto ou vencido. Restam {MAX_CODE_ERRORS - total} tentativa(s).",
            ) from exc
        await self.gate.attempts.reset(key)
        return await self._signed_in(session)

    async def resend_code(self, email: str) -> CodeSent:
        email = email.strip().lower()
        try:
            await self.provider.resend_signup(email)
        except AuthProviderError as exc:
            if exc.status >= 500 or exc.status == 429:
                raise _provider_problem(exc) from exc
        await self.gate.attempts.reset(f"verify:{email}")
        return self._code_sent(email)

    async def _totp_factor(self, session: AuthSession) -> str | None:
        """Id do fator TOTP verificado, se a conta tem 2FA. Sem conseguir saber, recusa: pular o
        segundo fator por causa de uma falha seria abrir a porta."""
        try:
            factors = await self.provider.mfa_factors(session.access_token)
        except AuthProviderError as exc:
            await self._drop(session)
            raise _provider_problem(exc) from exc
        return next((f.id for f in factors if f.status == "verified"), None)

    def _challenge(
        self, signed: SignedIn, factor_id: str, *, reactivate: bool, correlation_id: str
    ) -> TwoFactorRequired:
        now = self.clock()
        self._challenges = {k: c for k, c in self._challenges.items() if c.expires_at > now}
        challenge_id = secrets.token_urlsafe(24)
        self._challenges[challenge_id] = _Challenge(
            signed, factor_id, now + timedelta(minutes=CHALLENGE_MINUTES), reactivate,
            correlation_id,
        )
        return TwoFactorRequired(challenge_id)

    async def login(
        self, identifier: str, password: str, captcha: str | None, ip: str, correlation_id: str
    ) -> SignedIn | TwoFactorRequired:
        session, key = await self._authenticate(identifier, password, captcha, ip)
        await self.gate.attempts.reset(key)
        signed = await self._signed_in(session)
        factor = await self._totp_factor(session)
        if factor:
            return self._challenge(signed, factor, reactivate=False, correlation_id=correlation_id)
        await self.accounts.log_access(session.user_id, correlation_id)
        return signed

    async def complete_two_factor(self, challenge_id: str, code: str) -> SignedIn:
        """Segundo passo do login: código do app (6 números) ou de recuperação (XXXXX-XXXXX)."""
        challenge = self._challenges.get(challenge_id)
        if challenge is None or challenge.expires_at <= self.clock():
            self._challenges.pop(challenge_id, None)
            raise ProblemError(
                401, "TWO_FACTOR_CHALLENGE_EXPIRED", "O tempo para digitar o código acabou. Entre de novo."
            )
        session = challenge.signed.session
        code = code.strip()
        final = None
        if _RECOVERY_SHAPE.match(code):
            if await self.security.use_recovery_code(
                session.user_id, hash_code(code, self.settings.cpf_hash_pepper)
            ):
                final = session
        elif re.fullmatch(r"\d{6}", code):
            try:
                final = await self.provider.mfa_verify(session.access_token, challenge.factor_id, code)
            except AuthProviderError as exc:
                if exc.status >= 500 or exc.status == 429:
                    raise _provider_problem(exc) from exc
        if final is None:
            challenge.failures += 1
            if challenge.failures >= MAX_2FA_FAILURES:
                self._challenges.pop(challenge_id, None)
                await self._drop(session)
                raise ProblemError(
                    401, "TWO_FACTOR_CHALLENGE_EXPIRED",
                    "Muitas tentativas com código errado. Entre de novo.",
                )
            raise ProblemError(422, "CODE_INVALID", "Código incorreto ou já usado.")
        self._challenges.pop(challenge_id, None)
        if challenge.reactivate and not await self.accounts.reactivate(session.user_id):
            await self._drop(final)
            raise _bad_credentials()
        if challenge.reactivate:
            await self.accounts.log_access(
                session.user_id, challenge.correlation_id, "ACCOUNT_REACTIVATED"
            )
        await self.accounts.log_access(session.user_id, challenge.correlation_id)
        return SignedIn(final, challenge.signed.profile)

    async def reactivate(
        self, identifier: str, password: str, captcha: str | None, ip: str, correlation_id: str
    ) -> SignedIn | TwoFactorRequired:
        """Quem pediu a exclusão volta a usar a conta dentro da carência (STY010-RN04, ADR-07).

        A senha é conferida como no login. Conta ativa só entra; suspensa ou apagada é recusada
        como no login; fora da carência a conta já não existe mais.
        """
        session, key = await self._authenticate(identifier, password, captcha, ip)
        profile = await self.accounts.profile(session.user_id)
        if profile is not None and profile.status == "PENDING_DELETION":
            # Com 2FA, só a senha não basta para cancelar a exclusão: o código vem antes.
            factor = await self._totp_factor(session)
            if factor:
                await self.gate.attempts.reset(key)
                signed = SignedIn(session, profile)
                return self._challenge(
                    signed, factor, reactivate=True, correlation_id=correlation_id
                )
            if not await self.accounts.reactivate(session.user_id):
                await self._drop(session)
                raise _bad_credentials()
            await self.accounts.log_access(session.user_id, correlation_id, "ACCOUNT_REACTIVATED")
        await self.gate.attempts.reset(key)
        signed = await self._signed_in(session)
        factor = await self._totp_factor(session)
        if factor:
            return self._challenge(signed, factor, reactivate=False, correlation_id=correlation_id)
        await self.accounts.log_access(session.user_id, correlation_id)
        return signed

    async def _authenticate(
        self, identifier: str, password: str, captcha: str | None, ip: str
    ) -> tuple[AuthSession, str]:
        """Confere e-mail ou CPF e senha, com bloqueio e captcha. Devolve a sessão e a chave
        do contador de falhas."""
        typed = identifier.strip().lower()
        if "@" in typed:
            email, key = typed, typed
        else:
            cpf_hash = self.cpf_hash(typed)
            email = await self.accounts.email_for_cpf(cpf_hash)
            key = email.lower() if email else f"cpf:{cpf_hash}"

        blocked = await self.gate.attempts.blocked_seconds(key)
        if blocked:
            raise _locked(blocked)
        await self.gate.check(key, captcha, ip)

        try:
            if email is None:
                raise AuthProviderError(400, "invalid_credentials")
            session = await self.provider.password_login(email, password)
        except AuthProviderError as exc:
            if exc.code == "email_not_confirmed":
                # O Supabase só responde isto quando a senha está certa.
                raise ProblemError(
                    403,
                    "ACCOUNT_NOT_VERIFIED",
                    "Sua conta ainda não foi verificada.",
                    extensions={"email": email},
                ) from exc
            if exc.status >= 500 or exc.status == 429:
                raise _provider_problem(exc) from exc
            total = await self.gate.attempts.register_failure(key, self.origin_hash(ip))
            if total >= MAX_FAILURES:
                await self.gate.attempts.block(key, LOCK_SECONDS)
                raise _locked(LOCK_SECONDS) from exc
            raise _bad_credentials() from exc
        return session, key

    async def refresh(self, refresh_token: str) -> SignedIn:
        try:
            session = await self.provider.refresh(refresh_token)
        except AuthProviderError as exc:
            if exc.status >= 500 or exc.status == 429:
                raise _provider_problem(exc) from exc
            raise ProblemError(401, "UNAUTHENTICATED", "Sua sessão expirou. Entre de novo.") from exc
        return await self._signed_in(session)

    async def logout(self, access_token: str | None, refresh_token: str | None) -> None:
        """Encerra a sessão no Supabase. Sessão já vencida não é erro (STY009)."""
        try:
            if not access_token and refresh_token:
                access_token = (await self.provider.refresh(refresh_token)).access_token
            if access_token:
                await self.provider.logout(access_token)
        except AuthProviderError as exc:
            logger.info("Logout sem sessão válida no Supabase: %s", exc.code)

    async def recover(self, email: str, captcha: str | None, ip: str) -> None:
        await self.gate.require(captcha, ip)
        redirect = f"{self.settings.web_url.rstrip('/')}/redefinir-senha"
        try:
            await self.provider.recover(email.strip().lower(), redirect)
        except AuthProviderError as exc:
            # Resposta sempre neutra: não revela se a conta existe (STY005-RN01).
            logger.warning("Recuperação não enviada: HTTP %s %s", exc.status, exc.code)

    async def reset_password(self, token: str, password: str) -> None:
        missing = password_problems(password)
        if missing or len(password) > 128:
            raise _invalid(
                {"password": f"A senha precisa de: {', '.join(missing) or 'até 128 caracteres'}."}
            )
        try:
            session = await self.provider.verify_recovery(token)
        except AuthProviderError as exc:
            if exc.status >= 500 or exc.status == 429:
                raise _provider_problem(exc) from exc
            raise ProblemError(400, "LINK_INVALID", "Este link expirou ou já foi usado.") from exc
        try:
            await self.provider.update_password(session.access_token, password)
        except AuthProviderError as exc:
            await self._drop(session)
            if exc.code == "same_password":
                # O link já foi consumido: a pessoa precisa pedir outro.
                raise ProblemError(
                    422,
                    "PASSWORD_REUSED",
                    "Essa é a senha atual. Peça um novo link e escolha outra.",
                ) from exc
            raise _provider_problem(exc) from exc
        try:
            await self.provider.logout(session.access_token, "global")  # STY005-RN05
        except AuthProviderError as exc:
            logger.warning("Não foi possível encerrar as outras sessões: %s", exc.code)

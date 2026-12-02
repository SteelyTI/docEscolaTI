"""Segurança da conta: 2FA por aplicativo (TOTP), troca de senha e sessões (STY007 a STY009).

O segundo fator é o TOTP do Supabase Auth: o segredo e a conferência do código ficam lá. Aqui
ficam as regras do Steely: os 8 códigos de recuperação (só o hash, cada um vale uma vez), a
conferência da senha atual e o aviso de que a troca de senha encerra as outras sessões.
"""

import logging
import uuid
from dataclasses import dataclass
from datetime import datetime

from app.core.errors import ProblemError
from app.repositories.security import (
    SecurityStore,
    hash_code,
    new_recovery_codes,
)
from app.security.jwt import CurrentUser
from app.services.auth import AuthService, _invalid, _provider_problem, password_problems
from app.services.supabase_auth import AuthProviderError, MfaEnrollment

logger = logging.getLogger(__name__)


@dataclass(frozen=True)
class SessionView:
    id: str
    device: str
    kind: str  # `mobile` ou `desktop`
    last_active_at: datetime
    current: bool


def describe_device(user_agent: str) -> tuple[str, str]:
    """Nome curto e tipo a partir do User-Agent. Sem IP nem localização (LGPD)."""
    agent = user_agent.lower()
    if "android" in agent:
        return "Android", "mobile"
    if "iphone" in agent or "ipad" in agent or "ios" in agent:
        return "iPhone ou iPad", "mobile"
    if "okhttp" in agent or "expo" in agent or "reactnative" in agent:
        return "Aplicativo Steely", "mobile"
    browser = next(
        (n for k, n in (("edg", "Edge"), ("chrome", "Chrome"), ("firefox", "Firefox"),
                        ("safari", "Safari")) if k in agent), "Navegador",
    )
    system = next(
        (n for k, n in (("windows", "Windows"), ("mac os", "macOS"), ("linux", "Linux"))
         if k in agent), "",
    )
    return f"{browser} no {system}" if system else browser, "desktop"


def _code_invalid() -> ProblemError:
    return ProblemError(422, "CODE_INVALID", "Código incorreto ou vencido.")


class SecurityService:
    def __init__(self, auth: AuthService) -> None:
        self.auth = auth
        self.provider = auth.provider
        self.store: SecurityStore = auth.security
        self.pepper = auth.settings.cpf_hash_pepper

    def _unavailable(self, exc: AuthProviderError) -> ProblemError:
        return _provider_problem(exc)

    # ---------- visão geral ----------

    async def overview(self, user: CurrentUser) -> dict:
        try:
            factors = await self.provider.mfa_factors(user.token)
        except AuthProviderError as exc:
            raise self._unavailable(exc) from exc
        enabled = any(f.status == "verified" for f in factors)
        return {
            "two_factor_enabled": enabled,
            "password_changed_at": await self.store.password_changed_at(user.id),
            "sessions": await self.sessions(user),
        }

    async def sessions(self, user: CurrentUser) -> list[SessionView]:
        found = await self.store.sessions(user.id)
        views = []
        for s in found:
            device, kind = describe_device(s.user_agent)
            views.append(SessionView(s.id, device, kind, s.last_active_at, s.id == user.session_id))
        return views

    async def end_session(self, user: CurrentUser, session_id: str) -> None:
        if session_id == user.session_id:
            raise ProblemError(
                400, "CURRENT_SESSION", "Esta é a sessão que você está usando. Use Sair."
            )
        if not await self.store.delete_session(user.id, session_id):
            raise ProblemError(404, "NOT_FOUND", "Sessão não encontrada.")

    async def end_all_sessions(self, user: CurrentUser) -> None:
        try:
            await self.provider.logout(user.token, "global")
        except AuthProviderError as exc:
            raise self._unavailable(exc) from exc

    # ---------- senha ----------

    async def change_password(self, user: CurrentUser, current: str, new: str) -> None:
        if not user.email:
            raise ProblemError(422, "CURRENT_PASSWORD_INVALID", "Senha atual incorreta.")
        missing = password_problems(new)
        if missing or len(new) > 128:
            raise _invalid({"newPassword": f"A senha precisa de: {', '.join(missing) or 'até 128 caracteres'}."})
        # Confere a senha atual entrando de novo. A sessão de teste é encerrada em seguida.
        try:
            probe = await self.provider.password_login(user.email, current)
        except AuthProviderError as exc:
            if exc.status >= 500 or exc.status == 429:
                raise self._unavailable(exc) from exc
            raise ProblemError(
                422, "CURRENT_PASSWORD_INVALID", "Senha atual incorreta."
            ) from exc
        try:
            await self.provider.logout(probe.access_token)
        except AuthProviderError:
            logger.info("A sessão de conferência da senha não foi encerrada.")
        try:
            await self.provider.update_password(user.token, new)
        except AuthProviderError as exc:
            if exc.code == "same_password":
                raise ProblemError(
                    422, "PASSWORD_REUSED", "A nova senha precisa ser diferente da atual."
                ) from exc
            if exc.code == "weak_password":
                raise _invalid({"newPassword": "Escolha uma senha mais forte."}) from exc
            raise self._unavailable(exc) from exc
        await self.store.mark_password_changed(user.id, self.auth.clock())
        try:
            await self.provider.logout(user.token, "others")  # STY008: encerra as outras
        except AuthProviderError as exc:
            logger.warning("Não foi possível encerrar as outras sessões: %s", exc.code)

    # ---------- 2FA ----------

    async def setup(self, user: CurrentUser) -> MfaEnrollment:
        try:
            factors = await self.provider.mfa_factors(user.token)
            if any(f.status == "verified" for f in factors):
                raise ProblemError(409, "TWO_FACTOR_ALREADY_ENABLED", "O 2FA já está ativo.")
            for stale in factors:  # um cadastro antigo não concluído atrapalharia o novo
                await self.provider.mfa_unenroll(user.token, stale.id)
            return await self.provider.mfa_enroll(
                user.token, f"steely-{uuid.uuid4().hex[:8]}"
            )
        except AuthProviderError as exc:
            raise self._unavailable(exc) from exc

    async def enable(self, user: CurrentUser, code: str) -> list[str]:
        try:
            factors = await self.provider.mfa_factors(user.token)
            pending = next((f for f in factors if f.status == "unverified"), None)
            if any(f.status == "verified" for f in factors):
                raise ProblemError(409, "TWO_FACTOR_ALREADY_ENABLED", "O 2FA já está ativo.")
            if pending is None:
                raise ProblemError(
                    409, "TWO_FACTOR_NOT_STARTED", "Comece pelo QR Code ou pela chave."
                )
            await self.provider.mfa_verify(user.token, pending.id, code.strip())
        except AuthProviderError as exc:
            if exc.status >= 500 or exc.status == 429:
                raise self._unavailable(exc) from exc
            raise _code_invalid() from exc
        return await self._new_codes(user.id)

    async def disable(self, user: CurrentUser, password: str, code: str) -> None:
        if not user.email:
            raise ProblemError(422, "CURRENT_PASSWORD_INVALID", "Senha atual incorreta.")
        try:
            probe = await self.provider.password_login(user.email, password)
        except AuthProviderError as exc:
            if exc.status >= 500 or exc.status == 429:
                raise self._unavailable(exc) from exc
            raise ProblemError(
                422, "CURRENT_PASSWORD_INVALID", "Senha atual incorreta."
            ) from exc
        try:
            await self.provider.logout(probe.access_token)
        except AuthProviderError:
            logger.info("A sessão de conferência da senha não foi encerrada.")
        try:
            factors = await self.provider.mfa_factors(user.token)
            active = next((f for f in factors if f.status == "verified"), None)
            if active is None:
                raise ProblemError(409, "TWO_FACTOR_DISABLED", "O 2FA não está ativo.")
            try:
                strong = await self.provider.mfa_verify(user.token, active.id, code.strip())
            except AuthProviderError as exc:
                if exc.status >= 500 or exc.status == 429:
                    raise
                raise _code_invalid() from exc
            await self.provider.mfa_unenroll(strong.access_token, active.id)
        except AuthProviderError as exc:
            raise self._unavailable(exc) from exc
        await self.store.clear_recovery_codes(user.id)

    async def recovery_codes(self, user: CurrentUser) -> list[str]:
        try:
            factors = await self.provider.mfa_factors(user.token)
        except AuthProviderError as exc:
            raise self._unavailable(exc) from exc
        if not any(f.status == "verified" for f in factors):
            raise ProblemError(409, "TWO_FACTOR_DISABLED", "Ative o 2FA para gerar códigos.")
        return await self._new_codes(user.id)

    async def _new_codes(self, user_id: str) -> list[str]:
        codes = new_recovery_codes()
        await self.store.replace_recovery_codes(
            user_id, [hash_code(c, self.pepper) for c in codes]
        )
        return codes


__all__ = ["SecurityService", "SessionView", "describe_device"]

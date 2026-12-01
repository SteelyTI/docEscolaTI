"""Detector síncrono de dados pessoais e contatos externos (ADR-02, RB-15, STY021-RN02).

Três etapas: (1) normalização contra ofuscação, (2) allowlist de termos de hardware e preços,
(3) expressões regulares de **alta confiança**. A faixa intermediária (fila de moderação,
STY052) vale para descrições de anúncios e não é tratada aqui.

O resultado traz só os **tipos** detectados: o trecho nunca é devolvido nem registrado em log.
"""

import logging
import re
import unicodedata
from enum import StrEnum

from app.core.errors import ProblemError

logger = logging.getLogger("steely.moderation")


class PiiType(StrEnum):
    EMAIL = "EMAIL"
    PHONE = "PHONE"
    DOCUMENT = "DOCUMENT"
    ZIP_CODE = "ZIP_CODE"
    LINK = "LINK"
    SOCIAL_HANDLE = "SOCIAL_HANDLE"
    PIX_KEY = "PIX_KEY"


LABELS = {
    PiiType.EMAIL: "E-mail",
    PiiType.PHONE: "Telefone",
    PiiType.DOCUMENT: "CPF ou CNPJ",
    PiiType.ZIP_CODE: "CEP",
    PiiType.LINK: "Link externo",
    PiiType.SOCIAL_HANDLE: "Rede social ou mensageiro",
    PiiType.PIX_KEY: "Chave PIX",
}

# ---------- 1. normalização ----------

_NUMBER_WORDS = {
    "zero": "0", "um": "1", "uma": "1", "dois": "2", "duas": "2", "tres": "3",
    "quatro": "4", "cinco": "5", "seis": "6", "meia": "6", "sete": "7",
    "oito": "8", "nove": "9",
}  # fmt: skip
_WORD = "|".join(_NUMBER_WORDS)
_SPELLED_RUN = re.compile(
    rf"(?<![a-z0-9])(?:\d+|{_WORD})(?:[\s.\-,()]{{1,3}}(?:\d+|{_WORD}))+(?![a-z0-9])"
)


def _spelled_to_digits(match: re.Match[str]) -> str:
    run = match.group(0)
    converted = re.sub(rf"\b({_WORD})\b", lambda m: _NUMBER_WORDS[m.group(1)], run)
    # Só troca quando o conjunto tem tamanho de telefone ("um ou dois" continua texto).
    return converted if sum(c.isdigit() for c in converted) >= 8 else run


def normalize(text: str) -> str:
    text = unicodedata.normalize("NFKD", text)
    # Remove acentos (Mn) e caracteres invisíveis como zero-width (Cf).
    text = "".join(c for c in text if unicodedata.category(c) not in ("Mn", "Cf")).lower()
    text = re.sub(r"\s*(?:\(\s*(?:arroba|at)\s*\)|\[\s*(?:arroba|at)\s*\]|\barroba\b)\s*", "@", text)
    # "loja ponto com" vira domínio; "no ponto com tomada" continua texto.
    spelled_dot = r"\s*\bponto\s+(com|net|org|br|io)\b"
    if "@" not in text:
        spelled_dot += r"(?=\s*(?:$|[!?,;/.]|ponto\b|br\b))"
    text = re.sub(spelled_dot, r".\1", text)
    if "@" in text:  # "ana @ gmail . com"
        # Só junta quando há um domínio conhecido, para "siga @perfil" continuar sendo perfil.
        text = re.sub(
            r"(?<=[a-z0-9])\s*@\s*(?=[a-z0-9-]+\s*\.\s*(?:com|net|org|br|io)\b)", "@", text
        )
        text = re.sub(r"(?<=[a-z0-9])\s*\.\s*(?=(?:com|net|org|br)\b)", ".", text)
    text = re.sub(r"(?<=\d)o(?=\d)", "0", text)
    return _SPELLED_RUN.sub(_spelled_to_digits, text)


# ---------- 2. allowlist de hardware, preços, datas ----------

# Cada padrão só casa com blocos curtos e que não continuam em outro número,
# para a allowlist não virar atalho de evasão.
_END = r"(?![\s.\-()]{0,3}\d)"
_ALLOWLIST = [
    re.compile(p)
    for p in (
        (
            rf"\b(?:rtx|gtx|rx|gt|arc|ryzen\s?[3579]|core\s?i[3579]|i[3579]|xeon|lga|socket|"
            rf"ddr[2-5]|pcie)[\s\-]?\d{{3,5}}[a-z]{{0,4}}{_END}"
        ),
        rf"(?<![\d])\d{{3,4}}\s?x\s?\d{{3,4}}{_END}",
        r"(?<!\d)(?<!\d[\s.\-])\d{1,5}\s?(?:mhz|ghz|hz|gb|tb|mb|mt/s|mbps|rpm|watts|w|mm|v)\b",
        rf"r\$\s?\d{{1,3}}(?:\.?\d{{3}}){{0,2}}(?:,\d{{2}})?{_END}",
        r"(?<!\d)\d{1,2}/\d{1,2}(?:/\d{2,4})?(?!\d)",
        r"(?<!\d)\d{1,2}:\d{2}(?!\d)",
    )
]


def _apply_allowlist(text: str) -> str:
    for pattern in _ALLOWLIST:
        text = pattern.sub(" # ", text)
    return text


# ---------- 3. padrões de alta confiança ----------

_EMAIL = re.compile(
    r"[a-z0-9_.+\-]+@(?:[a-z0-9\-]+\.)+[a-z]{2,}"
    r"|[a-z0-9_.+\-]+@(?:gmail|hotmail|outlook|yahoo|icloud|live|proton|uol|bol)\b"
)
_LINK = re.compile(
    r"https?://|\bwww\.|\b(?:wa\.me|t\.me|bit\.ly|tinyurl\.com|cutt\.ly|linktr\.ee)\b"
    r"|\b(?!steely\.app\b)[a-z0-9\-]{2,}\.(?:com\.br|com|net|org|gg)\b"
)
_HANDLE = re.compile(r"(?<![a-z0-9_.])@[a-z0-9_.]{3,}")
_MESSENGER = r"(?:whats ?app|whats|wpp|zap ?zap|zap|instagram|insta|telegram|facebook|discord)"
_MESSENGER_CONTACT = re.compile(
    rf"\b{_MESSENGER}(?![a-z])[^\n]{{0,25}}?(?:\d(?:[\s.\-()_*|]{{0,3}}\d){{3,}}|@[a-z0-9_.]{{3,}})"
    rf"|\b{_MESSENGER}\s*[:=]\s*[a-z0-9_.]{{3,}}"
)
_PIX_KEY = re.compile(r"\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b")
_CNPJ = re.compile(r"(?<!\d)\d{2}\.?\d{3}\.?\d{3}/\d{4}-?\d{2}(?!\d)")
_CPF = re.compile(r"(?<!\d)\d{3}\.\d{3}\.\d{3}-?\d{2}(?!\d)")
_CEP = re.compile(r"(?<![\d\-])\d{5}-\d{3}(?!\d)|\bcep\D{0,5}\d{8}(?!\d)")
_DIGIT_RUN = re.compile(r"(?<![a-z0-9])\+?\(?\d(?:[\s.\-()_*|]{0,3}\d)+(?![a-z0-9])")
_LOCAL_HYPHEN = re.compile(r"(?<![\d.\-])([2-9]\d{3,4})-(\d{4})(?![\d.\-])")


def _valid_cpf(digits: str) -> bool:
    if len(digits) != 11 or len(set(digits)) == 1:
        return False
    for size in (9, 10):
        total = sum(int(d) * (size + 1 - i) for i, d in enumerate(digits[:size]))
        if (total * 10 % 11) % 10 != int(digits[size]):
            return False
    return True


def _is_phone(digits: str) -> bool:
    if len(digits) in (12, 13) and digits.startswith("55"):
        digits = digits[2:]
    if len(digits) == 9:
        return digits.startswith("9")
    if len(digits) not in (10, 11) or "0" in digits[:2]:
        return False
    return digits[2] == "9" if len(digits) == 11 else digits[2] in "23456789"


def _looks_like_range(first: str, second: str) -> bool:
    """'2019-2021' ou '3000-3600' não são telefones."""
    years = all(len(p) == 4 and p[:2] in ("19", "20") for p in (first, second))
    return years or (first.endswith("00") and second.endswith("00"))


def detect(text: str) -> list[PiiType]:
    """Tipos de contato ou dado pessoal encontrados, em ordem estável. Lista vazia = limpo."""
    normalized = normalize(text)
    found: set[PiiType] = set()

    if _EMAIL.search(normalized):
        found.add(PiiType.EMAIL)
    without_email = _EMAIL.sub(" # ", normalized)
    if _LINK.search(without_email):
        found.add(PiiType.LINK)
    if _PIX_KEY.search(without_email):
        found.add(PiiType.PIX_KEY)

    numeric = _apply_allowlist(_PIX_KEY.sub(" # ", without_email))
    # Depois da allowlist: "whats não, faço R$ 1550" não é um contato.
    if _HANDLE.search(without_email) or _MESSENGER_CONTACT.search(numeric):
        found.add(PiiType.SOCIAL_HANDLE)
    for pattern, kind in ((_CNPJ, PiiType.DOCUMENT), (_CPF, PiiType.DOCUMENT),
                          (_CEP, PiiType.ZIP_CODE)):
        if pattern.search(numeric):
            found.add(kind)
            numeric = pattern.sub(" # ", numeric)
    for match in _DIGIT_RUN.finditer(numeric):
        digits = re.sub(r"\D", "", match.group(0))
        if _is_phone(digits):
            found.add(PiiType.PHONE)
        if _valid_cpf(digits):
            found.add(PiiType.DOCUMENT)
    for match in _LOCAL_HYPHEN.finditer(numeric):
        if not _looks_like_range(match.group(1), match.group(2)):
            found.add(PiiType.PHONE)

    return [kind for kind in PiiType if kind in found]


def ensure_clean(text: str | None, field: str, user_id: str) -> None:
    """Bloqueia o texto com 422 PII_OR_CONTACT_DETECTED antes de qualquer gravação."""
    if not text:
        return
    found = detect(text)
    if not found:
        return
    # Auditoria sem PII (ADR-02, ADR-05): só as regras acionadas.
    logger.info("pii_blocked rules=%s user=%s field=%s", ",".join(found), user_id, field)
    raise ProblemError(
        422,
        "PII_OR_CONTACT_DETECTED",
        "A mensagem não foi enviada: dados de contato e links externos só são liberados "
        "depois da reserva. Negocie e pague dentro do Steely.",
        errors=[
            {"field": field, "message": f"{LABELS[k]} não é permitido.", "code": k.value}
            for k in found
        ],
    )

"""Assinatura Ed25519 do QR Code de entrega (STY027, ADR-23, ADR-24).

O conteúdo do QR é um JWS compacto (`EdDSA`): o app do vendedor confere a assinatura
sem rede, usando a chave pública publicada em `GET /api/v1/qr/public-key`.
"""

import base64
import binascii
import hashlib
from typing import Any

import jwt
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey

QR_TYPE = "steely-delivery+jwt"


class QrSigner:
    def __init__(self, private_key: Ed25519PrivateKey) -> None:
        self._private = private_key
        self._public = private_key.public_key()
        raw = self._public.public_bytes(
            serialization.Encoding.Raw, serialization.PublicFormat.Raw
        )
        self.public_key_base64 = base64.b64encode(raw).decode()
        self.key_id = hashlib.sha256(raw).hexdigest()[:16]

    @classmethod
    def from_base64(cls, seed: str) -> "QrSigner":
        """`seed`: os 32 bytes da chave privada em base64 (variável QR_SIGNING_PRIVATE_KEY)."""
        try:
            return cls(Ed25519PrivateKey.from_private_bytes(base64.b64decode(seed, validate=True)))
        except (ValueError, binascii.Error) as exc:
            # A mensagem não repete o valor: é um segredo.
            raise ValueError(
                "QR_SIGNING_PRIVATE_KEY inválida: use 32 bytes em base64."
            ) from exc

    @classmethod
    def ephemeral(cls) -> "QrSigner":
        return cls(Ed25519PrivateKey.generate())

    def sign(self, claims: dict[str, Any]) -> str:
        return jwt.encode(
            claims, self._private, algorithm="EdDSA",
            headers={"kid": self.key_id, "typ": QR_TYPE},
        )

    def verify(self, token: str) -> dict[str, Any] | None:
        """Confere só a assinatura e o tipo; a vigência é regra do serviço (relógio do servidor)."""
        try:
            if jwt.get_unverified_header(token).get("typ") != QR_TYPE:
                return None
            return jwt.decode(
                token, self._public, algorithms=["EdDSA"],
                options={"verify_exp": False, "verify_nbf": False, "verify_iat": False,
                         "require": ["jti", "exp", "nbf"]},
            )
        except jwt.PyJWTError:
            return None

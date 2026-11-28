"""
Escrow Custody Pydantic Schemas
Conforms to: ADR-03, ADR-10
Financial values strictly stored and calculated in integer cents (BRL * 100)
"""

from datetime import datetime
from typing import Optional
from pydantic import BaseModel, Field


class EscrowHoldCreate(BaseModel):
    oferta_id: str = Field(..., description="UUID da oferta a ser adquirida")
    valor_centavos: int = Field(..., gt=0, description="Valor total da transação em centavos")
    metodo_pagamento: str = Field("PIX_SANDBOX", description="PIX_SANDBOX ou CARTAO_SANDBOX (ADR-03)")
    gateway_provider: str = Field("ASAAS_SANDBOX", description="Provedor de pagamento Sandbox (ASAAS_SANDBOX / MERCADOPAGO_SANDBOX)")
    moedas_desconto: int = Field(0, ge=0, description="Moedas ESG aplicadas como cupom parcial (modelo AliExpress - ADR-10)")


class EscrowReleaseRequest(BaseModel):
    escrow_id: str = Field(..., description="UUID do registro de custódia")
    codigo_verificacao: str = Field(..., min_length=6, description="Código de 6 dígitos ou payload do QR Ed25519")


class EscrowDisputeRequest(BaseModel):
    escrow_id: str = Field(..., description="UUID do registro de custódia")
    motivo: str = Field(..., min_length=10, description="Motivo detalhado da divergência técnica ou defeito")


class EscrowResponse(BaseModel):
    id: str
    oferta_id: str
    comprador_id: str
    vendedor_id: str
    valor_centavos: int
    status: str
    codigo_resgate_6digitos: str
    codigo_encontro_hash: str
    prazo_expiracao_dias: int = 7
    gateway_provider: str = "ASAAS_SANDBOX"
    gateway_transaction_id: Optional[str] = None
    created_at: datetime
    expira_em: datetime

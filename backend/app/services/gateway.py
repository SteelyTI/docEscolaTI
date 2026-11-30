"""Gateway de pagamento em modo sandbox (ADR-03, adendo EDTS-455).

Simulado dentro da API: não chama a rede, não exige chave e não move dinheiro. A integração
com o provedor escolhido (Asaas, Mercado Pago ou Stripe) substitui esta classe, mantendo
`provider`, `charge` e `release`.
"""

import uuid

from app.domain.models import PaymentMethod


class SandboxGateway:
    def __init__(self, provider: str) -> None:
        self.provider = provider
        self._released: dict[str, bool] = {}
        self._refunded: dict[str, bool] = {}

    def charge(self, reference: str, amount_cents: int, method: PaymentMethod) -> str:
        """Cobra e mantém o valor em custódia. Devolve o identificador da transação."""
        transaction_id = f"sbx_{uuid.uuid4().hex}"
        self._released[transaction_id] = False
        return transaction_id

    def release(self, transaction_id: str) -> None:
        """Repassa o valor retido ao vendedor; repetir não tem efeito."""
        if transaction_id not in self._released:
            raise KeyError("Transação desconhecida no gateway sandbox.")
        self._released[transaction_id] = True

    def refund(self, transaction_id: str) -> None:
        """Devolve o valor retido ao comprador (decisão de disputa, ADR-06); repetir não tem efeito."""
        if transaction_id not in self._released:
            raise KeyError("Transação desconhecida no gateway sandbox.")
        self._refunded[transaction_id] = True

    def is_released(self, transaction_id: str) -> bool:
        return self._released.get(transaction_id, False)

    def is_refunded(self, transaction_id: str) -> bool:
        return self._refunded.get(transaction_id, False)

"""Detector de contatos (ADR-02): o que bloqueia e o que é só hardware."""

import pytest

from app.services.content_moderation import PiiType, detect

# Contatos inventados, só para teste.
BLOCKED = [
    ("Me chama no 44 99988-7766", PiiType.PHONE),
    ("meu número é (44) 99988 7766", PiiType.PHONE),
    ("+55 44 999887766", PiiType.PHONE),
    ("44999887766", PiiType.PHONE),
    ("liga 3025-4455", PiiType.PHONE),
    ("99988-7766", PiiType.PHONE),
    ("4 4 9 9 9 8 8 7 7 6 6", PiiType.PHONE),
    ("44.99988.7766", PiiType.PHONE),
    ("quatro quatro nove nove nove oito oito sete sete meia meia", PiiType.PHONE),
    ("44 nove 9988 sete sete meia meia", PiiType.PHONE),
    ("4\u200b4 9\u200b9988-77\u200b66", PiiType.PHONE),
    ("tenho a RTX 3060, chama no 44 99988-7766", PiiType.PHONE),
    ("rtx 44999887766", PiiType.PHONE),
    ("44*99988*7766", PiiType.PHONE),
    ("44_99988_7766", PiiType.PHONE),
    ("lojaexemplo ponto com", PiiType.LINK),
    ("lojaexemplo ponto com ponto br", PiiType.LINK),
    ("manda em teste@example.com", PiiType.EMAIL),
    ("teste arroba example ponto com", PiiType.EMAIL),
    ("teste (arroba) gmail . com", PiiType.EMAIL),
    ("fulano@gmail", PiiType.EMAIL),
    ("veja https://example.org/foto", PiiType.LINK),
    ("wa.me/5544999887766", PiiType.LINK),
    ("entra em www.lojaexemplo.com.br", PiiType.LINK),
    ("me segue @vendedor.exemplo", PiiType.SOCIAL_HANDLE),
    ("insta: vendedorexemplo", PiiType.SOCIAL_HANDLE),
    ("zap 9 9 8 8 7 7", PiiType.SOCIAL_HANDLE),
    ("meu CPF é 529.982.247-25", PiiType.DOCUMENT),
    ("52998224725", PiiType.DOCUMENT),
    ("CNPJ 11.222.333/0001-81", PiiType.DOCUMENT),
    ("moro no CEP 87050-000", PiiType.ZIP_CODE),
    ("pix 123e4567-e89b-42d3-a456-426614174000", PiiType.PIX_KEY),
]

CLEAN = [
    "Olá! A placa nunca foi aberta? Consegue fazer R$ 1.550 para encontro hoje?",
    "Oi Lucas! Lacre intacto e laudo IA aprovado. Fecho em R$ 1.580 no Catuaí às 18h!",
    "Processador i7-13700K DDR5 5600MHz",
    "Ryzen 7 5700X3D em socket AM4, PCIe 4.0, LGA 1700",
    "RTX 3060 RTX 4070 as duas disponíveis",
    "Memória DDR4-3600 CL16, 2 x 16GB",
    "Monitor 1920x1080 a 144Hz com fonte de 500W",
    "Aceito R$ 1.500,00 ou R$ 1500",
    "Pode ser 10/11 das 14:00 - 15:00 ou 19:30 - 20:30?",
    "Pedido #STY-4829, serial SN230849182, P/N GV-N306TGAMING",
    "Usei entre 2019-2021 e rodava a 3000-3600 rpm",
    "Tenho um ou dois cabos sobrando",
    "Roda a 1800 MHz com 8 GB e 256 bits",
    "Não aceito pagamento fora do app.Combinado?",
    "Meu zap não precisa, falamos por aqui",
    "Te encontro no ponto com tomada para testar",
    "Esse ponto com certeza é melhor",
    "Whats não, aqui no app: fecho em R$ 1550",
]


@pytest.mark.parametrize(("text", "kind"), BLOCKED)
def test_bloqueia_contato(text, kind):
    assert kind in detect(text), detect(text)


@pytest.mark.parametrize("text", CLEAN)
def test_nao_bloqueia_conversa_sobre_hardware(text):
    assert detect(text) == []

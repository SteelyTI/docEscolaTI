# Back-end — API

[← Início](../README.md)

API REST que concentra as regras de negócio do Steely. Toda escrita e toda leitura protegida passam por ela; os apps só falam direto com o Supabase para o Realtime.

| | |
|---|---|
| **Tecnologia** | Python · FastAPI · Pydantic v2 |
| **Hospedagem** | Render |
| **Banco** | PostgreSQL no Supabase — ver [database/](../database/) |

## Decisões que se aplicam aqui

| ADR | Assunto |
|---|---|
| [ADR-09](../02-adrs/md/ADR-09_Onde_Fica_a_Autorizacao.md) | Autorização em duas camadas (FastAPI + PostgreSQL) |
| [ADR-13](../02-adrs/md/ADR-13_Contrato_e_Versionamento_da_API.md) | Contrato OpenAPI, versionamento `/api/v1` e formato de erro |
| [ADR-14](../02-adrs/md/ADR-14_Idempotencia.md) | Idempotência com `Idempotency-Key` |
| [ADR-15](../02-adrs/md/ADR-15_Concorrencia_dos_Lances.md) | Concorrência dos lances nos leilões |
| [ADR-16](../02-adrs/md/ADR-16_Tarefas_Agendadas.md) | Tarefas agendadas (`pg_cron`) |
| [ADR-17](../02-adrs/md/ADR-17_Estrategia_de_Testes.md) | Estratégia de testes |
| [ADR-02](../02-adrs/md/ADR-02_Censura_de_Dados_Pessoais_e_Contatos.md) | Censura de dados pessoais no chat |
| [ADR-03](../02-adrs/md/ADR-03_Escrow_Simulado.md) | Escrow e retenção de 7 dias |
| [ADR-10](../02-adrs/md/ADR-10_Ledger_de_Moedas.md) | Ledger de moedas com saldo materializado e lotes FIFO |
| [ADR-23](../02-adrs/md/ADR-23_Offline_First.md) | Leitura offline do QR Code |
| [ADR-24](../02-adrs/md/ADR-24_Armazenamento_Seguro_no_Dispositivo.md) | Chave pública Ed25519 no aparelho |
| [ADR-21](../02-adrs/md/ADR-21_Integracao_de_Captcha.md) | Cloudflare Turnstile a partir da 3ª falha de login |

Pagamento, desconto em moedas e teto mensal seguem o adendo `EDTS-455` (branch `chore/EDTS-455-alinhamento-adr-der-codigo`).

## Estrutura

```
backend/
├── app/
│   ├── main.py              # create_app(): prefixo /api/v1, middlewares, handlers
│   ├── api/                 # um arquivo por módulo (wallet, orders, chat…)
│   │   └── v1/              # __init__.py: router da v1; endpoints/: ESG, DaaS, ONG, LGPD
│   ├── services/            # regras de negócio; content_moderation.py é o filtro do chat
│   ├── domain/              # entidades e armazenamento em memória
│   ├── repositories/        # anúncios: memória ou PostgreSQL (asyncpg)
│   ├── core/                # config (env), correlation-id, erros RFC 9457, paginação
│   ├── security/            # jwt.py, turnstile.py (ADR-21), qr_signature.py (Ed25519)
│   └── idempotency/         # middleware e armazenamento (ADR-14, retenção 72 h)
├── openapi/openapi.snapshot.json   # contrato OpenAPI 3.1 versionado (ADR-13)
├── scripts/                 # export_openapi.py e check_database.py
└── tests/
```

## Como rodar

Requer Python 3.12. Copie `.env.example` para `.env` e ajuste.

```bash
cd backend
python -m venv .venv
pip install -e ".[dev]"
uvicorn app.main:app --reload
```

Swagger UI em `/api/v1/docs`, Redoc em `/api/v1/redoc` e o contrato em `/api/v1/openapi.json`.

```bash
pytest
python scripts/export_openapi.py          # atualiza o snapshot após mudar rota ou schema
python scripts/export_openapi.py --check  # o CI falha se o snapshot estiver desatualizado
```

## O que a fundação entrega

- **Erros RFC 9457** (`application/problem+json`) com `type`, `title`, `status`, `detail`, `instance`, `code`, `correlationId` e `errors[]`; levante `ProblemError(status, "CODIGO", detalhe)`.
- **`X-Correlation-Id`** em toda resposta (gerado se o cliente não enviar).
- **JWT do Supabase Auth**: dependência `get_current_user`, com JWKS (`SUPABASE_JWKS_URL`) ou segredo HS256.
- **Turnstile**: `CaptchaGate.check(...)` no login exige o captcha depois de `TURNSTILE_FAILURE_THRESHOLD` falhas (padrão 3) e falha fechada se a Cloudflare não responder.
- **`Idempotency-Key`**: UUID v4 obrigatório nos POSTs listados em `PROTECTED_POST_PATTERNS` (`app/idempotency/middleware.py`); replay com `Idempotent-Replayed: true`, `422 IDEMPOTENCY_KEY_REUSED`, `409 IDEMPOTENCY_IN_PROGRESS`.

## Anúncios no banco (EDTS-373)

Rotas em `/api/v1/anuncios`: feed por cursor, busca por raio, detalhe, criar, editar, pausar, reativar, excluir, fotos, boost (🔑 exige `Idempotency-Key`), estatísticas, favoritos e comparador. Os campos saem em snake_case, como o web consome.

Sem `DATABASE_URL` os anúncios ficam em memória. Para gravar no Supabase:

1. O banco precisa das migrations `0001` a `0005`, `0007` (`offers.brand`, `offer_favorites` e categorias), `0008` (`offers.model_or_sku` e `private.activate_offer_boost`) e `0009` (`offers-media` público para leitura).
2. No painel do projeto **steely-core**, em **Connect**, copie a string de conexão e coloque em `DATABASE_URL` no `backend/.env`. A senha fica só nesse arquivo, que não vai para o Git.
3. Confira o banco sem gravar nada (roda numa transação desfeita no final): `python scripts/check_database.py`.
4. Para as fotos, preencha também `SUPABASE_URL` (`https://<ref-do-projeto>.supabase.co`) e `SUPABASE_SERVICE_ROLE_KEY` (chave secreta, em **Settings > API Keys**). Ela dá acesso total ao projeto: fica só no `backend/.env`, nunca no web nem no Git.
5. Suba a API. `GET /api/v1/health` deve devolver `"coreDb": "up"`. Se o banco não responder na subida, a API não inicia.

Como funciona:

- **Autorização:** a conexão do `DATABASE_URL` não passa pela RLS; quem confere o dono do anúncio é a API (ADR-09).
- **Usuários:** como a API ainda não tem cadastro, usuário, perfil e carteira são criados na primeira escrita, com o `sub` (precisa ser UUID) e o `email` do JWT. Contas do Supabase Auth já são criadas pelo gatilho da migration `0010`.
- **Situação:** o vendedor só edita, pausa, reativa ou exclui anúncio ativo ou pausado. Excluído responde `404`; reservado, vendido ou finalizado, `409 OFFER_NOT_AVAILABLE`.
- **Boost (STY018):** só em anúncio ativo, pago em moedas: 24 h = 20, 72 h = 50, 168 h = 100 (`BOOST_PRICES`; valores da tela do web, a confirmar). O servidor define o preço. A cobrança usa `private.activate_offer_boost`, que consome os lotes FIFO (ADR-10) e não repete o débito com a mesma `Idempotency-Key`.
- **Localização (RB-06):** só a posição arredondada (cerca de 1 km) é gravada em `offers.location_geom`; a distância da busca é calculada a partir dela.
- **Modelo/SKU:** gravado em `offers.model_or_sku`. Anúncios anteriores à `0008` guardam o texto em `offer_specs` (`__modelo_ou_sku`), ainda lido pela API.
- **Categorias:** precisam existir em `public.hardware_categories`; outra devolve `422`.
- **Fotos (ADR-11):** convertidas em WebP sem EXIF, enviadas ao bucket privado `offers-media` e registradas em `offer_media`. A resposta traz `url`, o link público da foto (bucket com leitura pública, migration `0009`). Largura, altura e tamanho vão no nome do arquivo, porque a tabela não tem essas colunas. Sem a chave do Storage, o envio devolve `503 STORAGE_NOT_CONFIGURED`.

Ainda fora do banco:

- Excluir ou pausar um anúncio não apaga as fotos: quem tiver o link público ainda as vê. A miniatura 400x400 do ADR-11 ainda não é gerada.
- Pausar não suspende o prazo do boost (STY018-RN04), e só moedas são aceitas (sem cartão nem cota de ONG).
- Disputas, laudos, arbitragem e denúncias ainda estão em memória e não enxergam os pedidos do banco (fase 3).
- **Pedidos:** com `DATABASE_URL`, carteira, checkout, pedidos, encontro, QR Code, entrega e cancelamento ficam no banco. Pix e cartão são cobrados no gateway simulado, sem tocar no saldo. A cada 60 s a API vence encontros, libera a custódia vencida, encerra o anúncio e libera o cashback.
- **Negociação:** com `DATABASE_URL`, conversas, mensagens lidas, propostas, reserva do anúncio e notificações ficam no banco. Propostas e reservas vencidas são varridas a cada 60 s. A reserva libera os contatos entre as partes no chat.

## Cadastro e login

O token de renovação vai num cookie HttpOnly para o navegador. Quem não manda o cabeçalho `Origin` (o app; todo navegador manda em POST) recebe `refreshToken` no corpo e o devolve no corpo de `/auth/refresh` e `/auth/logout`.

Conta em exclusão (carência de 30 dias): o login responde `403 ACCOUNT_IN_GRACE_PERIOD` com `effectiveAt`, e `POST /auth/reactivate` (mesmos campos do login) cancela a exclusão e entra.

Rotas em `/api/v1/auth`: `signup`, `verify-email`, `verify-email/resend`, `login`, `refresh`, `logout`, `recover` e `reset-password`. Só a API fala com o Supabase Auth (ADR-18, ADR-21).

Para ligar, no `backend/.env`:

| Variável | Para quê |
|---|---|
| `DATABASE_URL`, `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` | banco e conta confirmada no modo local |
| `SUPABASE_PUBLISHABLE_KEY` | liga o login; os tokens passam a ser conferidos pelo JWKS do projeto |
| `CPF_HASH_PEPPER` | segredo do HMAC do CPF, **igual para toda a equipe** que usa o mesmo banco |
| `AUTH_SKIP_EMAIL_CONFIRMATION=true` | só com `ENVIRONMENT=local`: conta já confirmada, sem e-mail |

Confira com `python scripts/check_auth.py` (cria uma conta descartável e a apaga).

- **Sessão:** o token de acesso volta no corpo; o de renovação fica num cookie HttpOnly em `/api/v1/auth` (30 dias). Fora do modo local o cookie é `Secure; SameSite=None`, e `CORS_ORIGINS` precisa conter o endereço do web.
- **Proteções:** captcha no cadastro e na recuperação; no login, a partir da 3ª falha, e bloqueio de 15 minutos na 5ª (tabela `auth_login_attempts`). A falha nunca diz se a conta existe.
- **CPF:** só o HMAC é gravado em `users.cpf_hash`. A data de nascimento é conferida (18 anos) e não é guardada.
- **E-mail de verdade:** sem SMTP próprio, o Supabase só envia para a equipe do projeto (2 por hora). Para o código e a recuperação funcionarem, configure o SMTP e, nos modelos de e-mail, use `{{ .Token }}` na confirmação e o link `{{ .RedirectTo }}?token={{ .TokenHash }}` na recuperação.
- **Ainda não feito:** 2FA, login por código, reativação de conta, e-mail de aviso no bloqueio (STY002-RN04), limite de 5 pedidos por 5 minutos (RNF-13), moedas de boas-vindas (STY001-RN07), registro do aceite dos termos e papel `moderador` nos tokens reais.

## Carteira, negociação e entrega

Caminhos sob `/api/v1`. 🔑 exige `Idempotency-Key`.

| Telas | Rotas |
|---|---|
| 038–040 Carteira | `GET /wallet` · `GET /wallet/statement` · `GET /wallet/coins/lots` · 🔑 `POST /wallet/deposits` · 🔑 `POST /wallet/withdrawals` |
| 023, 024 Propostas | `POST /offers/{id}/proposals` · `GET /proposals` · `GET /proposals/{id}` · `POST /proposals/{id}/counter`, `accept`, `reject` |
| 022 Chat | `POST /chats` · `GET /chats` · `GET /chats/{id}` · `GET` e `POST /chats/{id}/messages` |
| 028–031, 027 Pedidos | `GET /checkout/preview?offer_id=` · 🔑 `POST /checkout` · `GET /orders` · `GET /orders/{id}` |
| 025 Agendamento | `GET /safe-points` · `POST /orders/{id}/meetups` · `POST /meetups/{id}/confirm`, `cancel` |
| 020, 026 QR Code | `POST /orders/{id}/qr-code` · `GET /qr/public-key` · 🔑 `POST /orders/{id}/delivery-confirmation` |
| 002 Notificações | `GET /notifications` · `POST /notifications/read-all` · `POST /notifications/{id}/read` |

Fluxo: proposta aceita (ou compra direta) → checkout no gateway retém o valor → encontro confirmado → comprador gera o QR → vendedor lê → 7 dias de custódia → liberação.

## Garantia, disputa, arbitragem e denúncias (EDTS-446)

Subtarefa de EDTS-446. Caminhos sob `/api/v1`. 🔑 exige `Idempotency-Key`. 🛡️ exige papel `moderador` no JWT.

| Telas | Rotas |
|---|---|
| 031 Garantia | 🔑 `POST /garantia/solicitacoes` · `GET /disputas` · `GET /disputas/{id}` |
| 033-035 Disputa | 🔑 `POST /disputas` · 🔑 `POST /disputas/{id}/escalonar` |
| Laudo técnico | 🔑 `POST /disputas/{id}/laudos` · `GET /disputas/{id}/laudos` |
| Mesa de arbitragem | 🛡️ `GET /arbitragem/fila` · 🔑🛡️ `POST /arbitragem/disputas/{id}/decisoes` · 🛡️ `GET /arbitragem/disputas/{id}` |
| Denúncias e sanções | 🔑 `POST /denuncias` · `GET /denuncias` · `GET /denuncias/{id}` · 🛡️ `GET /denuncias/fila` · 🔑🛡️ `POST /denuncias/{id}/decisao`, `/sancao` |

- **Garantia (ADR-03, PRM-29):** o comprador tem 7 dias da entrega (`order.deliveredAt`) para pedir devolução; fora da janela, `422 DISPUTE_WINDOW_EXPIRED`. Abrir garantia ou disputa marca `order.hasOpenDispute`, que pausa `release_due` (a liberação automática do escrow) até a decisão.
- **Laudo técnico (STY031-RN03):** relato, vídeo e número de série são obrigatórios; faltando algum, `422 EVIDENCE_INCOMPLETE` em vez de validação genérica, para orientar o comprador a complementar. `serialNumberMatches` compara com o número de série do anúncio (`null` se o anúncio não declarou um).
- **Arbitragem (ADR-06):** `REFUND_BUYER` ou pedidos com valor acima de R$ 500,00 (`arbitration_dual_approval_threshold_cents`) exigem dois moderadores distintos — a 1ª chamada devolve `finalized: false` e `403 DISTINCT_SECOND_MODERATOR_REQUIRED` se o 2º aprovador repetir o 1º. Vendedor sem resposta em 3 dias (PRM-30) é decidido por revelia, automaticamente, a favor do comprador. Decisão aceita gera `200 arbitrationDecisionOut` com os campos de rastreio pela auditoria.
- **Escalamento (STY034, PRM-33):** até 10 dias após a 1ª decisão, qualquer parte pode pedir o segundo nível; depois disso, `409 ESCALATION_WINDOW_CLOSED`. O efeito financeiro da 1ª decisão não é desfeito automaticamente ao reabrir.
- **Denúncias e sanções (ADR-09, STY050-RN03):** uma denúncia só pode ser sancionada depois de julgada `PROCEDENTE`; banimento definitivo (`PERMANENT_BAN`) segue a mesma dupla aprovação da arbitragem. `WARNING` e `TEMP_SUSPENSION` são decididos por um único moderador.

- **Pagamento:** PIX ou cartão em gateway **sandbox** (`PIX_SANDBOX`, `CARTAO_SANDBOX`). A custódia informa `gatewayProvider`, `gatewayTransactionId` e `custodyReleaseStatus` (`AGUARDANDO_QR` → `EM_GARANTIA_7D` → `LIBERADO_GATEWAY`). O gateway é simulado dentro da API (`app/services/gateway.py`): nenhum provedor é chamado.
- **Desconto em moedas:** campo `coinsDiscount` do checkout, até 15% do valor ou 500 moedas, o que for menor (ADR-10; 1 moeda = R$ 0,01). O vendedor recebe o valor cheio e a plataforma cobre a diferença. `expectedAmountCents` é o total já com desconto.
- **Carteira:** reais (centavos) e moedas são contabilidades separadas; moeda nunca vira dinheiro (RB-09). Todo gasto consome primeiro o lote que vence antes. Teto de 200 moedas por dia e 3.000 por mês.
- **Chat:** antes da reserva, telefone, e-mail, link, CPF/CNPJ, CEP, rede social ou chave PIX devolvem `422 PII_OR_CONTACT_DETECTED`; nada é gravado e o log guarda só o tipo detectado. Conta como reserva a proposta aceita (mesmo antes do pagamento) ou a compra paga.
- **Custódia:** o prazo começa quando o **servidor** recebe a confirmação da entrega. Disputa aberta bloqueia a liberação.
- **QR Code:** JWS `EdDSA` com validade de 1 h antes a 1 h depois do encontro. Leitura offline feita na janela é aceita se sincronizada em até 72 h.

Para experimentar no Swagger: `DEMO_SEED=true` no `.env` cria dois anúncios fictícios (ids em `app/services/demo_seed.py`).

### Onde o código diverge dos documentos (a equipe precisa confirmar)

| Ponto | Documento diz | O código faz |
|---|---|---|
| Contato no chat | ADR-02 e RB-15: mascarar com `***`; tarefa EDTS-411: código `PII_DETECTED_IN_MESSAGE` | Rejeita com `422 PII_OR_CONTACT_DETECTED` (ADR-13 e diagrama de classes) |
| Momento da retenção | ADR-03: custódia a partir da leitura do QR | O valor é retido no checkout (telas 028 e 029) e o prazo começa na leitura |
| Gateway | TAP (não escopo) e diagrama de classes: custódia em schema próprio, sem gateway | Gateway sandbox simulado (adendo EDTS-455) |
| Teto mensal de moedas | Texto do ADR-10 e diagrama de classes: 2.000 | 3.000 (adendo EDTS-455) |
| Tela 026 | O comprador lê o QR e o valor é liberado na hora | O vendedor lê o QR do comprador (ADR-23) e há 7 dias de custódia (ADR-03) |
| Tela 028 | Paga com saldo da carteira; 180 moedas = R$ 18,00 | Só PIX e cartão; 180 moedas = R$ 1,80 |
| Tela 039 | Depósito na carteira | Funciona, mas o saldo depositado não paga compras (só pode ser sacado) |
| Tela 025 | Tolerância de 20 min | 1 h antes e depois (PRM-24) |
| QR na janela do encontro | STY027-RN03: o comprador pode gerar outro | Com a janela aberta o código não muda, para não anular leitura offline |

Valores sem regra definida, ajustáveis por variável de ambiente: cashback de 50 moedas por compra, reserva aceita e não paga por 48 h, depósito de até R$ 50.000,00. Também por escolha da equipe: o desconto em moedas é bancado pela plataforma.

## Pendências conhecidas

- **Fora os anúncios, tudo está em memória** (carteira, pedidos, chat, tentativas de login, idempotência): os dados somem ao reiniciar e o app só pode rodar com **um processo**. Não usar com dados que precisem durar.
- Integração com o provedor real do sandbox (Asaas, Mercado Pago ou Stripe), com chaves de teste e confirmação por webhook.
- Para o PostgreSQL, as migrações ainda não têm carteira em reais, propostas, notificações nem preço mínimo do anúncio; `escrow.escrow_accounts.custody_releases_at` precisa aceitar nulo; e a coluna do subsídio da plataforma não existe. A API usa `PIX_SANDBOX` e `CARTAO_SANDBOX`, o banco usa `PIX` e `CARTAO`.
- As tarefas de prazo (`pg_cron`, ADR-16) são simuladas a cada requisição de negócio (`Services.run_due_jobs`).
- A negociação lê um cadastro interno de anúncios (`OfferService`); falta ligar esse cadastro às rotas de anúncios (EDTS-373).
- Não implementados: Realtime e anexos do chat, bloqueio entre usuários, encerrar chat (STY024), fila de moderação (STY052), disputa, devolução e estorno, cancelamento de pedido, proposta de lote com vários itens, agenda do vendedor, rastreamento de envio por transportadora, bônus do Scanner IA (+20 moedas), resgate de moedas, push.
- `GET /api/v1/health` devolve `not_configured` para o banco DaaS (e para o Core sem `DATABASE_URL`).
- Rate limit (`slowapi`), rotas de autenticação e `internal/jobs` ficam para as próximas tarefas.

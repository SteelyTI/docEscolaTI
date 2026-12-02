# Decisões da EDTS-445 (entrega com QR Code, checkout, pedidos, garantia, disputa e ESG)

[← Mobile](README.md)

O que o app faz quando as fontes não batem ou não dizem nada. Cada linha pode mudar quando o grupo decidir. Tudo roda em cima do mock (`src/mockEntrega.ts`, `src/mockPedidos.ts`, `src/mockDisputas.ts` e `src/mockEsg.ts`) enquanto as rotas do backend não existem. O checkout, os pedidos e a entrega com QR já seguem o backend da EDTS-411 (`backend/app/api/orders.py` e `meetups.py`, no `main`), e o `src/mockPedidos.ts` e o `src/mockEntrega.ts` imitam esse contrato.

## Onde foi pesquisado

- Escopo da EDTS-445 (telas 020, 026, 028 a 035, 050, 051 e o QR do comprador). Onde o pedido e o código não bateram, vale o código.
- Requisitos e regras: [Requisitos_Steely.md](../01-planejamento/Requisitos_Steely.md), [Regras_de_Negocio.md](../01-planejamento/Regras_de_Negocio.md) (RB-07 e RB-09), [Especificacao_de_Casos_de_Uso.md](../01-planejamento/Especificacao_de_Casos_de_Uso.md) (UC-06) e [Diagrama_de_Atividades_BPMN.md](../01-planejamento/Diagrama_de_Atividades_BPMN.md) (P34).
- Arquivos originais: [Regras_de_Negocio_Steely_v1.xlsx](../01-planejamento/originais/Regras_de_Negocio_Steely_v1.xlsx) e [Especificacao_Casos_de_Uso_Steely.xlsx](../01-planejamento/originais/Especificacao_Casos_de_Uso_Steely.xlsx), onde estão as regras STY027 e STY028 citadas nas ADRs. Os parâmetros PRM-29 a PRM-33 da ADR-06 não estão em nenhum `.md` do repositório.
- ADRs: [ADR-03](../02-adrs/md/ADR-03_Escrow_Simulado.md), [ADR-06](../02-adrs/md/ADR-06_Fluxo_de_Arbitragem_de_Disputas.md), [ADR-10](../02-adrs/md/ADR-10_Ledger_de_Moedas.md), [ADR-13](../02-adrs/md/ADR-13_Contrato_e_Versionamento_da_API.md), [ADR-14](../02-adrs/md/ADR-14_Idempotencia.md), [ADR-16](../02-adrs/md/ADR-16_Tarefas_Agendadas.md), [ADR-22](../02-adrs/md/ADR-22_Agregacao_de_Metricas_ESG.md), [ADR-23](../02-adrs/md/ADR-23_Offline_First.md) e [ADR-24](../02-adrs/md/ADR-24_Armazenamento_Seguro_no_Dispositivo.md).
- Protótipos: [031](../docs/05-design/prototipos/html/031-detalhes-do-pedido.html), [032](../docs/05-design/prototipos/html/032-solicitar-garantia.html), [033](../docs/05-design/prototipos/html/033-acompanhar-garantia.html), [034](../docs/05-design/prototipos/html/034-abrir-disputa.html), [035](../docs/05-design/prototipos/html/035-detalhes-da-disputa.html), [050](../docs/05-design/prototipos/html/050-dashboard-esg-pessoal.html), [051](../docs/05-design/prototipos/html/051-doar-para-ong.html) e o [Prototipo_Alta_Fidelidade_Telas.md](../01-planejamento/Prototipo_Alta_Fidelidade_Telas.md). As telas 020, 026, 028, 029 e 030 estão nas branches `docs/EDTS-2xx` do repositório do site. A tela do QR do comprador não tem número no catálogo.
- Banco: [0003](../supabase/migrations/0003_edts_412_escrow_coin_ledger_place_bid.sql) (`escrow.orders`, `escrow.escrow_accounts`, `escrow.qr_tokens`, `escrow.disputes` e os enums de status) e [0005](../supabase/migrations/0005_sprint14_017_esg_daas_pg_cron_outbox.sql) (`public.ong_donations`).
- Backend neste repositório: as rotas da EDTS-411 em `backend/app/api/` (`orders.py` com checkout e pedidos, `meetups.py` com o QR), no `main`. O [esg.py](../backend/app/api/v1/endpoints/esg.py) e o [ong.py](../backend/app/api/v1/endpoints/ong.py) também estão no `main`, mas não respondem: ficam fora do router da v1 (`backend/app/api/v1/__init__.py`) e importam `app.schemas`, que não existe no `main`. A PR #66 (`feat/EDTS-445-esg-e-ong-do-banco`, sobre a #58) põe os dois no router da v1 e lê o banco; o app e o `src/mockEsg.ts` seguem essa branch. O `main` não tem garantia nem disputa; elas estão na branch `EDTS-470_endpoint_de_garantia`, sem merge.

## O que foi feito, por tela

| Tela | Onde | O que faz |
|---|---|---|
| Entrada da entrega | `app/entrega/[id].tsx` | Busca o pedido (espera até 5 s) e manda o comprador para o QR e o vendedor para o scanner, comparando `buyerId` e `sellerId` com o usuário logado. Sem internet, abre o QR guardado; se não tiver, deixa escolher. |
| QR do comprador | `app/entrega/qr/[id].tsx` | Mostra o QR assinado com a janela do encontro ("Vale das 18:00 às 20:00" antes de abrir, depois a contagem) e pede outro sozinho quando vence (com internet). Guarda o último QR no aparelho para abrir sem sinal. Mostra o token presencial de 6 números e os avisos de brilho e de não mandar print. Bloqueia print e gravação da tela (`expo-screen-capture`) e não deixa a tela apagar enquanto está aberta (`expo-keep-awake`). |
| 020 Scanner | `app/entrega/scanner/[id].tsx` | Câmera lendo só QR, conferência da assinatura offline e tempo da conferência em ms. Tem campo para colar o código e, no mock, um botão que gera um QR de teste do comprador. O chip "Etiqueta / Serial IA" leva para a câmera do anúncio. |
| 026 Confirmar entrega | `app/entrega/confirmar/[id].tsx` | Vistoria com dois itens obrigatórios (número de série confere e peça testada), confirmação pelo QR lido ou pelo token presencial, estado da fila offline e botão "Enviar agora". |
| 028 Checkout | `app/checkout/[id].tsx` | Sai do botão "Comprar" dos detalhes do anúncio. PIX ou cartão em modo sandbox (as formas vêm de `paymentMethods`), abatimento com moedas ESG e total. Manda o total exibido em `expectedAmountCents`; se o servidor responder `PRICE_CHANGED`, a tela busca a prévia de novo e pede outro toque. O botão "Finalizar pagamento" tinha `flex:1` dentro do rodapé em coluna e ficava com altura 0; foi corrigido. |
| 029 Pedido confirmado | `app/checkout/confirmado/[id].tsx` | Número do pedido, valor pago, moedas usadas, forma de pagamento, aviso do cashback e atalho para a conversa do anúncio (`/conversa/nova?anuncio=`, que abre a conversa que já existe). |
| 030 Meus pedidos | `app/pedidos/index.tsx` | Abas Compras e Vendas (`role`), filtros por status, rolagem por cursor e o botão certo em cada card (QR, validar entrega, garantia, disputa). A busca por título ou número filtra só os pedidos já carregados. Sai do "Meus pedidos" do perfil. |
| 031 Detalhes do pedido | `app/pedidos/[id].tsx` | Linha do tempo montada com a `timeline` e o `escrow`, quadro do valor (reservado, em custódia, bloqueado ou liberado), atalho para o chat do anúncio (só o comprador) e as ações do pedido. Compra ou venda sai do `buyerId` comparado com o usuário logado. |
| 032 Solicitar garantia | `app/garantia/[id].tsx` | Dias que restam, motivo, relato, número de série e vídeo obrigatório. |
| 033 Acompanhar garantia | `app/garantia/acompanhar/[id].tsx` | Protocolo, prazo do vendedor, linha do tempo, evidências e botão de abrir disputa quando o vendedor recusa. |
| 034 Abrir disputa | `app/disputa/abrir/[id].tsx` | Tipo de reclamação, solução (estorno total ou troca), relato, número de série, vídeo e o pedido opcional de laudo de Técnico Parceiro. |
| 035 Detalhes da disputa | `app/disputa/[id].tsx` | Status, prazo do moderador, o que cada lado alega, linha do tempo, evidências e envio de nova evidência (relato ou vídeo). |
| 050 Meu impacto ESG | `app/esg/index.tsx` | Períodos (mês, 3 meses, 12 meses, desde o início), totais, evolução mensal, origem do impacto, metodologia e "Compartilhar certificado" pelo `Share` do sistema. Sai do "Meu impacto ESG" do perfil. |
| 051 Doar para ONG | `app/esg/ongs.tsx` e `app/esg/doar/[id].tsx` | Mural de pedidos abertos com "Carregar mais" e a doação de um anúncio meu compatível com o pedido, com mensagem opcional. |

## Rotas que o app espera x backend

Todas no prefixo `/api/v1` (ADR-13), com camelCase, listas no formato `{data, meta: {nextCursor, limit, hasMore}}` e erros RFC 9457. Valores em centavos. Todo `POST` que muda dinheiro, entrega ou caso manda `Idempotency-Key` (ADR-14), com duas exceções: o envio de evidência e o `POST /orders/{id}/qr-code`, que só gera um QR novo e pode repetir sem risco. No mock, faltar a chave dá 400 `IDEMPOTENCY_KEY_REQUIRED` e a mesma chave com outro corpo dá 422 `IDEMPOTENCY_KEY_REUSED`.

| Tela | Rota que o app chama | Corpo ou query | Erros que o app trata | Backend hoje |
|---|---|---|---|---|
| Login | `POST /auth/login` (já existia) | a resposta agora traz `qrPublicKey` e `qrKeyId` | — | Não existe ainda. |
| 020 | `GET /qr/public-key` | — devolve `{keyId, algorithm: "Ed25519", publicKey}` | — | **Existe (EDTS-411, `backend/app/api/meetups.py`, no `main`).** |
| QR | `POST /orders/{id}/qr-code` | — devolve 201 `{payload, manualCode, keyId, jti, validFrom, validUntil}` | 403 `FORBIDDEN`, 404 `NOT_FOUND`, 409 `CONFLICT`, 409 `MEETUP_NOT_CONFIRMED`, 409 `MEETUP_WINDOW_CLOSED`, 503 `QR_SIGNING_UNAVAILABLE` (chave de assinatura não configurada no servidor) | **Existe (EDTS-411, `backend/app/api/meetups.py`, no `main`).** O app chama `payload` de `token` e `manualCode` de token presencial. |
| 026 | `POST /orders/{id}/delivery-confirmation` | QR: `{qrPayload, scannedAt}`. Token presencial: `{manualCode}`. Um dos dois, sem outros campos | 403 `FORBIDDEN`, 404 `NOT_FOUND`, 409 `QR_ALREADY_USED`, 409 `QR_REVOKED`, 409 `IDEMPOTENCY_IN_PROGRESS`, 422 `QR_SIGNATURE_INVALID`, 422 `QR_EXPIRED`, 422 `QR_NOT_YET_VALID`, 422 `QR_ORDER_MISMATCH`, 422 `QR_CODE_INVALID`, 422 `IDEMPOTENCY_KEY_REUSED` | **Existe (EDTS-411, `backend/app/api/meetups.py`, no `main`).** Resposta: `{orderId, status: "IN_CUSTODY", deliveredAt, custodyReleasesAt, cashbackCoins}`. |
| 028 | `GET /checkout/preview?offerId=&offer_id=` | O app manda o mesmo id nos dois nomes. Devolve `offerId`, `offerTitle`, `proposalId`, `amountCents`, `platformFeeCents`, `coinsAvailable`, `maxCoinsDiscount`, `coinValueCents`, `paymentMethods`, `gatewayProvider`, `custodyDays` e `sandbox` | 404 `NOT_FOUND`, 409 `OFFER_NOT_AVAILABLE`, 409 `PROPOSAL_NOT_ACCEPTED` (só com `proposalId`), 422 `OWN_OFFER` | **main** lê `offer_id` e dá 422 com `offerId`; **PR #76** (`fix/EDTS-411-preview-do-checkout`) lê `offerId` (e `proposalId` opcional) e dá 422 com `offer_id`. Como o FastAPI ignora query a mais, mandar os dois funciona nos dois. O mock aceita qualquer um dos nomes. O app não manda `proposalId`. |
| 028 | `POST /checkout` | `{offerId, paymentMethod: "PIX_SANDBOX" \| "CARTAO_SANDBOX", expectedAmountCents, coinsDiscount, proposalId}` com `Idempotency-Key`; devolve 201 com o pedido | 404 `NOT_FOUND`, 409 `OFFER_NOT_AVAILABLE`, 409 `PRICE_CHANGED`, 409 `PROPOSAL_NOT_ACCEPTED`, 409 `INSUFFICIENT_BALANCE` (moedas), 422 `OWN_OFFER`, 422 `COIN_DISCOUNT_LIMIT_EXCEEDED`, 422 `VALIDATION_ERROR` | main e PR #57 (`feat/EDTS-411-pedidos-no-banco`, grava no banco), `backend/app/api/orders.py`. Campo a mais no corpo dá 422. Não tem saldo da carteira nem parcelamento. |
| 030 | `GET /orders` | `role` (`COMPRADOR`, o padrão, ou `VENDEDOR`), `status` (um só: `AWAITING_MEETUP`, `IN_CUSTODY` ou `COMPLETED`), `cursor`, `limit` | 422 `VALIDATION_ERROR` | main e PR #57 (`feat/EDTS-411-pedidos-no-banco`, grava no banco), `backend/app/api/orders.py`. Sem busca (`q`), sem `meta.total` e sem filtro por conversa. |
| 029 e 031 | `GET /orders/{id}` | — `OrderOut`: `number`, `offerId`, `offerTitle`, `buyerId`, `sellerId`, `proposalId`, `status`, `amountCents` (o vendedor recebe), `paidCents` (cobrado), `discountCents`, `coinsDiscountUsed`, `platformFeeCents`, `paymentMethod`, `cashbackCoins`, `escrow: {status, amountCents, custodyReleaseStatus, custodyReleasesAt, heldAt, finalizedAt, finalType, gatewayProvider, gatewayTransactionId}`, `meetup`, `timeline: [{code, label, at}]`, `createdAt`, `deliveredAt` e `completedAt` | 404 `NOT_FOUND` | main e PR #57 (`feat/EDTS-411-pedidos-no-banco`, grava no banco), `backend/app/api/orders.py`. O mock devolve só esses campos, sem `role`, `counterpart`, `code` nem `disputeId`, e só os status `AWAITING_MEETUP`, `IN_CUSTODY` e `COMPLETED`. O app acha compra ou venda comparando `buyerId` e `sellerId` com o usuário logado (`meuPapel` em `src/encontro.ts`). Sem usuário, ou se ele não é nenhum dos dois, `meuPapel` devolve `null` e as telas não assumem comprador. |
| 032 e 034 | `GET /orders/{id}/warranty` | — devolve `days`, `endsAt`, `eligible`, `code`, `returnId`, `returnStatus` e `disputeId` | 403 `NOT_ORDER_BUYER`, 404 `ORDER_NOT_FOUND` | Não existe no `main`. Veja a nota sobre a branch da EDTS-470 abaixo da tabela. |
| 032, 034 e 035 | `POST /media` | multipart com `purpose=DISPUTE_EVIDENCE` e `file` (`video/mp4`, `video/webm` ou `video/quicktime`, até 30 s e 50 MB); devolve `{mediaId, url}` no bucket `disputes-laudos` (ADR-11) | 413 `EVIDENCE_TOO_LARGE`, 422 `EVIDENCE_TOO_LONG` | As fotos já usam esta rota. O backend da EDTS-470 recebe o vídeo como `video_url` e espera que ele já tenha subido. |
| 032 e 034 | `POST /orders/{id}/evidences` | `{kind: "VIDEO" \| "PHOTO", mediaId, url, sizeBytes, durationMs}` ou `{kind: "TEXT", tag: "SERIAL", text}`. A `url` é a que o `/media` devolveu, nunca o caminho do aparelho | 413 `EVIDENCE_TOO_LARGE`, 422 `EVIDENCE_TOO_LONG`, 422 `VALIDATION_ERROR`, 422 `PII_OR_CONTACT_DETECTED` | Não existe no `main`. Veja a nota sobre a branch da EDTS-470 abaixo da tabela. |
| 032 | `POST /orders/{id}/returns` | `{reason: "NAO_LIGA" \| "SERIAL_DIVERGENTE" \| "DEFEITO_NAO_INFORMADO", description, serialNumber, evidenceIds}` | 409 `RETURN_ALREADY_OPEN`, 409 `DISPUTE_ALREADY_OPEN`, 422 `ORDER_NOT_DELIVERED`, 422 `WARRANTY_EXPIRED`, 422 `EVIDENCE_REQUIRED` com `errors: [{field, message}]`, 422 `PII_OR_CONTACT_DETECTED` | Não existe no `main`. Veja a nota sobre a branch da EDTS-470 abaixo da tabela. Nenhuma migration tem tabela de devolução. |
| 033 | `GET /returns/{id}` | — status `AGUARDANDO_VENDEDOR`, `ACEITA`, `RECUSADA`, `EM_DISPUTA` ou `DEFERIDA_REVELIA` | 404 `RETURN_NOT_FOUND` | Não existe no `main`. Veja a nota sobre a branch da EDTS-470 abaixo da tabela. |
| 034 | `POST /orders/{id}/disputes` | `{type, desiredSolution: "ESTORNO_TOTAL" \| "TROCA", description, evidenceIds, requestTechnician}` | 409 `DISPUTE_ALREADY_OPEN`, 409 `RETURN_PENDING`, 422 `ORDER_NOT_DELIVERED`, 422 `WARRANTY_EXPIRED`, 422 `VALIDATION_ERROR` com `errors`, 422 `PII_OR_CONTACT_DETECTED` | Não existe no `main`. Veja a nota sobre a branch da EDTS-470 abaixo da tabela. `escrow.disputes` (0003) existe e o enum `dispute_status` bate com o que o app mostra. |
| 030 e 031 | `GET /disputes` e `GET /disputes?orderId=` | — devolve `{data: [{id, number, orderId, status, createdAt}]}` das disputas em que o usuário é comprador ou vendedor | — | Não existe no `main`. Veja a nota sobre a branch da EDTS-470 abaixo da tabela. É por aqui que o app sabe que o pedido está em disputa, já que o pedido não traz `disputeId`. |
| 035 | `GET /disputes/{id}` e `POST /disputes/{id}/evidences` | o `POST` usa o mesmo corpo da evidência do pedido | 404 `DISPUTE_NOT_FOUND`, 409 `DISPUTE_CLOSED` e os erros da evidência | Não existe no `main`. Veja a nota sobre a branch da EDTS-470 abaixo da tabela. |
| 050 | `GET /esg/me` | `period` (`MONTH`, `QUARTER`, `YEAR`, `ALL`; padrão `YEAR`) | 400 `INVALID_PERIOD` | PR #66 (`feat/EDTS-445-esg-e-ong-do-banco`). No `main` não responde (o `esg.py` fica fora do router da v1). A #66 devolve o mesmo formato do app, mas só conta **vendas** (`escrow.orders` em `IN_CUSTODY` ou `COMPLETED`): `sources.donations` e `sources.ecopoint` vêm zerados, `items` é igual a `transactions` e `regionPercentile` é sempre `null` (sem base regional, ADR-04). O mock imita isso e o app esconde a frase do percentil quando vem `null`. |
| 050 | `GET /esg/methodology` | — | — | PR #66. Lê `public.esg_lca_factors` (0005): versão `v1.0-2026`, `updatedAt` `2026-01-01` e 8 categorias (entra "Cooler de CPU"). O app mostra a versão como vier, sem pôr outro "v" na frente. |
| 051 | `GET /ong/requests` e `GET /ong/requests/{id}` | `cursor` e `limit` (padrão 20; o mock usa 2 para testar o "Carregar mais"); o detalhe traz `compatibleItems` | 404 `REQUEST_NOT_FOUND` | PR #66, lendo `public.ong_requests` (0020, PR #62). `ong.distanceKm` vem sempre `null` (o servidor não sabe onde a pessoa está), então o app só mostra a distância se ela vier. Status do pedido: `ABERTO`, `CONCLUIDO`, `ENCERRADO` ou `CANCELADO`. `received` só sobe quando a entrega é confirmada. |
| 051 | `POST /ong/requests/{id}/donations` | `{offerId, message}` com `Idempotency-Key`; devolve 201 `{id, requestId, offerId, protocolCode, status: "AGUARDANDO_ENTREGA", coinsEarned: 0, coinsOnDelivery: 15, createdAt}` | 400 `IDEMPOTENCY_KEY_REQUIRED`, 404 `OFFER_NOT_FOUND`, 404 `REQUEST_NOT_FOUND`, 409 `REQUEST_FULFILLED`, 409 `ITEM_NOT_AVAILABLE`, 422 `ITEM_NOT_COMPATIBLE`, 422 `PII_OR_CONTACT_DETECTED` | PR #66, gravando em `public.ong_donations` (0020, PR #62). As moedas entram só no `POST /ong/donations/{id}/confirm-delivery` (ONG verificada ou moderação, via `private.confirmar_doacao_ong`), que o app não chama. A tela mostra `coinsOnDelivery` e o protocolo. O pedido fica cheio quando `received` mais as doações pendentes chegam na meta; o mock faz a mesma conta. |

**Garantia, devolução e disputa.** Na branch `EDTS-470_endpoint_de_garantia` (sem merge, dados em memória) tem `POST /garantia/solicitacoes`, `POST` e `GET /disputas`, `GET /disputas/{id}`, `/disputas/{id}/laudos` e `/disputas/{id}/escalonar`, com nomes e campos diferentes dos do app (`descricao`, `relato`, `videoUrl`, `photoUrls`; a lista vem sem `{data, meta}`). O grupo precisa combinar qual lado se adapta.

## Protocolo do QR (o mesmo do backend no `main`)

O app segue o contrato do backend no `main` (EDTS-411: `backend/app/security/qr_signature.py`, `backend/app/api/meetups.py` e `backend/app/services/meetups.py`). O mesmo código está na branch `EDTS-470_endpoint_de_garantia`. Antes o app tinha um formato próprio (`STY-QR`, `oid`/`sid`, `GET /qr-token`, `{jti, token, pin}`), que não conversava com esse servidor.

1. **Formato.** JWS compacto EdDSA (Ed25519), feito pelo PyJWT. Cabeçalho `{"alg":"EdDSA","kid":"<16 hex>","typ":"steely-delivery+jwt"}`. Payload `{v: 1, jti, orderId, meetupId, buyerId, sellerId, amountCents, iat, nbf, exp}`, sem nome nem endereço (RB-06).
2. **Validade.** `nbf` e `exp` são a janela do encontro: horário marcado ± `meetup_tolerance_minutes` (60 min por padrão).
3. **Chave pública.** `GET /qr/public-key` devolve `{keyId, algorithm, publicKey}` (32 bytes em base64). O `keyId` são os 16 primeiros caracteres do SHA-256 da chave. Como não existe login no backend ainda, o app busca a chave depois de entrar e sempre que lê um `kid` que não conhece (no máximo uma vez por minuto). Se o login um dia mandar `qrPublicKey` e `qrKeyId`, o app também guarda.
4. **Rotação.** O app guarda um mapa `kid → chave` no `STEELY_ED25519_PUB` do `expo-secure-store` e nunca troca uma chave já guardada.
5. **Emissão.** `POST /orders/{id}/qr-code`, só o comprador, com o encontro confirmado. Antes da janela cada chamada revoga o código anterior; com a janela aberta devolve o mesmo código. O `manualCode` é o token presencial de 6 números.
6. **O que o app confere offline**, nesta ordem: formato, `alg`, `typ` e `kid`; `v == 1`, `jti` e `orderId` presentes; assinatura com a chave do `kid`; `exp + 120 s` não passou; `nbf - 120 s` já chegou; janela de até 24 h; `orderId` é o pedido aberto; `sellerId` é o usuário logado; o `jti` ainda não foi lido neste aparelho (tabela `qr_lidos`).
7. **Confirmação.** `POST /orders/{id}/delivery-confirmation` com `Idempotency-Key` e `{qrPayload, scannedAt}`. O servidor recusa campos a mais, então a vistoria (série e teste) fica só no app.
8. **Leitura sem internet.** Se a confirmação chegar depois do fim da janela, o servidor aceita quando o `scannedAt` estava dentro da janela e a sincronização veio em até 72 h (`offline_sync_hours`, ADR-23). Isso casa com a fila de 72 h do app.
9. **Token presencial.** Mesmo `POST` com `{manualCode}`. Só funciona com internet. Depois de 5 erros (`qr_manual_max_attempts`) o código é revogado.
10. **Efeito.** O pedido vai para `IN_CUSTODY`, com `deliveredAt` pela hora do servidor e 7 dias de custódia (ADR-03).

O mock entra no app só em modo de desenvolvimento: o `_layout.tsx` e o scanner carregam `src/mock` e `src/mockEntrega` com `require` dentro de `if(__DEV__ && USAR_MOCK)`, e o build de release não leva o mock nem a semente de teste.

## Decisões

| Assunto | Fontes | O que o app faz |
|---|---|---|
| Quem lê o QR | UC-06, ADR-24 e BPMN P34: o vendedor escaneia o QR do comprador. Decisão do Rafael. | O comprador gera e mostra; o vendedor lê no 020. Se o QR não for para o usuário logado (`sellerId`), dá `NOT_ORDER_SELLER` no aparelho; o servidor responde `FORBIDDEN`. |
| Vídeo da evidência | ADR-11: um endpoint `/media` e o bucket `disputes-laudos`. EDTS-470: o laudo recebe `video_url`, um arquivo que já subiu. | O app sobe o vídeo em multipart no `/media` (`src/video.ts`), tenta de novo uma vez se a rede cair, não sobe o mesmo vídeo duas vezes e manda na evidência só o `mediaId` e a `url`. O mock recusa evidência com caminho do aparelho. |
| Formato e validade do QR | ADR-24 e RB-07 (Ed25519, `jti` único, prazo). Primeira versão do app: formato próprio com 10 min. Backend no `main` (EDTS-411): `steely-delivery+jwt` com a janela do encontro. | Segue o backend, com `tweetnacl`. Decisão minha: o app aceita 120 s de folga no `exp` e no `nbf` para relógio errado e recusa janela acima de 24 h (`FOLGA` e `VALIDADE_MAXIMA` em `src/qr.ts`). A conferência roda em poucos ms; a meta é 150 ms (ADR-24). |
| Chave por `kid` e rotação | ADR-24 fala de uma chave só. Decisão do Rafael: rotação só adiciona `kid`; `kid` conhecido com outro valor dá `QR_KEY_CONFLICT`. | Mapa `kid → chave`. `kid` desconhecido faz o app buscar `GET /qr/public-key`, no máximo uma vez por minuto; sem conseguir, `QR_KEY_UNKNOWN`. O `QR_KEY_CONFLICT` sai do `salvarChavePublica`: no login vira um alerta. Na busca em segundo plano, um `kid` que já está na memória é ignorado sem erro. Um valor antigo só com a chave (sem mapa) é lido como `k1`, que não bate com nenhum `kid` do servidor; o app busca a chave nova. |
| Quando começa a custódia | ADR-03: o valor fica retido quando o QR é validado; `custodia_libera_em = entregue_em + 168 h`. Decisão do Rafael. | Antes da leitura o pedido está em `AWAITING_MEETUP` e as telas 029, 030 e 031 mostram "Valor reservado". Depois da leitura, "Em custódia" com a data de liberação que vem da API. |
| Hora que vale para o QR offline | ADR-03 e ADR-23: `entregue_em` é a hora do servidor; a do celular é só auditoria. Decisão do Rafael: a validade também é conferida pela hora do servidor. | Leitura feita sem internet dentro da janela é aceita se chegar ao servidor em até 72 h (`scannedAt` na janela). Só volta 422 `QR_EXPIRED`, como erro final, quando a leitura foi fora da janela ou passou das 72 h; aí a tela pede um QR novo ou o token presencial com internet. Veja a contradição com a fila de 72 h abaixo. |
| Fila offline | ADR-23 e ADR-14. Decisão do Rafael: `pending_mutations` com `Idempotency-Key`, `Retry-After` em 429 e 503, 4xx definitivo sai da fila menos 408, 429 e 409 `IDEMPOTENCY_IN_PROGRESS`. | A leitura grava `qr_lidos` e a mutação na mesma transação, com chave UUID v4 gerada na hora. Na fila: 2xx sai e guarda a resposta; 409 `IDEMPOTENCY_IN_PROGRESS` espera o `Retry-After` (2 s se não vier) sem contar tentativa; 429 e 503 usam o `Retry-After` (cabeçalho ou `retryAfter` no corpo) e, sem ele, o backoff de 2^n × 2 s com variação de 20%, no máximo 5 min; 401 para a fila e mantém o item. Como combinado (e igual à fila da [EDTS-416](DECISOES-EDTS-416.md)): qualquer 4xx, menos 408, 429 e `IDEMPOTENCY_IN_PROGRESS`, sai da fila como erro final e guarda o código para a tela mostrar, assim como os códigos `QR_EXPIRED`, `QR_SIGNATURE_INVALID`, `QR_ALREADY_USED`, `QR_ORDER_MISMATCH`, `QR_REVOKED`, `QR_NOT_YET_VALID`, `FORBIDDEN` e `IDEMPOTENCY_KEY_REUSED`. 5xx e 408 tentam de novo com backoff. Passou de 72 h, sai sem chamar a rede com `QUEUE_EXPIRED`. |
| Regra de 4xx no checkout e no token | Mesma decisão do Rafael. | No checkout (`definitivo`), qualquer 4xx descarta a chave, menos 401, 408, 429 e 409 `IDEMPOTENCY_IN_PROGRESS`, que reenviam com a mesma chave. No token presencial, qualquer 4xx descarta a chave menos o 429. |
| Leitura recusada pelo servidor | ADR-23 manda descartar o item no `IDEMPOTENCY_KEY_REUSED`. | No erro final o app apaga o `qr_lidos` daquele `jti` (menos no `QR_ALREADY_USED`), para o mesmo QR poder ser lido de novo, e guarda o erro para a 026 mostrar. |
| Sair da conta com fila cheia | ADR-23 manda apagar a fila na limpeza. | No logout o app tenta mandar a fila por até 3 s e depois avisa quantas confirmações foram apagadas sem chegar ao servidor. |
| Sincronização em andamento ao sair | Auditoria ECC de 01/12: um `/sync/pull` que voltava depois do logout regravava os dados da conta anterior. | Ao sair, `encerrarSessao()` marca a sessão como encerrada antes de apagar o banco. Pull e envio da fila que ainda estavam no ar não gravam mais nada. |
| Token presencial | RB-07 diz que só vale a leitura do QR (veja contradições). | Alternativa de 6 números para câmera ruim, só com internet. Sem sinal, a mensagem manda ler o QR. |
| QR do comprador sem sinal | ADR-23 só fala da leitura offline. | O último QR gerado fica no `sync_info` e abre sem internet enquanto não vence. Vencido, é apagado. Com internet, gera outro sozinho quando a contagem chega a zero. |
| Vistoria | Protótipo 026 e ADR-06 (número de série). | Os dois itens são obrigatórios antes de confirmar, mas ficam só no app: o backend recusa campos a mais no corpo. |
| Escrow simulado | ADR-03. Decisão do Rafael: 028 a 031 com escrow simulado. Backend da EDTS-411: gateway sandbox (`ASAAS_SANDBOX` por padrão). | Nenhum valor real é cobrado. PIX ou cartão "final 4242 (simulado)", à vista e com taxa zero. Saldo da carteira e parcelamento saíram porque o backend não aceita. |
| Moeda ESG no checkout | ADR-10: 1 moeda = R$ 0,01, limite de 15% e 500 moedas. Backend da EDTS-411: mesma regra. | O servidor calcula o máximo em `maxCoinsDiscount` (o menor entre as moedas do usuário, 500 e 15% do valor); o mock faz essa conta. É tudo ou nada: o botão liga ou desliga o abatimento. O vendedor recebe o valor cheio (`amountCents`) e o comprador paga `paidCents`. |
| Evidências da garantia e da disputa | ADR-06: relato, vídeo e número de série obrigatórios. | O app exige os três na 032 e na 034. O mock só exige o vídeo na garantia; na disputa ele aceita sem vídeo, mas o app não deixa enviar. |
| Vídeo | Protótipos 032 e 034 pedem vídeo. A ADR-11 e a ADR-27 dão o limite: MP4 ou WebM, até 30 s e 50 MB. | Até 30 s e 50 MB, escolhido da galeria pelo `expo-image-picker`. Sem tamanho conhecido o vídeo é recusado. Aceita MP4, WebM e também MOV (`video/quicktime`), que é o formato que o iPhone grava; o MOV é proposta minha e o backend precisa aceitar ou o app converte antes. Outro formato mostra "Use um vídeo MP4, WebM ou MOV." |
| Solução da disputa | ADR-06 fala em estorno. O protótipo 034 mostra estorno total e troca. | O app manda `desiredSolution` `ESTORNO_TOTAL` ou `TROCA`, seguindo o protótipo. A troca não tem fluxo no backend ainda: o moderador decide fora do app. |
| Prazos da garantia e da disputa | ADR-06: 7 dias de garantia, 3 dias para o vendedor responder, 5 dias para a defesa, estorno com dois moderadores. | O app mostra os prazos que vêm da API. No mock: sem resposta em 3 dias a garantia vira `DEFERIDA_REVELIA`; disputa só abre depois que o vendedor recusa a garantia (`RETURN_PENDING`); o moderador tem 72 h, que bate com os 3 dias de mediação da ADR-06. |
| Doação para ONG | ADR-22, protótipo 051 e PR #66. | O item doado é um anúncio meu, ativo ou pausado, da categoria pedida. A doação fica `AGUARDANDO_ENTREGA` com `coinsEarned: 0`, e as 15 moedas (`coinsOnDelivery`) só entram quando a ONG ou a moderação confirmam a entrega. Até lá a doação não conta no ESG. |
| Pedido em disputa | Backend da EDTS-411: `OrderOut` sem `disputeId` e sem status `DISPUTED`; o `Order` tem `has_open_dispute`, mas ele não sai na resposta. A disputa ainda não tem rota no backend. | As telas 030 e 031 buscam a disputa pelo lado da disputa (`GET /disputes` na lista, `GET /disputes?orderId=` no detalhe) e mostram "Em disputa", o quadro "Bloqueado" e o botão "Ver disputa" quando existe uma disputa que não está `RESOLVIDA_COMPRADOR`, `RESOLVIDA_VENDEDOR` nem `ENCERRADA`. Se essa busca falhar (contra o backend de hoje, `GET /disputes` dá 404), as telas não tratam como "sem disputa": escondem "Abrir disputa", "Solicitar garantia" e a data de liberação da custódia e mostram "Não deu para conferir se há disputa.". Abrir disputa não muda mais o status do pedido no mock. Deu para tirar o `DISPUTED` sem quebrar tela, então ele saiu. |
| URL da API | ADR-13. | Fora do modo de desenvolvimento, o app não abre se a URL não for `https://` (`conferirUrl` no `config.ts`). |

## Contradições encontradas

Só registrado aqui, nada foi decidido pelo grupo.

| Assunto | Fontes | O que o app faz |
|---|---|---|
| Fila de 72 h x janela do QR | ADR-23 e ADR-14: a mutação pode ficar 72 h offline. Backend no `main`: aceita QR vencido se o `scannedAt` estava na janela e a sincronização veio em até 72 h. | A leitura offline confirma mesmo depois do fim da janela, dentro das 72 h. Passou disso, a fila descarta com `QUEUE_EXPIRED`. |
| Número das telas e dos casos de uso | `Prototipo_Alta_Fidelidade_Telas.md`: 020 Scanner com UC-11, 026 Confirmação, 028 Checkout com STY028, 027 Rastreamento. ADR-03, ADR-24 e UC-06: STY027 é o QR e STY028 a validação; UC-11 é o chat. | Os números de tela seguem o catálogo; o comportamento segue as ADRs e o UC-06. |
| Token presencial | RB-07: a entrega só pode ser confirmada pela leitura do QR. | O app tem o token de 6 números como plano B, só online. **Precisa confirmar com o grupo.** |
| Moedas no checkout | ADR-10 coloca o limite de 15% e 500 moedas no desconto de serviços internos (STY043 e STY044), não na compra de peça. RB-09 e ADR-10 proíbem converter moeda em dinheiro. | Usa a mesma regra no abatimento da compra. Pode esbarrar na RB-09. |
| Status da custódia | ADR-03, migration 0003 e backend da EDTS-411: `RETIDO`, `LIBERADO` e `ESTORNADO`, sem um estado de "reservado"; antes da leitura do QR o `custodyReleaseStatus` é `AGUARDANDO_QR`. O backend não tem status `DISPUTED` no pedido. | A tela decide "reservado" pelo `status` do pedido (`AWAITING_MEETUP`). O `DISPUTED` saiu do mock: o pedido em disputa continua `IN_CUSTODY`, como no backend (que só marca `has_open_dispute` por dentro e não devolve esse campo). |
| Garantia | Protótipos 032 e 033 têm devolução com protocolo. Nenhuma migration tem tabela de devolução, só `escrow.disputes`. | Segue o protótipo, com protocolo `GAR-xxxx` e as rotas `/returns`. |
| Contrato do ESG | `esg.py`: `de` e `ate`, snake_case, `/esg/metodologia`. ADR-13: camelCase. `ong.py`: `/ong/doacao` já confirmada e com doação de moedas. | Segue a ADR-13 e o protótipo 051: `period`, camelCase, `/esg/methodology` e doação de item que espera a entrega. A PR #66 reescreveu o `esg.py` e o `ong.py` nesse formato. |
| Chave pública | ADR-24: uma chave em `STEELY_ED25519_PUB`. | Mesmo nome, mas guardando um mapa por `kid` para a rotação. |
| Chave do QR no login do mock | Mock da EDTS-415: o login mandava uma chave de exemplo só com zeros (`'A'.repeat(43) + '='`), sem `qrKeyId`. | O login do mock agora manda a chave pública real do `mockEntrega` com o `qrKeyId` do mock (16 hex, como no backend). Quem tem a chave antiga guardada precisa sair e entrar de novo (veja "Como testar"). |
| Banco local | ADR-23: WatermelonDB. | `expo-sqlite`, já explicado em [DECISOES-EDTS-383.md](DECISOES-EDTS-383.md). A fila e o `qr_lidos` estão nele. Depois do rebase em cima da EDTS-416, a migração junta as colunas das duas tasks e o banco fica no `PRAGMA user_version` 3, conferindo coluna por coluna, para funcionar em aparelho que já tinha a versão 1 (416) ou a 2 (445). |
| Tempo limite da API | Auditoria ECC de 01/12: o `chamar` do `src/api.ts` não tinha limite de tempo. | Toda chamada pelo `chamar` desiste em 15 s (`TEMPO_LIMITE`) e cai no mesmo caminho de "sem conexão" (o QR guardado aparece e o PIN avisa que precisa de internet). Envio de arquivo (`FormData`: fotos, avatar e o vídeo de até 50 MB da garantia e da disputa) fica sem esse limite, porque um vídeo em 4G passa de 15 s. A entrada da entrega (5 s) e o envio da fila no logout (3 s) continuam com o limite menor deles. |

## Auditoria de 01/12

Corrigido, com teste, depois de abrir o app no Expo Go e de uma revisão do ECC:

- Limite de 15 s nas chamadas, sem cortar envio de arquivo (linha "Tempo limite da API").
- Rede lenta que passa do limite agora conta como sem internet: o comprador vê o QR guardado e o token presencial avisa que precisa de internet, em vez de mostrar "Aborted".
- Sair da conta com sincronização no ar não regrava mais os dados da conta anterior (linha "Sincronização em andamento ao sair").
- A fila offline tenta de novo sozinha (backoff até 5 min) quando o servidor não responde, mesmo com o aparelho conectado. Antes ela só andava ao voltar a internet ou ao abrir o app.
- "Voltar ao pedido", depois de confirmar a entrega, volta para o pedido e não para o scanner.
- Tela do QR bloqueia print e fica acesa.

Depois, numa revisão de código:

- A entrega (`/entrega/{id}`) espera a sessão abrir antes de decidir entre QR e scanner. Se não der para saber o papel, mostra erro com "Tentar de novo" em vez de mandar o vendedor para o QR do comprador.
- Erro ao buscar a disputa não vira mais "sem disputa" (linha "Pedido em disputa").
- Na 031, a etapa do encontro também fica feita com o encontro `CONCLUIDO`, que é o status depois da leitura do QR.

## O que ficou de fora

- Campo `escrowStatus` (`RESERVADO` ou `EM_CUSTODIA`) no mock de pedidos. A 031 já lê esse campo se vier, mas hoje a UI decide pelo `status`.
- Resposta do vendedor à garantia e defesa na disputa dentro do app. No mock só dá para simular pelos helpers `responderGarantia` e `vencerPrazoGarantia`.
- Escalar a disputa para o nível 2 (ADR-06) e o laudo do Técnico Parceiro, que hoje é só um pedido marcado.
- Avaliar a compra (037) e cancelar o pedido (036). O botão de avaliar aparece como "em breve".
- Termo de Doação em PDF e certificado ESG em imagem. O certificado é compartilhado como texto.
- Cashback em moedas bloqueado até o fim da garantia (ADR-10).

## Como testar

```bash
cd mobile
npm test
npx tsc --noEmit
```

Quando esta parte foi entregue, `npm test` rodava 37 suítes e 624 testes (o número cresce com as outras tarefas). As da EDTS-445 são `qr`, `entrega`, `pedidos`, `disputas`, `esg`, `video` e a parte nova da `bateria-offline` (backoff, `Retry-After`, erros finais e migração do banco). Para abrir no celular, `npx expo start` com `EXPO_PUBLIC_USAR_MOCK=sim` no `.env` e o Expo Go.

Deep links úteis (`steely://...` ou pelo `router`):

| Link | O que mostra |
|---|---|
| `/entrega/o1` | Usuário de teste como comprador: QR de entrega e token presencial. |
| `/entrega/o5` | Usuário de teste como vendedor: scanner. Toque em "Usar QR de teste do comprador (mock)" e depois em "Validar QR". O token presencial do o5 é o mesmo que aparece no `/entrega/o1`. |
| `/checkout/v1` | Checkout de um anúncio ativo. |
| `/pedidos` | Meus pedidos. |
| `/pedidos/o2` | Pedido em custódia, com garantia aberta para pedir. |
| `/garantia/o2` | Solicitar garantia. |
| `/disputa/abrir/o2` | Abrir disputa. |
| `/disputa/d142` | Disputa em mediação. |
| `/esg` | Dashboard ESG. |
| `/esg/doar/r1` | Doação para um pedido do mural. |

**Se o QR de teste der "Assinatura inválida":** quem já entrou no app com o mock antigo (EDTS-415 ou 416) pode ter chaves velhas guardadas. Saia da conta e entre de novo: o logout apaga as chaves e o login guarda a nova.

Para ver a fila offline: abra o `/entrega/o5`, ponha o celular em modo avião, valide o QR de teste e confirme. A 026 mostra a confirmação guardada; ao voltar a internet ela é enviada sozinha ou pelo "Enviar agora".

## Dependências novas

Instaladas com `npx expo install`, para ficar na versão do Expo SDK:

| Pacote | Versão | Para quê |
|---|---|---|
| `tweetnacl` | `^1.0.3` | Conferir a assinatura Ed25519 do QR no app e assinar no mock. |
| `react-native-qrcode-svg` | `6.3.54` | Desenhar o QR do comprador. |
| `react-native-svg` | `15.16.0` | Dependência do `react-native-qrcode-svg`. |
| `expo-crypto` | `~58.0.9` | `randomUUID` para o `jti` do mock e as `Idempotency-Key`. |
| `expo-screen-capture` | `~58.0.6` | Bloquear print e gravação da tela do QR do comprador. |
| `expo-keep-awake` | `~58.0.4` | Não deixar a tela do QR apagar enquanto está aberta. |

O `app.json` mudou só o texto da permissão da câmera, que agora fala também da leitura do QR da entrega. O `jest.setup.js` ganhou mocks do `expo-crypto`, do `react-native-qrcode-svg` e do `expo-camera`.

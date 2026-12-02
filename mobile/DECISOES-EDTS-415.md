# Decisões da EDTS-415 (feed, busca, chat, propostas, leilão e notificações)

[← Mobile](README.md)

O que o app faz quando as fontes não batem ou não dizem nada. Cada linha pode mudar quando o grupo decidir. Tudo roda em cima do mock (`src/mock.ts`, `src/mockLeilao.ts` e `src/mockAvisos.ts`) enquanto as rotas do backend não existem. As propostas, o chat e as notificações já seguem o backend da EDTS-411 (`backend/app/api/proposals.py`, `chat.py` e `notifications.py`, no `main`).

## Onde foi pesquisado

- Jira EDTS-415 e EDTS-410.
- Requisitos e regras: [Requisitos_Steely.md](../01-planejamento/Requisitos_Steely.md), [Regras_de_Negocio.md](../01-planejamento/Regras_de_Negocio.md), [Especificacao_de_Casos_de_Uso.md](../01-planejamento/Especificacao_de_Casos_de_Uso.md), [Diagrama_de_Casos_de_Uso.md](../01-planejamento/Diagrama_de_Casos_de_Uso.md) e [Diagrama_de_Atividades_BPMN.md](../01-planejamento/Diagrama_de_Atividades_BPMN.md).
- Documento de requisitos original: [documento-de-requisitos-v2.docx](../01-planejamento/originais/documento-de-requisitos-v2.docx) (o RF-15 de lá é diferente do RF-15 do `Requisitos_Steely.md`).
- ADRs: [ADR-02](../02-adrs/md/ADR-02_Censura_de_Dados_Pessoais_e_Contatos.md), [ADR-13](../02-adrs/md/ADR-13_Contrato_e_Versionamento_da_API.md), [ADR-14](../02-adrs/md/ADR-14_Idempotencia.md), [ADR-15](../02-adrs/md/ADR-15_Concorrencia_dos_Lances.md), [ADR-21](../02-adrs/md/ADR-21_Integracao_de_Captcha.md), [ADR-23](../02-adrs/md/ADR-23_Offline_First.md) e [ADR-25](../02-adrs/md/ADR-25_Notificacoes_Push.md).
- Protótipos: [001](../docs/05-design/prototipos/html/001-home-feed.html), [002](../docs/05-design/prototipos/html/002-central-de-notificacoes.html), [041](../docs/05-design/prototipos/html/041-verificacao-captcha.html), [042](../docs/05-design/prototipos/html/042-criar-leilao.html) e o [Prototipo_Alta_Fidelidade_Telas.md](../01-planejamento/Prototipo_Alta_Fidelidade_Telas.md). As telas 014 a 018, 022 a 024 e 043 estão nas branches `docs/EDTS-2xx` do repositório do site.
- Banco: [0002](../supabase/migrations/0002_edts_376_ofertas_leiloes_chat_storage.sql) (leilões, lances e chat), [0003](../supabase/migrations/0003_edts_412_escrow_coin_ledger_place_bid.sql) (`place_bid`) e [0005](../supabase/migrations/0005_sprint14_017_esg_daas_pg_cron_outbox.sql) (outbox e fechamento de leilão pelo pg_cron).
- Backend: a fundação da EDTS-374 (`EDTS-374_fundacao_fast_api`, prefixo `/api/v1` com `/health` e `/me`) já está no `main`, junto com as rotas da EDTS-411. A branch `feat/EDTS-373-endpoints-anuncios-postgis-webp` (arquivo `anuncios.py`, com os dados guardados em memória) continua sem merge, e o `main` não tem rota de anúncio. Os arquivos de `/esg`, `/ong`, `/lgpd` e `/daas` em `backend/app/api/v1/endpoints/` não são usados aqui e ficam fora do router da v1.

## O que foi feito, por tela

| Tela | Onde | O que faz |
|---|---|---|
| 001 Feed | `app/(abas)/inicio.tsx` | Feed com chips de categoria, boost primeiro, rolagem infinita por cursor, puxar para atualizar e o sino com o número de não lidas. |
| 014 e 015 Busca | `app/(abas)/buscar.tsx` | Texto, categoria, estado, faixa de preço e raio (5, 10, 25, 50 e 100 km). Ordena por mais próximos, menor ou maior preço. Sem resultado, sugere aumentar o raio. |
| 016 Detalhes | `app/detalhes/[id].tsx` | Fotos, preço, estado, bairro e distância. Botões de conversar e fazer proposta. Se o anúncio estiver em leilão, leva para o leilão. |
| 017 Vendedor | `app/vendedor/[id].tsx` | Perfil público do vendedor e os anúncios ativos dele. |
| 018 Categorias | feed e busca | Virou os chips de categoria do feed e o filtro da busca, não uma tela separada. |
| 022 Chat | `app/(abas)/chat.tsx` e `app/conversa/[id].tsx` | Lista de conversas e conversa com o card da proposta mais recente (campo `proposal` do `ChatOut`). A conversa atualiza mensagens e cabeçalho a cada 5 s só enquanto está na tela, porque ler `/messages` marca as mensagens como lidas no backend; resposta que chega atrasada é descartada. Se `/messages` dá erro na abertura, aparece "Não deu para carregar as mensagens." no lugar do convite para a primeira mensagem. A lista recarrega quando a tela volta ao foco e é ordenada pelo `updatedAt` no app (a mais recente em cima), porque o backend devolve na ordem de criação. Com `readOnly` a caixa de mensagem some e aparece o aviso de conversa só para leitura. |
| 023 Enviar proposta | `app/proposta/[id].tsx` | Valor até o preço anunciado, entrega em ponto seguro e mensagem opcional. A proposta vale 24 h. Depois de enviar, abre a conversa do anúncio (`/conversa/nova?anuncio=`). |
| 024 Propostas recebidas | `app/propostas.tsx` | Abas Pendentes, Aceitas e Encerradas (recusada, cancelada ou expirada). Aceitar, recusar e contrapropor só quando é a vez do vendedor (`awaiting`). O título e o preço vêm do `GET /offers/{id}`; o nome do comprador não vem do backend e aparece só "Comprador". |
| 041 Captcha | modal dentro de `app/leilao/[id].tsx` | Desafio de marcar as peças de hardware, com opção de código convencional. Três erros cancelam o lance. |
| 042 Criar leilão | `app/leilao/criar.tsx` | Sai de "Meus anúncios" (`/leilao/criar?anuncio=...`). Título, lance inicial, incremento, abertura, duração e prorrogação automática (sempre ligada, porque o banco não guarda essa opção). |
| 043 Leilão | `app/leilao/[id].tsx` | Cronômetro acertado pelo `serverTime`, lance atual, histórico, botões de incremento, aviso de prorrogação e resultado no fim. Escuta o Supabase Realtime e busca de novo a cada evento; sem o canal, busca a cada 5 s. |
| 002 Notificações | `app/notificacoes.tsx` | Filtros Todas, Negociações, Anúncios e Conta (`NEGOCIACOES`, `ANUNCIOS` e `CONTA` na API), marcar uma ou todas como lidas e abrir a tela certa ao tocar, calculada pelo `referenceType` e pelo `referenceId` (`rotaDoAviso` em `src/notificacoes.ts`). |
| Push | `src/notificacoes.ts` | Pede permissão, pega o token da Expo, registra no backend e abre a tela do `data.url` ao tocar. Só abre rotas de uma lista fixa. Ao sair da conta, apaga o token no backend. O aviso de token novo (`addPushTokenListener`) só registra de novo quando o token do aparelho muda de verdade: o próprio pedido do token dispara esse aviso, e sem essa trava o app ficava registrando em loop (achado testando no Expo Go). A última notificação tocada só abre uma vez por execução do app, para não reabrir a de outra conta depois de trocar de usuário. |

## Rotas que o app espera x backend

Todas no prefixo `/api/v1` (ADR-13), com camelCase, listas no formato `{data, meta: {nextCursor, limit, hasMore}}` e erros RFC 9457 (`type`, `title`, `status`, `detail`, `code`, `correlationId`). Valores em centavos.

| Tela | Rota que o app chama | Corpo ou query | Erros que o app trata | Backend hoje |
|---|---|---|---|---|
| 001 | `GET /offers/feed` | `limit` (1 a 50), `category` (nome do app ou código), `cursor` (o `meta.nextCursor`, que é o id do último anúncio) | — | PR #71 (`feat/EDTS-415-offers-no-formato-do-app`). Impulsionados primeiro. Não manda `distanceKm` no feed. |
| 001 | `GET /notifications?limit=1` | lê só o `unreadCount` | — | Existe (EDTS-411, `backend/app/api/notifications.py`). Não tem rota só para a contagem. |
| 014 e 015 | `GET /offers/search` | `q`, `category`, `condition` (um dos 5 estados), `minPriceCents`, `maxPriceCents`, `radiusKm` (1 a 100), `sort` (`distance`, `price_asc`, `price_desc`), `lat`, `lon` (o app manda também `lng`, que o backend ignora), `cursor`, `limit` | 422 `VALIDATION_ERROR` | PR #71. Só calcula `distanceKm` e filtra pelo raio quando vem `lat` e `lon`. |
| 016 | `GET /offers/{id}` | — | 404 `NOT_FOUND` | PR #71. Traz `photos` (URLs), `specs` e `seller` com `trustScore` e `average` nulos (ainda não vêm do banco); o app esconde o que vier nulo. Soma uma visualização quando não é o dono. |
| 017 | `GET /users/{id}/profile` e `GET /users/{id}/offers` | — | 404 `NOT_FOUND` | `GET /users/{id}/offers` existe na PR #71 (só os ativos; id desconhecido devolve lista vazia). `GET /users/{id}/profile` não existe em nenhuma branch: sem ele, o app mostra só "Vendedor" e os anúncios. Depende do backend. |
| 022 | `GET /chats` | `cursor`, `limit`. `ChatOut`: `id`, `offer` (`id`, `title`, `priceCents`, `status`), `other` (`id`, `displayName`, `avatarUrl`), `buyerId`, `sellerId`, `contactsReleased`, `readOnly`, `unreadCount`, `lastMessage` (`MessageOut` ou `null`), `proposal` (`ProposalOut` mais recente ou `null`), `createdAt` e `updatedAt` | — | main sem `other`; PR #58 (`feat/EDTS-411-nome-no-chat-e-detalhe-do-encontro`) com `other` (sem perfil, `displayName` vem "Usuário Steely"). A lista e o topo da conversa mostram `other.displayName`; sem o campo, "Comprador" ou "Vendedor". O mock manda `other`. |
| 022 | `POST /chats` | `{offerId}`; devolve 201 quando cria e 200 quando a conversa já existia | 404 `NOT_FOUND`, 422 `OWN_OFFER`, 409 `OFFER_NOT_AVAILABLE` | Existe (`backend/app/api/chat.py`). |
| 022 | `GET /chats/{id}` e `GET /chats/{id}/messages` | `messages` aceita `cursor` e `limit` (padrão 50) e vem das mais novas para as mais antigas; o app inverte para mostrar. `MessageOut`: `id`, `chatId`, `senderId`, `content`, `createdAt` e `readAt` | 404 `NOT_FOUND` | Existe (`backend/app/api/chat.py`). Ler a página marca como lidas as mensagens da outra parte. |
| 022 | `POST /chats/{id}/messages` | `{content}` (1 a 2000) | 422 `VALIDATION_ERROR`, 422 `PII_OR_CONTACT_DETECTED`, 409 `CHAT_READ_ONLY` | Existe (`backend/app/api/chat.py`). Com a reserva para esse comprador ou com um pedido dele no anúncio (`contactsReleased`), o backend deixa passar contato. Com o anúncio `VENDIDA`, a conversa continua aberta só para o comprador que tem pedido; para os outros fica só leitura. O mock faz igual e devolve a lista na ordem de criação. |
| 023 | `POST /offers/{id}/proposals` | `{amountCents, deliveryMode: "PONTO_SEGURO", message}`; o backend também aceita `safePointId` e `tradeItem`, e campo a mais dá 422 | 404 `NOT_FOUND`, 409 `OFFER_NOT_AVAILABLE`, 409 `PROPOSAL_ALREADY_PENDING`, 422 `VALIDATION_ERROR`, 422 `OWN_OFFER`, 422 `PROPOSALS_NOT_ALLOWED`, 422 `TRADE_NOT_ALLOWED`, 422 `PROPOSAL_BELOW_MINIMUM`, 422 `PII_OR_CONTACT_DETECTED` | Existe (EDTS-411, `backend/app/api/proposals.py`). Devolve o `ProposalOut`, sem o id da conversa. |
| 024 e 022 | `GET /proposals?role=VENDEDOR` | `status` (`PENDENTE`, `ACEITA`, `RECUSADA`, `CANCELADA` ou `EXPIRADA`), `offer_id`, `cursor`, `limit`. `ProposalOut`: `offerId`, `buyerId`, `sellerId`, `amountCents`, `cashAmountCents`, `tradeDescription`, `tradeValueCents`, `deliveryMode`, `safePointId`, `message`, `status`, `awaiting`, `counterRounds`, `expiresAt`, `createdAt` e `updatedAt` | 422 `VALIDATION_ERROR` | Existe (EDTS-411, `backend/app/api/proposals.py`). Sem `meta.pending`: o 022 conta as pendentes com `awaiting: "VENDEDOR"`. Sem título do anúncio e sem nome do comprador. O filtro por anúncio é `offer_id`, em snake_case, ao contrário do camelCase da ADR-13 (divergência para o grupo combinar). O app ainda não usa esse filtro; quando usar, segue o backend. |
| 024 e 022 | `POST /proposals/{id}/accept`, `/reject` e `/counter` | `counter` manda `{amountCents, message}`. A contraproposta continua `PENDENTE`, troca o `awaiting` e soma `counterRounds` (até 3). `reject` de quem fez a última oferta vira `CANCELADA`. Aceitar cancela as outras pendentes do anúncio | 404 `NOT_FOUND`, 409 `PROPOSAL_NOT_PENDING`, 409 `PROPOSAL_NOT_YOUR_TURN`, 409 `COUNTER_LIMIT_REACHED`, 409 `OFFER_NOT_AVAILABLE`, 422 `VALIDATION_ERROR` | Existe (EDTS-411, `backend/app/api/proposals.py`). |
| 042 | `GET /offers/me` (acha o anúncio pelo `id` na lista) | — | 401 sem sessão. Se o `id` não está na lista, a tela mostra "Anúncio não encontrado." | PR #71. A 042 lia o `GET /offers/{id}`, que não traz `hasSchedule`. Agora lê a lista do `/offers/me`, que traz `title`, `priceCents`, `status`, `inAuction` e `hasSchedule`. Anúncio com encontro agendado continua sem poder virar leilão. |
| 042 | `POST /auctions` | `{offerId, title, startingPriceCents, minIncrementCents, startsAt, endsAt, antiSniping: true}`, com `Idempotency-Key` por intenção (mesmo padrão do checkout: a chave só muda quando o formulário muda ou quando vem uma resposta definitiva) | 400 `IDEMPOTENCY_KEY_REQUIRED`, 422 `VALIDATION_ERROR` com `errors: [{field, message}]`, 422 `PII_OR_CONTACT_DETECTED`, 404 `NOT_FOUND`, 409 `OFFER_NOT_AVAILABLE`, 409 `AUCTION_ALREADY_EXISTS` | PR #70 (`feat/EDTS-410-leiloes-e-lances-no-banco`). O `title` é obrigatório (5 a 120 letras, sem telefone), mas não é gravado: a resposta traz o título do anúncio. O `antiSniping` é aceito e ignorado, e a resposta sempre traz `enabled: true`. Por isso a 042 deixa a chave de prorrogação ligada e travada e avisa que o título do anúncio é o que aparece. |
| 043 | `GET /auctions/{id}` | — | 404 `AUCTION_NOT_FOUND` | PR #70. O app usa `currentPriceCents`, `minNextBidCents`, `antiSniping: {enabled, windowSeconds, extensionSeconds, maxExtensions}`, `extensions`, `isSeller`, `isLeading`, `winner`, `awaitingPickup` e `serverTime`. `AGUARDANDO_RESGATE` e `CANCELADO` do banco chegam como `ENCERRADO`; o `awaitingPickup` diz se o vencedor ainda vai retirar. |
| 043 | `GET /auctions/{id}/bids` | `limit` (1 a 50), `cursor` (o `meta.nextCursor`, que é um número) | 422 `VALIDATION_ERROR` | PR #70. |
| — | `GET /auctions` (lista) | — | — | Não existe em nenhuma branch. O app não usa: chega ao leilão pelo `auctionId` do anúncio (`GET /offers/{id}`, PR #71). |
| 043 | `POST /auctions/{id}/bids` | `{amountCents, lastSeenBid}`, com `Idempotency-Key` e, quando pedido, `X-Turnstile-Token` | 403 `CAPTCHA_REQUIRED`, 409 `BID_OUTDATED` (com `auction` no corpo), 409 `ALREADY_LEADING`, 409 `AUCTION_ENDED`, 409 `AUCTION_NOT_STARTED`, 422 `BID_TOO_LOW`, 422 `OWN_AUCTION`, 422 `IDEMPOTENCY_KEY_REUSED`; 403 `ELIGIBILITY_FAILED`, 409 `INSUFFICIENT_COINS_HOLD` e 503 `CAPTCHA_UNAVAILABLE` só pelo `detail` | PR #70. O backend traduz o `AUCTION_CLOSED` do `place_bid` para `AUCTION_ENDED`. O captcha vale a partir do 3º lance em 1 minuto. O middleware de idempotência grava as respostas 4xx (menos 401, 403 e 429): por isso o app troca a chave depois de qualquer resposta definitiva, senão o lance seguinte voltava com a resposta antiga ou com `IDEMPOTENCY_KEY_REUSED`. Depois do 403 do captcha a chave continua a mesma. |
| 002 | `GET /notifications` | `limit`, `category`, `cursor`; `unreadCount` fora do `meta` | — | Existe (EDTS-411, `backend/app/api/notifications.py`). Bate com o `NotificationOut`: o app e o mock usam as categorias `NEGOCIACOES`, `ANUNCIOS` e `CONTA`, leem `type`, `referenceType` e `referenceId` (não existe mais `route`) e o `unreadCount` fora do `meta`. Categoria fora dessas três dá 422 no mock. |
| 002 | `POST /notifications/{id}/read` e `POST /notifications/read-all` | `read-all` devolve `{updated}` | 404 `NOT_FOUND` | Existe (EDTS-411, `backend/app/api/notifications.py`). |
| Push | `POST /notifications/devices` | `{token, platform}` | 422 `VALIDATION_ERROR` | Não existe em nenhuma branch (conferido em 01/12). Nenhuma tabela guarda o token. |
| Push | `DELETE /notifications/devices/{token}` | — | — | Não existe em nenhuma branch. |

## Contradições encontradas

Só registrado aqui, nada foi decidido pelo grupo.

| Assunto | Fontes | O que o app faz |
|---|---|---|
| Anti-sniping | Cabeçalho da ADR-15, RF-15 do `Requisitos_Steely.md` e protótipo 042: últimos 60 s, +120 s, sem teto. Anexo da ADR-15, RF-15 do documento original, BPMN e Jira EDTS-410: últimos 3 min, +3 min, no máximo 10 prorrogações. A `place_bid` da migration 0003 usa 3 min, sem teto. | Segue o backend da PR #70 (a PR #18 usava outro contrato, em português e snake_case, e o app não segue): últimos 3 min, +3 min e `maxExtensions: 10` na resposta. Mas nem a PR #70 nem o `place_bid` limitam as prorrogações, e o mock faz igual. A tela do leilão lê `antiSniping.windowSeconds`, `extensionSeconds` e `maxExtensions` da API e deixa de dizer "até 10 vezes" quando o leilão já passou do teto. O teto de verdade depende do `place_bid` (Fabricio). |
| Incremento mínimo | ADR-15 e migration 0002: R$ 5,00 (500 centavos). RF-15 original: 3% do lance atual ou 10 moedas, o que for maior. Protótipo 043: R$ 20. | Mínimo de R$ 5,00 na criação; o vendedor escolhe o valor. O lance usa o `minNextBidCents` da API. |
| Moeda do lance | RF-15 original: só moedas virtuais. Protótipo 042: reais simulados. Migration: `amount_cents`. | Centavos de real. As moedas aparecem só como a taxa de 5 para participar, que o app não cobra (veja abaixo). |
| Status do leilão | ADR-15: `ACTIVE`. Migration 0002: `AGENDADO`, `ABERTO`, `ENCERRADO`, `CANCELADO` e `AGUARDANDO_RESGATE`. | Segue a migration. |
| Captcha no lance | ADR-21 só fala de login, cadastro, compra e formulários. | Extensão e decisão minha: na 3ª tentativa de lance em 60 s a API responde `CAPTCHA_REQUIRED` e o app abre o desafio do 041 e reenvia com `X-Turnstile-Token`. O desafio é local e só abre em modo de desenvolvimento; no build de release o app pede para dar o lance pelo site, como já faz o login. O Turnstile de verdade (em WebView) fica para depois. |
| Quem cria o leilão | Casos de uso: "Criação de leilão (admin)", no back-office web (STY036). Protótipo 042: tela do vendedor no app. | Fluxo do vendedor no app, a partir de "Meus anúncios". |
| Proposta em qualquer anúncio | RF-08 e UC-14: propostas e contrapropostas em ofertas de lotes, com reserva dos itens. O protótipo 023 (Enviar Proposta, ainda "a fazer" no guia) não limita a lotes. | Decisão minha: o app deixa mandar proposta em qualquer anúncio. A validade de 24 h vem do backend (`proposal_ttl_hours=24`, PRM-50, em `backend/app/core/config.py`), e é o backend que recusa com 422 `PROPOSALS_NOT_ALLOWED` quando o anúncio não aceita proposta. O app não reserva itens; isso fica com o backend. |
| Dados pessoais no chat | ADR-02: mascarar com `***` e entregar a mensagem. | O app recebe 422 `PII_OR_CONTACT_DETECTED`, não manda a mensagem e mostra o aviso. |
| Banco local | ADR-23: WatermelonDB. | `expo-sqlite`, já explicado em [DECISOES-EDTS-383.md](DECISOES-EDTS-383.md). |
| Push | O pedido da tarefa falava em FCM direto. ADR-25: Expo Push Service. | Segue a ADR: `getExpoPushTokenAsync`, e o backend manda para a Expo Push API. |
| Rota do token de push | ADR-25 não define. | `POST /notifications/devices` e `DELETE /notifications/devices/{token}`. Fugi de `/me/devices` porque no mock toda rota `/me/` exige o Bearer antes de qualquer coisa. **Proposta, precisa combinar com o backend.** |
| Tela antes da permissão | ADR-25: mostrar uma tela explicativa antes de pedir a permissão e instalar o `expo-device`. | Não foi feito: o app pede a permissão direto e não usa o `expo-device`. |
| Leilão ao vivo | ADR-15: Supabase Realtime na linha de `auctions`. | `src/tempoReal.ts` assina `UPDATE` em `public.auctions` (`id=eq.<leilão>`) e `INSERT` em `public.bids` (`auction_id=eq.<leilão>`). O evento só avisa; o app busca `GET /auctions/{id}` de novo para pegar o estado completo. Com o canal conectado a consulta cai para 30 s, e volta para 5 s se o canal cair ou não estiver configurado. No mock não abre conexão. |
| Tela ao tocar na notificação | O `NotificationOut` não tem rota, só `referenceType` e `referenceId`. Hoje o backend gera `PROPOSAL`, `ORDER`, `MEETUP`, `CHAT` e `OFFER`, todas na categoria `NEGOCIACOES`. | `PROPOSAL` abre `/propostas` (não tem tela de uma proposta só), `ORDER` abre `/pedidos/{id}`, `MEETUP` abre `/encontro/{id}` (o aviso `MEETUP_REQUESTED` manda o id do encontro e o backend não tem `GET /meetups/{id}`, então a tela do encontro procura esse id nos pedidos `AWAITING_MEETUP` do vendedor e, se não achar, nos do comprador), `CHAT` abre `/conversa/{id}` e `OFFER` abre `/detalhes/{id}`. Outro tipo, ou sem referência, só marca como lida. Os avisos de `ANUNCIOS` e `CONTA` do mock (`OFFER_PUBLISHED`, `OFFER_VIEWS` e `NEW_LOGIN`) são exemplo meu, o backend ainda não gera nenhum. O push continua com `data.url`. |
| Dados do push | Revisão de segurança (M1): o `data.notificationId` ia direto para o caminho do `POST /notifications/{id}/read`, com o Bearer da pessoa; um `../` mandava o pedido para outra rota. | O `notificationId`, os ids da `data.url` e o `referenceId` só valem com `[\w-]` e até 64 caracteres (`idValido` e `TAMANHO_ID` em `src/notificacoes.ts`). Fora disso o app não marca como lida e abre a central. |
| Formato da lista | ADR-13: `{data, meta}` em camelCase. EDTS-373: `{items, next_cursor, has_more, limit}` e nomes em português. | Segue a ADR-13. |

## Auditoria de 01/12

Corrigido, com teste, depois de abrir o app no Expo Go e de uma revisão do ECC:

- Registro do push em loop (descrito na linha "Push" acima).
- Central de notificações: ao voltar para a tela, a lista recarregava sem o filtro escolhido, com o chip ainda marcado. Agora o filtro fica guardado e a resposta de um filtro antigo é ignorada.
- Criar leilão e enviar proposta: dois toques rápidos podiam mandar o pedido duas vezes. Agora o segundo toque é ignorado enquanto o primeiro não termina.
- Prorrogação do leilão de 3 min, +3 min, como no backend (linha "Anti-sniping").
- Leilão no formato da PR #70: a 042 manda `Idempotency-Key` (antes dava 400), o título vai com até 120 letras e a prorrogação fica sempre ligada; a 043 troca a chave do lance depois de um erro definitivo e mostra "Aguardando a retirada" com o `awaitingPickup`.

## Revisão de 01/12

Corrigido, com teste, depois de uma revisão de código:

- O `_layout.tsx` montava as telas com a sessão ainda carregando. Num link aberto com o app fechado, a conversa, a entrega e o encontro calculavam o papel sem usuário (a conversa ficava presa em `role=VENDEDOR`). Agora o `_layout.tsx` mostra só um carregando enquanto a sessão abre, e a conversa refaz a busca do pedido quando o usuário muda.
- Conversa: resposta antiga do `GET /chats/{id}` não sobrescreve mais a nova; o intervalo de 5 s para fora de foco; erro em `/messages` mostra aviso.
- Lista de conversas ordenada pelo `updatedAt`.
- Mock do chat: contatos liberados também com pedido e conversa aberta para quem comprou o anúncio `VENDIDA`, como no backend.

## O que ficou de fora

- "Salvar busca" da 014.
- GPS real. A distância vem pronta da API.
- Chat em tempo real. Por enquanto a conversa busca de novo a cada 5 s.
- Chat: o `ChatOut` não traz nome, foto nem Trust Score da outra pessoa, então a lista e a conversa mostram só "Vendedor" ou "Comprador" (descoberto comparando o `buyerId` com o usuário logado). Quando o backend mandar esses dados, é só trocar o texto.
- Chat: proposta não vira mensagem no backend. O app mostra só a proposta mais recente da conversa (campo `proposal`), no fim da lista, e não o histórico de propostas e contrapropostas. Não há mensagens de sistema ("proposta aceita", "encontro marcado").
- Chat: o botão "Agendar encontro"/"Ver encontro" não vem do `ChatOut`. O app busca `GET /orders` e procura o pedido `AWAITING_MEETUP` do mesmo anúncio e do mesmo comprador da conversa. "Ver encontro" abre `/encontro/{id}?pedido={pedido}`, que lê o encontro pelo `GET /orders/{id}`. No mock, a lista de pedidos também traz o `meetup`, como o backend.
- Chat: a conversa carrega só a primeira página de mensagens (as 50 mais novas). É um limite: rolar para cima não busca as antigas pelo `nextCursor`.
- "Peça na troca" na proposta.
- Botões "Ver proposta" e "Recusar" dentro do card da notificação. Tocar no card abre a tela.
- "Salvar rascunho" da 042.
- Escolher data e hora livre na 042. Virou abertura "Agora" ou "Amanhã · 10h" e duração de 1, 3 ou 7 dias.
- Lance automático (a própria ADR-15 tira do MVP).
- O prazo de 48 h para o vencedor confirmar depois do arremate.
- A taxa de 5 moedas para participar e a contagem de participantes ligada a ela.
- No mock, depois de criar o leilão, a lista de "Meus anúncios" não marca o anúncio como `inAuction`.

## Como testar

```bash
cd mobile
npm test
npx tsc --noEmit
```

Quando esta parte foi entregue, `npm test` rodava 31 suítes e 410 testes (o número cresce com as outras tarefas). Para abrir no celular, `npx expo start` com `EXPO_PUBLIC_USAR_MOCK=sim` no `.env` e o Expo Go.

Deep links úteis (`steely://...` ou pelo `router`):

| Link | O que mostra |
|---|---|
| `/leilao/lv4` | Leilão aberto com histórico de lances. |
| `/leilao/lv12` | Leilão terminando em menos de 1 min, para ver a prorrogação. |
| `/leilao/lv7` | Leilão encerrado que o usuário de teste ganhou. |
| `/notificacoes` | Central de notificações. |
| `/proposta/v6` | Enviar proposta para um anúncio. |

Para ver o captcha, dê 3 lances seguidos em menos de 1 minuto.

## Para o leilão ao vivo

O app precisa de duas variáveis públicas no `.env` (modelo em `.env.example`): `EXPO_PUBLIC_SUPABASE_URL` e `EXPO_PUBLIC_SUPABASE_ANON_KEY`. A chave anônima é pública por natureza, mas o `.env` continua fora do repositório.

Do lado do banco, a publicação do Realtime veio na migration `0009_edts_adr11_storage_and_realtime_publication.sql`, da PR #21 deste repositório (branch `feat/db-adr11-storage-and-realtime`, ainda sem merge), que já foi aplicada no projeto do Supabase. Ela coloca `public.auctions`, `public.bids` e `public.chat_messages` na `supabase_realtime`. As políticas de `select` da migration 0002 já servem para o canal: `auctions` é lida por qualquer um e `bids` só por quem está logado (`authenticated`), e por isso o app manda o token do usuário na conexão. Isso só funciona se o token do app for um token do Supabase Auth: é o caso com o login da PR #32 (`/auth/login` devolve o `access_token` da sessão do Supabase), e o `RealtimeClient` pede o token de novo a cada heartbeat, então o token renovado também chega ao canal. Com um token assinado pelo próprio backend, o Supabase recusa o canal, o app recebe `CHANNEL_ERROR` e fica na consulta a cada 5 s.

## Para o push de verdade

O código já está pronto para o development build:

- `expo-dev-client` instalado e `eas.json` com o perfil `development` (APK de distribuição interna).
- `app.config.js` lê três segredos do EAS na hora do build: `GOOGLE_SERVICES_JSON` (caminho do `google-services.json`), `EAS_PROJECT_ID` e `GOOGLE_MAPS_ANDROID_KEY` (o mapa da EDTS-416). Sem eles, a configuração fica igual ao `app.json`. Nada disso vai para o repositório: o `.gitignore` barra o `google-services.json`.
- `src/notificacoes.ts` não tenta pegar o token no Expo Go do Android e explica o motivo (`semPushPorque()`), lê o `projectId` do `extra.eas` ou do `easConfig` e registra o aparelho de novo quando o FCM troca o token (`addPushTokenListener`).

O que só o dono da conta consegue fazer (precisa de login no Firebase e no Expo):

1. `npx eas login` e, dentro de `mobile/`, `npx eas init`. Guardar o `projectId` como segredo: `npx eas env:create --name EAS_PROJECT_ID --value <id> --environment development`.
2. No Firebase, criar o projeto, adicionar o app Android `br.edu.steely` e baixar o `google-services.json`. Subir como segredo do tipo arquivo: `npx eas env:create --name GOOGLE_SERVICES_JSON --type file --value ./google-services.json --environment development`. Depois apagar o arquivo da pasta.
3. No Firebase, gerar a chave da conta de serviço (FCM V1) e cadastrar no EAS com `npx eas credentials` (Android, Push Notifications: FCM V1).
4. `npx eas build --profile development --platform android`, instalar o APK no celular e rodar `npx expo start --dev-client`.
5. O backend guarda o token recebido em `POST /notifications/devices` e manda para a Expo Push API com `data.url` (a tela, por exemplo `/leilao/lv4`) e `data.notificationId` (para marcar como lida ao tocar; só letras, números, `_` e `-`, até 64 caracteres, senão o app ignora).

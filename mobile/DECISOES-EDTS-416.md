# Decisões da EDTS-416 (mapa, ecopontos, agendamento de encontro e cache offline)

[← Mobile](README.md)

O que o app faz quando as fontes não batem ou não dizem nada. Cada linha pode mudar quando o grupo decidir. O agendamento (025 e 027) segue as rotas do backend da EDTS-411 que já estão no `main` (`backend/app/api/meetups.py`). O resto roda em cima do mock (`src/mockMapa.ts` e `src/mockEncontro.ts`) enquanto as rotas do backend não existem; o mock repete o backend nas rotas que ele já tem.

## Onde foi pesquisado

- Jira EDTS-416 (telas 019, 025, 027 e 049).
- Requisitos e regras: [Requisitos_Steely.md](../01-planejamento/Requisitos_Steely.md), [Regras_de_Negocio.md](../01-planejamento/Regras_de_Negocio.md) (RB-05, STY025 e STY029), [Especificacao_de_Casos_de_Uso.md](../01-planejamento/Especificacao_de_Casos_de_Uso.md), [Diagrama_de_Classes.md](../01-planejamento/Diagrama_de_Classes.md) (STY058) e [TAP_Termo_de_Abertura.md](../01-planejamento/TAP_Termo_de_Abertura.md).
- Arquivos originais: [documento-de-requisitos-v2.docx](../01-planejamento/originais/documento-de-requisitos-v2.docx), [TAP_Steely.pdf](../01-planejamento/originais/TAP_Steely.pdf) e a planilha `regras-de-negocio-v2.xlsx` (STY025 RN04 e parâmetros PRM-24 e PRM-25), que não está neste repositório.
- ADRs: [ADR-10](../02-adrs/md/ADR-10_Ledger_de_Moedas.md), [ADR-13](../02-adrs/md/ADR-13_Contrato_e_Versionamento_da_API.md), [ADR-14](../02-adrs/md/ADR-14_Idempotencia.md), [ADR-16](../02-adrs/md/ADR-16_Tarefas_Agendadas.md), [ADR-23](../02-adrs/md/ADR-23_Offline_First.md) e [ADR-26](../02-adrs/md/ADR-26_Provedor_de_Mapas_e_Rotas.md).
- Protótipos: [049](../docs/05-design/prototipos/html/049-mapa-de-ecopontos.html) e o [Prototipo_Alta_Fidelidade_Telas.md](../01-planejamento/Prototipo_Alta_Fidelidade_Telas.md). As telas 019, 025 e 027 estão nas branches `docs/EDTS-2xx` do repositório do site.
- Banco: [0003](../supabase/migrations/0003_edts_412_escrow_coin_ledger_place_bid.sql) (`escrow.meetups` e o enum `escrow.meetup_status`) e [0005](../supabase/migrations/0005_sprint14_017_esg_daas_pg_cron_outbox.sql) (`public.ecopontos`).
- Backend da EDTS-411 no `main`: `app/api/meetups.py`, `app/api/orders.py` (o detalhe do pedido traz o `meetup`), `app/services/meetups.py`, `app/core/schemas.py` e `app/core/errors.py`.
- Backend: a fundação da EDTS-374 (`EDTS-374_fundacao_fast_api`) já está no `main`; a branch `feat/EDTS-373-endpoints-anuncios-postgis-webp` continua sem merge. O arquivo [ong.py](../backend/app/api/v1/endpoints/ong.py) está no `main`, mas fora do router da v1.

## O que foi feito, por tela

| Tela | Onde | Como chegar | O que faz |
|---|---|---|---|
| 019 Filtro por localização | `app/mapa/index.tsx` | Botão "Ver no mapa" na busca (`app/(abas)/buscar.tsx`) ou `/mapa` | Mapa com o raio, marcadores por bairro com a quantidade de anúncios, lista dos anúncios perto (posição aproximada) e os pontos seguros. Raio de 5, 10, 25 e 50 km, com sugestão de aumentar quando não acha nada. Botão para os ecopontos. |
| 049 Mapa de ecopontos | `app/mapa/ecopontos.tsx` | Botão "Ver ecopontos" na 019 ou `/mapa/ecopontos` (aceita `?category=` para filtrar pelo tipo de peça) | Mapa e lista de ecopontos, parceiros e ONGs, com filtro por tipo e raio, distância calculada no app, horário de funcionamento, envio pelos Correios e "Abrir no Maps". |
| Detalhe do ecoponto | `app/mapa/ecoponto/[id].tsx` | "Ver detalhes" num ponto da 049 | Responsável, endereço com "Copiar", cidade, horário, contato, itens aceitos e como preparar as peças. O registro do descarte saiu: o backend não tem rota nem tabela para ele. |
| 025 Agendar encontro | `app/encontro/agendar/[id].tsx` | No chat (`app/conversa/[id].tsx`), botão "Agendar encontro" quando o pedido da proposta aceita ainda não tem encontro, ou `/encontro/agendar/{pedido}` | Dias seguintes (sem domingo) e horários de 1 h calculados no app, ponto seguro (`GET /safe-points`) ou "Outro local" com nome, endereço e aceite do risco, observação e aviso da regra anti no-show. O comprador **solicita**; o encontro nasce `PENDENTE`. Se o pedido já tem encontro ativo, mostra o aviso e leva para ele. |
| 027 Encontro | `app/encontro/[id].tsx` | No chat, o mesmo botão vira "Ver encontro" quando o pedido já tem encontro (abre `/encontro/{id}?pedido={pedido}`), ou depois de agendar | Status, ponto com endereço e "Copiar", mapa com a rota (carro, a pé ou ônibus), tempo e distância, "Abrir no Maps", etapas, **confirmação ou recusa pelo vendedor**, botão "Cheguei" (check-in, só depois de confirmado), cancelar e "Reagendar" depois de cancelado ou expirado. Abre por `/encontro/{id}?pedido={pedido}` (lê o `meetup` do detalhe do pedido) ou só `/encontro/{id}`. Funciona sem internet com o que estiver salvo. |

## Rotas que o app espera x backend

Todas no prefixo `/api/v1` (ADR-13), com camelCase, listas no formato `{data, meta: {nextCursor, limit, hasMore}}` e erros RFC 9457 (`type`, `title`, `status`, `detail`, `code`, `correlationId`). Valores em centavos. Coordenadas sempre com no máximo 3 casas.

| Tela | Rota que o app chama | Corpo ou query | Erros que o app trata | Backend hoje |
|---|---|---|---|---|
| 019 | `GET /offers/map` | `lat`, `lng`, `radiusKm` (1 a 100), `category`, `limit`, `cursor`; `meta.total` e `meta.byNeighborhood` com a contagem por bairro | 422 `VALIDATION_ERROR` (sem localização, fora da faixa ou mais de 3 casas) | Não existe ainda. A busca da EDTS-373 (`GET /anuncios/busca`) usa `lat`, `lon` e `raio_km`, mas não devolve posição nem contagem por bairro. |
| 019 e 025 | `GET /safe-points` | Sem query; devolve `{data: [{id, name, address}]}` (`catuai-maringa` e `ecoponto-unicesumar`) | 401 | **Existe (EDTS-411).** Sem coordenadas: o app tem a posição dos dois pontos em `POSICAO_PONTOS` (`src/mapa.ts`) e, para um id que não conhece, usa o `geocodeAsync` no endereço. A distância e o filtro pelo raio da 019 são calculados no app. |
| 049 | `GET /ong/ecopontos` | sem query (o backend aceita `cidade` e `estado`, mas o seed grava "Maringa" sem acento e a comparação é exata, então o app não filtra por cidade); devolve uma lista simples, sem envelope, de `{id, name, responsibleEntity, acceptedMaterials, address, city, state, latitude, longitude, openingHours, contactInfo, ecopontoType, mailIn, preparation}` | 401 | PR #66 (`feat/EDTS-445-esg-e-ong-do-banco`), lendo `public.ecopontos` (0005) com `ecoponto_type`, `mail_in`, `preparation` e o seed de Maringá e Sarandi da 0020 (PR #62). No `main` não responde. O backend não calcula distância nem raio e não diz se está aberto agora: o app calcula a distância com `distanciaKm`, filtra por raio, tipo e item aceito (comparando sem acento, porque o banco grava "Memorias" e "Perifericos") e ordena por distância com o envio pelos Correios no fim. O cache guarda a lista toda (`ecopontos`) e o filtro roda no app também offline. O `/ecopoints` não existe em nenhuma branch. |
| Detalhe | sem rota própria | o app pega o ponto na lista do `GET /ong/ecopontos` (ou no cache) | — | Não existe `GET /ong/ecopontos/{id}` em nenhuma branch. Se o id não está na lista, a tela diz "Esse ponto saiu da base ou foi desativado." |
| Detalhe | registro do descarte | o app não chama nada | — | **Depende do backend e do banco (Thiago e Fabricio).** Não existe rota em nenhuma branch nem tabela de descarte. A PR #66 diz que o descarte em ecoponto "não tem registro" e devolve `sources.ecopoint` zerado no `/esg/me`. O formulário saiu do detalhe e a tela avisa que o descarte ainda não dá moedas nem conta no impacto ESG. |
| Chat | `GET /orders?role=&limit=100` | `role` (`COMPRADOR` ou `VENDEDOR`, conforme o papel na conversa) e `limit=100` | — | **Existe (EDTS-411), sem filtro por conversa.** O app procura na lista o pedido `AWAITING_MEETUP` do mesmo anúncio e do mesmo comprador da conversa e usa o `meetup` do `OrderOut` para trocar o botão. O `src/mockEncontro.ts` ainda tem um tratamento de `?chatId=`, mas nenhuma tela manda esse parâmetro. |
| 025 e 027 | `GET /orders/{id}` | Usa `number`, `offerId`, `buyerId`, `sellerId` e o `meetup` (último encontro do pedido, formato `MeetupOut`, ou `null`) | 404 `NOT_FOUND` | **main** e PR #57 (`feat/EDTS-411-pedidos-no-banco`). O mock de pedidos segue o `OrderOut`, sem `code`, `role` e `counterpart`. O papel sai de `buyerId` e `sellerId` comparados com o usuário logado (`meuPapel` em `src/encontro.ts`); sem usuário fica `null` e o encontro não é salvo no cache. O `OrderOut` e o `MeetupOut` não têm nomes nem `chatId`: o app pega os dois da conversa (veja a linha de `GET /chats`). |
| 027 | `GET /chats?limit=100` | Procura a conversa com `offer.id` igual ao `offerId` do pedido e o mesmo `buyerId` (`acharConversa` em `src/encontro.ts`) e usa `other.displayName` e o `id` dela | — (erro ou sem conversa: segue sem nome) | **PR #58** (`feat/EDTS-411-nome-no-chat-e-detalhe-do-encontro`) manda `other: {id, displayName, avatarUrl}`; na main o `ChatOut` não tem `other`. Sem o campo, a tela diz "o comprador"/"o vendedor"; sem conversa, o comprador abre o chat pelo anúncio (`/conversa/nova?anuncio=`) e o vendedor não vê o botão. |
| 025 | `POST /orders/{id}/meetups` | `{scheduledAt, safePointId}` ou `{scheduledAt, customPlace: {name, address}, acceptUnsafePlace}`, mais `notes` (até 300) se tiver; com `Idempotency-Key`. Devolve `MeetupOut`: `id, orderId, safePointId, placeName, placeAddress, scheduledAt, status, confirmBy, notes` | 403 `FORBIDDEN` (só o comprador), 404 `NOT_FOUND`, 409 `CONFLICT`, 409 `MEETUP_ALREADY_ACTIVE`, 422 `VALIDATION_ERROR`, 422 `UNSAFE_PLACE_NOT_ACCEPTED` | **main** e PR #57. Campo desconhecido dá 422 (`RequestModel`). O backend não aplica idempotência nessa rota: o app manda a chave mesmo assim e, se uma repetição der 409 `MEETUP_ALREADY_ACTIVE`, relê o pedido e mostra "Ver encontro". |
| 027 | `POST /meetups/{id}/confirm` | `{acceptUnsafePlace}` (só importa para local fora dos pontos seguros) | 403 `FORBIDDEN` (só o vendedor), 404 `NOT_FOUND`, 409 `CONFLICT` (não está `PENDENTE`), 422 `UNSAFE_PLACE_NOT_ACCEPTED` | **main** e PR #57. Vira `CONFIRMADO`; sem resposta até `confirmBy` (24 h ou o horário, o que vier antes) vira `EXPIRADO`. |
| 027 | `POST /meetups/{id}/cancel` | Sem corpo, com `Idempotency-Key` | 404 `NOT_FOUND`, 409 `CONFLICT`, 409 `MEETUP_IN_PROGRESS` | **main** e PR #57. Serve para cancelar (os dois) e para o vendedor recusar. O backend não recebe motivo, então o app não pede mais. A chave vai por segurança; o backend ainda não a usa nessa rota, e cancelar de novo dá 409 `CONFLICT`. No 409 o app lê o pedido de novo e, se o encontro já está `CANCELADO`, trata como cancelado. |
| 027 | `GET /meetups/{id}` | — devolve o `MeetupOut` | 404 `NOT_FOUND` (também para quem não é do pedido) | **PR #58** (`feat/EDTS-411-nome-no-chat-e-detalhe-do-encontro`); não existe na main. O app usa quando abre sem `?pedido=` (aviso `MEETUP_REQUESTED`, que só tem o id do encontro) e depois lê o `GET /orders/{orderId}`. Com 404 (main), procura o encontro no `meetup` de `GET /orders?role=VENDEDOR&status=AWAITING_MEETUP&limit=100` e depois no de `role=COMPRADOR`. No mock o `MeetupOut` vem com `checkIns`, que o backend não tem. |
| 027 | `POST /meetups/{id}/route` | `{originLat, originLng, mode}` (`DRIVE`, `WALK`, `TRANSIT`); devolve `distanceMeters`, `durationSeconds`, `polyline` e `steps` | 409 `MEETUP_NOT_ACTIVE`, 422 `VALIDATION_ERROR` | **Existe no backend** (`backend/app/api/meetups.py`): chama a Routes API (ADR-26) com a chave só no servidor (`GOOGLE_ROUTES_API_KEY`) e devolve `polyline` já em pontos `{lat, lng}`. Só comprador e vendedor; sem chave ou com o Google fora do ar: 503 `ROUTES_UNAVAILABLE`; sem rota: 422 `ROUTE_NOT_FOUND`. |
| 027 | `POST /meetups/{id}/check-in` | `{checkedInAt}`, com `Idempotency-Key` | 400 `IDEMPOTENCY_KEY_REQUIRED`, 409 `MEETUP_NOT_CONFIRMED`, 409 `MEETUP_WINDOW_CLOSED` | **Não existe** em nenhuma branch. Só no mock, com os códigos de erro do backend. O banco já tem as colunas: a migration 0021 (PR #69, `feat/db-0021-meetup-checkin-columns`) cria `buyer_checked_in_at`, `seller_checked_in_at`, `cancelled_at`, `cancelled_by` e `cancellation_reason` em `escrow.meetups`; falta a rota e o `checkIns` no `MeetupOut`. |

## Decisões

| Assunto | Fontes | O que o app faz |
|---|---|---|
| Permissão de GPS | ADR-26 não diz quando pedir. | Pede a permissão só quando abre o mapa (019 e 049) ou a rota (027), nunca na abertura do app. O texto da permissão está no plugin do `expo-location` no `app.json`. |
| GPS negado, com erro ou demorando | STY020: "mantém o filtro manual por CEP ou cidade". STY029: "mantém o cálculo a partir do endereço informado manualmente" ([casos de uso](../01-planejamento/Especificacao_de_Casos_de_Uso.md)). | Espera o GPS por 8 s e, se passar disso, tenta a última posição conhecida. Sem posição, aparece um campo para digitar CEP, cidade ou endereço (`src/CampoLugar.tsx`), que vira coordenada com o `Location.geocodeAsync` do `expo-location` (não precisa da permissão). O lugar digitado vale até fechar o app e é usado nas telas 019, 027 e 049 e no raio da busca. Antes de digitar, o último recurso é o centro de Maringá, com o aviso "Sem localização. Usando o centro de Maringá até você digitar um lugar." (019 e 049) ou o motivo (027). A busca não pede permissão: manda `lat` e `lng` só se o GPS já estiver liberado ou se a pessoa digitou um lugar nos filtros; o mock da busca ainda ignora esses dois. |
| Coordenadas e LGPD | RB-06 e ADR-26 tratam do endereço do ponto, não da posição do usuário. | Decisão minha: arredonda a posição para 3 casas (uns 100 m) antes de mandar para a API e antes de salvar no cache. O mock recusa mais de 3 casas. As ofertas no mapa vêm com posição aproximada do bairro (`approximate: true`). |
| Localização na query | — | `lat` e `lng` ainda vão na query dos `GET`. **Ponto a rever:** passar para `POST` ou garantir que o servidor não grava a query nos logs. A rota da 027 já manda a origem no corpo do `POST`. |
| Raio | Protótipo 019: 5, 15, 25, 50 km e "Todo PR". | 5, 10, 25 e 50 km, mandado como `radiusKm`. Os mesmos valores na 019 e na 049. |
| Mapa no Expo Go | ADR-26: Google Maps SDK com chave restrita ao pacote e ao SHA-1. ADR-23: Development Build. | `react-native-maps` sem `provider`: no Expo Go o iOS usa o Apple Maps. O Google Maps SDK precisa de dev build e da chave do Maps SDK, que deve entrar por segredo de build do EAS, restrita ao pacote e ao SHA-1. **Nunca no `app.json`, porque o repositório é público.** |
| Cálculo da rota | ADR-26: Routes API só no FastAPI. | O app só chama `POST /meetups/{id}/route` e desenha a `polyline` que volta. Nenhuma chave de rota fica no app. |
| Abrir no Maps | — | Link universal com o destino: `maps.apple.com/?daddr=` no iOS e `google.com/maps/dir/?api=1&destination=` no Android e na 049. Não precisa de chave. |
| Cache dos mapas | ADR-23: `meeting_points` vale 7 dias. | Tabela nova `mapa_cache`, porque a `meeting_points` da EDTS-383 tinha outro formato. A chave junta o tipo (`ofertas`, `pontos`, `ecopontos`) com o contexto: posição com 2 casas, raio e filtros. Vale 7 dias. Sem internet ou com erro 5xx, mostra o que está salvo e a data. |
| Cache do encontro e da rota | ADR-23: encontro 1 h e rota 24 h. | `appointments` e `routes` ganharam colunas (`dados`, `salvo_em`, `modo`, `origem`) numa migração com `PRAGMA user_version` 1 (hoje 3, depois da EDTS-445), tudo numa transação, com `ROLLBACK` se der erro. O encontro vale até o horário + 60 min de tolerância + 15 min. Os 15 min de folga são decisão minha (`MARGEM_CACHE` em `src/encontro.ts`). A rota vale 24 h; vencida, não é desenhada. |
| Limpeza | ADR-23. | O `zerarBanco()` do logout e da exclusão de conta apaga também a `mapa_cache`. Os vencidos saem a cada sincronização. |
| Check-in sem internet | ADR-14 e ADR-23. | O check-in vai para a fila `pending_mutations` com a mesma `Idempotency-Key` da tentativa. Se tocar de novo, não duplica. A fila é enviada ao abrir o encontro e quando a internet volta. |
| Fila | ADR-23. | Erro 4xx definitivo (menos 401, 408, 429 e `IDEMPOTENCY_IN_PROGRESS`) tira o item da fila, para não ficar tentando para sempre. No 401 a fila para e mantém o item até a sessão voltar. A sincronização também roda ao entrar na sessão (`SessaoContext.tsx`). |
| Status do encontro | EDTS-411 (`MeetupStatus`): `PENDENTE`, `CONFIRMADO`, `CONCLUIDO`, `CANCELADO` e `EXPIRADO`. Migration 0003: `AGENDADO`, `CONCLUIDO`, `CANCELADO` e `NAO_COMPARECEU`. | Segue o backend. `EM_ANDAMENTO` ("Janela aberta") e `NAO_COMPARECEU` não vêm da API: o app calcula pela janela de tolerância de um encontro `CONFIRMADO`. `PENDENTE` com `confirmBy` vencido aparece como `EXPIRADO`. |
| Horários | Regra dos pontos seguros: 08h às 20h. A EDTS-411 só recebe `scheduledAt` (com fuso) e recusa horário passado. | Decisão minha: três horários de 1 h por dia, calculados no app: 10h, 14h e 18h, nos 4 dias seguintes sem domingo (`HORAS_ENCONTRO` e `diasLivres` em `src/encontro.ts`). Não há rota de horários livres, então o app não sabe se o horário está ocupado. |
| Ordem dos ecopontos (049) | O protótipo 049 mostra o ecoponto físico mais perto em 1º e a "Coleta do fabricante" (envio pelos Correios) depois. | O backend ordena por cidade e nome. O app ordena por distância, com os pontos de envio pelos Correios (`mailIn: true`) no fim, porque a distância deles não importa para quem vai mandar pelo correio. |
| Bolhas de bairro no mapa (019) | Nenhuma fonte. | Os 3 bairros com mais anúncios aparecem com nome e quantidade; os outros só com a quantidade, para os nomes não ficarem em cima um do outro. Tocando, aparece o nome. |
| Texto da custódia no 025 | ADR-03: a custódia começa na leitura do QR (decisão da EDTS-445). | O aviso diz "com pagamento reservado" em vez de "reservado em custódia". |

## Contradições encontradas

Só registrado aqui, nada foi decidido pelo grupo.

| Assunto | Fontes | O que o app faz |
|---|---|---|
| Tolerância de no-show | 60 min: RB-05, TAP, ADR-16 ("tolerância de 1 h"), STY025 RN04 e PRM-24 da `regras-de-negocio-v2.xlsx` e o `documento-de-requisitos-v2.docx`. 15 min: `tolerance_minutes DEFAULT 15` em `escrow.meetups` (0003). 20 min e "−15 Trust Score": protótipo 025. | 60 min, lidos de `meta.toleranceMinutes` e do `toleranceMinutes` do encontro, então muda sozinho se o backend mandar outro valor. |
| Janela do horário | Protótipo 025: 19:30 às 20:30. Regra: 08h às 20h, então esse horário passaria das 20h. | 10h, 14h e 18h. |
| Protótipo 027 | O protótipo é de rastreio de envio (código de rastreio, hub). O Jira fala de encontro presencial com rota. | Mantém o layout do protótipo, mas com mapa, rota e o botão "Cheguei". |
| Nome da tela 025 | Protótipo: "Agendar entrega". Jira: "Agendar encontro". | O título da tela segue o protótipo; o botão no chat diz "Agendar encontro". |
| Confirmação do vendedor | STY025 RN02 e a EDTS-411 (`POST /meetups/{id}/confirm`): o vendedor confirma. O enum da 0003 não tem estado para isso. | Segue a EDTS-411: o encontro nasce `PENDENTE`, o vendedor confirma ou recusa na 027 e só então libera o check-in e o QR Code. |
| Cancelamento tardio | RB-05 fala de cancelamento tardio, mas o PRM-25 está ilegível na planilha. A EDTS-411 não marca cancelamento tardio. | A tela só avisa que menos de 24 h conta como tardio. |
| Raios da 019 | Protótipo: 5, 15, 25, 50 km e "Todo PR", com slider. | 5, 10, 25 e 50 km em botões. |
| Banco local e build | ADR-23 e ADR-26: WatermelonDB e Development Build. | `expo-sqlite` e Expo Go, como explicado em [DECISOES-EDTS-383.md](DECISOES-EDTS-383.md). |
| Tabela `meeting_points` | Criada na EDTS-383 com colunas próprias (`nome`, `endereco`, `latitude`, `longitude`). | Não serve para guardar lista com filtro, então foi criada a `mapa_cache`. |
| Numeração da 049 | `Diagrama_de_Classes.md`: ecoponto é STY058. `Prototipo_Alta_Fidelidade_Telas.md`: UC-13 e STY049 (e lá STY058 é "Minhas Denúncias"). | Só registrado. |
| Prazo do descarte | Texto da 049: confirmar em até 30 dias. STY058 não dá número. | Sem registro de descarte no backend, o texto virou "O descarte em ecoponto ainda não é registrado no app e não conta no seu impacto ESG." |
| Moedas do descarte | ADR-10 não define quanto vale o descarte. | Sem rota no backend, o app não mostra moedas de descarte. As 15 moedas da 0020 (`ECOPONTO_REWARD`) são da doação a ONG confirmada. |

## O que ficou de fora

- Reagendar com novo horário pelo vendedor (a EDTS-411 só deixa o comprador pedir).
- Reagendar mantendo o mesmo encontro. Hoje "Reagendar" só aparece depois de cancelado e cria outro encontro.
- Alerta de divergência depois da sincronização (STY029-RN03).
- Pedidos criados na hora a partir das propostas aceitas. O mock tem os pedidos fixos `o1` a `o5`; o `o1` casa com a conversa `t1` (você compra) e o `o5` com a `t2` (você vende).
- Registro do descarte em ecoponto (rota, tabela e moedas) e a fila offline dele.
- Geocodificação reversa (mostrar o nome do bairro do usuário).
- Chave do Google Maps e dev build.
- Confirmação de entrega por QR, que é da EDTS-445.

## Como testar

```bash
cd mobile
npm test
npx tsc --noEmit
```

Quando esta parte foi entregue, `npm test` rodava 42 suítes e 770 testes (o número cresce com as outras tarefas; as desta tarefa estão em `__tests__/mapa.test.tsx` e `__tests__/encontro.test.tsx`). Para abrir no celular, `npx expo start` com `EXPO_PUBLIC_USAR_MOCK=sim` no `.env` e o Expo Go.

Deep links úteis (`steely://...` ou pelo `router`):

| Link | O que mostra |
|---|---|
| `/mapa` | Filtro por localização (019). |
| `/mapa/ecopontos` | Mapa de ecopontos (049). |
| `/encontro/agendar/o1` | Agendar encontro do pedido de teste (025). |
| `/encontro/mt1?pedido=o5` | Encontro pendente em que você é o vendedor, para confirmar ou recusar (027). |

Pelo chat: abra a conversa `t1`, toque em "Agendar encontro", escolha dia, horário e ponto, e confirme. Depois o botão vira "Ver encontro" e abre a 027 com `?pedido=`.

## Dependências novas

Instaladas com `npx expo install`, para ficar na versão do Expo SDK:

| Pacote | Versão | Para quê |
|---|---|---|
| `react-native-maps` | `1.29.11` | Mapa, marcadores, círculo do raio e a polyline da rota. |
| `expo-location` | `~58.0.23` | Permissão e posição. O plugin está no `app.json` com o texto da permissão. |
| `expo-clipboard` | `~58.0.4` | Botão "Copiar" do endereço. |

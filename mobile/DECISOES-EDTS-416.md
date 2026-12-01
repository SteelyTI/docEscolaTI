# Decisões da EDTS-416 (mapa, ecopontos, agendamento de encontro e cache offline)

[← Mobile](README.md)

O que o app faz quando as fontes não batem ou não dizem nada. Cada linha pode mudar quando o grupo decidir. Tudo roda em cima do mock (`src/mockMapa.ts` e `src/mockEncontro.ts`) enquanto as rotas do backend não existem.

## Onde foi pesquisado

- Jira EDTS-416 (telas 019, 025, 027 e 049).
- Requisitos e regras: [Requisitos_Steely.md](../01-planejamento/Requisitos_Steely.md), [Regras_de_Negocio.md](../01-planejamento/Regras_de_Negocio.md) (RB-05, STY025 e STY029), [Especificacao_de_Casos_de_Uso.md](../01-planejamento/Especificacao_de_Casos_de_Uso.md), [Diagrama_de_Classes.md](../01-planejamento/Diagrama_de_Classes.md) (STY058) e [TAP_Termo_de_Abertura.md](../01-planejamento/TAP_Termo_de_Abertura.md).
- Arquivos originais: [documento-de-requisitos-v2.docx](../01-planejamento/originais/documento-de-requisitos-v2.docx), [TAP_Steely.pdf](../01-planejamento/originais/TAP_Steely.pdf) e a planilha `regras-de-negocio-v2.xlsx` (STY025 RN04 e parâmetros PRM-24 e PRM-25), que não está neste repositório.
- ADRs: [ADR-10](../02-adrs/md/ADR-10_Ledger_de_Moedas.md), [ADR-13](../02-adrs/md/ADR-13_Contrato_e_Versionamento_da_API.md), [ADR-14](../02-adrs/md/ADR-14_Idempotencia.md), [ADR-16](../02-adrs/md/ADR-16_Tarefas_Agendadas.md), [ADR-23](../02-adrs/md/ADR-23_Offline_First.md) e [ADR-26](../02-adrs/md/ADR-26_Provedor_de_Mapas_e_Rotas.md).
- Protótipos: [049](../docs/05-design/prototipos/html/049-mapa-de-ecopontos.html) e o [Prototipo_Alta_Fidelidade_Telas.md](../01-planejamento/Prototipo_Alta_Fidelidade_Telas.md). As telas 019, 025 e 027 estão nas branches `docs/EDTS-2xx` do repositório do site.
- Banco: [0003](../supabase/migrations/0003_edts_412_escrow_coin_ledger_place_bid.sql) (`escrow.meetups` e o enum `escrow.meetup_status`) e [0005](../supabase/migrations/0005_sprint14_017_esg_daas_pg_cron_outbox.sql) (`public.ecopontos`).
- Backend: branches `EDTS-374_fundacao_fast_api` e `feat/EDTS-373-endpoints-anuncios-postgis-webp`, sem merge, e o arquivo [ong.py](../backend/app/api/v1/endpoints/ong.py) que também está no `main`.

## O que foi feito, por tela

| Tela | Onde | Como chegar | O que faz |
|---|---|---|---|
| 019 Filtro por localização | `app/mapa/index.tsx` | Botão "Ver no mapa" na busca (`app/(abas)/buscar.tsx`) ou `/mapa` | Mapa com o raio, marcadores por bairro com a quantidade de anúncios, lista dos anúncios perto (posição aproximada) e os pontos seguros. Raio de 5, 10, 25 e 50 km, com sugestão de aumentar quando não acha nada. Botão para os ecopontos. |
| 049 Mapa de ecopontos | `app/mapa/ecopontos.tsx` | Botão "Ver ecopontos" na 019 ou `/mapa/ecopontos` (aceita `?category=` para filtrar pelo tipo de peça) | Mapa e lista de ecopontos, parceiros e ONGs, com filtro por tipo e raio, distância, aberto ou fechado agora, envio pelos Correios e "Abrir no Maps". |
| Detalhe do ecoponto | `app/mapa/ecoponto/[id].tsx` | "Ver detalhes" num ponto da 049 | Endereço com "Copiar", horário, itens aceitos, como preparar as peças e o registro do descarte (itens e peso estimado), que devolve as moedas ganhas. |
| 025 Agendar encontro | `app/encontro/agendar/[id].tsx` | No chat (`app/conversa/[id].tsx`), botão "Agendar encontro" quando o pedido da proposta aceita ainda não tem encontro, ou `/encontro/agendar/{pedido}` | Dias seguintes (sem domingo), horários de 1 h, escolha do ponto seguro e aviso da regra anti no-show. Se o pedido já tem encontro, mostra o aviso e leva para ele. |
| 027 Encontro | `app/encontro/[id].tsx` | No chat, o mesmo botão vira "Ver encontro", ou depois de agendar | Status, ponto com endereço e "Copiar", mapa com a rota (carro, a pé ou ônibus), tempo e distância, "Abrir no Maps", etapas, botão "Cheguei" (check-in), cancelar com motivo e "Reagendar" depois de cancelado. Funciona sem internet com o que estiver salvo. |

## Rotas que o app espera x backend

Todas no prefixo `/api/v1` (ADR-13), com camelCase, listas no formato `{data, meta: {nextCursor, limit, hasMore}}` e erros RFC 9457 (`type`, `title`, `status`, `detail`, `code`, `correlationId`). Valores em centavos. Coordenadas sempre com no máximo 3 casas.

| Tela | Rota que o app chama | Corpo ou query | Erros que o app trata | Backend hoje |
|---|---|---|---|---|
| 019 | `GET /offers/map` | `lat`, `lng`, `radiusKm` (1 a 100), `category`, `limit`, `cursor`; `meta.total` e `meta.byNeighborhood` com a contagem por bairro | 422 `VALIDATION_ERROR` (sem localização, fora da faixa ou mais de 3 casas) | Não existe ainda. A busca da EDTS-373 (`GET /anuncios/busca`) usa `lat`, `lon` e `raio_km`, mas não devolve posição nem contagem por bairro. |
| 019 | `GET /safe-points` | `lat`, `lng`, `radiusKm` | 422 `VALIDATION_ERROR` | Não existe ainda. Nenhuma migration tem tabela de pontos seguros; o `escrow.meetups` guarda nome, endereço e coordenadas soltos. |
| 049 | `GET /ecopoints` | `lat`, `lng`, `radiusKm`, `type` (`ECOPONTO`, `PARCEIRO`, `ONG`), `accepts`, `limit`, `cursor` | 422 `VALIDATION_ERROR` | `GET /ong/ecopontos` no [ong.py](../backend/app/api/v1/endpoints/ong.py), com `cidade` e `estado`, campos em português (`nome`, `tipo_coleta`, `endereco_completo`), lista simples sem envelope, sem raio e sem distância, e os dados fixos no código. O arquivo não está ligado no router da v1 da EDTS-374 e importa módulos (`app.api.deps`, `app.schemas.esg_daas`) que não existem em nenhuma branch. A tabela `public.ecopontos` da 0005 não tem tipo (ecoponto, parceiro ou ONG) nem envio pelos Correios. |
| Detalhe | `GET /ecopoints/{id}` | — | 404 `NOT_FOUND` | Não existe ainda. |
| Detalhe | `POST /ecopoints/{id}/disposals` | `{items, estimatedKg}` (0,1 a 50), com `Idempotency-Key` | 400 `IDEMPOTENCY_KEY_REQUIRED`, 404 `NOT_FOUND`, 422 `VALIDATION_ERROR` (item não aceito ou peso), 422 `IDEMPOTENCY_KEY_REUSED` | Não existe ainda. Nenhuma tabela guarda o descarte. |
| Chat | `GET /orders?chatId=` | — | — | Não existe ainda. A tabela `escrow.orders` está na 0003. O app usa o `meetupId` de cada pedido para trocar o botão. |
| 025 | `GET /orders/{id}/meetup-slots` | `date` (`AAAA-MM-DD`); devolve `days`, `slots` (`startsAt`, `endsAt`, `label`, `available`), `safePoints` e `meetupId`; `meta.toleranceMinutes`, `durationMinutes`, `openingHour`, `closingHour` | 404 `NOT_FOUND`, 422 `VALIDATION_ERROR` | Não existe ainda. |
| 025 | `POST /orders/{id}/meetups` | `{safePointId, startsAt}`, com `Idempotency-Key` | 400 `IDEMPOTENCY_KEY_REQUIRED`, 404 `NOT_FOUND`, 422 `VALIDATION_ERROR` com `errors: [{field, message}]`, 409 `MEETUP_ALREADY_SCHEDULED` (com `meetupId`), 409 `SLOT_TAKEN`, 422 `IDEMPOTENCY_KEY_REUSED` | Não existe ainda. A tabela `escrow.meetups` existe, mas não tem `safe_point_id` nem colunas de check-in ou de cancelamento. |
| 027 | `GET /meetups/{id}` | — | 404 `MEETUP_NOT_FOUND` | Não existe ainda. O endereço (`safePoint.address`) só vem enquanto o encontro está `AGENDADO`. |
| 027 | `POST /meetups/{id}/route` | `{originLat, originLng, mode}` (`DRIVE`, `WALK`, `TRANSIT`); devolve `distanceMeters`, `durationSeconds`, `polyline` e `steps` | 409 `MEETUP_NOT_ACTIVE`, 422 `VALIDATION_ERROR` | Não existe ainda. É aqui que o FastAPI chama a Routes API (ADR-26). |
| 027 | `POST /meetups/{id}/check-in` | `{checkedInAt}`, com `Idempotency-Key` | 400 `IDEMPOTENCY_KEY_REQUIRED`, 409 `MEETUP_INVALID_STATUS`, 409 `CHECKIN_OUT_OF_WINDOW` | Não existe ainda. |
| 027 | `POST /meetups/{id}/cancel` | `{reason}`; devolve `cancellation: {reason, late, cancelledBy, cancelledAt}` | 409 `MEETUP_INVALID_STATUS`, 409 `MEETUP_STARTED`, 422 `VALIDATION_ERROR` | Não existe ainda. |

## Decisões

| Assunto | Fontes | O que o app faz |
|---|---|---|
| Permissão de GPS | ADR-26 não diz quando pedir. | Pede a permissão só quando abre o mapa (019 e 049) ou a rota (027), nunca na abertura do app. O texto da permissão está no plugin do `expo-location` no `app.json`. |
| GPS negado, com erro ou demorando | Nenhuma fonte. | Usa o centro de Maringá. Espera o GPS por 8 s e, se passar disso, tenta a última posição conhecida. Na 027 o aviso diz o motivo (sem permissão, GPS demorou ou erro); na 019 e na 049 aparece "Usando o centro de Maringá". |
| Coordenadas e LGPD | RB-06 e ADR-26 tratam do endereço do ponto, não da posição do usuário. | Arredonda a posição para 3 casas (uns 100 m) antes de mandar para a API e antes de salvar no cache. O mock recusa mais de 3 casas. As ofertas no mapa vêm com posição aproximada do bairro (`approximate: true`). |
| Localização na query | — | `lat` e `lng` ainda vão na query dos `GET`. **Ponto a rever:** passar para `POST` ou garantir que o servidor não grava a query nos logs. A rota da 027 já manda a origem no corpo do `POST`. |
| Raio | Protótipo 019: 5, 15, 25, 50 km e "Todo PR". | 5, 10, 25 e 50 km, mandado como `radiusKm`. Os mesmos valores na 019 e na 049. |
| Mapa no Expo Go | ADR-26: Google Maps SDK com chave restrita ao pacote e ao SHA-1. ADR-23: Development Build. | `react-native-maps` sem `provider`: no Expo Go o iOS usa o Apple Maps. O Google Maps SDK precisa de dev build e da chave do Maps SDK, que deve entrar por segredo de build do EAS, restrita ao pacote e ao SHA-1. **Nunca no `app.json`, porque o repositório é público.** |
| Cálculo da rota | ADR-26: Routes API só no FastAPI. | O app só chama `POST /meetups/{id}/route` e desenha a `polyline` que volta. Nenhuma chave de rota fica no app. |
| Abrir no Maps | — | Link universal com o destino: `maps.apple.com/?daddr=` no iOS e `google.com/maps/dir/?api=1&destination=` no Android e na 049. Não precisa de chave. |
| Cache dos mapas | ADR-23: `meeting_points` vale 7 dias. | Tabela nova `mapa_cache`, porque a `meeting_points` da EDTS-383 tinha outro formato. A chave junta o tipo (`ofertas`, `pontos`, `ecopontos`) com o contexto: posição com 2 casas, raio e filtros. Vale 7 dias. Sem internet ou com erro 5xx, mostra o que está salvo e a data. |
| Cache do encontro e da rota | ADR-23: encontro 1 h e rota 24 h. | `appointments` e `routes` ganharam colunas (`dados`, `salvo_em`, `modo`, `origem`) numa migração com `PRAGMA user_version` 1 (hoje 3, depois da EDTS-445), tudo numa transação, com `ROLLBACK` se der erro. O encontro vale até o horário + 60 min de tolerância + 15 min. A rota vale 24 h; vencida, não é desenhada. |
| Limpeza | ADR-23. | O `zerarBanco()` do logout e da exclusão de conta apaga também a `mapa_cache`. Os vencidos saem a cada sincronização. |
| Check-in sem internet | ADR-14 e ADR-23. | O check-in vai para a fila `pending_mutations` com a mesma `Idempotency-Key` da tentativa. Se tocar de novo, não duplica. A fila é enviada ao abrir o encontro e quando a internet volta. |
| Fila | ADR-23. | Erro 4xx definitivo (menos 408, 429 e `IDEMPOTENCY_IN_PROGRESS`) tira o item da fila, para não ficar tentando para sempre. A sincronização também roda ao entrar na sessão (`SessaoContext.tsx`). |
| Status do encontro | Migration 0003: `AGENDADO`, `CONCLUIDO`, `CANCELADO` e `NAO_COMPARECEU`. | Segue o enum da migration. `EM_ANDAMENTO` ("Janela aberta") não vem da API: o app calcula quando falta menos que a tolerância para o horário. |
| Horários | Regra dos pontos seguros: 08h às 20h. | Três horários de 1 h por dia: 10h, 14h e 18h. O mock recusa fora de 08h a 20h. |
| Ordem dos ecopontos (049) | O protótipo 049 mostra o ecoponto físico mais perto em 1º e a "Coleta do fabricante" (envio pelos Correios) depois. | A ordem vem da API: por distância, com os pontos de envio pelos Correios (`mailIn: true`) no fim, porque a distância deles não importa para quem vai mandar pelo correio. O mock (`src/mockMapa.ts`) ordena assim; o app mostra na ordem que recebe e marca o envio pelos Correios. |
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
| Confirmação do vendedor | STY025 prevê o vendedor confirmar o agendamento. O enum da 0003 não tem estado para isso. | O encontro já nasce `AGENDADO`. |
| Cancelamento tardio | RB-05 fala de cancelamento tardio, mas o PRM-25 está ilegível na planilha. | Supus 24 h. O mock marca `late: true` e a tela avisa. |
| Raios da 019 | Protótipo: 5, 15, 25, 50 km e "Todo PR", com slider. | 5, 10, 25 e 50 km em botões. |
| Banco local e build | ADR-23 e ADR-26: WatermelonDB e Development Build. | `expo-sqlite` e Expo Go, como explicado em [DECISOES-EDTS-383.md](DECISOES-EDTS-383.md). |
| Tabela `meeting_points` | Criada na EDTS-383 com colunas próprias (`nome`, `endereco`, `latitude`, `longitude`). | Não serve para guardar lista com filtro, então foi criada a `mapa_cache`. |
| Numeração da 049 | `Diagrama_de_Classes.md`: ecoponto é STY058. `Prototipo_Alta_Fidelidade_Telas.md`: UC-13 e STY049 (e lá STY058 é "Minhas Denúncias"). | Só registrado. |
| Prazo do descarte | Texto da 049: confirmar em até 30 dias. STY058 não dá número. | Mostra o texto do protótipo, mas o app não controla esse prazo. |
| Moedas do descarte | ADR-10 não define quanto vale o descarte. | Inventei 10 moedas por kg, mínimo de 5, só no mock. O app mostra o `coinsEarned` que vier. |

## O que ficou de fora

- Vendedor confirmar ou recusar o agendamento.
- Reagendar mantendo o mesmo encontro. Hoje "Reagendar" só aparece depois de cancelado e cria outro encontro.
- Alerta de divergência depois da sincronização (STY029-RN03).
- Pedidos criados na hora a partir das propostas aceitas. O mock só tem o pedido `o1`, ligado à conversa `t1`.
- Fila offline do descarte. Sem internet, o registro do descarte não é guardado.
- Comprovante do descarte e lembrete do prazo de 30 dias.
- Geocodificação reversa (mostrar o nome do bairro do usuário).
- Chave do Google Maps e dev build.
- Confirmação de entrega por QR, que é da EDTS-445.

## Como testar

```bash
cd mobile
npm test
npx tsc --noEmit
```

`npm test` roda 33 suítes e 502 testes (as novas são `__tests__/mapa.test.tsx` e `__tests__/encontro.test.tsx`). Para abrir no celular, `npx expo start` com `EXPO_PUBLIC_USAR_MOCK=sim` no `.env` e o Expo Go.

Deep links úteis (`steely://...` ou pelo `router`):

| Link | O que mostra |
|---|---|
| `/mapa` | Filtro por localização (019). |
| `/mapa/ecopontos` | Mapa de ecopontos (049). |
| `/encontro/agendar/o1` | Agendar encontro do pedido de teste (025). |

Pelo chat: abra a conversa `t1`, toque em "Agendar encontro", escolha dia, horário e ponto, e confirme. Depois o botão vira "Ver encontro" e abre a 027.

## Dependências novas

Instaladas com `npx expo install`, para ficar na versão do Expo SDK:

| Pacote | Versão | Para quê |
|---|---|---|
| `react-native-maps` | `1.29.11` | Mapa, marcadores, círculo do raio e a polyline da rota. |
| `expo-location` | `~58.0.23` | Permissão e posição. O plugin está no `app.json` com o texto da permissão. |
| `expo-clipboard` | `~58.0.4` | Botão "Copiar" do endereço. |

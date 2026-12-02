# Decisões da EDTS-381 (câmera e criar anúncio)

[← Mobile](README.md)

O que o app faz quando as fontes não batem ou não dizem nada. Cada linha pode mudar quando o grupo decidir.

## Onde foi pesquisado

- Jira EDTS-381.
- Requisitos e regras: [Requisitos_Steely.md](../01-planejamento/Requisitos_Steely.md), [Regras_de_Negocio.md](../01-planejamento/Regras_de_Negocio.md), [Especificacao_de_Casos_de_Uso.md](../01-planejamento/Especificacao_de_Casos_de_Uso.md).
- Arquivos originais (PDF, DOCX e XLSX convertidos para texto): `documento-de-requisitos-v2.docx`, `Regras_de_Negocio_Steely_v1.xlsx`, `Documento_de_Regras_de_Negocio.pdf` e `diagrama-de-estados-do-anuncio.pdf`, todos em [01-planejamento/originais](../01-planejamento/originais/).
- ADRs: [ADR-23](../02-adrs/md/ADR-23_Offline_First.md), [ADR-24](../02-adrs/md/ADR-24_Armazenamento_Seguro_no_Dispositivo.md) e [ADR-27](../02-adrs/md/ADR-27_Captura_e_Compressao_de_Imagem.md).
- Protótipos 003 a 006 e o [GUIA-DE-PROTOTIPOS.md](../docs/05-design/GUIA-DE-PROTOTIPOS.md).
- Banco: [migrations](../supabase/migrations/), da 0001 à 0005.
- Branches abertas dos colegas, sem merge: EDTS-374 (backend), com só `/health` e `/me` (na época; depois a fundação entrou no `main`), e EDTS-379 (web), com rotas de login e perfil em mock.

## Fotos

| Assunto | Fontes | O que o app faz |
|---|---|---|
| Formato e tamanho | Jira: WebP, 1600 px, até 300 KB. ADR-27: JPEG, 1920 px, até 2 MB. | Segue o Jira: WebP, maior lado com 1600 px, até 300 KB. Se passar de 300 KB, tenta de novo com qualidade menor e lado menor. O bucket `offers-media` aceita WebP até 2 MB, então o banco não precisa mudar. **A ADR-27 precisa ser atualizada ou o Jira corrigido.** |
| Quantidade | RF-03: até 6. Rascunho antigo: 10. | 6 (`MAX_FOTOS`). |
| Nitidez | Jira: no aparelho. ADR-27: no servidor. | No aparelho, só uma checagem simples: proporção, resolução (lado menor ≥ 600 px) e luz (`BrightnessValue` do EXIF < -2). A nitidez de verdade, o ROI ≥ 15% e o LOW_QUALITY_RECAPTURE ficam no servidor. Os números 600 e -2 são provisórios. |
| Reordenar | Protótipo 003: "Arraste para reordenar". | Botões "Definir como capa", "Mover para antes" e "Mover para depois", porque arrastar não funciona com leitor de tela. |

## Detalhes

| Assunto | Fontes | O que o app faz |
|---|---|---|
| Estado de funcionamento | RF-05/RF-19: 5 estados. Banco: `condition` com NOVO, SEMINOVO, USADO e DEFEITO_SUCATA, e `operational_state` na migration 0022 (PR #72). | Mostra os 5 estados e manda `operationalState`. |
| Tipo de oferta | RF-05: Peça Avulsa ou PC Montado. Banco: PECA, MAQUINA e LOTE. | PECA e MAQUINA. Lote fica para outra tarefa. |
| Situação dos dados | RB-04: HDD, SSD, NVMe e PC montado. | É pedida quando a categoria é Armazenamento ou o tipo é PC Montado. |
| Risco químico | RB-02. | Bloqueia o avanço e indica um Ecoponto. |
| Tempo de uso | Nenhuma fonte traz a lista. | 3 opções provisórias. |
| Regras antigas | O rascunho citava `regras-de-negocio-v2.xlsx` (STY016 RN10, RN04 da foto do defeito), que não existe no repositório oficial. | As referências foram trocadas pelas regras oficiais: STY016 RN01 a RN06, STY017 RN01 a RN04, STY019 RN01 a RN06 e STYG. |

## Preço e revisão

| Assunto | Fontes | O que o app faz |
|---|---|---|
| Preço divergente | STY016 RN04: o preço divergente pede confirmação, mas a regra não diz contra o quê comparar. | Compara com o meio da faixa de referência. Se a diferença for de 50% ou mais (o corte de 50% é decisão minha, em `app/anunciar/preco.tsx`), pede "Corrigir preço" ou "Manter preço". |
| Moedas | RB-08: Scanner ≥ 80%. O protótipo mostra "+20", mas nenhuma fonte dá o número. | Mostra o aviso sem número, só quando o Scanner foi AUTO com confiança ≥ 0,8 ou quando a pessoa escolheu uma opção do Top-3. Preenchimento manual não ganha moedas. |
| Declaração | O protótipo mostra a caixa já marcada. | Começa desmarcada, e "Publicar anúncio" só libera depois que a pessoa marca. |
| Depois de publicar | O protótipo volta para a Home, que é de outra tarefa. | Aviso e "Meus anúncios". |

## Meus anúncios e editar (007 a 010)

Não têm protótipo (o GUIA marca "a fazer"). Seguem STY019, STYG e o diagrama de estados.

- **Status:** EM_TRIAGEM, EXPIRADA e CANCELADA entram na migration 0022 (PR #72). O banco não tem `version` nem `paused_at`: o backend calcula a `version` pelo `updated_at`.
- **Pausa e reabertura:** pausar é bloqueado com encontro agendado ou leilão (RN01). Removido pela moderação não reabre (RN04). A RN05 manda reabrir voltar para a triagem, mas o backend da PR #71 volta direto para `ATIVA`, e o app segue o backend. Depois de 30 dias aparece "Criar novo com estes dados" (RN06). A RN02 e a RN06 falam em "prazo máximo" sem dar o número, e o diagrama de estados usa o parâmetro PRM-15 sem valor; os 30 dias foram escolha minha (em `app/anuncios/index.tsx`) e precisam ser trocados ali quando o prazo for definido.
- **Edição:** manda `version`. Se der conflito, mostra "Ver versão atual" (STYG RN07).

## Rotas que o app espera x backend

Prefixo `/api/v1`, camelCase, centavos e erros RFC 9457 com `code`. O mock (`src/mock.ts`, ligado por `EXPO_PUBLIC_USAR_MOCK=sim`) imita o backend da PR #75 (`feat/EDTS-381-campos-e-limpeza-de-fotos`), que é o topo da pilha #71 → #73 → #77 → #75. Nada disso está no `main`.

| Método | Rota | Corpo ou query | Erros que o app trata | Backend hoje |
|---|---|---|---|---|
| POST | `/media` | multipart com `file`; devolve `{mediaId, url}` (201) | 413 `PAYLOAD_TOO_LARGE`, 422 `VALIDATION_ERROR` (pelo `detail`) | PR #73 (`feat/EDTS-381-criar-e-editar-anuncio`). Vira WebP sem EXIF; até 40 fotos soltas por pessoa. |
| POST | `/scanner/analyze` | `{mediaIds}` | sem a rota, cai em "Scanner indisponível" | Não existe em nenhuma branch. Depende do backend. |
| GET | `/offers/price-reference?category=&title=` | — | sem a rota, o card de referência some | Não existe em nenhuma branch; cai no `GET /offers/{id}` e dá 404. Depende do backend. |
| GET | `/me/address` | devolve `{neighborhood, city, state, latitude, longitude}` | 404 `NOT_FOUND` (ainda sem endereço) | PR #77 (`feat/EDTS-381-endereco-do-vendedor`). |
| PUT | `/me/address` | `{neighborhood, city, state, latitude, longitude}`; campo a mais dá 422 | 422 `VALIDATION_ERROR` (fora do Brasil, UF errada), 422 `PII_OR_CONTACT_DETECTED` | PR #77. Arredonda a posição para 2 casas (cerca de 1 km, RB-06). |
| POST | `/offers` | `title`, `category` (nome ou código), `operationalState`, `priceCents`, `mediaIds` (1 a 6), `sellerDeclarationAccepted`, `usageTime`, `specs`, `description`, `offerType`, `model`, `serialNumber`, `dataStatus`, `hazardousMaterial`, `allowsProposals`, `minPriceCents`, `deliveryMethod`, `neighborhood` (ignorado), `defectMediaIds`, `fieldOrigin`, `usedScanner`, com `Idempotency-Key`; campo a mais dá 422 | 422 `OFFER_LIMIT_REACHED`, 422 `PII_OR_CONTACT_DETECTED`, 422 `ADDRESS_REQUIRED`, 422 `VALIDATION_ERROR` | PR #73, com `deliveryMethod`, `fieldOrigin` e `usedScanner` na PR #75. Sai `ATIVA` na hora (não passa por `EM_TRIAGEM`). A localização vem do `/me/address`, nunca do corpo. |
| GET | `/offers/me` | devolve `MyOfferOut` com `version` | — | PR #71 (`feat/EDTS-415-offers-no-formato-do-app`). Não traz `pausedAt`, `closedAt` nem `moderationReason`. |
| GET | `/offers/{id}` | devolve o detalhe, sem `version` e sem `hasSchedule` | 404 `NOT_FOUND` | PR #71. |
| PATCH | `/offers/{id}` | `{title, description, priceCents, operationalState, version}`; campo a mais dá 422 | 409 `OFFER_VERSION_CONFLICT`, 409 `OFFER_INVALID_STATUS`, 422 `PII_OR_CONTACT_DETECTED` | PR #73. Não muda o status. `version` é opcional. |
| POST | `/offers/{id}/pause` | `{reason}` | 409 `OFFER_INVALID_STATUS`, 409 `OFFER_HAS_SCHEDULE`, 409 `OFFER_IN_AUCTION` | PR #71. |
| POST | `/offers/{id}/reactivate` | sem corpo | 409 `OFFER_INVALID_STATUS`, 422 `OFFER_LIMIT_REACHED` | PR #71. Volta direto para `ATIVA`. Não recebe preço nem estado: o app manda um `PATCH` logo depois quando a pessoa muda algum dos dois. |
| POST | `/offers/{id}/cancel` | sem corpo | 409 `OFFER_INVALID_STATUS`, 409 `OFFER_HAS_ACTIVE_LINKS` | PR #71. |

Ligação com o backend integrado (01/12):

- **Endereço do vendedor.** O `POST /offers` dá 422 `ADDRESS_REQUIRED` sem o endereço aproximado. Na etapa Preço e entrega, o app lê o `GET /me/address` e preenche bairro, cidade e UF. Ao continuar, se o endereço mudou ou não existe, acha a posição do bairro pelo `geocodeAsync` do aparelho e manda o `PUT /me/address`. Se a publicação ainda voltar com `ADDRESS_REQUIRED`, a revisão mostra "Cadastrar bairro", que volta para essa etapa.
- **Editar.** O `GET /offers/{id}` não traz `version`, então a edição lê o anúncio do `GET /offers/me`, que traz. Se a `version` não vier, o app não manda o campo.
- **Meus anúncios.** Sem `pausedAt` e `closedAt`, a contagem de dias usa o `updatedAt`. Sem `moderationReason`, aparece só "Removido pela moderação.". O backend devolve `REMOVIDA` na lista, mas responde 404 nas ações dele.
- **Criar leilão.** O `GET /offers/{id}` não traz `hasSchedule` (só o `/offers/me` traz). A tela `app/leilao/criar.tsx` e o `src/mockLeilao.ts` são de outra área e ainda leem esse campo; por isso o mock continua mandando `hasSchedule` no detalhe do próprio anúncio, mesmo sem o backend mandar. Quando o leilão passar a ler o `/offers/me`, esse campo sai do mock.
- **Rotas que faltam no backend.** `GET /offers/price-reference`, `POST /scanner/analyze` e `GET /offers/map` (mapa, de outra área) não existem em nenhuma branch. O app continua funcionando sem elas, mas dependem do backend (Thiago).
- **Categorias.** O backend aceita 10 categorias; o app passou a mostrar também Cooler, Ventoinha e Outros.

## Revisão do ECC (react-reviewer)

Corrigido, com teste: a câmera passava de 6 fotos; erro no envio da foto aparecia como "Sem conexão"; o mock ficava ligado sem a variável (agora só liga com `EXPO_PUBLIC_USAR_MOCK=sim`); moedas e Scanner ficavam valendo depois de trocar as fotos ou rodar o Scanner de novo; a revisão aceitava rascunho incompleto ou com risco químico; mínimo digitado errado sumia sem aviso; foto do defeito entrava depois de escolher "Funciona".

Corrigido depois, na auditoria de 01/12, com teste: o `POST /offers` agora manda `Idempotency-Key` (ADR-14). A chave fica a mesma enquanto o anúncio não muda, então tentar de novo depois de cair a rede não cria outro anúncio. Cada foto guarda o `mediaId` quando sobe (no Scanner ou na publicação), e a revisão não manda de novo a foto que já subiu. A publicação, Meus anúncios (listar, pausar, reabrir, excluir e editar), o Scanner e a referência de preço passaram a usar o `chamar`, com renovação de sessão. Antes, com o token vencido, essas telas mostravam "Token expirado" em vez de renovar a sessão sozinhas.

## Fica para depois

- Dois toques rápidos em "Continuar" podem empilhar a mesma tela duas vezes, e a lista pode receber respostas fora de ordem ao recarregar. Não aparecem no uso normal.
- O banco aceita mídia antes de a oferta existir desde a migration 0022 (PR #72), e a 0023 (PR #74) limpa as fotos órfãs. As duas ainda não estão no `main`.

# Decisões da EDTS-383 (perfil, segurança e armazenamento no aparelho)

[← Mobile](README.md)

O que o app faz quando as fontes não batem ou não dizem nada. Cada linha pode mudar quando o grupo decidir.

## Onde foi pesquisado

- Jira EDTS-383.
- Requisitos e regras: [Requisitos_Steely.md](../01-planejamento/Requisitos_Steely.md), [Regras_de_Negocio.md](../01-planejamento/Regras_de_Negocio.md) (STY002, STY007 a STY011), [Especificacao_de_Casos_de_Uso.md](../01-planejamento/Especificacao_de_Casos_de_Uso.md).
- Arquivos originais (PDF, DOCX e XLSX convertidos para texto) em [01-planejamento/originais](../01-planejamento/originais/).
- ADRs: [ADR-07](../02-adrs/md/ADR-07_Anonimizacao_em_30_Dias_LGPD.md), [ADR-14](../02-adrs/md/ADR-14_Idempotencia.md), [ADR-21](../02-adrs/md/ADR-21_Integracao_de_Captcha.md), [ADR-23](../02-adrs/md/ADR-23_Offline_First.md) e [ADR-24](../02-adrs/md/ADR-24_Armazenamento_Seguro_no_Dispositivo.md).
- Protótipos 01 (login), 052, 053 e 054 e o [Prototipo_Alta_Fidelidade_Telas.md](../01-planejamento/Prototipo_Alta_Fidelidade_Telas.md).
- Banco: [migrations](../supabase/migrations/), da 0001 à 0005.
- Branches abertas dos colegas, sem merge: EDTS-374 (backend), com só `/health` e `/me` (na época; depois a fundação entrou no `main`), e EDTS-379 (web), cujo mock (`web/src/mocks/handlers.ts`) foi usado como contrato das rotas de login, perfil e segurança.

## Armazenamento e offline (ADR-23 e ADR-24)

| Assunto | Fontes | O que o app faz |
|---|---|---|
| Tokens | ADR-24. | `expo-secure-store` com as chaves `STEELY_JWT_ACCESS`, `STEELY_JWT_REFRESH` e `STEELY_ED25519_PUB`, tudo em `src/secureStorage.ts`. A chave pública precisa ter 44 caracteres. |
| Usuário guardado | ADR-23 (QR de entrega sem internet) e ADR-24. | Depois de abrir a sessão, o app guarda só `id`, `displayName`, `avatarUrl` e `role` em `STEELY_USUARIO`, também no `expo-secure-store` (nada em texto puro, sem e-mail). É apagado junto com as outras chaves. |
| Abrir sem internet | ADR-23 e ADR-24. | Se o `/me` (ou o refresh) falha por falta de rede ou 5xx e há token guardado, o app abre a sessão com o usuário guardado, em vez de mandar pro login. Assim o QR offline continua acessível. Tenta o `/me` de novo a cada 30 s e quando a rede volta. Sem usuário guardado (instalação antiga que nunca abriu online depois desta mudança), cai no login como antes. Se o servidor recusar o refresh, limpa tudo e não usa o usuário guardado. |
| Biometria | ADR-24: opcional. | Não foi feita nesta tarefa. |
| Banco local | ADR-23: WatermelonDB. | `expo-sqlite` (veja "Por que não WatermelonDB" abaixo), com `routes`, `appointments`, `meeting_points` e `pending_mutations`, todas com `updated_at` e `is_deleted`. Validade: rotas 24 h, encontros até o horário mais a tolerância e mais 15 min, folga que é decisão minha (1 h só quando o encontro vem sem data, veja a [DECISOES-EDTS-416](DECISOES-EDTS-416.md)), pontos 7 dias. Os vencidos são apagados a cada sincronização. Depois vieram mais três tabelas: `qr_lidos` e `sync_info` (EDTS-445) e `mapa_cache` (EDTS-416). |
| Sincronização | ADR-23: ao voltar a internet, em até 10 s (RNF-07). | NetInfo dispara a fila e depois baixa as mudanças. A fila manda `Idempotency-Key` (ADR-14) e apaga o item quando dá certo ou quando vem um 4xx definitivo (menos 401, 408, 429 e `IDEMPOTENCY_IN_PROGRESS`), como `IDEMPOTENCY_KEY_REUSED`. No 401 a fila para e mantém o item. Se o servidor não responde, tenta de novo sozinha com backoff (até 5 min), mesmo sem o aparelho perder a rede. |
| Rotas de sync | Nenhuma fonte define. | `GET /sync/pull?lastPulledAt=`, que devolve `{changes: {tabela: {created, updated, deleted}}, timestamp}`. Rotas, encontros e pontos só descem do servidor; o que o app manda sobe pela fila (`pending_mutations`), então não existe `/sync/push`. **Proposta, precisa combinar com o backend.** |
| Limpeza | ADR-23: na exclusão ou revogação. | `limparAparelho()` zera o banco e apaga as 3 chaves. Na exclusão, tenta mandar a fila antes. Quando a sessão expira (refresh recusado), a fila de confirmações fica guardada para a mesma conta (`guardarFila`, veja "Sessão expirada com fila cheia" na [DECISOES-EDTS-445.md](DECISOES-EDTS-445.md)). |
| Refresh com falha | ADR-24. | Só apaga o aparelho quando o servidor recusa o refresh (400, 401, 403 ou 404, já que o backend não tem a rota). Sem internet ou com erro 5xx, mantém tudo e tenta de novo depois. Duas 401 ao mesmo tempo fazem um refresh só. |
| Sair | STY009. | Apaga o aparelho primeiro e avisa o servidor depois, mandando também o refresh token. Assim não trava sem internet. |
| Mock | — | Só liga em modo de desenvolvimento (`__DEV__`), nunca numa build de produção. |
| Backup do Android | ADR-23. | `allowBackup: false`, para o banco local não ir pro backup do Google. |

## Por que não WatermelonDB

A ADR-23 escolhe o WatermelonDB. Na hora de compilar o app, o código nativo dele não compilou com o React Native 0.88 do projeto: ele usa o `RCTCxxBridge`, que o React Native removeu. Nem a versão 0.28.0 nem a prévia 0.28.1-0 (julho de 2025, a última publicada) corrigem isso.

Por isso o app usa o `expo-sqlite`, que sai junto com cada versão do Expo SDK. O que a ADR-23 pede continua igual: as 4 tabelas da ADR-23 com `updated_at` e `is_deleted`, a validade de cada uma, a fila com `Idempotency-Key`, a sincronização quando a internet volta e a limpeza ao sair ou excluir a conta. De quebra, o app volta a rodar no Expo Go, sem dev build.

Essa troca está registrada no Adendo 1 da [ADR-23](../02-adrs/md/ADR-23_Offline_First.md).

## Login (protótipo 01, STY002, ADR-21)

| Assunto | Fontes | O que o app faz |
|---|---|---|
| E-mail ou CPF | Protótipo e mock da web: e-mail ou CPF. Requisitos: só e-mail. | Aceita os dois. |
| Mensagem de erro | STY002 RN01: genérica. | No 401: "E-mail, CPF ou senha incorretos.". Em outros erros sem código conhecido (conta suspensa, 429, 503), mostra o `detail` do servidor ou "Não deu para entrar agora. Tente de novo em alguns minutos.". Falha ao gravar os tokens no aparelho tem mensagem própria, não aparece como "Sem conexão". |
| Captcha | ADR-21: Turnstile depois de 3 erros. | O app mostra um aviso no `CAPTCHA_REQUIRED`. O Turnstile em webview não foi feito porque falta a site key. |
| Bloqueio | STY002 e ADR-21: 5 erros, 15 minutos. | Mostra os minutos do `Retry-After` e trava o botão. |
| 2FA | STY007: app ou e-mail. Mock da web: `method` APP ou EMAIL. Backend: nenhuma branch tem 2FA nem `POST /auth/login/2fa`. | Pede o código de 6 números ou, pelo link "Usar um código de recuperação", um código no formato `XXXXX-XXXXX`. Isso só aparece se o servidor responder `TWO_FACTOR_REQUIRED`, o que o backend de hoje nunca faz. Se `/auth/login/2fa` der 404, a tela diz "Ainda não disponível". |
| Refresh | PR #32: lê o refresh só do cookie `steely_refresh`. PR #60: lê `refreshToken` do corpo (app) ou o cookie (navegador), e o login sem `Origin` devolve `refreshToken` no corpo. | Com refresh guardado, manda `{refreshToken}` no corpo, como o #60 pede. Sem refresh guardado (login do #32, que só manda cookie), manda o `POST /auth/refresh` sem corpo e com `credentials: 'include'`, para o cookie do aparelho ir junto. O #32 ignora o corpo e o #60 aceita corpo vazio, então funciona nos dois. Login, reativação e logout também vão com `credentials: 'include'`. Se o servidor recusar (400, 401, 403 ou 404), limpa o aparelho e volta pro login. Sem internet ou com 5xx, mantém a sessão. |
| Conta em exclusão | ADR-07 (login no 10º dia reativa a conta) e STY010 RN04. PR #60: o login responde `403 ACCOUNT_IN_GRACE_PERIOD` com `effectiveAt`, e `POST /auth/reactivate` recebe `identifier` e `password` (mesmo corpo do login, `extra=forbid`). | O login mostra a data e o botão "Reativar minha conta", que chama `POST /auth/reactivate` e entra. A exclusão é cancelada. O caso de 2FA na reativação só existe no mock com o perfil completo ligado. |
| Backend hoje | `main` (8172b81): não tem rotas de `/auth`; o `GET /me` devolve só `id`, `email` e `role`. PR #32 (2abad02): login, refresh por cookie, logout, signup, verify-email, recover e reset-password com Supabase Auth. PR #60 (d0d833b): refresh pelo corpo e `/auth/reactivate`. PR #58 (19b6afa): `GET /me` com `displayName` e `avatarUrl` lidos de `profiles`. | O app segue o #60 e funciona com o #32 (veja "Refresh"). Na `main`, sem `displayName`, o app usa a parte do e-mail antes do `@` (`comNome` em `src/SessaoContext.tsx`). |
| Outros botões | Protótipo: código temporário, Google, criar conta, explorar sem conta. | Aparecem, mas avisam que ainda não estão prontos. São de outras tarefas. |
| Termos e Política | Protótipo: links. | Não existe tela de termos nem de política no app, então o texto aparece sem sublinhado, sem parecer link. |

## Perfil e segurança (052 a 054)

| Assunto | Fontes | O que o app faz |
|---|---|---|
| Nome de exibição | Web: 2 a 40, sem `@` nem 4 dígitos seguidos. Banco: `VARCHAR(120)`. | Segue a web. Depois de salvar (ou trocar a foto), o usuário da sessão é atualizado, então a saudação do Início já mostra o nome novo. |
| Sobre você | Protótipo e web: 160. Nenhuma regra fala disso. | 160. |
| Região | Banco: `user_addresses.approx_neighborhood`. Protótipo: select. | Campo de texto, porque não existe a lista de bairros. |
| Senha | Protótipo: "Mínimo de 10 caracteres". Nenhuma regra dá o número. | Segue a web: 10 a 128, maiúscula, número e caractere especial. |
| Trocar senha | STY008: encerra as outras sessões. | Avisa na tela. |
| Sair | STY009: confirmação. O protótipo não mostra o botão. | "Sair da conta" no fim do perfil, com confirmação. |
| Encerrar uma sessão | Nenhuma regra. Nenhuma branch tem sessões. | Usa `DELETE /me/sessions/{id}` do mock da web. No backend de hoje a tela de segurança nem mostra a lista (veja a seção abaixo). |
| Exclusão | PR #63 (73780cd): `POST /lgpd/solicitar-exclusao` sem corpo, com `Idempotency-Key`, responde `201` com `id`, `status` (`EM_CARENCIA`), `graceDays`, `requestedAt` e `effectiveAt`. Pedir de novo na carência devolve o mesmo pedido. Bloqueia com `409` e `code` `ACTIVE_ORDER_OR_ESCROW_BLOCKS_DELETION`, `ACTIVE_AUCTION_BLOCKS_DELETION` ou `NON_ZERO_COIN_BALANCE_BLOCKS_DELETION`. Não pede senha. `GET /lgpd/exclusao` mostra a situação. | Segue o #63: sem campo de senha e sem corpo. A palavra EXCLUIR continua sendo pedida só no app. A chave de idempotência é a mesma enquanto a rede cai e muda depois de uma resposta do servidor. Cada código de bloqueio tem uma mensagem própria ("Ainda não dá pra excluir"). Se a rota der 404, a tela diz "Ainda não disponível". Depois do `201`, mostra a data do `effectiveAt`, sai e volta pro login. |
| QR do 2FA | STY007: QR e chave manual. | Mostra o QR do link `otpauth://` (com `react-native-qrcode-svg`, a mesma biblioteca do QR de entrega), a chave manual e o link em texto para copiar. Se o `enable` volta sem `codes`, a tela mostra "Verificação ativada" e manda gerar os códigos na tela de segurança. |
| Moedas na exclusão | STY010 RN02 falava em confirmação extra; o #63 simplesmente bloqueia com `NON_ZERO_COIN_BALANCE_BLOCKS_DELETION`. | O app não tem mais o "Excluir mesmo assim" nem o `acknowledgeCoins`: avisa para usar ou doar as moedas antes. |
| Abas | Protótipo: Início, Buscar, Anunciar, Chat e Perfil. | Na entrega da EDTS-383, Início, Buscar e Chat eram telas "em breve". Hoje são telas de verdade, feitas na [EDTS-415](DECISOES-EDTS-415.md). |

## Rotas que o app espera x backend

Conferido em 01/12/2026 com `git fetch`, lendo `git show origin/<branch>:backend/...` na ponta de cada branch. Também foram lidos os títulos dos PRs abertos: nenhum novo traz rota de perfil.

| Rota do app | Backend hoje | O que o app faz quando falta |
|---|---|---|
| `GET /me` | `main` (só `id`, `email`, `role`); PR #58 `feat/EDTS-411-nome-no-chat-e-detalhe-do-encontro` (19b6afa) e as que saem dele: `{id, email, role, displayName, avatarUrl}` | Base do perfil. |
| `POST /auth/login`, `/auth/logout`, `/auth/signup`, `/auth/verify-email`, `/auth/recover`, `/auth/reset-password` | PR #32 `feat/EDTS-374-rotas-de-autenticacao` (2abad02) | - |
| `POST /auth/refresh` com `refreshToken` no corpo | PR #60 `feat/EDTS-374-refresh-do-app` (d0d833b); no #32 só cookie | Manda dos dois jeitos (veja "Refresh"). |
| `POST /auth/reactivate` | PR #60 (d0d833b) | - |
| `POST /lgpd/solicitar-exclusao` | PR #63 `feat/EDTS-374-exclusao-de-conta-no-banco` (73780cd) | "Ainda não disponível" se der 404. |
| `GET/PUT /me/address` | PR #77 `feat/EDTS-381-endereco-do-vendedor` (729f069) | Não é usada pelo perfil (é do anúncio, EDTS-381). |
| `GET /me/profile`, `PATCH /me/profile` | não existe | O perfil e a edição montam nome, foto, e-mail e papel pelo `GET /me`. Nota, avaliações, bio, região, selos ESG e moedas ficam escondidos com "Ainda não disponível". A edição mostra os dados mas não deixa salvar. |
| `POST /me/avatar` | não existe | A foto não pode ser trocada; se a rota der 404/405, "Ainda não disponível". |
| `PUT /me/password` | não existe | "Ainda não disponível" ao salvar. |
| `GET /me/security` | não existe | A tela de segurança mostra 2FA, senha, códigos e sessões como "Ainda não disponível" e mantém o link de exclusão. |
| `GET/DELETE /me/sessions`, `DELETE /me/sessions/{id}` | não existe | Escondidas junto com a segurança. |
| `POST /me/2fa/setup`, `/me/2fa/enable`, `/me/2fa/disable`, `/me/2fa/recovery-codes` | não existe | A tela de 2FA diz "Ainda não disponível". |
| `POST /auth/login/2fa` | não existe | "Ainda não disponível" se for chamada. |
| `POST /me/deletion` | não existe (o app trocou por `/lgpd/solicitar-exclusao`) | - |
| `GET /users/{id}/profile` | não existe | Usada pela tela do vendedor (EDTS-381), que não foi mexida aqui. |

O app só trata como "Ainda não disponível" o `405` e o `404` de rota inexistente (`detail` "Not Found" do FastAPI). Um `404` com outro `detail` (por exemplo, sessão não encontrada) continua mostrando a mensagem do servidor. Isso fica em `semRota` (`src/api.ts`).

No mock (`src/mock.ts`), essas rotas respondem `404 Not Found`, como o backend. Para testar as telas completas que já existem, os testes chamam `ligarPerfilCompleto()`, que liga o mock antigo do perfil, da segurança e do 2FA. `mudarBloqueioExclusao(codigo)` faz o mock devolver um dos três `409` da exclusão.

## Rotas de perfil que faltam no backend

Contrato que o app já usa, para o Thiago implementar. Todas exigem `Authorization: Bearer`, falam camelCase e devolvem erro em problem+json com `code`, como o resto do backend. No banco, `profiles` já tem `display_name`, `bio` e `avatar_path`. Não existem bucket de avatar nem tabelas de sessões, 2FA ou dispositivos de push.

| Método e caminho | Corpo | Resposta esperada |
|---|---|---|
| `GET /me/profile` | - | `200` `{id, displayName, bio, region, memberSince, avatarUrl, emailMasked, emailVerified, twoFactorEnabled, reputation: {average, reviews, deals, criteria: [{key, average}]}, esg: {kgAvoided, badges: [{id, kind}]}, listings: {active, paused}, coins, version}`. `criteria.key`: `communication`, `punctuality`, `listingAccuracy`. `badges.kind`: `recycler`, `donor`. |
| `PATCH /me/profile` | `{displayName, bio, region, version}` | `200` com o mesmo corpo do `GET`. `422 VALIDATION_ERROR` (nome com menos de 2 ou mais de 40 caracteres, com `@` ou 4 dígitos seguidos), `422 PII_OR_CONTACT_DETECTED` (telefone ou e-mail na bio), `409 CONFLICT` quando `version` não bate. |
| `POST /me/avatar` | `multipart/form-data`, campo `file` (WebP até 5 MB) | `200` com o perfil e o novo `avatarUrl`. Precisa de um bucket de avatar. |
| `PUT /me/password` | `{currentPassword, newPassword}` | `204`. `422 CURRENT_PASSWORD_INVALID`, `422 PASSWORD_REUSED`. Encerra as outras sessões (STY008). |
| `GET /me/security` | - | `200` `{twoFactor: {enabled, method}, passwordChangedAt, sessions: [{id, device, kind, location, lastActiveAt, current}]}`. `kind`: `mobile` ou `desktop`. |
| `DELETE /me/sessions/{id}` | - | `204`. `404 NOT_FOUND` com `detail` próprio; `400 CURRENT_SESSION` para a sessão atual. |
| `DELETE /me/sessions` | - | `204`, encerra todas, inclusive a atual. |
| `POST /me/2fa/setup` | `{method: "APP"}` | `200` `{secret, otpauthUrl}`. |
| `POST /me/2fa/enable` | `{code}` | `200` `{codes: [8 códigos XXXXX-XXXXX]}`. `422 CODE_INVALID`. |
| `POST /me/2fa/disable` | `{password, code}` | `204`. `422 CURRENT_PASSWORD_INVALID`, `422 CODE_INVALID`. |
| `POST /me/2fa/recovery-codes` | - | `200` `{codes}`. `409 TWO_FACTOR_DISABLED`. |
| `POST /auth/login/2fa` | `{challengeId, code}` (código de 6 números ou de recuperação) | `200` igual ao login. Para isso o login e o `/auth/reactivate` precisam devolver `200 {status: "TWO_FACTOR_REQUIRED", challengeId, method}` quando a conta tem 2FA. `422 CODE_INVALID`. |
| `GET /users/{id}/profile` | - | `200` com o perfil público do vendedor (nome, foto, região, reputação e `activeOffers`), sem e-mail. `404 NOT_FOUND`. |

## Outras divergências encontradas

- O `Prototipo_Alta_Fidelidade_Telas.md` liga as telas 052 a 054 aos casos STY052 a STY054, mas a STY052 é a censura de dados pessoais. O certo é STY011 (052 e 053) e STY007 a STY009 (054), como em [docs/05-design/prototipos/README.md](../docs/05-design/prototipos/README.md).
- A numeração dos RFs muda de um arquivo para outro.
- O protótipo mostra "iPhone 13", mas o projeto é só Android.
- ADR-23 e ADR-24 ainda estão como "Proposto".
- O banco não tem colunas de 2FA, sessões, `email_verified` nem `password_changed_at`, nem bucket de avatar.
- Nenhuma fonte define a validade dos tokens.

## Contas de teste do mock

Só existem no mock (`src/mock.ts`), não são contas reais: `teste@steely.dev` e `doisfatores@steely.dev` (código `123456`, código de recuperação `STEEL-Y2026`, só com `ligarPerfilCompleto()`). A senha está no próprio mock.

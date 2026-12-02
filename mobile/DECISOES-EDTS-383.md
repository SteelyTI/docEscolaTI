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
| Limpeza | ADR-23: na exclusão ou revogação. | `limparAparelho()` zera o banco e apaga as 3 chaves. Na exclusão, tenta mandar a fila antes. |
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
| 2FA | STY007: app ou e-mail. Mock da web: `method` APP ou EMAIL. | Pede o código de 6 números ou, pelo link "Usar um código de recuperação", um código no formato `XXXXX-XXXXX`. |
| Refresh | A web usa cookie HttpOnly. | O app manda o `refreshToken` no corpo de `POST /auth/refresh`. **Proposta.** Se o servidor recusar o refresh (400, 401, 403 ou 404), limpa o aparelho e volta pro login. Sem internet ou com 5xx, mantém a sessão, como na linha "Refresh com falha" acima. |
| Conta em exclusão | ADR-07 (login no 10º dia reativa a conta) e STY010 RN04. Web: `POST /auth/reactivate` com `identifier` e `password`. | O login recebe `ACCOUNT_IN_GRACE_PERIOD` com `effectiveAt`, mostra a data e o botão "Reativar minha conta", que chama `POST /auth/reactivate` e entra. A exclusão é cancelada. Se a conta tem 2FA, a reativação devolve `TWO_FACTOR_REQUIRED` e o app pede o código como no login (no mock, a exclusão só é cancelada depois do código). |
| Backend hoje | `main`: não tem `POST /auth/login`, `/auth/login/2fa`, `/auth/reactivate`, `/auth/refresh` nem `/auth/logout`. O login é pelo Supabase Auth e o backend só aceita o JWT do Supabase (`backend/app/security/jwt.py`). O `GET /me` devolve só `id`, `email` e `role`, sem `displayName`. | O login e o refresh do app só funcionam no mock. No backend real o refresh dá 404, e o app trata como refresh recusado: limpa o aparelho e volta pro login, em vez de ficar mostrando o 401 nas telas. Sem `displayName` no `/me`, o app usa a parte do e-mail antes do `@` (`comNome` em `src/SessaoContext.tsx`). Falta o grupo decidir se o app entra direto pelo Supabase. |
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
| Encerrar uma sessão | Nenhuma regra. | Usa `DELETE /me/sessions/{id}` do mock da web. |
| Exclusão | STY010 RN02: saldo de moedas pede confirmação extra. ADR-07: recusa. | Segue a STY010. A rota é `/me/deletion` (web); o backend antigo usava `/solicitar-exclusao`. A tela avisa que dá para reativar entrando de novo nos 30 dias (veja "Conta em exclusão" no login). Se a resposta traz `effectiveAt`, o app mostra a data em que a conta será apagada antes de sair. |
| QR do 2FA | STY007: QR e chave manual. | Mostra o QR do link `otpauth://` (com `react-native-qrcode-svg`, a mesma biblioteca do QR de entrega), a chave manual e o link em texto para copiar. Se o `enable` volta sem `codes`, a tela mostra "Verificação ativada" e manda gerar os códigos na tela de segurança. |
| Moedas na exclusão | O contrato da web não tem campo para a confirmação extra. | O app manda `acknowledgeCoins: true` na segunda tentativa. **Proposta, precisa combinar com o backend.** |
| Abas | Protótipo: Início, Buscar, Anunciar, Chat e Perfil. | Na entrega da EDTS-383, Início, Buscar e Chat eram telas "em breve". Hoje são telas de verdade, feitas na [EDTS-415](DECISOES-EDTS-415.md). |

## Outras divergências encontradas

- O `Prototipo_Alta_Fidelidade_Telas.md` liga as telas 052 a 054 aos casos STY052 a STY054, mas a STY052 é a censura de dados pessoais. O certo é STY011 (052 e 053) e STY007 a STY009 (054), como em [docs/05-design/prototipos/README.md](../docs/05-design/prototipos/README.md).
- A numeração dos RFs muda de um arquivo para outro.
- O protótipo mostra "iPhone 13", mas o projeto é só Android.
- ADR-23 e ADR-24 ainda estão como "Proposto".
- O banco não tem colunas de 2FA, sessões, `email_verified` nem `password_changed_at`.
- Nenhuma fonte define a validade dos tokens.

## Contas de teste do mock

Só existem no mock (`src/mock.ts`), não são contas reais: `teste@steely.dev` e `doisfatores@steely.dev` (código `123456`, código de recuperação `STEEL-Y2026`). A senha está no próprio mock.

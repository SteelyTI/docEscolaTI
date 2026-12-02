# Web

[← Início](../README.md)

Aplicação web do Steely (EDTS-379): a experiência do usuário final no navegador.

| | |
|---|---|
| **Tecnologia** | React 19 + Vite + TypeScript · TanStack Query + Zustand · React Router |
| **Interface** | Tailwind CSS v4 lendo os [tokens](../packages/tokens/README.md) · Radix UI · ícones Lucide |
| **Formulários** | React Hook Form + [schemas Zod compartilhados](../packages/schemas/README.md) |
| **Captcha** | Cloudflare Turnstile |
| **Hospedagem** | Cloudflare Pages (`public/_redirects` faz o fallback da SPA) |

## Rodar no seu computador

```bash
cd web
npm install
npm run dev
```

Abra <http://localhost:5173>. O site fala com o **FastAPI de verdade** (proxy para `http://127.0.0.1:8000`) e só mostra as telas que têm rota no contrato ([src/lib/recursos.ts](src/lib/recursos.ts)). Para a demonstração com **API simulada** (MSW), use `npm run dev:demo`. Contas de demonstração (dados inventados), senha `Steely@2026`, código `123456`:

- `ana.pereira@exemplo.com` — com verificação em duas etapas e 340 moedas
- `bruno.lima@exemplo.com` — sem verificação em duas etapas, sem saldo e com papel de moderador
- `carla.souza@exemplo.com` — segunda moderadora, para a dupla aprovação

Errar a senha 3 vezes mostra o captcha; 5 vezes bloqueia por 15 minutos (recarregue a página para zerar).

## Com o backend (FastAPI)

> **Atenção:** hoje a fundação (`EDTS-374_fundacao_fast_api`) e os anúncios (`feat/EDTS-373-endpoints-anuncios-postgis-webp`) estão em branches separados e não rodam juntos sem adaptadores: os anúncios importam `app.api.deps`, `app.schemas.auth`, `app.core.errors.ProblemException` e `app.core.security`, que não existem na fundação, e o router não está registrado em `/api/v1/anuncios`. Enquanto o backend não juntar as duas partes, é preciso aplicar esses adaptadores localmente.

O web usa o que o backend já tem: `GET /api/v1/health` e `GET /api/v1/me` (fundação, EDTS-374), carteira, pedidos, propostas e chat (EDTS-411), garantia, disputas, arbitragem e denúncias (EDTS-470) e as rotas de anúncios em `/api/v1/anuncios` (EDTS-373: CRUD, pausar, boost, estatísticas, busca por raio, favoritos e comparador). Para usar o web com ele:

1. Suba o FastAPI em `http://127.0.0.1:8000` (veja [backend/README.md](../backend/README.md)), com o `backend/.env` copiado do `.env.example`.
2. Rode o web no modo híbrido:

```bash
npm run dev:hibrido
```

Nesse modo, o **cadastro e o login são reais** (Supabase Auth, pela API): o backend precisa de `SUPABASE_PUBLISHABLE_KEY` e `CPF_HASH_PEPPER`, e as contas de demonstração não entram. Veja "Cadastro e login" em [backend/README.md](../backend/README.md). 2FA, login por código e reativação ainda não funcionam nesse modo.

`/api` vai para o FastAPI pelo proxy do Vite, sem simulação: tela cuja rota não está em [src/api/rotas-backend.json](src/api/rotas-backend.json) aparece como \"Função indisponível\". Como o backend ainda guarda os anúncios só em memória, rode `npm run semear` depois de subir o FastAPI para criar anúncios de exemplo. O login simulado assina um JWT HS256 com o segredo de **teste** do backend, então o `GET /me` real aceita a sessão. O status do servidor aparece no rodapé e no aviso de demonstração.

Quando o backend ganhar rotas novas, atualize os tipos e a lista:

```bash
npm run api:types
```

O script lê `../backend/openapi/openapi.snapshot.json`, gera [src/api/schema.d.ts](src/api/schema.d.ts) e o cliente tipado em [src/api/cliente.ts](src/api/cliente.ts) passa a enxergar as rotas novas (openapi-fetch, ADR-18).

## Scripts

| Comando | O que faz |
|---|---|
| `npm run dev` | Servidor de desenvolvimento com o FastAPI local |
| `npm run dev:demo` | Demonstração com a API simulada |
| `npm run dev:hibrido` | O mesmo que `npm run dev` |
| `npm run build` | Build de produção (`dist/`) |
| `npm run build:demo` | Build de produção com a API simulada |
| `npm run typecheck` | Verificação de tipos |
| `npm run lint` | oxlint (com jsx-a11y) + verificação de tokens (sem hex, px solto ou `style` inline) |
| `npm run test` / `test:cobertura` | Vitest + Testing Library + axe |
| `npm run e2e` | Playwright em 360 px e 1440 px (Edge local; Chromium no CI) |
| `npm run lighthouse` | Lighthouse CI com nota mínima 0,9 (relatórios em `lighthouse/`) |
| `npm run tokens` | Regera os tokens a partir de `packages/tokens/tokens.json` |
| `npm run api:types` | Gera os tipos e a lista de rotas a partir do snapshot do OpenAPI do backend |
| `npm run semear` | Cria anúncios de exemplo no FastAPI local (que guarda tudo em memória) |

Variáveis de ambiente: veja [.env.example](.env.example).

## Telas

| Rota | Tela | Protótipo / caso de uso |
|---|---|---|
| `/entrar` | Login, captcha a partir da 3ª falha, bloqueio, 2FA, reativação na carência | 01 · STY002, STY004 |
| `/criar-conta` | Cadastro com CPF, 18 anos, critérios de senha, captcha e termos | 02 · STY001 |
| `/verificar-email` | Código de 6 dígitos com validade e reenvio | 03 · STY001 |
| `/recuperar-senha`, `/redefinir-senha` | Recuperação com mensagem neutra e nova senha | 04 · STY005 |
| `/entrar-com-codigo` | Login por código de uso único | 05 · STY006 |
| `/perfil` | Meu perfil | 052 · STY011 |
| `/perfil/editar` | Editar perfil e foto | 053 · STY011 |
| `/seguranca` | 2FA, senha, códigos de recuperação e sessões | 054 · STY007 a STY009 |
| `/conta/excluir` | Pedido de exclusão com carência de 30 dias | 056 · STY010 |
| `/sobre`, `/termos`, `/privacidade`, `/ajuda` | Institucionais | 045 a 048 |
| `/` | Feed de anúncios com filtro por categoria e paginação por cursor | 001 · STY020 |
| `/buscar` | Busca por texto, categoria, condição, preço e raio a partir de uma cidade ou da sua localização | 015 a 019 · STY020 |
| `/anuncios/:id` | Detalhe com especificações, favoritar e comparar; quem anunciou edita, pausa, reativa, impulsiona, vê estatísticas e exclui | 008 a 011, 044 · STY016, STY018, STY019 |
| `/anunciar` | Criar anúncio em 4 etapas (fotos, detalhes, preço e local, revisão). Preço de R$ 0,01 a R$ 1.000.000,00 (teto do backend) e faixa de anúncios parecidos com confirmação quando o preço foge muito dela (STY016-RN04; aparece quando `/offers/price-reference` estiver em `rotas-backend.json`) | 003 a 006 · STY016 |
| `/anuncios`, `/favoritos`, `/comparar` | Meus anúncios (só os ativos, por enquanto), favoritos e comparador de especificações | 007, 012, 013 |
| `/pedidos/:id/garantia` | Solicitar garantia com relato, vídeo e número de série | 032 · STY031 |
| `/pedidos/:id/disputa` | Abrir disputa (reclamação) | 034 · STY033 |
| `/disputas`, `/disputas/:id` | Acompanhar garantia e disputa, evidências, segunda análise e minhas denúncias | 033, 035, 058 · STY034, STY049 |
| `/moderacao` | Arbitragem com dupla aprovação, denúncias e sanções (papel `moderador`) | STY035, STY050 |
| `/pedidos/:id/cancelar`, `/pedidos/:id/avaliar` | Cancelar pedido e avaliar a transação (sem rota no backend ainda) | 036, 037, 055 · STY012 |
| `/ecopontos` | Mapa esquemático e lista de ecopontos, com rota externa | 049 · STY058 |
| `/impacto-esg` | Painel ESG pessoal e global com Recharts | 050 · STY054, ADR-22 |
| `/doar` | Doar moedas ou uma peça para ONG | 051 |

**Garantia, disputas, ESG e pós-compra (EDTS-447):** garantia, disputas, arbitragem e denúncias usam o contrato do FastAPI (EDTS-470), que recusa POST sem `Idempotency-Key` e usa o papel `moderador`. ESG, ecopontos e doação (`/esg` e `/ong`) e a exclusão (`/lgpd/solicitar-exclusao`) seguem os módulos do backend na `main`, que ainda não rodam. Cancelar e avaliar pedido têm contrato assumido: o backend ainda não tem essas rotas.

Limitações do backend de anúncios hoje: os dados ficam em memória (somem ao reiniciar), as fotos são validadas e convertidas mas não ficam guardadas (os cartões mostram o ícone da categoria), não há rota de "meus anúncios" com os pausados e os campos vêm em snake_case.

## Organização

```
src/
  api/         cliente HTTP, chaves de cache e hooks por domínio (auth, conta)
  app/         providers (TanStack Query)
  components/  Design System (ui/) e layouts (layout/)
  features/    telas: auth, conta, institucional
  mocks/       API simulada (MSW) e contas de demonstração
  stores/      estado de interface (Zustand)
  styles/      Tailwind + tokens
e2e/           testes Playwright
```

## Decisões e pressupostos

- **Contrato da API** (ADR-13): `/api/v1`, JSON em camelCase, erros RFC 9457 com `code`, `X-Correlation-Id` em toda requisição. `/health` e `/me` usam o cliente gerado do snapshot; as demais rotas (login, perfil, segurança) estão em [src/api/auth.ts](src/api/auth.ts) e [src/api/conta.ts](src/api/conta.ts) e precisam ser confirmadas quando o backend as criar.
- **Sessão** (ADR-18): o JWT fica só em memória; ao recarregar, `POST /auth/refresh` restaura a sessão por um cookie HttpOnly do FastAPI (pressuposto).
- **Captcha** (ADR-21): token enviado no cabeçalho `X-Turnstile-Token` (pressuposto); no login só aparece depois de `403 CAPTCHA_REQUIRED`.
- **Contraste**: o cinza `#6B7A8D` tem só 3,6:1 sobre a superfície; em texto, o token `text.muted` usa branco 60% (≥ 6,2:1). O cinza fica para ícones e bordas de campos.
- **Exclusão** (056): o protótipo diz que o saldo é sacado, mas a regra STY010-RN02 v2 e o ADR-07 dizem que saldo de moedas impede a exclusão. A tela segue a regra.

## Decisões que se aplicam aqui

| ADR | Assunto |
|---|---|
| [ADR-18](../02-adrs/md/ADR-18_Gerenciamento_de_Estado_e_Dados_no_Cliente.md) | Estado e cache de dados |
| [ADR-19](../02-adrs/md/ADR-19_Validacao_e_Schemas_Compartilhados.md) | Design system compartilhado com o mobile |
| [ADR-20](../02-adrs/md/ADR-20_Estrategia_de_Renderizacao_Web.md) | Acessibilidade (WCAG 2.1 AA) e responsividade |
| [ADR-21](../02-adrs/md/ADR-21_Integracao_de_Captcha.md) | Provedor de captcha |
| [ADR-22](../02-adrs/md/ADR-22_Agregacao_de_Metricas_ESG.md) | Dashboard e métricas ESG |

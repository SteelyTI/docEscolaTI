# Mobile — App Android

[← Início](../README.md)

Aplicativo Android do Steely: anunciar com o Scanner IA, negociar pelo chat, ir até o ponto de encontro e confirmar a entrega com QR Code, mesmo sem internet.

| | |
|---|---|
| **Tecnologia** | Expo (React Native) |
| **Offline** | expo-sqlite, com sincronização quando a internet volta (a ADR-23 previa WatermelonDB, veja [DECISOES-EDTS-383.md](DECISOES-EDTS-383.md)) |
| **Mapas** | `react-native-maps` e `expo-location` no app; a rota vem do backend (`POST /meetups/{id}/route`), que é quem chama a Google Routes API (ADR-26). O app não fala com o Google |

## Decisões que se aplicam aqui

| ADR | Assunto |
|---|---|
| [ADR-23](../02-adrs/md/ADR-23_Offline_First.md) | Offline-first |
| [ADR-24](../02-adrs/md/ADR-24_Armazenamento_Seguro_no_Dispositivo.md) | Armazenamento seguro de chaves e tokens |
| [ADR-25](../02-adrs/md/ADR-25_Notificacoes_Push.md) | Notificações push |
| [ADR-26](../02-adrs/md/ADR-26_Provedor_de_Mapas_e_Rotas.md) | Provedor de mapas e rotas |
| [ADR-27](../02-adrs/md/ADR-27_Captura_e_Compressao_de_Imagem.md) | Captura e compressão de imagem (WebP) |
| [ADR-19](../02-adrs/md/ADR-19_Validacao_e_Schemas_Compartilhados.md) | Design system compartilhado com a web |

A [ADR-18](../02-adrs/md/ADR-18_Gerenciamento_de_Estado_e_Dados_no_Cliente.md) (TanStack Query e Zustand) é do web. O app chama a API pelo `src/api.ts` e guarda o estado em Context, sem TanStack Query nem Zod. Apesar do nome do arquivo, a ADR-19 trata dos tokens de design compartilhados, não de validação.

Duas diferenças que ficaram combinadas no mobile:

- A [ADR-13](../02-adrs/md/ADR-13_Contrato_e_Versionamento_da_API.md) pede cliente gerado do OpenAPI (openapi-fetch). O app usa o `fetch` escrito à mão em `src/api.ts`, com os mesmos campos do backend da EDTS-411. Quando o OpenAPI do backend estiver publicado, dá para gerar os tipos e trocar.
- A ADR-19 fala de tokens de design compartilhados com o web. O app usa as cores fixas de `src/cores.ts`, copiadas dos protótipos, porque o pacote de tokens ainda não existe.

Telas de referência: [docs/05-design/prototipos](../docs/05-design/prototipos/).

## Código

| Pasta | O que tem |
|---|---|
| `app/(abas)` | Abas Início (feed, 001), Buscar (014 e 015), Chat (022) e Perfil. |
| `app/anunciar` | Criar anúncio em 5 telas (protótipos 003 a 006): fotos, câmera, detalhes, preço e revisão. |
| `app/anuncios` | Meus anúncios (007 a 010): pausar, reabrir, excluir, editar e leiloar. |
| `app/detalhes`, `app/vendedor`, `app/proposta` | Detalhes do anúncio (016), perfil do vendedor (017) e enviar proposta (023). |
| `app/conversa` | Conversa com o card da proposta mais recente, no formato `ChatOut`/`MessageOut` do backend (022). Propostas recebidas ficam em `app/propostas.tsx` (024). |
| `app/leilao` | Criar leilão (042) e leilão ao vivo com captcha (041 e 043). |
| `app/mapa` | Mapa de anúncios (019), ecopontos (049) e detalhe do ecoponto. |
| `app/encontro` | Agendar encontro (025) e acompanhar o encontro (027): rota, check-in e cancelamento. |
| `app/checkout` | Checkout (028) e pedido confirmado (029). |
| `app/pedidos` | Meus pedidos (030) e detalhes do pedido (031). |
| `app/entrega` | Entrega com QR: QR do comprador, scanner do vendedor (020) e confirmação com vistoria (026). |
| `app/garantia` | Solicitar garantia (032) e acompanhar (033). |
| `app/disputa` | Abrir disputa (034) e acompanhar (035). |
| `app/esg` | Impacto ESG (050) e doação para ONG (051). |
| `app/perfil` | Editar perfil (053), senha, segurança e sessões, dois fatores (054) e excluir conta (056). O perfil (052) é a aba `app/(abas)/perfil.tsx`. |
| `app/login.tsx`, `app/notificacoes.tsx` | Login e central de notificações (002). |
| `src` | Chamada à API (`api.ts`, com renovação de sessão e limite de 15 s), banco local (`banco/`, expo-sqlite), fila offline (`sincronizar.ts`), chaves e tokens (`secureStorage.ts`), endereço da API (`config.ts`), mapa e encontro (`mapa.ts` e `encontro.ts`), limpeza dos dados antigos (`limpeza.ts`), QR de entrega (`qr.ts` e `entrega.ts`), push (`notificacoes.ts`), Realtime do leilão (`tempoReal.ts`), fotos e vídeo (`foto.ts`, `video.ts`), sessão e rascunho (Context), componentes de tela (`Topo.tsx`, `CampoLugar.tsx` e `Recaptura.tsx`; o `EmBreve.tsx` não é usado hoje) e o mock da API (`mock*.ts`). |
| `__tests__` | Testes com Jest e Testing Library. |

### Como rodar

```bash
cd mobile
npm install
cp .env.example .env
npx expo start
```

Testes:

```bash
npm test
npx tsc --noEmit
```

O workflow [mobile.yml](../.github/workflows/mobile.yml) roda os dois em todo PR que mexe em `mobile/`.

Sem backend, o app usa o mock (`EXPO_PUBLIC_USAR_MOCK=sim`). As decisões, as diferenças em relação às ADRs e o que ainda falta combinar estão em:

- [DECISOES-EDTS-381.md](DECISOES-EDTS-381.md): câmera, criar anúncio e meus anúncios
- [DECISOES-EDTS-383.md](DECISOES-EDTS-383.md): login, perfil, segurança e armazenamento no aparelho
- [DECISOES-EDTS-415.md](DECISOES-EDTS-415.md): feed, busca, chat, propostas, leilão e notificações
- [DECISOES-EDTS-416.md](DECISOES-EDTS-416.md): mapa, ecopontos, encontro e cache offline
- [DECISOES-EDTS-445.md](DECISOES-EDTS-445.md): entrega com QR, checkout, pedidos, garantia, disputa e ESG

O app roda no Expo Go: depois do `npx expo start`, é só ler o QR code com o celular. O push no Android precisa do development build (veja [DECISOES-EDTS-415.md](DECISOES-EDTS-415.md#para-o-push-de-verdade)).

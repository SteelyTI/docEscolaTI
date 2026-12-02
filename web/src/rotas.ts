/**
 * Carregadores das telas (cada um vira um arquivo no build). Ao abrir o site, `preCarregar`
 * baixa em paralelo o layout e a tela da URL atual, evitando a cascata layout → tela (LCP).
 */
export const carregar = {
  AppShell: () => import('@/components/layout/AppShell'),
  AuthLayout: () => import('@/components/layout/AuthLayout'),
  paginas: () => import('@/features/paginas'),
  EntrarPage: () => import('@/features/auth/EntrarPage'),
  CriarContaPage: () => import('@/features/auth/CriarContaPage'),
  VerificarEmailPage: () => import('@/features/auth/VerificarEmailPage'),
  RecuperarSenhaPage: () => import('@/features/auth/RecuperarSenhaPage'),
  RedefinirSenhaPage: () => import('@/features/auth/RedefinirSenhaPage'),
  EntrarComCodigoPage: () => import('@/features/auth/EntrarComCodigoPage'),
  PerfilPage: () => import('@/features/conta/PerfilPage'),
  EditarPerfilPage: () => import('@/features/conta/EditarPerfilPage'),
  SegurancaPage: () => import('@/features/conta/SegurancaPage'),
  ExcluirContaPage: () => import('@/features/conta/ExcluirContaPage'),
  SobrePage: () => import('@/features/institucional/SobrePage'),
  TermosPage: () => import('@/features/institucional/TermosPage'),
  PrivacidadePage: () => import('@/features/institucional/PrivacidadePage'),
  AjudaPage: () => import('@/features/institucional/AjudaPage'),
  BuscarPage: () => import('@/features/anuncios/BuscarPage'),
  AnuncioPage: () => import('@/features/anuncios/AnuncioPage'),
  AnunciarPage: () => import('@/features/anuncios/AnunciarPage'),
  ListasPages: () => import('@/features/anuncios/ListasPages'),
  carteira: () => import('@/features/negocios/CarteiraPage'),
  checkout: () => import('@/features/negocios/CheckoutPage'),
  pedidos: () => import('@/features/negocios/PedidosPages'),
  propostas: () => import('@/features/negocios/PropostasPage'),
  chat: () => import('@/features/negocios/ChatPage'),
  notificacoes: () => import('@/features/negocios/NotificacoesPage'),
  garantia: () => import('@/features/garantia/AbrirCasoPages'),
  disputas: () => import('@/features/garantia/DisputaPages'),
  moderacao: () => import('@/features/garantia/ModeracaoPage'),
  posCompra: () => import('@/features/negocios/PosCompraPages'),
  leiloes: () => import('@/features/leiloes/LeiloesPages'),
  scanner: () => import('@/features/scanner/ScannerPages'),
  esg: () => import('@/features/esg/ImpactoEsgPage'),
  ecopontos: () => import('@/features/esg/EcopontosPage'),
  doar: () => import('@/features/esg/DoarPage'),
}

const telasAuth: Record<string, keyof typeof carregar> = {
  '/entrar': 'EntrarPage',
  '/criar-conta': 'CriarContaPage',
  '/verificar-email': 'VerificarEmailPage',
  '/recuperar-senha': 'RecuperarSenhaPage',
  '/redefinir-senha': 'RedefinirSenhaPage',
  '/entrar-com-codigo': 'EntrarComCodigoPage',
}

const telasApp: Record<string, keyof typeof carregar> = {
  '/': 'paginas',
  '/perfil': 'PerfilPage',
  '/perfil/editar': 'EditarPerfilPage',
  '/seguranca': 'SegurancaPage',
  '/conta/excluir': 'ExcluirContaPage',
  '/sobre': 'SobrePage',
  '/termos': 'TermosPage',
  '/privacidade': 'PrivacidadePage',
  '/ajuda': 'AjudaPage',
  '/buscar': 'BuscarPage',
  '/anunciar': 'AnunciarPage',
  '/anuncios': 'ListasPages',
  '/favoritos': 'ListasPages',
  '/comparar': 'ListasPages',
  '/carteira': 'carteira',
  '/pedidos': 'pedidos',
  '/propostas': 'propostas',
  '/chat': 'chat',
  '/notificacoes': 'notificacoes',
  '/disputas': 'disputas',
  '/moderacao': 'moderacao',
  '/leiloes': 'leiloes',
  '/scanner': 'scanner',
  '/impacto-esg': 'esg',
  '/ecopontos': 'ecopontos',
  '/doar': 'doar',
}

/** Tela (arquivo do build) de cada caminho, incluindo os que têm id (/pedidos/:id/garantia etc.). */
function telaDoCaminho(rota: string): keyof typeof carregar {
  if (telasApp[rota]) return telasApp[rota]
  const [, primeiro = '', , terceiro] = rota.split('/')
  if (primeiro === 'anuncios') return 'AnuncioPage'
  if (primeiro === 'checkout') return 'checkout'
  if (primeiro === 'pedidos' && (terceiro === 'garantia' || terceiro === 'disputa')) return 'garantia'
  if (primeiro === 'pedidos' && (terceiro === 'cancelar' || terceiro === 'avaliar')) return 'posCompra'
  return telasApp[`/${primeiro}`] ?? 'paginas'
}

export function preCarregar(caminho: string) {
  const rota = caminho.replace(/[?#].*$/, '').replace(/\/+$/, '') || '/'
  const auth = telasAuth[rota]
  if (auth) {
    void carregar.AuthLayout()
    void carregar[auth]()
    return
  }
  void carregar.AppShell()
  void carregar[telaDoCaminho(rota)]()
}

/** Quem economiza dados (Economia de dados no celular) não recebe downloads antecipados. */
const economizaDados = () => Boolean((navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData)

/**
 * Pré-carga por intenção: ao passar o mouse, focar com o teclado ou encostar o dedo num link
 * interno, a tela de destino começa a baixar antes do clique. O import() é guardado pelo
 * navegador, então repetir não custa nada.
 */
export function ligarPreCargaPorIntencao() {
  const aoIntencao = (e: Event) => {
    const link = (e.target as Element | null)?.closest?.('a[href^="/"]')
    if (link && !economizaDados()) preCarregar(link.getAttribute('href') ?? '/')
  }
  for (const tipo of ['pointerover', 'focusin', 'touchstart'] as const) document.addEventListener(tipo, aoIntencao, { passive: true })
}

/** Telas da navegação principal, baixadas quando o navegador fica ocioso depois de abrir o site. */
export function preCarregarPrincipais() {
  if (economizaDados()) return
  const baixar = () => ['/', '/buscar', '/anunciar', '/chat', '/perfil', '/anuncios/x', '/entrar'].forEach(preCarregar)
  if ('requestIdleCallback' in window) window.requestIdleCallback(baixar, { timeout: 4000 })
  else setTimeout(baixar, 2000)
}

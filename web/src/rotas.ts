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

export function preCarregar(caminho: string) {
  const rota = caminho.replace(/\/+$/, '') || '/'
  const auth = telasAuth[rota]
  if (auth) {
    void carregar.AuthLayout()
    void carregar[auth]()
    return
  }
  void carregar.AppShell()
  void carregar[telasApp[rota] ?? (rota.startsWith('/anuncios/') ? 'AnuncioPage' : 'paginas')]()
}

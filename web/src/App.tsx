import { lazy, Suspense } from 'react'
import { Navigate, Route, Routes } from 'react-router'
import { RotaProtegida } from '@/components/layout/RotaProtegida'
import { Avisos } from '@/components/ui/Avisos'
import { Carregando } from '@/components/ui/Spinner'
import { carregar } from '@/rotas'

// Layouts e telas viram arquivos separados no build: a primeira visita baixa só o necessário (ADR-20).
const AppShell = lazy(() => carregar.AppShell().then((m) => ({ default: m.AppShell })))
const AuthLayout = lazy(() => carregar.AuthLayout().then((m) => ({ default: m.AuthLayout })))
const InicioPage = lazy(() => carregar.paginas().then((m) => ({ default: m.InicioPage })))
const NaoEncontradaPage = lazy(() => carregar.paginas().then((m) => ({ default: m.NaoEncontradaPage })))
const EntrarPage = lazy(carregar.EntrarPage)
const CriarContaPage = lazy(carregar.CriarContaPage)
const VerificarEmailPage = lazy(carregar.VerificarEmailPage)
const RecuperarSenhaPage = lazy(carregar.RecuperarSenhaPage)
const RedefinirSenhaPage = lazy(carregar.RedefinirSenhaPage)
const EntrarComCodigoPage = lazy(carregar.EntrarComCodigoPage)
const PerfilPage = lazy(carregar.PerfilPage)
const EditarPerfilPage = lazy(carregar.EditarPerfilPage)
const SegurancaPage = lazy(carregar.SegurancaPage)
const ExcluirContaPage = lazy(carregar.ExcluirContaPage)
const SobrePage = lazy(carregar.SobrePage)
const TermosPage = lazy(carregar.TermosPage)
const PrivacidadePage = lazy(carregar.PrivacidadePage)
const AjudaPage = lazy(carregar.AjudaPage)
const BuscarPage = lazy(carregar.BuscarPage)
const AnuncioPage = lazy(carregar.AnuncioPage)
const AnunciarPage = lazy(carregar.AnunciarPage)
const FavoritosPage = lazy(() => carregar.ListasPages().then((m) => ({ default: m.FavoritosPage })))
const CompararPage = lazy(() => carregar.ListasPages().then((m) => ({ default: m.CompararPage })))
const MeusAnunciosPage = lazy(() => carregar.ListasPages().then((m) => ({ default: m.MeusAnunciosPage })))
const CarteiraPage = lazy(() => carregar.carteira().then((m) => ({ default: m.default })))
const CheckoutPage = lazy(() => carregar.checkout().then((m) => ({ default: m.default })))
const PedidosPage = lazy(() => carregar.pedidos().then((m) => ({ default: m.PedidosPage })))
const PedidoPage = lazy(() => carregar.pedidos().then((m) => ({ default: m.PedidoPage })))
const PropostasPage = lazy(() => carregar.propostas().then((m) => ({ default: m.default })))
const ConversasPage = lazy(() => carregar.chat().then((m) => ({ default: m.ConversasPage })))
const ConversaPage = lazy(() => carregar.chat().then((m) => ({ default: m.ConversaPage })))
const NotificacoesPage = lazy(() => carregar.notificacoes().then((m) => ({ default: m.default })))
const GarantiaPage = lazy(() => carregar.garantia().then((m) => ({ default: m.default })))
const AbrirDisputaPage = lazy(() => carregar.garantia().then((m) => ({ default: m.AbrirDisputaPage })))
const DisputasPage = lazy(() => carregar.disputas().then((m) => ({ default: m.default })))
const DisputaPage = lazy(() => carregar.disputas().then((m) => ({ default: m.DisputaPage })))
const ModeracaoPage = lazy(carregar.moderacao)
const CancelarPedidoPage = lazy(() => carregar.posCompra().then((m) => ({ default: m.CancelarPedidoPage })))
const AvaliarPage = lazy(() => carregar.posCompra().then((m) => ({ default: m.AvaliarPage })))
const LeiloesPage = lazy(() => carregar.leiloes().then((m) => ({ default: m.LeiloesPage })))
const LeilaoPage = lazy(() => carregar.leiloes().then((m) => ({ default: m.LeilaoPage })))
const ScannerPage = lazy(() => carregar.scanner().then((m) => ({ default: m.default })))
const HardwareCaptchaPage = lazy(() => carregar.scanner().then((m) => ({ default: m.HardwareCaptchaPage })))
const ImpactoEsgPage = lazy(carregar.esg)
const EcopontosPage = lazy(carregar.ecopontos)
const DoarPage = lazy(carregar.doar)

export default function App() {
  return (
    <>
      <Suspense fallback={<Carregando />}>
        <Routes>
          <Route element={<AuthLayout />}>
            <Route path="entrar" element={<EntrarPage />} />
            <Route path="criar-conta" element={<CriarContaPage />} />
            <Route path="verificar-email" element={<VerificarEmailPage />} />
            <Route path="recuperar-senha" element={<RecuperarSenhaPage />} />
            <Route path="redefinir-senha" element={<RedefinirSenhaPage />} />
            <Route path="entrar-com-codigo" element={<EntrarComCodigoPage />} />
          </Route>

          <Route element={<AppShell />}>
            <Route index element={<InicioPage />} />
            <Route path="sobre" element={<SobrePage />} />
            <Route path="termos" element={<TermosPage />} />
            <Route path="privacidade" element={<PrivacidadePage />} />
            <Route path="ajuda" element={<AjudaPage />} />
            <Route path="buscar" element={<BuscarPage />} />
            <Route path="anuncios/:id" element={<AnuncioPage />} />
            <Route path="comparar" element={<CompararPage />} />

            <Route element={<RotaProtegida />}>
              <Route path="perfil" element={<PerfilPage />} />
              <Route path="perfil/editar" element={<EditarPerfilPage />} />
              <Route path="seguranca" element={<SegurancaPage />} />
              <Route path="conta/excluir" element={<ExcluirContaPage />} />
              <Route path="anunciar" element={<AnunciarPage />} />
              <Route path="anuncios" element={<MeusAnunciosPage />} />
              <Route path="favoritos" element={<FavoritosPage />} />
              <Route path="carteira" element={<CarteiraPage />} />
              <Route path="checkout/:anuncioId" element={<CheckoutPage />} />
              <Route path="pedidos" element={<PedidosPage />} />
              <Route path="pedidos/:id" element={<PedidoPage />} />
              <Route path="propostas" element={<PropostasPage />} />
              <Route path="chat" element={<ConversasPage />} />
              <Route path="chat/:id" element={<ConversaPage />} />
              <Route path="notificacoes" element={<NotificacoesPage />} />
              <Route path="pedidos/:id/garantia" element={<GarantiaPage />} />
              <Route path="pedidos/:id/disputa" element={<AbrirDisputaPage />} />
              <Route path="pedidos/:id/cancelar" element={<CancelarPedidoPage />} />
              <Route path="pedidos/:id/avaliar" element={<AvaliarPage />} />
              <Route path="disputas" element={<DisputasPage />} />
              <Route path="disputas/:id" element={<DisputaPage />} />
              <Route path="moderacao" element={<ModeracaoPage />} />
              <Route path="leiloes" element={<LeiloesPage />} />
              <Route path="leiloes/:id" element={<LeilaoPage />} />
              <Route path="scanner" element={<ScannerPage />} />
              <Route path="scanner/desafios/:id" element={<HardwareCaptchaPage />} />
              <Route path="impacto-esg" element={<ImpactoEsgPage />} />
              <Route path="ecopontos" element={<EcopontosPage />} />
              <Route path="doar" element={<DoarPage />} />
            </Route>

            {/* Endereços que as pessoas costumam digitar. */}
            <Route path="login" element={<Navigate to="/entrar" replace />} />
            <Route path="cadastro" element={<Navigate to="/criar-conta" replace />} />
            <Route path="home" element={<Navigate to="/" replace />} />
            <Route path="inicio" element={<Navigate to="/" replace />} />
            <Route path="*" element={<NaoEncontradaPage />} />
          </Route>
        </Routes>
      </Suspense>
      <Avisos />
    </>
  )
}

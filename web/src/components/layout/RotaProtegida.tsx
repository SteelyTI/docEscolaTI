import { Navigate, Outlet, useLocation } from 'react-router'
import { useSessao } from '@/api/auth'
import { mensagemDeErro } from '@/api/erros'
import { MetaPagina } from '@/components/MetaPagina'
import { Button } from '@/components/ui/Button'
import { CaixaInfo } from '@/components/ui/Exibicao'
import { Carregando } from '@/components/ui/Spinner'

/** Páginas da conta exigem login; sem sessão, vai para /entrar e volta depois. */
export function RotaProtegida() {
  const { data: usuario, isPending, isError, error, isFetching, refetch } = useSessao()
  const location = useLocation()

  if (isPending) return <Carregando texto="Verificando sua sessão…" />
  if (isError && !usuario) {
    return (
      <div className="mx-auto flex max-w-xl flex-col items-start gap-4 py-10">
        <MetaPagina titulo="Sem conexão" privada />
        <h1 className="font-title text-24 font-bold">Não foi possível verificar sua sessão</h1>
        <CaixaInfo tom="danger" role="alert">
          <span className="text-fg">{mensagemDeErro(error)}</span>
        </CaixaInfo>
        <Button loading={isFetching} onClick={() => refetch()}>
          Tentar de novo
        </Button>
      </div>
    )
  }
  if (!usuario) return <Navigate to="/entrar" replace state={{ de: location.pathname + location.search }} />
  return <Outlet />
}

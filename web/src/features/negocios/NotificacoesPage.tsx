import { Link, useNavigate } from 'react-router'
import { Bell } from 'lucide-react'
import { useMarcarLidas, useNotificacoes } from '@/api/negocios'
import type { Notificacao } from '@/api/contratos'
import { mensagemDeErro } from '@/api/erros'
import { haQuanto } from '@/lib/formatar'
import { cn } from '@/lib/cn'
import { avisar } from '@/stores/avisos'
import { MetaPagina } from '@/components/MetaPagina'
import { Button } from '@/components/ui/Button'
import { CaixaInfo } from '@/components/ui/Exibicao'
import { Carregando } from '@/components/ui/Spinner'

/** Para onde o aviso leva, pela referência que o servidor manda (NotificationOut). */
function destinoDoAviso({ referenceType: tipo, referenceId: id }: Notificacao): string | null {
  if (!tipo || !id) return null
  if (tipo === 'CHAT') return `/chat/${id}`
  if (tipo === 'ORDER') return `/pedidos/${id}`
  if (tipo === 'OFFER') return `/anuncios/${id}`
  if (tipo === 'PROPOSAL') return '/propostas'
  if (tipo === 'MEETUP') return '/pedidos'
  return null
}

/** Notificações (EDTS-411): negociações, anúncios e conta. */
export default function NotificacoesPage() {
  const notificacoes = useNotificacoes()
  const marcar = useMarcarLidas()
  const navigate = useNavigate()
  const lista = notificacoes.data?.pages.flatMap((p) => p.data) ?? []
  const naoLidas = notificacoes.data?.pages[0]?.unreadCount ?? 0

  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-6">
      <MetaPagina titulo="Notificações" privada />
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex flex-col gap-1">
          <h1 className="font-title text-24 font-bold">Notificações</h1>
          <p className="text-14 text-muted">{naoLidas > 0 ? `${naoLidas} não lida(s)` : 'Tudo lido'}</p>
        </div>
        {naoLidas > 0 && (
          <Button variant="secondary" size="sm" loading={marcar.isPending} onClick={() => marcar.mutate(undefined, { onError: (e) => avisar(mensagemDeErro(e), 'erro') })}>
            Marcar todas como lidas
          </Button>
        )}
      </header>

      {notificacoes.isPending ? (
        <Carregando texto="Carregando notificações…" />
      ) : notificacoes.isError ? (
        <CaixaInfo tom="danger" role="alert">
          <span className="text-fg">{mensagemDeErro(notificacoes.error, 'Não foi possível carregar as notificações.')}</span>
        </CaixaInfo>
      ) : lista.length === 0 ? (
        <p className="rounded-md border border-dashed border-line p-8 text-center text-14 text-muted">Nada por aqui ainda.</p>
      ) : (
        <ul className="flex flex-col divide-y divide-line rounded-md border border-line bg-surface">
          {lista.map((n) => (
            <li key={n.id}>
              <button
                type="button"
                onClick={() => {
                  if (!n.readAt) marcar.mutate(n.id)
                  const destino = destinoDoAviso(n)
                  if (destino) navigate(destino)
                }}
                className={cn('flex w-full items-start gap-3 p-4 text-left hover:bg-field', !n.readAt && 'bg-brand-subtle')}
              >
                <Bell aria-hidden="true" className={cn('mt-0.5 size-4 shrink-0', n.readAt ? 'text-icon' : 'text-brand')} />
                <span className="min-w-0 flex-1">
                  <span className="block text-14 font-semibold">{n.title}</span>
                  <span className="block text-13 text-muted">{n.body}</span>
                  <span className="mt-1 block text-11 text-muted">{haQuanto(n.createdAt)}</span>
                </span>
                {!n.readAt && <span className="sr-only">(não lida)</span>}
              </button>
            </li>
          ))}
        </ul>
      )}
      {notificacoes.hasNextPage && (
        <Button variant="secondary" className="self-center" loading={notificacoes.isFetchingNextPage} onClick={() => notificacoes.fetchNextPage()}>
          Carregar mais
        </Button>
      )}
      <Link to="/propostas" className="touch-target flex items-center self-start text-13 font-semibold text-brand hover:underline">
        Ver propostas
      </Link>
    </div>
  )
}

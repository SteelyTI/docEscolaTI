import { Link } from 'react-router'
import { Bell } from 'lucide-react'
import { useMarcarLidas, useNotificacoes } from '@/api/negocios'
import { mensagemDeErro } from '@/api/erros'
import { haQuanto } from '@/lib/formatar'
import { cn } from '@/lib/cn'
import { avisar } from '@/stores/avisos'
import { MetaPagina } from '@/components/MetaPagina'
import { Button } from '@/components/ui/Button'
import { CaixaInfo } from '@/components/ui/Exibicao'
import { Carregando } from '@/components/ui/Spinner'

/** Notificações (EDTS-411): negociações, anúncios e conta. */
export default function NotificacoesPage() {
  const notificacoes = useNotificacoes()
  const marcar = useMarcarLidas()
  const lista = notificacoes.data?.data ?? []
  const naoLidas = lista.filter((n) => !n.readAt).length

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
                onClick={() => !n.readAt && marcar.mutate(n.id)}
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
      <Link to="/propostas" className="text-13 font-semibold text-brand hover:underline">
        Ver propostas
      </Link>
    </div>
  )
}

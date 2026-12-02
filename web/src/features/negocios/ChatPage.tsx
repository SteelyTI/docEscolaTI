import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router'
import { Lock, MessageCircle, Send } from 'lucide-react'
import { useAbrirConversa, useConversa, useConversas, useEnviarMensagem, useMensagens } from '@/api/negocios'
import { useSessao } from '@/api/auth'
import { mensagemDeErro } from '@/api/erros'
import { preco } from '@/lib/anuncios'
import { haQuanto } from '@/lib/formatar'
import { cn } from '@/lib/cn'
import { MetaPagina } from '@/components/MetaPagina'
import { Button } from '@/components/ui/Button'
import { CaixaInfo } from '@/components/ui/Exibicao'
import { Carregando } from '@/components/ui/Spinner'
import { avisar } from '@/stores/avisos'

/** Lista de conversas (EDTS-411). Abre a conversa de um anúncio quando vier `?oferta=`. */
export function ConversasPage() {
  const conversas = useConversas()
  const { data: usuario } = useSessao()
  const [params] = useSearchParams()
  const navigate = useNavigate()
  const abrir = useAbrirConversa()
  const oferta = params.get('oferta')

  useEffect(() => {
    if (!oferta) return
    abrir.mutate(oferta, {
      onSuccess: (c) => navigate(`/chat/${c.id}`, { replace: true }),
      onError: (e) => avisar(mensagemDeErro(e), 'erro'),
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [oferta])

  const lista = conversas.data?.data ?? []
  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-6">
      <MetaPagina titulo="Chat" privada />
      <header className="flex flex-col gap-1">
        <h1 className="font-title text-24 font-bold">Chat</h1>
        <p className="text-14 text-muted">Combine os detalhes da negociação por aqui.</p>
      </header>
      {conversas.isPending ? (
        <Carregando texto="Carregando conversas…" />
      ) : conversas.isError ? (
        <CaixaInfo tom="danger" role="alert">
          <span className="text-fg">{mensagemDeErro(conversas.error, 'Não foi possível carregar as conversas.')}</span>
        </CaixaInfo>
      ) : lista.length === 0 ? (
        <p className="rounded-md border border-dashed border-line p-8 text-center text-14 text-muted">
          Você ainda não tem conversas. Abra uma pelo anúncio que te interessar.
        </p>
      ) : (
        <ul className="flex flex-col divide-y divide-line rounded-md border border-line bg-surface">
          {lista.map((c) => {
            const comprador = c.buyerId === usuario?.id
            return (
              <li key={c.id}>
                <Link to={`/chat/${c.id}`} className="flex items-center gap-3 p-4 hover:bg-field">
                  <MessageCircle aria-hidden="true" className="size-5 shrink-0 text-icon" />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-14 font-semibold">{c.offer.title}</p>
                    <p className="truncate text-13 text-muted">
                      {c.lastMessage ? c.lastMessage.content : 'Sem mensagens ainda'} · {comprador ? 'você comprou' : 'você vende'}
                    </p>
                  </div>
                  <div className="flex shrink-0 flex-col items-end gap-1">
                    <span className="text-11 text-muted">{haQuanto(c.updatedAt)}</span>
                    {c.unreadCount > 0 && <span className="rounded-full bg-brand px-2 text-11 font-semibold text-on-brand">{c.unreadCount}</span>}
                  </div>
                </Link>
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}

/** Uma conversa (EDTS-411). Contatos ficam bloqueados até a reserva; o servidor também barra dados de contato. */
export function ConversaPage() {
  const { id = '' } = useParams()
  const { data: usuario } = useSessao()
  const conversa = useConversa(id)
  const mensagens = useMensagens(id)
  const enviar = useEnviarMensagem(id)
  const fimRef = useRef<HTMLDivElement>(null)
  const [texto, setTexto] = useState('')

  const quantidade = mensagens.data?.data.length ?? 0
  useEffect(() => {
    fimRef.current?.scrollIntoView?.({ block: 'end' })
  }, [quantidade])

  if (conversa.isPending) return <Carregando texto="Abrindo conversa…" />
  if (conversa.isError) {
    return (
      <CaixaInfo tom="danger" role="alert">
        <span className="text-fg">{mensagemDeErro(conversa.error, 'Conversa não encontrada.')}</span>
      </CaixaInfo>
    )
  }

  const c = conversa.data
  const lista = [...(mensagens.data?.data ?? [])].reverse()

  function submeter(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const conteudo = texto.trim()
    if (!conteudo) return
    enviar.mutate(conteudo, {
      onSuccess: () => setTexto(''),
      onError: (er) => avisar(mensagemDeErro(er), 'erro'),
    })
  }

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-4">
      <MetaPagina titulo={`Conversa: ${c.offer.title}`} privada />
      <header className="flex flex-col gap-1 border-b border-line pb-4">
        <Link to="/chat" className="text-13 text-muted hover:text-fg">
          ← Conversas
        </Link>
        <h1 className="font-title text-20 font-bold">{c.offer.title}</h1>
        <p className="text-13 text-muted">{preco(c.offer.priceCents)}</p>
      </header>

      {!c.contactsReleased && (
        <CaixaInfo icon={<Lock className="size-4" />}>
          Telefone, e-mail e endereço ficam ocultos até a reserva entre as partes. Combine a entrega pelo chat.
        </CaixaInfo>
      )}

      <div className="flex min-h-64 flex-col gap-2 rounded-md border border-line bg-surface p-4" role="log" aria-live="polite" aria-label="Mensagens">
        {mensagens.isPending ? (
          <Carregando texto="Carregando mensagens…" />
        ) : lista.length === 0 ? (
          <p className="m-auto text-14 text-muted">Diga oi e combine os detalhes.</p>
        ) : (
          lista.map((m) => {
            const minha = m.senderId === usuario?.id
            return (
              <div key={m.id} className={cn('flex flex-col', minha ? 'items-end' : 'items-start')}>
                <p className={cn('max-w-[80%] rounded-md px-3 py-2 text-14', minha ? 'bg-brand text-on-brand' : 'bg-field text-fg')}>{m.content}</p>
                <span className="mt-0.5 text-11 text-muted">{haQuanto(m.createdAt)}</span>
              </div>
            )
          })
        )}
        <div ref={fimRef} />
      </div>

      {c.readOnly ? (
        <p className="text-13 text-muted">Esta conversa está somente leitura.</p>
      ) : (
        <form onSubmit={submeter} className="flex gap-2">
          <label htmlFor="mensagem" className="sr-only">
            Escreva uma mensagem
          </label>
          <input
            id="mensagem"
            value={texto}
            maxLength={2000}
            onChange={(e) => setTexto(e.target.value)}
            placeholder="Escreva uma mensagem"
            className="control-height min-w-0 flex-1 rounded-md border border-control bg-field px-4 text-14 focus-visible:border-brand focus-visible:outline-offset-0"
          />
          <Button type="submit" loading={enviar.isPending} disabled={!texto.trim()} icon={<Send aria-hidden="true" className="size-4" />}>
            <span className="sr-only">Enviar</span>
          </Button>
        </form>
      )}
      <p className="text-11 text-muted">Não compartilhe telefone, e-mail ou endereço no chat. O Steely bloqueia esses dados.</p>
    </div>
  )
}

import { useEffect, useLayoutEffect, useRef, useState, type FormEvent } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router'
import { Lock, Send } from 'lucide-react'
import { useAbrirConversa, useConversa, useConversas, useEnviarMensagem, useMensagens } from '@/api/negocios'
import { useSessao } from '@/api/auth'
import { mensagemDeErro } from '@/api/erros'
import { preco } from '@/lib/anuncios'
import { haQuanto } from '@/lib/formatar'
import { cn } from '@/lib/cn'
import { MetaPagina } from '@/components/MetaPagina'
import { Button } from '@/components/ui/Button'
import { CaixaInfo } from '@/components/ui/Exibicao'
import { Avatar } from '@/components/ui/Marca'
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

  const lista = conversas.data?.pages.flatMap((p) => p.data) ?? []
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
          Você ainda não tem conversas. Abra uma pelo anúncio que te interessar.{' '}
          <Link to="/buscar" className="font-semibold text-brand hover:underline">
            Buscar peças
          </Link>
        </p>
      ) : (
        <ul className="flex flex-col divide-y divide-line rounded-md border border-line bg-surface">
          {lista.map((c) => {
            const comprador = c.buyerId === usuario?.id
            return (
              <li key={c.id}>
                <Link to={`/chat/${c.id}`} className="flex items-center gap-3 p-4 hover:bg-field">
                  <Avatar url={c.other.avatarUrl} nome={c.other.displayName} />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-14 font-semibold">{c.other.displayName}</p>
                    <p className="truncate text-13 text-muted">
                      {comprador ? 'Compra' : 'Venda'} · {c.offer.title}
                    </p>
                    <p className="truncate text-13 text-muted">{c.lastMessage ? c.lastMessage.content : 'Sem mensagens ainda'}</p>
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
      {conversas.hasNextPage && (
        <Button variant="secondary" className="self-center" loading={conversas.isFetchingNextPage} onClick={() => conversas.fetchNextPage()}>
          Carregar mais
        </Button>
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
  const logRef = useRef<HTMLDivElement>(null)
  const alturaAntes = useRef<number | null>(null)
  const [texto, setTexto] = useState('')
  const [erroEnvio, setErroEnvio] = useState<string | null>(null)

  // Mensagem nova rola para o fim; ao carregar as antigas, a leitura continua onde estava.
  const ultima = mensagens.data?.pages[0]?.data[0]?.id
  const paginas = mensagens.data?.pages.length ?? 0
  const pronto = conversa.isSuccess
  useLayoutEffect(() => {
    const log = logRef.current
    if (log) log.scrollTop = log.scrollHeight
  }, [ultima, pronto])
  useLayoutEffect(() => {
    const log = logRef.current
    if (log && alturaAntes.current !== null) log.scrollTop = log.scrollHeight - alturaAntes.current
    alturaAntes.current = null
  }, [paginas])

  if (conversa.isPending) return <Carregando texto="Abrindo conversa…" />
  if (conversa.isError) {
    return (
      <div className="mx-auto flex max-w-xl flex-col items-start gap-4 py-10">
        <CaixaInfo tom="danger" role="alert">
          <span className="text-fg">{mensagemDeErro(conversa.error, 'Conversa não encontrada.')}</span>
        </CaixaInfo>
        <Button asChild variant="secondary">
          <Link to="/chat">Voltar às conversas</Link>
        </Button>
      </div>
    )
  }

  const c = conversa.data
  const lista = (mensagens.data?.pages.flatMap((p) => p.data) ?? []).reverse()

  function submeter(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const conteudo = texto.trim()
    if (!conteudo) return
    setErroEnvio(null)
    enviar.mutate(conteudo, {
      onSuccess: () => setTexto(''),
      onError: (er) => setErroEnvio(mensagemDeErro(er)),
    })
  }

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-4">
      <MetaPagina titulo={`Conversa: ${c.offer.title}`} privada />
      <header className="flex flex-col gap-1 border-b border-line pb-4">
        <Link to="/chat" className="touch-target flex items-center self-start text-13 text-muted hover:text-fg">
          ← Conversas
        </Link>
        <h1 className="font-title text-20 font-bold">{c.offer.title}</h1>
        <p className="text-13 text-muted">{preco(c.offer.priceCents)}</p>
        <p className="mt-2 flex items-center gap-2 text-14 font-medium">
          <Avatar url={c.other.avatarUrl} nome={c.other.displayName} />
          {c.other.displayName}
        </p>
      </header>

      {!c.contactsReleased && (
        <CaixaInfo icon={<Lock className="size-4" />}>
          Telefone, e-mail e endereço ficam ocultos até a reserva entre as partes. Combine a entrega pelo chat.
        </CaixaInfo>
      )}

      {/* Área rolável precisa receber o teclado (axe: scrollable-region-focusable). No celular a altura
          acompanha a tela para a caixa de mensagem ficar visível acima da barra inferior. */}
      {/* oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex */}
      <div ref={logRef} tabIndex={0} className="flex h-[max(12rem,calc(100dvh-37rem))] flex-col gap-2 overflow-y-auto rounded-md border border-line bg-surface p-4 md:h-120" role="log" aria-live="polite" aria-label="Mensagens">
        {mensagens.hasNextPage && (
          <Button size="sm" variant="secondary" className="self-center" loading={mensagens.isFetchingNextPage} onClick={() => {
              alturaAntes.current = (logRef.current?.scrollHeight ?? 0) - (logRef.current?.scrollTop ?? 0)
              void mensagens.fetchNextPage()
            }}>
            Ver mensagens anteriores
          </Button>
        )}
        {mensagens.isPending ? (
          <Carregando texto="Carregando mensagens…" />
        ) : mensagens.isError ? (
          <p role="alert" className="m-auto text-14 text-danger">
            {mensagemDeErro(mensagens.error, 'Não foi possível carregar as mensagens.')}
          </p>
        ) : lista.length === 0 ? (
          <p className="m-auto text-14 text-muted">Diga oi e combine os detalhes.</p>
        ) : (
          lista.map((m) => {
            const minha = m.senderId === usuario?.id
            return (
              <div key={m.id} className={cn('flex flex-col', minha ? 'items-end' : 'items-start')}>
                <p className={cn('max-w-[80%] rounded-md px-3 py-2 text-14 wrap-anywhere', minha ? 'bg-brand text-on-brand' : 'bg-field text-fg')}>{m.content}</p>
                <span className="mt-0.5 text-11 text-muted">{haQuanto(m.createdAt)}</span>
              </div>
            )
          })
        )}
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
            onChange={(e) => {
              setTexto(e.target.value)
              if (erroEnvio) setErroEnvio(null)
            }}
            aria-invalid={erroEnvio ? true : undefined}
            aria-describedby={erroEnvio ? 'mensagem-erro' : undefined}
            placeholder="Escreva uma mensagem"
            className="control-height min-w-0 flex-1 rounded-md border border-control bg-field px-4 text-14 focus-visible:border-brand focus-visible:outline-offset-0"
          />
          <Button type="submit" loading={enviar.isPending} disabled={!texto.trim()} icon={<Send aria-hidden="true" className="size-4" />}>
            <span className="sr-only">Enviar</span>
          </Button>
        </form>
      )}
      {erroEnvio && (
        <p id="mensagem-erro" role="alert" className="text-13 text-danger">
          {erroEnvio}
        </p>
      )}
      <p className="text-11 text-muted">Não compartilhe telefone, e-mail ou endereço no chat. O Steely bloqueia esses dados.</p>
    </div>
  )
}

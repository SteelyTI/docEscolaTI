import { useState, type FormEvent } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router'
import { Check, Handshake, X } from 'lucide-react'
import {
  useAceitarProposta, useConversas, useContraproposta, useEnviarProposta, usePropostas, useRecusarProposta,
} from '@/api/negocios'
import { useSessao } from '@/api/auth'
import { mensagemDeErro } from '@/api/erros'
import type { Proposta, StatusProposta } from '@/api/contratos'
import { centavosDe, preco } from '@/lib/anuncios'
import { dataHora } from '@/lib/formatar'
import { avisar } from '@/stores/avisos'
import { MetaPagina } from '@/components/MetaPagina'
import { Button } from '@/components/ui/Button'
import { CampoArea, CampoTexto } from '@/components/ui/Campo'
import { CaixaInfo, Cartao, Etiqueta } from '@/components/ui/Exibicao'
import { Modal } from '@/components/ui/Modal'
import { CaixaSelecao } from '@/components/ui/Selecao'
import { Carregando } from '@/components/ui/Spinner'

const ROTULO: Record<StatusProposta, string> = {
  PENDENTE: 'Aguardando resposta',
  ACEITA: 'Aceita',
  RECUSADA: 'Recusada',
  CANCELADA: 'Cancelada',
  EXPIRADA: 'Expirada',
}
const tom = (s: StatusProposta) => (s === 'ACEITA' ? 'brand' : s === 'PENDENTE' ? 'muted' : 'danger')

/** Enviar proposta a partir do anúncio (tela 023): valor, entrega, troca opcional e mensagem. */
export function EnviarPropostaDialog({ anuncioId, precoAnuncio, aberto, aoMudar }: {
  anuncioId: string
  precoAnuncio: number
  aberto: boolean
  aoMudar: (v: boolean) => void
}) {
  const enviar = useEnviarProposta(anuncioId)
  const navigate = useNavigate()
  const [entrega, setEntrega] = useState<'PONTO_SEGURO' | 'LOCAL_COMBINADO'>('PONTO_SEGURO')
  const [comTroca, setComTroca] = useState(false)

  function submeter(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const d = new FormData(e.currentTarget)
    const valor = centavosDe(String(d.get('valor') ?? ''))
    if (!valor || valor <= 0) return avisar('Informe um valor válido.', 'erro')
    const troca = comTroca
      ? { description: String(d.get('troca') ?? '').trim(), estimatedValueCents: centavosDe(String(d.get('valorTroca') ?? '')) ?? 0 }
      : undefined
    if (troca && (troca.description.length < 3 || troca.estimatedValueCents <= 0)) return avisar('Descreva a peça de troca e o valor dela.', 'erro')
    enviar.mutate(
      { amountCents: valor, deliveryMode: entrega, tradeItem: troca, message: String(d.get('mensagem') ?? '').trim() || undefined },
      {
        onSuccess: () => {
          avisar('Proposta enviada. O vendedor tem 24 h para responder.')
          aoMudar(false)
          navigate('/propostas?aba=enviadas')
        },
        onError: (er) => avisar(mensagemDeErro(er), 'erro'),
      },
    )
  }

  return (
    <Modal aberto={aberto} aoMudar={aoMudar} titulo="Fazer proposta" descricao={`Preço do anúncio: ${preco(precoAnuncio)}. O valor da proposta é o total, incluindo a peça de troca.`}>
      <form onSubmit={submeter} className="flex flex-col gap-4">
        <CampoTexto label="Valor da proposta (R$)" name="valor" required inputMode="decimal" defaultValue={(precoAnuncio / 100).toFixed(2).replace('.', ',')} />
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-2 text-13 text-muted">Entrega</legend>
          <div className="grid grid-cols-2 gap-2">
            {(['PONTO_SEGURO', 'LOCAL_COMBINADO'] as const).map((m) => (
              <label key={m} className="flex min-h-12 cursor-pointer items-center gap-2 rounded-md border border-line bg-field px-3 text-13 has-checked:border-brand has-checked:bg-brand-subtle">
                <input type="radio" name="entrega" checked={entrega === m} onChange={() => setEntrega(m)} className="size-4 accent-brand" />
                {m === 'PONTO_SEGURO' ? 'Ponto seguro' : 'Local combinado'}
              </label>
            ))}
          </div>
        </fieldset>
        <CaixaSelecao checked={comTroca} onCheckedChange={setComTroca}>
          Quero dar uma peça na troca
        </CaixaSelecao>
        {comTroca && (
          <div className="grid gap-3 md:grid-cols-[1fr_9rem]">
            <CampoTexto label="Peça de troca" name="troca" placeholder="Ex.: GTX 960 2 GB" />
            <CampoTexto label="Valor (R$)" name="valorTroca" inputMode="decimal" />
          </div>
        )}
        <CampoArea label="Mensagem (opcional)" name="mensagem" maxLength={500} rows={3} hint="Sem telefone ou e-mail: contatos só são liberados depois da reserva." />
        <Button type="submit" full loading={enviar.isPending}>
          Enviar proposta
        </Button>
      </form>
    </Modal>
  )
}

function AcoesProposta({ p, papel }: { p: Proposta; papel: 'recebidas' | 'enviadas' }) {
  const aceitar = useAceitarProposta()
  const recusar = useRecusarProposta()
  const contra = useContraproposta(p.id)
  const navigate = useNavigate()
  const [contrapondo, setContrapondo] = useState(false)
  const minhaVez = p.status === 'PENDENTE' && (papel === 'recebidas' ? p.awaiting === 'VENDEDOR' : p.awaiting === 'COMPRADOR')

  if (p.status === 'ACEITA' && papel === 'enviadas') {
    return (
      <Button size="sm" onClick={() => navigate(`/checkout/${p.offerId}?proposta=${p.id}`)} icon={<Handshake aria-hidden="true" className="size-4" />}>
        Finalizar compra
      </Button>
    )
  }
  if (!minhaVez) {
    if (p.status !== 'PENDENTE' || papel !== 'enviadas') return null
    return (
      <Button size="sm" variant="danger" className="self-start" loading={recusar.isPending} icon={<X aria-hidden="true" className="size-4" />} onClick={() => recusar.mutate(p.id, { onSuccess: () => avisar('Proposta cancelada.'), onError: (e) => avisar(mensagemDeErro(e), 'erro') })}>
        Cancelar proposta
      </Button>
    )
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap gap-2">
        <Button size="sm" loading={aceitar.isPending} icon={<Check aria-hidden="true" className="size-4" />} onClick={() => aceitar.mutate(p.id, { onSuccess: () => avisar('Proposta aceita.'), onError: (e) => avisar(mensagemDeErro(e), 'erro') })}>
          Aceitar
        </Button>
        <Button size="sm" variant="secondary" onClick={() => setContrapondo((v) => !v)}>
          Contrapropor
        </Button>
        <Button size="sm" variant="danger" loading={recusar.isPending} icon={<X aria-hidden="true" className="size-4" />} onClick={() => recusar.mutate(p.id, { onSuccess: () => avisar(papel === 'recebidas' ? 'Proposta recusada.' : 'Proposta cancelada.'), onError: (e) => avisar(mensagemDeErro(e), 'erro') })}>
          {papel === 'recebidas' ? 'Recusar' : 'Cancelar'}
        </Button>
      </div>
      {contrapondo && (
        <form
          className="flex flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault()
            const d = new FormData(e.currentTarget)
            const valor = centavosDe(String(d.get('valor') ?? ''))
            if (!valor) return avisar('Informe um valor válido.', 'erro')
            contra.mutate({ amountCents: valor, message: String(d.get('mensagem') ?? '').trim() || undefined }, {
              onSuccess: () => {
                avisar('Contraproposta enviada.')
                setContrapondo(false)
              },
              onError: (er) => avisar(mensagemDeErro(er), 'erro'),
            })
          }}
        >
          <CampoTexto label="Novo valor (R$)" name="valor" required inputMode="decimal" defaultValue={(p.amountCents / 100).toFixed(2).replace('.', ',')} />
          <CampoTexto label="Mensagem (opcional)" name="mensagem" maxLength={500} />
          <Button type="submit" size="sm" loading={contra.isPending}>
            Enviar contraproposta
          </Button>
        </form>
      )}
    </div>
  )
}

/** Propostas recebidas e enviadas (telas 024 e 023). */
export default function PropostasPage() {
  // ?aba=enviadas: quem acabou de enviar uma proposta cai direto na lista em que ela aparece.
  const [params] = useSearchParams()
  const [papel, setPapel] = useState<'recebidas' | 'enviadas'>(params.get('aba') === 'enviadas' ? 'enviadas' : 'recebidas')
  const propostas = usePropostas(papel)
  const { data: usuario } = useSessao()
  const lista = propostas.data?.pages.flatMap((p) => p.data) ?? []
  // O vendedor só responde por conversas que o comprador abriu (a API não deixa abrir outra).
  const conversas = useConversas()
  const conversaCom = (p: Proposta) => conversas.data?.pages.flatMap((pg) => pg.data).find((c) => c.offer.id === p.offerId && c.buyerId === p.buyerId)

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-6">
      <MetaPagina titulo="Propostas" privada />
      <header className="flex flex-col gap-1">
        <h1 className="font-title text-24 font-bold">Propostas</h1>
        <p className="text-14 text-muted">Negocie o valor antes de comprar.</p>
      </header>
      <div role="group" aria-label="Ver propostas" className="flex gap-2">
        {(['recebidas', 'enviadas'] as const).map((p) => (
          <button
            key={p}
            type="button"
            aria-pressed={papel === p}
            onClick={() => setPapel(p)}
            className="touch-target rounded-full border border-control bg-field px-4 text-13 font-semibold text-muted aria-pressed:border-brand aria-pressed:bg-brand aria-pressed:text-on-brand"
          >
            {p === 'recebidas' ? 'Recebidas' : 'Enviadas'}
          </button>
        ))}
      </div>

      {propostas.isPending ? (
        <Carregando texto="Carregando propostas…" />
      ) : propostas.isError ? (
        <CaixaInfo tom="danger" role="alert">
          <span className="text-fg">{mensagemDeErro(propostas.error, 'Não foi possível carregar as propostas.')}</span>
        </CaixaInfo>
      ) : lista.length === 0 ? (
        <p className="rounded-md border border-dashed border-line p-8 text-center text-14 text-muted">
          {papel === 'recebidas' ? 'Nenhuma proposta recebida ainda.' : 'Você ainda não fez propostas.'}
        </p>
      ) : (
        <ul className="flex flex-col gap-3">
          {lista.map((p) => (
            <li key={p.id}>
              <Cartao className="flex flex-col gap-3 p-4">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <p className="font-title text-18 font-bold">{preco(p.amountCents)}</p>
                    {p.tradeValueCents > 0 && (
                      <p className="text-13 text-muted">
                        {preco(p.cashAmountCents)} em dinheiro + troca: {p.tradeDescription}
                      </p>
                    )}
                  </div>
                  <Etiqueta tom={tom(p.status)}>{ROTULO[p.status]}</Etiqueta>
                </div>
                {p.message && <p className="text-13 text-muted">“{p.message}”</p>}
                <p className="text-11 font-medium text-muted">
                  {p.status === 'PENDENTE'
                    ? `Responde ${p.awaiting === 'VENDEDOR' ? 'o vendedor' : 'o comprador'} · até ${dataHora(p.expiresAt)}`
                    : `Atualizada em ${dataHora(p.updatedAt)}`}
                  {p.counterRounds > 0 ? ` · ${p.counterRounds} contraproposta(s)` : ''}
                </p>
                <Link to={`/anuncios/${p.offerId}`} className="touch-target flex items-center self-start text-13 font-semibold text-brand hover:underline">
                  Ver anúncio
                </Link>
                <AcoesProposta p={p} papel={papel} />
                {usuario?.id === p.buyerId ? (
                  <Link to={`/chat?oferta=${p.offerId}`} className="touch-target flex items-center self-start text-13 font-semibold text-brand hover:underline">
                    Conversar com o vendedor
                  </Link>
                ) : (
                  conversaCom(p) && (
                    <Link to={`/chat/${conversaCom(p)?.id}`} className="touch-target flex items-center self-start text-13 font-semibold text-brand hover:underline">
                      Conversar com o comprador
                    </Link>
                  )
                )}
              </Cartao>
            </li>
          ))}
        </ul>
      )}
      {propostas.hasNextPage && (
        <Button variant="secondary" className="self-center" loading={propostas.isFetchingNextPage} onClick={() => propostas.fetchNextPage()}>
          Carregar mais
        </Button>
      )}
    </div>
  )
}

import { useState, type FormEvent } from 'react'
import { Link, useNavigate, useParams } from 'react-router'
import { Lock, ShieldCheck, Star, TriangleAlert, Users } from 'lucide-react'
import { useAvaliacao, useAvaliar, useCancelarPedido, usePedido } from '@/api/negocios'
import { useSessao } from '@/api/auth'
import { ApiError } from '@/api/http'
import { mensagemDeErro } from '@/api/erros'
import type { Pedido } from '@/api/contratos'
import { preco } from '@/lib/anuncios'
import { cn } from '@/lib/cn'
import { avisar } from '@/stores/avisos'
import { MetaPagina } from '@/components/MetaPagina'
import { Button } from '@/components/ui/Button'
import { CampoArea, DicaCampo } from '@/components/ui/Campo'
import { CaixaInfo } from '@/components/ui/Exibicao'
import { CabecalhoTela, Legenda, Opcao, Rodape } from '@/components/ui/Fluxo'
import { Carregando } from '@/components/ui/Spinner'
import { CartaoPedido, ErroCaixa } from '@/features/garantia/comum'

/**
 * Cancelar pedido (036) e avaliar transação (037). O backend ainda não tem essas duas rotas:
 * em um servidor real, elas respondem 404 e a tela avisa que o recurso não está disponível.
 */
function mensagemSemRota(erro: unknown, recurso: string) {
  if (erro instanceof ApiError && (erro.status === 405 || (erro.status === 404 && erro.code === 'NOT_FOUND' && erro.problema.detail === 'Not Found'))) {
    return `O servidor ainda não oferece ${recurso}. Tente de novo mais tarde.`
  }
  return mensagemDeErro(erro)
}

const MOTIVOS_CANCELAMENTO = ['Desisti da compra', 'Não consigo ir ao encontro', 'O vendedor não responde', 'Encontrei outro anúncio']

function FormularioCancelamento({ pedido }: { pedido: Pedido }) {
  const navigate = useNavigate()
  const cancelar = useCancelarPedido(pedido.id)
  const [motivo, setMotivo] = useState('')
  const [mensagem, setMensagem] = useState('')
  const [erroMotivo, setErroMotivo] = useState(false)

  function enviar(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (!motivo) return setErroMotivo(true)
    cancelar.mutate(
      { reason: motivo, message: mensagem.trim() || undefined },
      {
        onSuccess: () => {
          avisar('Pedido cancelado. O valor em custódia volta para você.')
          navigate(`/pedidos/${pedido.id}`, { replace: true })
        },
        onError: (er) => avisar(mensagemSemRota(er, 'o cancelamento de pedidos'), 'erro'),
      },
    )
  }

  return (
    <form onSubmit={enviar} noValidate className="flex flex-col gap-5">
      <fieldset className="flex flex-col gap-2" aria-describedby={erroMotivo ? 'erro-motivo' : undefined}>
        <Legenda obrigatorio>Motivo do cancelamento</Legenda>
        {MOTIVOS_CANCELAMENTO.map((m) => (
          <Opcao
            key={m}
            name="motivo"
            value={m}
            checked={motivo === m}
            onChange={() => {
              setMotivo(m)
              setErroMotivo(false)
            }}
          >
            {m}
          </Opcao>
        ))}
        {erroMotivo && (
          <p id="erro-motivo" role="alert" className="text-13 text-danger">
            Escolha o motivo do cancelamento.
          </p>
        )}
      </fieldset>
      <CampoArea label="Mensagem ao vendedor (opcional)" rows={3} maxLength={300} value={mensagem} onChange={(e) => setMensagem(e.target.value)} />
      <DicaCampo icon={<TriangleAlert className="size-3.5" />}>Cancelamentos repetidos reduzem a sua reputação na plataforma.</DicaCampo>
      <Rodape>
        <Button asChild variant="secondary">
          <Link to={`/pedidos/${pedido.id}`}>Manter pedido</Link>
        </Button>
        <Button type="submit" variant="danger" loading={cancelar.isPending}>
          Cancelar pedido
        </Button>
      </Rodape>
    </form>
  )
}

/** Tela 036 · Cancelar pedido: só o comprador, antes da entrega. */
export function CancelarPedidoPage() {
  const { id = '' } = useParams()
  const pedido = usePedido(id)
  const { data: usuario } = useSessao()
  if (pedido.isPending) return <Carregando texto="Carregando pedido…" />
  if (pedido.isError) return <ErroCaixa erro={pedido.error} titulo="Não foi possível abrir o pedido." />
  const p = pedido.data
  const pode = p.status === 'AWAITING_MEETUP' && p.buyerId === usuario?.id
  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-5">
      <MetaPagina titulo="Cancelar pedido" privada />
      <CabecalhoTela titulo="Cancelar pedido" voltar={`/pedidos/${p.id}`} rotuloVoltar="Voltar ao pedido" />
      <CartaoPedido pedido={p} mostrarValor />
      {pode ? (
        <>
          <CaixaInfo icon={<Lock className="size-4" />}>
            Os <strong className="text-fg">{preco(p.paidCents)}</strong> em custódia voltam integralmente para você
            {p.coinsDiscountUsed > 0 ? `, junto com as ${p.coinsDiscountUsed} moedas usadas` : ''}.
          </CaixaInfo>
          <FormularioCancelamento pedido={p} />
        </>
      ) : (
        <CaixaInfo tom="danger" role="status">
          <span className="text-fg">
            {p.status === 'CANCELLED'
              ? 'Este pedido já foi cancelado.'
              : p.buyerId !== usuario?.id
                ? 'Só quem comprou pode cancelar o pedido.'
                : 'Depois da entrega o pedido não pode ser cancelado. Use a garantia, se houver problema.'}
          </span>
        </CaixaInfo>
      )}
    </div>
  )
}

const NOTAS = ['', 'Muito ruim', 'Ruim', 'Regular', 'Muito boa', 'Excelente']
const PONTOS_FORTES = ['Item como anunciado', 'Resposta rápida', 'Pontual no encontro', 'Embalagem cuidadosa']

function FormularioAvaliacao({ pedido }: { pedido: Pedido }) {
  const navigate = useNavigate()
  const avaliar = useAvaliar(pedido.id)
  const [nota, setNota] = useState(0)
  const [pontos, setPontos] = useState<string[]>([])
  const [comentario, setComentario] = useState('')
  const [erro, setErro] = useState(false)

  function enviar(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (!nota) return setErro(true)
    avaliar.mutate(
      { rating: nota, tags: pontos, comment: comentario.trim() },
      {
        onSuccess: () => {
          avisar('Avaliação enviada. Obrigado!')
          navigate(`/pedidos/${pedido.id}`, { replace: true })
        },
        onError: (er) => avisar(mensagemSemRota(er, 'o envio de avaliações'), 'erro'),
      },
    )
  }

  return (
    <form onSubmit={enviar} noValidate className="flex flex-col gap-5">
      <fieldset className="flex flex-col items-center gap-2" aria-describedby={erro ? 'erro-nota' : undefined}>
        <legend className="mx-auto mb-2 text-center font-title text-20 font-bold">Como foi a negociação?</legend>
        <div className="flex justify-center gap-1">
          {[1, 2, 3, 4, 5].map((n) => (
            <label key={n} className="touch-target flex cursor-pointer items-center justify-center rounded-sm has-focus-visible:outline-2 has-focus-visible:outline-brand">
              <input
                type="radio"
                name="nota"
                value={n}
                checked={nota === n}
                onChange={() => {
                  setNota(n)
                  setErro(false)
                }}
                className="sr-only"
              />
              <Star aria-hidden="true" className={cn('size-10', n <= nota ? 'fill-current text-brand' : 'text-icon')} />
              <span className="sr-only">
                {n} de 5: {NOTAS[n]}
              </span>
            </label>
          ))}
        </div>
        <p aria-live="polite" className="min-h-5 text-14 font-semibold text-brand">
          {NOTAS[nota]}
        </p>
        {erro && (
          <p id="erro-nota" role="alert" className="text-13 text-danger">
            Escolha uma nota de 1 a 5.
          </p>
        )}
      </fieldset>
      <fieldset>
        <Legenda>O que foi bom?</Legenda>
        <div className="flex flex-wrap gap-2">
          {PONTOS_FORTES.map((p) => (
            <button
              key={p}
              type="button"
              aria-pressed={pontos.includes(p)}
              onClick={() => setPontos((atual) => (atual.includes(p) ? atual.filter((x) => x !== p) : [...atual, p]))}
              className="touch-target rounded-full border border-control bg-field px-4 text-13 font-semibold text-muted aria-pressed:border-brand aria-pressed:bg-brand aria-pressed:text-on-brand"
            >
              {p}
            </button>
          ))}
        </div>
      </fieldset>
      <CampoArea
        label="Comentário"
        rows={4}
        maxLength={500}
        value={comentario}
        onChange={(e) => setComentario(e.target.value)}
        hint="Não escreva telefone, e-mail ou endereço."
        hintIcon={<ShieldCheck className="size-3.5" />}
      />
      <CaixaInfo icon={<Users className="size-4" />}>Sua avaliação ajuda outras pessoas a escolher com segurança.</CaixaInfo>
      <Rodape>
        <Button asChild variant="secondary">
          <Link to={`/pedidos/${pedido.id}`}>Agora não</Link>
        </Button>
        <Button type="submit" loading={avaliar.isPending}>
          Enviar avaliação
        </Button>
      </Rodape>
    </form>
  )
}

/** Telas 037 e 055 · Avaliar a transação (STY012): uma vez por pessoa, depois da entrega. */
export function AvaliarPage() {
  const { id = '' } = useParams()
  const pedido = usePedido(id)
  const avaliacao = useAvaliacao(id)
  if (pedido.isPending || avaliacao.isPending) return <Carregando texto="Carregando pedido…" />
  if (pedido.isError) return <ErroCaixa erro={pedido.error} titulo="Não foi possível abrir o pedido." />
  const p = pedido.data
  const entregue = Boolean(p.deliveredAt) && p.status !== 'CANCELLED'
  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-5">
      <MetaPagina titulo="Avaliar transação" privada />
      <CabecalhoTela titulo="Avaliar transação" voltar={`/pedidos/${p.id}`} rotuloVoltar="Voltar ao pedido" />
      <CartaoPedido pedido={p} />
      {avaliacao.isError ? (
        <CaixaInfo tom="danger" role="alert">
          <span className="text-fg">{mensagemSemRota(avaliacao.error, 'avaliações')}</span>
        </CaixaInfo>
      ) : avaliacao.data ? (
        <CaixaInfo role="status">
          <span className="break-words text-fg">
            Você já avaliou este pedido: <strong>{avaliacao.data.rating} de 5</strong>. {avaliacao.data.comment}
          </span>
        </CaixaInfo>
      ) : entregue ? (
        <FormularioAvaliacao pedido={p} />
      ) : (
        <CaixaInfo tom="danger" role="status">
          <span className="text-fg">A avaliação abre depois que a entrega for confirmada.</span>
        </CaixaInfo>
      )}
    </div>
  )
}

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
import { podeCancelar } from '@/lib/pedidos'

/**
 * Cancelar pedido (036) e avaliar transação (037). A avaliação ainda não tem rota no backend:
 * em um servidor real, ela responde 404 e a tela avisa que o recurso não está disponível.
 */
function mensagemSemRota(erro: unknown, recurso: string) {
  if (erro instanceof ApiError && (erro.status === 405 || (erro.status === 404 && erro.code === 'NOT_FOUND' && erro.problema.detail === 'Not Found'))) {
    return `O servidor ainda não oferece ${recurso}. Tente de novo mais tarde.`
  }
  return mensagemDeErro(erro)
}

const MOTIVOS_CANCELAMENTO = ['Desisti da compra', 'Não consigo ir ao encontro', 'O vendedor não responde', 'Encontrei outro anúncio']

/** Tamanho máximo do motivo na API (CancelOrderIn). O detalhe vai junto, no mesmo campo. */
const LIMITE_MOTIVO = 300
const LIMITE_DETALHE = LIMITE_MOTIVO - Math.max(...MOTIVOS_CANCELAMENTO.map((m) => m.length)) - 2

function FormularioCancelamento({ pedido, compra }: { pedido: Pedido; compra: boolean }) {
  const navigate = useNavigate()
  const cancelar = useCancelarPedido(pedido.id)
  const [motivo, setMotivo] = useState('')
  const [mensagem, setMensagem] = useState('')
  const [erroMotivo, setErroMotivo] = useState(false)

  function enviar(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (compra && !motivo) return setErroMotivo(true)
    const reason = [motivo, mensagem.trim()].filter(Boolean).join(': ')
    cancelar.mutate(
      reason ? { reason } : {},
      {
        onSuccess: () => {
          avisar(compra ? 'Pedido cancelado. O valor em custódia volta para o seu saldo no Steely.' : 'Pedido cancelado. O valor em custódia volta para quem comprou.')
          navigate(`/pedidos/${pedido.id}`, { replace: true })
        },
        onError: (er) => avisar(mensagemDeErro(er), 'erro'),
      },
    )
  }

  return (
    <form onSubmit={enviar} noValidate className="flex flex-col gap-5">
      {compra && <fieldset className="flex flex-col gap-2" aria-describedby={erroMotivo ? 'erro-motivo' : undefined}>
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
      </fieldset>}
      <CampoArea label={compra ? 'Mensagem ao vendedor (opcional)' : 'Motivo (opcional)'} rows={3} maxLength={compra ? LIMITE_DETALHE : LIMITE_MOTIVO} value={mensagem} onChange={(e) => setMensagem(e.target.value)} />
      <DicaCampo icon={<TriangleAlert className="size-3.5" />}>O motivo aparece na linha do tempo do pedido, para as duas pessoas. Não coloque telefone, e-mail ou endereço.</DicaCampo>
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

/** Tela 036 · Cancelar pedido: quem comprou ou vendeu, antes da entrega. */
export function CancelarPedidoPage() {
  const { id = '' } = useParams()
  const pedido = usePedido(id)
  const { data: usuario } = useSessao()
  if (pedido.isPending) return <Carregando texto="Carregando pedido…" />
  if (pedido.isError) return <ErroCaixa erro={pedido.error} titulo="Não foi possível abrir o pedido." />
  const p = pedido.data
  const compra = p.buyerId === usuario?.id
  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-5">
      <MetaPagina titulo="Cancelar pedido" privada />
      <CabecalhoTela titulo="Cancelar pedido" voltar={`/pedidos/${p.id}`} rotuloVoltar="Voltar ao pedido" />
      <CartaoPedido pedido={p} mostrarValor />
      {podeCancelar(p) ? (
        <>
          <CaixaInfo icon={<Lock className="size-4" />}>
            Os <strong className="text-fg">{preco(p.paidCents)}</strong> em custódia voltam {compra ? 'para o seu saldo no Steely' : 'para o saldo de quem comprou'}
            {p.coinsDiscountUsed > 0 ? `, junto com as ${p.coinsDiscountUsed} moedas usadas` : ''}. O anúncio volta a ficar disponível.
          </CaixaInfo>
          <FormularioCancelamento pedido={p} compra={compra} />
        </>
      ) : (
        <CaixaInfo tom="danger" role="status">
          <span className="text-fg">
            {p.status === 'CANCELLED'
              ? 'Este pedido já foi cancelado.'
              : `Depois da entrega o pedido não pode ser cancelado.${compra ? ' Use a garantia, se houver problema.' : ''}`}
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
  const entregue = Boolean(p.deliveredAt)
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

import { useState, type FormEvent } from 'react'
import { Link, useNavigate, useParams } from 'react-router'
import { QRCodeSVG } from 'qrcode.react'
import { Check, Clock, Copy, Handshake, MapPin, MessageCircle, QrCode, ShieldAlert, ShieldCheck, Truck } from 'lucide-react'
import {
  useAgendarEncontro, useCancelarEncontro, useConfirmarEncontro, useConfirmarEntrega, useGerarQr, useLocaisSeguros, usePedido, usePedidos,
} from '@/api/negocios'
import { useSessao } from '@/api/auth'
import { useDisputas } from '@/api/garantia'
import { mensagemDeErro } from '@/api/erros'
import { podeCancelar } from '@/lib/pedidos'
import type { Encontro as EncontroTipo, Pedido, StatusPedido } from '@/api/contratos'
import { preco } from '@/lib/anuncios'
import { dataCurta, dataHora } from '@/lib/formatar'
import { disponivel } from '@/lib/recursos'
import { useAgora } from '@/lib/useAgora'
import { avisar } from '@/stores/avisos'
import { MetaPagina } from '@/components/MetaPagina'
import { Button } from '@/components/ui/Button'
import { CampoTexto, RotuloCampo, classeEntrada } from '@/components/ui/Campo'
import { CaixaInfo, Cartao, Etiqueta } from '@/components/ui/Exibicao'
import { CaixaSelecao } from '@/components/ui/Selecao'
import { Carregando } from '@/components/ui/Spinner'
import { fimDaGarantia } from '@/features/garantia/AbrirCasoPages'
import { DenunciarDialog, disputaResolvida } from '@/features/garantia/comum'

const ROTULO_STATUS: Record<StatusPedido, string> = {
  CREATED: 'Criado',
  AWAITING_MEETUP: 'Aguardando encontro',
  IN_CUSTODY: 'Entregue · em garantia',
  COMPLETED: 'Concluído',
  REFUNDED: 'Estornado',
  DISPUTED: 'Em disputa',
  CANCELLED: 'Cancelado',
}

const ROTULO_ENCONTRO: Record<EncontroTipo['status'], string> = {
  PENDENTE: 'aguardando confirmação',
  CONFIRMADO: 'confirmado',
  CONCLUIDO: 'concluído',
  CANCELADO: 'cancelado',
  EXPIRADO: 'expirado',
}

function tomStatus(s: StatusPedido) {
  return s === 'COMPLETED' ? 'brand' : s === 'REFUNDED' || s === 'DISPUTED' ? 'danger' : 'muted'
}

/** Lista de pedidos de compra e venda (EDTS-411). */
export function PedidosPage() {
  const pedidos = usePedidos()
  const { data: usuario } = useSessao()
  const [aba, setAba] = useState<'todos' | 'compras' | 'vendas'>('todos')
  const todos = pedidos.data?.data ?? []
  const compras = todos.filter((p) => p.buyerId === usuario?.id)
  const vendas = todos.filter((p) => p.sellerId === usuario?.id)
  const lista = aba === 'compras' ? compras : aba === 'vendas' ? vendas : todos
  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-6">
      <MetaPagina titulo="Meus pedidos" privada />
      <header className="flex flex-col gap-1">
        <h1 className="font-title text-24 font-bold">Meus pedidos</h1>
        <p className="text-14 text-muted">Compras e vendas com o valor guardado até a entrega.</p>
      </header>
      <div role="tablist" aria-label="Filtrar pedidos" className="flex flex-wrap gap-2">
        {(
          [
            { id: 'todos', rotulo: `Todos (${todos.length})` },
            { id: 'compras', rotulo: `Compras (${compras.length})` },
            { id: 'vendas', rotulo: `Vendas (${vendas.length})` },
          ] as const
        ).map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={aba === t.id}
            onClick={() => setAba(t.id)}
            className={`min-h-10 rounded-full border px-4 text-13 font-semibold transition ${
              aba === t.id
                ? 'border-brand bg-brand-soft text-brand'
                : 'border-line bg-surface text-muted hover:text-fg'
            }`}
          >
            {t.rotulo}
          </button>
        ))}
      </div>
      {pedidos.isPending ? (
        <Carregando texto="Carregando pedidos…" />
      ) : pedidos.isError ? (
        <CaixaInfo tom="danger" role="alert">
          <span className="text-fg">{mensagemDeErro(pedidos.error, 'Não foi possível carregar os pedidos.')}</span>
        </CaixaInfo>
      ) : lista.length === 0 ? (
        <p className="rounded-md border border-dashed border-line p-8 text-center text-14 text-muted">
          Nenhum pedido ainda.{' '}
          <Link to="/buscar" className="font-semibold text-brand hover:underline">
            Procurar peças
          </Link>
        </p>
      ) : (
        <ul className="flex flex-col gap-3">
          {lista.map((p) => {
            const compra = p.buyerId === usuario?.id
            return (
              <li key={p.id}>
                <Link to={`/pedidos/${p.id}`} className="flex flex-col gap-2 rounded-md border border-line bg-surface p-4 hover:border-control">
                  <div className="flex items-center justify-between gap-3">
                    <span className="text-11 font-medium text-muted">
                      {p.number} · {compra ? 'Compra' : 'Venda'}
                    </span>
                    <Etiqueta tom={tomStatus(p.status)}>{ROTULO_STATUS[p.status]}</Etiqueta>
                  </div>
                  <p className="font-semibold">{p.offerTitle}</p>
                  <p className="font-title text-16 font-bold text-brand">{preco(compra ? p.paidCents : p.amountCents)}</p>
                </Link>
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}

function FormAgendar({ pedido, aoConcluir }: { pedido: Pedido; aoConcluir: () => void }) {
  const agendar = useAgendarEncontro(pedido.id)
  const locais = useLocaisSeguros()
  const [modo, setModo] = useState<'seguro' | 'outro'>('seguro')
  const [aceite, setAceite] = useState(false)
  const [erroAceite, setErroAceite] = useState('')

  function enviar(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const d = new FormData(e.currentTarget)
    const quando = String(d.get('quando') ?? '')
    if (!quando) return avisar('Escolha data e hora.', 'erro')
    if (modo === 'outro' && !aceite) return setErroAceite('Confirme que aceita o risco para marcar fora de um ponto seguro.')
    const base = { scheduledAt: new Date(quando).toISOString(), notes: String(d.get('obs') ?? '').trim() || undefined }
    const corpo =
      modo === 'seguro'
        ? { ...base, safePointId: String(d.get('local') ?? '') }
        : { ...base, customPlace: { name: String(d.get('nome') ?? ''), address: String(d.get('endereco') ?? '') }, acceptUnsafePlace: true }
    agendar.mutate(corpo, {
      onSuccess: () => {
        avisar('Encontro marcado. A outra pessoa tem 24 h para confirmar.')
        aoConcluir()
      },
      onError: (err) => avisar(mensagemDeErro(err), 'erro'),
    })
  }

  return (
    <form onSubmit={enviar} className="flex flex-col gap-4">
      <CampoTexto label="Data e hora" name="quando" type="datetime-local" required />
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-2 text-13 text-muted">Onde encontrar</legend>
        <div className="grid grid-cols-2 gap-2">
          {(['seguro', 'outro'] as const).map((m) => (
            <label key={m} className="flex min-h-12 cursor-pointer items-center gap-2 rounded-md border border-line bg-field px-3 text-13 has-checked:border-brand has-checked:bg-brand-subtle">
              <input type="radio" name="modo" checked={modo === m} onChange={() => setModo(m)} className="size-4 accent-brand" />
              {m === 'seguro' ? 'Ponto seguro' : 'Outro lugar'}
            </label>
          ))}
        </div>
      </fieldset>
      {modo === 'seguro' ? (
        <div className="flex flex-col gap-2">
          <RotuloCampo htmlFor="local" label="Ponto seguro" required />
          <select id="local" name="local" required className={classeEntrada}>
            <option value="">Escolha</option>
            {locais.data?.data.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name} — {l.address}
              </option>
            ))}
          </select>
        </div>
      ) : (
        <>
          <CampoTexto label="Nome do local" name="nome" required minLength={3} />
          <CampoTexto label="Endereço" name="endereco" required minLength={5} hint="Só use lugares públicos e movimentados." />
          <CaixaSelecao checked={aceite} onCheckedChange={setAceite} error={aceite ? undefined : erroAceite}>
            Entendo que este lugar não é um ponto seguro e aceito o risco.
          </CaixaSelecao>
        </>
      )}
      <CampoTexto label="Observações (opcional)" name="obs" maxLength={300} />
      <Button type="submit" loading={agendar.isPending} icon={<Clock aria-hidden="true" className="size-4" />}>
        Marcar encontro
      </Button>
    </form>
  )
}

function Encontro({ pedido }: { pedido: Pedido }) {
  const { data: usuario } = useSessao()
  const e = pedido.meetup as EncontroTipo
  const confirmar = useConfirmarEncontro(pedido.id)
  const cancelar = useCancelarEncontro(pedido.id)
  const [aceitarInseguro, setAceitarInseguro] = useState(false)
  const foraDoPontoSeguro = !e.safePointId
  const ehComprador = usuario?.id === pedido.buyerId
  const ativo = e.status === 'PENDENTE' || e.status === 'CONFIRMADO'

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-start gap-3">
        <MapPin aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-icon" />
        <div>
          <p className="font-semibold">{e.placeName}</p>
          <p className="text-13 text-muted">{e.placeAddress}</p>
          <p className="text-13 text-muted">
            {dataHora(e.scheduledAt)} · status: {ROTULO_ENCONTRO[e.status]}
          </p>
        </div>
      </div>
      {e.status === 'PENDENTE' && foraDoPontoSeguro && (
        <CaixaSelecao checked={aceitarInseguro} onCheckedChange={setAceitarInseguro}>
          Este lugar não é um ponto seguro. Aceito o risco para confirmar.
        </CaixaSelecao>
      )}
      {e.status === 'PENDENTE' && (
        <div className="flex flex-wrap gap-2">
          <Button size="sm" disabled={foraDoPontoSeguro && !aceitarInseguro} loading={confirmar.isPending} icon={<Check aria-hidden="true" className="size-4" />} onClick={() => confirmar.mutate({ encontroId: e.id, aceitarLocalInseguro: aceitarInseguro }, { onError: (er) => avisar(mensagemDeErro(er), 'erro') })}>
            Confirmar encontro
          </Button>
          <Button size="sm" variant="secondary" loading={cancelar.isPending} onClick={() => cancelar.mutate(e.id, { onError: (er) => avisar(mensagemDeErro(er), 'erro') })}>
            Cancelar
          </Button>
        </div>
      )}
      {e.status === 'CONFIRMADO' && ehComprador && <QrComprador pedido={pedido} />}
      {e.status === 'CONFIRMADO' && !ehComprador && <ConfirmarEntrega pedido={pedido} />}
      {!ativo && <p className="text-13 text-muted">Este encontro não está mais ativo.</p>}
    </div>
  )
}

/** QR de entrega do comprador: payload JWS e código de 6 dígitos (alternativa quando a câmera falha). */
function QrComprador({ pedido }: { pedido: Pedido }) {
  const gerar = useGerarQr(pedido.id)
  const qr = gerar.data
  return (
    <div className="flex flex-col gap-3 rounded-md border border-brand-line bg-brand-subtle p-4">
      <p className="flex items-center gap-2 text-13 font-semibold">
        <QrCode aria-hidden="true" className="size-4 text-brand" /> Mostre o QR ao vendedor na entrega
      </p>
      {!qr ? (
        <Button size="sm" loading={gerar.isPending} onClick={() => gerar.mutate(undefined, { onError: (e) => avisar(mensagemDeErro(e), 'erro') })}>
          Gerar QR de entrega
        </Button>
      ) : (
        <>
          <div className="w-fit rounded-md bg-white p-3">
            <QRCodeSVG value={qr.payload} size={192} includeMargin />
          </div>
          <p className="text-13 text-muted">Código manual (se a câmera falhar):</p>
          <p className="font-title text-24 font-bold tracking-widest" aria-label={`Código de entrega ${qr.manualCode.split('').join(' ')}`}>
            {qr.manualCode}
          </p>
          <details className="text-13 text-muted">
            <summary className="cursor-pointer font-medium text-fg">Conteúdo do QR</summary>
            <code className="mt-2 block break-all rounded bg-app p-2">{qr.payload}</code>
          </details>
          <Button size="sm" variant="secondary" icon={<Copy aria-hidden="true" className="size-4" />} onClick={() => navigator.clipboard?.writeText(qr.manualCode).then(() => avisar('Código copiado.'))}>
            Copiar código
          </Button>
          <p className="text-11 text-muted">Válido até {dataHora(qr.validUntil)}. Gere de novo se expirar.</p>
        </>
      )}
    </div>
  )
}

/** Confirmação de entrega do vendedor: código de 6 dígitos ou conteúdo do QR (STY028). */
function ConfirmarEntrega({ pedido }: { pedido: Pedido }) {
  const entregar = useConfirmarEntrega(pedido.id)
  const [modo, setModo] = useState<'codigo' | 'qr'>('codigo')

  function enviar(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const valor = String(new FormData(e.currentTarget).get('valor') ?? '').trim()
    if (!valor) return avisar('Informe o código ou o QR.', 'erro')
    entregar.mutate(modo === 'codigo' ? { manualCode: valor } : { qrPayload: valor }, {
      onSuccess: () => avisar('Entrega confirmada. O valor fica em garantia por 7 dias.'),
      onError: (er) => avisar(mensagemDeErro(er), 'erro'),
    })
  }

  return (
    <form onSubmit={enviar} className="flex flex-col gap-3 rounded-md border border-line bg-field p-4">
      <p className="flex items-center gap-2 text-13 font-semibold">
        <Truck aria-hidden="true" className="size-4 text-brand" /> Confirmar entrega
      </p>
      <div className="grid grid-cols-2 gap-2">
        {(['codigo', 'qr'] as const).map((m) => (
          <label key={m} className="flex min-h-11 cursor-pointer items-center gap-2 rounded-md border border-line bg-app px-3 text-13 has-checked:border-brand">
            <input type="radio" name="modo" checked={modo === m} onChange={() => setModo(m)} className="size-4 accent-brand" />
            {m === 'codigo' ? 'Código de 6 dígitos' : 'Conteúdo do QR'}
          </label>
        ))}
      </div>
      <CampoTexto label={modo === 'codigo' ? 'Código do comprador' : 'Conteúdo do QR'} name="valor" inputMode={modo === 'codigo' ? 'numeric' : 'text'} maxLength={modo === 'codigo' ? 6 : 2048} />
      <Button type="submit" loading={entregar.isPending}>
        Confirmar entrega
      </Button>
    </form>
  )
}

/** Pedido (EDTS-411): linha do tempo, custódia, encontro e entrega. */
export function PedidoPage() {
  const { id = '' } = useParams()
  const navigate = useNavigate()
  const { data: usuario } = useSessao()
  const pedido = usePedido(id)
  const [agendando, setAgendando] = useState(false)
  const [denunciando, setDenunciando] = useState(false)
  const disputas = useDisputas()
  const agora = useAgora()

  if (pedido.isPending) return <Carregando texto="Carregando pedido…" />
  if (pedido.isError) {
    return (
      <div className="mx-auto flex max-w-xl flex-col items-start gap-4 py-10">
        <MetaPagina titulo="Pedido" privada />
        <CaixaInfo tom="danger" role="alert">
          <span className="text-fg">{mensagemDeErro(pedido.error, 'Pedido não encontrado.')}</span>
        </CaixaInfo>
        <Button variant="secondary" onClick={() => navigate('/pedidos')}>
          Voltar aos pedidos
        </Button>
      </div>
    )
  }

  const p = pedido.data
  const compra = p.buyerId === usuario?.id
  const custodia = p.escrow
  const doPedido = disputas.data?.filter((d) => d.orderId === p.id) ?? []
  const disputa = doPedido.find((d) => !disputaResolvida(d.status)) ?? doPedido.at(-1)
  const emDisputa = Boolean(disputa && !disputaResolvida(disputa.status))
  const aguardando = p.status === 'AWAITING_MEETUP'
  const podeMarcar = aguardando && (!p.meetup || p.meetup.status === 'CANCELADO' || p.meetup.status === 'EXPIRADO')
  const naGarantia = p.status === 'IN_CUSTODY' && p.deliveredAt && fimDaGarantia(p.deliveredAt).getTime() > agora

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-6">
      <MetaPagina titulo={`Pedido ${p.number}`} privada />
      <header className="flex flex-col gap-2">
        <p className="text-11 font-medium text-muted">
          {p.number} · {compra ? 'Você comprou' : 'Você vendeu'}
        </p>
        <h1 className="font-title text-24 font-bold">{p.offerTitle}</h1>
        <Etiqueta tom={tomStatus(p.status)}>{ROTULO_STATUS[p.status]}</Etiqueta>
      </header>

      <div className="grid gap-4 md:grid-cols-2">
        <Cartao className="flex flex-col gap-2 p-4">
          <h2 className="font-title text-16 font-medium">Valores</h2>
          <p className="text-13 text-muted">Total: {preco(p.amountCents)}</p>
          {p.discountCents > 0 && <p className="text-13 text-muted">Desconto em moedas: {preco(p.discountCents)}</p>}
          <p className="text-13 text-muted">Pago no gateway: {preco(p.paidCents)}</p>
          {compra && p.cashbackCoins > 0 && p.status !== 'CANCELLED' && p.status !== 'REFUNDED' && <p className="text-13 text-brand">Cashback previsto: {p.cashbackCoins} moedas</p>}
        </Cartao>
        <Cartao className="flex flex-col gap-2 p-4">
          <h2 className="flex items-center gap-2 font-title text-16 font-medium">
            <ShieldCheck aria-hidden="true" className="size-4 text-brand" /> Custódia
          </h2>
          <p className="text-13 text-muted">
            {custodia.status === 'RETIDO' ? 'Retido pelo Steely' : custodia.status === 'LIBERADO' ? 'Liberado ao vendedor' : 'Estornado ao comprador'}
          </p>
          {custodia.custodyReleasesAt && <p className="text-13 text-muted">Libera em {dataCurta(custodia.custodyReleasesAt)} (fim da garantia).</p>}
          <p className="text-11 text-muted">Pagamento simulado ({custodia.gatewayProvider.replace('_SANDBOX', '').toLowerCase()}, ambiente de teste)</p>
        </Cartao>
      </div>

      {(p.meetup || podeMarcar) && <section aria-labelledby="titulo-encontro" className="flex flex-col gap-3">
        <h2 id="titulo-encontro" className="flex items-center gap-2 font-title text-18 font-bold">
          <Handshake aria-hidden="true" className="size-5 text-brand" /> Encontro
        </h2>
        {p.meetup && (
          <Cartao className="p-4">
            <Encontro pedido={p} />
          </Cartao>
        )}
        {podeMarcar ? (
          <Cartao className="flex flex-col gap-3 p-4">
            {agendando ? (
              <FormAgendar pedido={p} aoConcluir={() => setAgendando(false)} />
            ) : (
              <>
                <p className="text-14 text-muted">{p.meetup ? 'Marque um novo encontro para a entrega.' : 'Marque o encontro para a entrega.'} Use sempre um lugar público.</p>
                <Button onClick={() => setAgendando(true)}>Marcar encontro</Button>
              </>
            )}
          </Cartao>
        ) : null}
      </section>}

      {disputa && (
        <CaixaInfo tom={emDisputa ? 'danger' : 'brand'} icon={<ShieldAlert className="size-4" />} role="status">
          <span className="text-fg">{emDisputa ? 'Há uma disputa em aberto: a liberação do valor está pausada.' : 'Este pedido teve uma disputa, já encerrada.'}</span>{' '}
          <Link to={`/disputas/${disputa.id}`} className="font-semibold text-brand underline underline-offset-2">
            Acompanhar
          </Link>
        </CaixaInfo>
      )}

      {naGarantia && !emDisputa && !disputas.isPending && (
        <CaixaInfo icon={<Truck className="size-4" />}>
          A entrega foi confirmada. A garantia de 7 dias vai até {dataCurta(fimDaGarantia(p.deliveredAt!).toISOString())}.
          {compra && (
            <span className="mt-3 flex flex-wrap gap-2">
              <Button asChild size="sm">
                <Link to={`/pedidos/${p.id}/garantia`}>Pedir garantia</Link>
              </Button>
              <Button asChild size="sm" variant="secondary">
                <Link to={`/pedidos/${p.id}/disputa`}>Abrir disputa</Link>
              </Button>
            </span>
          )}
        </CaixaInfo>
      )}

      <section aria-labelledby="titulo-linha" className="flex flex-col gap-3">
        <h2 id="titulo-linha" className="font-title text-18 font-bold">
          Linha do tempo
        </h2>
        <ol className="flex flex-col gap-3 border-l border-line pl-4">
          {p.timeline.map((ev, i) => (
            <li key={`${ev.code}-${i}`} className="relative">
              <span aria-hidden="true" className="absolute -left-[1.4rem] top-1.5 size-2.5 rounded-full bg-brand" />
              <p className="text-14 font-medium">{ev.label}</p>
              <p className="text-11 text-muted">{dataHora(ev.at)}</p>
            </li>
          ))}
        </ol>
      </section>

      <div className="flex flex-col-reverse gap-3 md:flex-row md:flex-wrap md:justify-end">
        <Button variant="ghost" className="text-danger" onClick={() => setDenunciando(true)}>
          Denunciar
        </Button>
        {podeCancelar(p) && disponivel('cancelarPedido') && (
          <Button asChild variant="danger">
            <Link to={`/pedidos/${p.id}/cancelar`}>Cancelar pedido</Link>
          </Button>
        )}
        {p.deliveredAt && disponivel('avaliarPedido') && (
          <Button asChild variant="secondary">
            <Link to={`/pedidos/${p.id}/avaliar`}>Avaliar transação</Link>
          </Button>
        )}
        <Button asChild variant="secondary">
          <Link to={compra ? `/chat?oferta=${p.offerId}` : '/chat'}>
            <MessageCircle aria-hidden="true" className="size-4" />
            Conversar
          </Link>
        </Button>
      </div>
      <DenunciarDialog usuarioId={compra ? p.sellerId : p.buyerId} pedidoId={p.id} aberto={denunciando} aoMudar={setDenunciando} />
    </div>
  )
}

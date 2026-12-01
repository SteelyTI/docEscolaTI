import { useState, type FormEvent, type ReactNode } from 'react'
import { Link, useNavigate, useParams } from 'react-router'
import { CalendarDays, Camera, Check, MessageCircle, Plus, ScanLine, ShieldCheck } from 'lucide-react'
import { usePedido } from '@/api/negocios'
import { useAbrirGarantia, useAbrirReclamacao, useDisputas } from '@/api/garantia'
import { useSessao } from '@/api/auth'
import { mensagemDeErro } from '@/api/erros'
import type { Pedido } from '@/api/contratos'
import { cn } from '@/lib/cn'
import { dataCurta } from '@/lib/formatar'
import { useAgora } from '@/lib/useAgora'
import { avisar } from '@/stores/avisos'
import { MetaPagina } from '@/components/MetaPagina'
import { Button } from '@/components/ui/Button'
import { CampoArea, CampoTexto, DicaCampo, RotuloCampo, classeEntrada } from '@/components/ui/Campo'
import { CaixaInfo } from '@/components/ui/Exibicao'
import { CabecalhoTela, Legenda, Opcao, Rodape } from '@/components/ui/Fluxo'
import { Carregando } from '@/components/ui/Spinner'
import { CartaoPedido, ErroCaixa, disputaResolvida } from './comum'

const DIA = 86_400_000
export const DIAS_GARANTIA = 7

/** Fim da janela de garantia (PRM-29): 7 dias contados da entrega confirmada. */
export const fimDaGarantia = (entregueEm: string) => new Date(Date.parse(entregueEm) + DIAS_GARANTIA * DIA)

const MOTIVOS_GARANTIA = ['Não liga ou trava', 'Número de série diferente do anúncio', 'Defeito não informado no anúncio']
const TIPOS_RECLAMACAO = ['Produto diferente do anunciado', 'Produto com defeito', 'Item incompleto', 'Outro problema']
const SOLUCOES = ['Estorno total', 'Troca do item']

const linkValido = (v: string) => /^https?:\/\/\S+\.\S+/i.test(v)

type Erros = Partial<Record<'descricao' | 'video' | 'serie', string>>

function Evidencia({ rotulo, icone, pronta }: { rotulo: string; icone: ReactNode; pronta: boolean }) {
  return (
    <li className={cn('flex flex-col items-center gap-2 rounded-md border bg-brand-subtle px-2 py-3', pronta ? 'border-brand-line' : 'border-dashed border-brand')}>
      <span aria-hidden="true" className="text-brand">
        {icone}
      </span>
      <span className="text-center text-11 font-semibold">{rotulo}</span>
      <span aria-hidden="true" className="text-brand">
        {pronta ? <Check className="size-4" /> : <Plus className="size-4" />}
      </span>
      <span className="sr-only">{pronta ? 'preenchida' : 'falta preencher'}</span>
    </li>
  )
}

/** Garantia (032) e reclamação (034) pedem o mesmo conjunto: descrição e as três evidências. */
function FormularioCaso({ pedido, tipo }: { pedido: Pedido; tipo: 'garantia' | 'disputa' }) {
  const navigate = useNavigate()
  const garantia = useAbrirGarantia()
  const reclamacao = useAbrirReclamacao()
  const abrir = tipo === 'garantia' ? garantia : reclamacao
  const [motivo, setMotivo] = useState(tipo === 'garantia' ? MOTIVOS_GARANTIA[0]! : TIPOS_RECLAMACAO[0]!)
  const [solucao, setSolucao] = useState(SOLUCOES[0]!)
  const [descricao, setDescricao] = useState('')
  const [video, setVideo] = useState('')
  const [serie, setSerie] = useState('')
  const [erros, setErros] = useState<Erros>({})

  function enviar(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const novos: Erros = {}
    if (descricao.trim().length < 10) novos.descricao = 'Descreva o problema com pelo menos 10 caracteres.'
    if (!linkValido(video.trim())) novos.video = 'Informe o link do vídeo, começando com https://.'
    if (!serie.trim()) novos.serie = 'Informe o número de série da peça.'
    setErros(novos)
    if (Object.keys(novos).length) return

    const cabecalho = tipo === 'garantia' ? motivo : `${motivo} · Solução pretendida: ${solucao}`
    abrir.mutate(
      {
        orderId: pedido.id,
        // O backend tem só um campo de texto: o motivo escolhido vai junto da descrição.
        descricao: `${cabecalho}. ${descricao.trim()}`.slice(0, 2000),
        evidencias: { relato: descricao.trim(), videoUrl: video.trim(), serialNumberInformed: serie.trim(), photoUrls: [] },
      },
      {
        onSuccess: ({ disputa, erroLaudo }) => {
          if (erroLaudo) avisar(`Pedido aberto, mas as evidências não foram anexadas. Envie de novo nesta tela. ${mensagemDeErro(erroLaudo)}`, 'erro')
          else avisar(tipo === 'garantia' ? 'Pedido de garantia aberto. As evidências foram enviadas para análise.' : 'Disputa aberta. O valor fica retido até a decisão.')
          navigate(`/disputas/${disputa.id}`, { replace: true })
        },
        onError: (er) => avisar(mensagemDeErro(er), 'erro'),
      },
    )
  }

  return (
    <form onSubmit={enviar} noValidate className="flex flex-col gap-5">
      {tipo === 'garantia' ? (
        <fieldset className="flex flex-col gap-2">
          <Legenda obrigatorio>Motivo</Legenda>
          {MOTIVOS_GARANTIA.map((m) => (
            <Opcao key={m} name="motivo" value={m} checked={motivo === m} onChange={() => setMotivo(m)}>
              {m}
            </Opcao>
          ))}
        </fieldset>
      ) : (
        <>
          <div className="flex flex-col gap-2">
            <RotuloCampo htmlFor="tipo-reclamacao" label="Tipo de reclamação" required />
            <select id="tipo-reclamacao" value={motivo} onChange={(e) => setMotivo(e.target.value)} className={classeEntrada}>
              {TIPOS_RECLAMACAO.map((t) => (
                <option key={t} value={t} className="bg-surface">
                  {t}
                </option>
              ))}
            </select>
          </div>
          <fieldset>
            <Legenda obrigatorio>Solução pretendida</Legenda>
            <div className="grid gap-2 md:grid-cols-2">
              {SOLUCOES.map((s) => (
                <Opcao key={s} name="solucao" value={s} checked={solucao === s} onChange={() => setSolucao(s)}>
                  {s}
                </Opcao>
              ))}
            </div>
          </fieldset>
        </>
      )}

      <CampoArea
        label={tipo === 'garantia' ? 'Descreva o problema' : 'Descreva o ocorrido'}
        required
        rows={4}
        maxLength={1800}
        value={descricao}
        onChange={(e) => setDescricao(e.target.value)}
        error={erros.descricao}
        hint="Não informe telefone, e-mail ou endereço."
        hintIcon={<ShieldCheck className="size-3.5" />}
      />

      <div className="flex flex-col gap-3">
        <p className="text-13 text-muted">
          Evidências obrigatórias
          <span aria-hidden="true" className="text-danger">
            {' '}*
          </span>
        </p>
        <ul aria-label="Situação das evidências" className="grid grid-cols-3 gap-2">
          <Evidencia rotulo="Relato" icone={<MessageCircle className="size-5" />} pronta={descricao.trim().length >= 10} />
          <Evidencia rotulo="Vídeo" icone={<Camera className="size-5" />} pronta={linkValido(video.trim())} />
          <Evidencia rotulo="Nº de série" icone={<ScanLine className="size-5" />} pronta={Boolean(serie.trim())} />
        </ul>
        <CampoTexto label="Link do vídeo mostrando o problema" required type="url" inputMode="url" maxLength={500} placeholder="https://" value={video} onChange={(e) => setVideo(e.target.value)} error={erros.video} />
        <CampoTexto label="Número de série da peça" required autoComplete="off" maxLength={120} value={serie} onChange={(e) => setSerie(e.target.value)} error={erros.serie} />
      </div>

      <DicaCampo icon={<ShieldCheck className="size-3.5" />}>O valor continua retido. O estorno só sai com a aprovação de dois moderadores.</DicaCampo>

      <Rodape>
        <Button asChild variant="secondary">
          <Link to={`/pedidos/${pedido.id}`}>Voltar</Link>
        </Button>
        <Button type="submit" loading={abrir.isPending}>
          {tipo === 'garantia' ? 'Enviar solicitação' : 'Abrir disputa'}
        </Button>
      </Rodape>
    </form>
  )
}

function AbrirCaso({ tipo }: { tipo: 'garantia' | 'disputa' }) {
  const { id = '' } = useParams()
  const pedido = usePedido(id)
  const disputas = useDisputas()
  const { data: usuario } = useSessao()
  const agora = useAgora()
  const titulo = tipo === 'garantia' ? 'Solicitar garantia' : 'Abrir disputa'

  if (pedido.isPending || disputas.isPending) return <Carregando texto="Carregando pedido…" />
  if (pedido.isError) return <ErroCaixa erro={pedido.error} titulo="Não foi possível abrir o pedido." />
  const p = pedido.data
  const aberta = disputas.data?.find((d) => d.orderId === p.id && !disputaResolvida(d.status))
  const fim = p.deliveredAt ? fimDaGarantia(p.deliveredAt) : null
  const restantes = fim ? Math.ceil((fim.getTime() - agora) / DIA) : 0

  const bloqueio = aberta ? (
    <>
      Já existe uma disputa aberta para este pedido.{' '}
      <Link to={`/disputas/${aberta.id}`} className="font-semibold text-brand underline underline-offset-2">
        Acompanhar
      </Link>
    </>
  ) : p.buyerId !== usuario?.id ? (
    'Só quem comprou pode pedir garantia ou abrir disputa.'
  ) : p.status !== 'IN_CUSTODY' || !fim ? (
    'A garantia só pode ser pedida depois da entrega, dentro dos 7 dias.'
  ) : restantes <= 0 ? (
    'A garantia de 7 dias já terminou.'
  ) : null

  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-5">
      <MetaPagina titulo={titulo} privada />
      <CabecalhoTela titulo={titulo} voltar={`/pedidos/${p.id}`} rotuloVoltar="Voltar ao pedido" />
      <CartaoPedido pedido={p} />
      {bloqueio ? (
        <CaixaInfo tom="danger" role="status">
          <span className="text-fg">{bloqueio}</span>
        </CaixaInfo>
      ) : (
        <>
          <CaixaInfo icon={<CalendarDays className="size-4" />}>
            {tipo === 'garantia' ? (
              <>
                <strong className="text-fg">Garantia de 7 dias.</strong> {restantes === 1 ? 'Resta' : 'Restam'}{' '}
                <strong className="text-fg">{restantes === 1 ? '1 dia' : `${restantes} dias`}</strong> (até {dataCurta(fim!.toISOString())}). O valor segue retido até a decisão.
              </>
            ) : (
              <>
                A reclamação vira uma <strong className="text-fg">disputa</strong>, analisada por um moderador. O prazo termina em {dataCurta(fim!.toISOString())}.
              </>
            )}
          </CaixaInfo>
          <FormularioCaso pedido={p} tipo={tipo} />
        </>
      )}
    </div>
  )
}

/** Tela 032 · Solicitar garantia (STY031, ADR-03 e ADR-06). */
export default function GarantiaPage() {
  return <AbrirCaso tipo="garantia" />
}

/** Tela 034 · Abrir disputa (STY033, ADR-06). */
export function AbrirDisputaPage() {
  return <AbrirCaso tipo="disputa" />
}

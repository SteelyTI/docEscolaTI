import { useEffect, useState, type FormEvent } from 'react'
import { Link, useParams } from 'react-router'
import { Gavel, Timer, Trophy } from 'lucide-react'
import { useSessao } from '@/api/auth'
import { useCriarLeilao, useDarLance, useLeilao, useLeiloes, type Leilao } from '@/api/leiloes'
import { ehCodigo, mensagemDeErro } from '@/api/erros'
import { centavosDe, preco } from '@/lib/anuncios'
import { cronometro } from '@/lib/formatar'
import { avisar } from '@/stores/avisos'
import { MetaPagina } from '@/components/MetaPagina'
import { Button } from '@/components/ui/Button'
import { CampoTexto, RotuloCampo } from '@/components/ui/Campo'
import { CaixaInfo, Cartao, Etiqueta } from '@/components/ui/Exibicao'
import { Modal } from '@/components/ui/Modal'
import { Carregando } from '@/components/ui/Spinner'

/** Janela de anti-sniping do backend: lance nos últimos 3 min empurra o fim (ADR-15). */
const ANTI_SNIPING = '3 min'

/** Segundos restantes usando o relógio do servidor: o cronômetro não depende da hora do celular. */
function useRestante(leilao: Leilao | undefined) {
  const [relogio, setRelogio] = useState<{ agora: number; deslocamento: number } | null>(null)
  const serverNow = leilao?.server_now
  useEffect(() => {
    if (!serverNow) return
    const ajustar = () => setRelogio({ agora: Date.now(), deslocamento: Date.parse(serverNow) - Date.now() })
    ajustar()
    const id = setInterval(ajustar, 1000)
    return () => clearInterval(id)
  }, [serverNow])
  if (!leilao || !relogio) return 0
  return Math.max(0, Math.floor((Date.parse(leilao.termina_em) - (relogio.agora + relogio.deslocamento)) / 1000))
}

function ItemLeilao({ l }: { l: Leilao }) {
  const restante = useRestante(l)
  return (
    <Cartao className="flex h-full flex-col gap-3 p-5">
      <Estado leilao={l} restante={restante} />
      <h2 className="font-display text-18 font-semibold">{l.titulo}</h2>
      <p className="text-13 text-muted">
        Valor atual <span className="font-semibold text-fg">{preco(l.valor_vigente_centavos || l.lance_inicial_centavos)}</span>
      </p>
      <Link to={`/leiloes/${l.id}`} className="mt-auto inline-flex min-h-11 items-center self-start text-14 font-semibold text-brand underline-offset-4 hover:underline">
        Ver leilão
      </Link>
    </Cartao>
  )
}

function Estado({ leilao, restante }: { leilao: Leilao; restante: number }) {
  if (leilao.status === 'ENCERRADO' || restante === 0) return <Etiqueta>Encerrado</Etiqueta>
  return <Etiqueta tom="brand" icon={<Timer aria-hidden="true" size={14} />}>Aberto · termina em {cronometro(restante)}</Etiqueta>
}

/** Lista de leilões ativos (tela de leilões em tempo real, EDTS-417). */
export function LeiloesPage() {
  const { data, isPending, isError, error } = useLeiloes()
  const [criando, setCriando] = useState(false)

  return (
    <div className="mx-auto flex w-full max-w-4xl flex-col gap-6">
      <MetaPagina titulo="Leilões" descricao="Leilões exclusivos de hardware com lances em tempo real." />
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-24 font-bold">Leilões</h1>
          <p className="mt-1 text-14 text-muted">Lances em tempo real. Cada lance reserva 5 moedas.</p>
        </div>
        <Button variant="secondary" icon={<Gavel size={18} aria-hidden="true" />} onClick={() => setCriando(true)}>
          Criar leilão
        </Button>
      </header>

      {isPending && <Carregando texto="Carregando leilões…" />}
      {isError && (
        <CaixaInfo tom="danger" role="alert">
          <span className="text-fg">Não foi possível carregar os leilões. {mensagemDeErro(error)}</span>
        </CaixaInfo>
      )}
      {data && data.length === 0 && <p className="text-14 text-muted">Nenhum leilão no momento.</p>}

      <ul className="grid gap-4 sm:grid-cols-2">
        {data?.map((l) => (
          <li key={l.id}>
            <ItemLeilao l={l} />
          </li>
        ))}
      </ul>

      <DialogoCriarLeilao aberto={criando} aoMudar={setCriando} />
    </div>
  )
}

const DURACOES = [
  { valor: '3600', rotulo: '1 hora' },
  { valor: '21600', rotulo: '6 horas' },
  { valor: '86400', rotulo: '24 horas' },
]

function DialogoCriarLeilao({ aberto, aoMudar }: { aberto: boolean; aoMudar: (v: boolean) => void }) {
  const criar = useCriarLeilao()
  const [oferta, setOferta] = useState('')
  const [titulo, setTitulo] = useState('')
  const [inicial, setInicial] = useState('')
  const [incremento, setIncremento] = useState('5,00')
  const [duracao, setDuracao] = useState('3600')

  function enviar(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const inicialC = centavosDe(inicial)
    const incrementoC = centavosDe(incremento)
    if (!oferta.trim() || titulo.trim().length < 3 || !inicialC || !incrementoC) {
      return avisar('Confira o anúncio, o título e os valores.', 'erro')
    }
    criar.mutate(
      {
        oferta_id: oferta.trim(),
        titulo: titulo.trim(),
        categoria: 'gpu',
        lance_inicial_centavos: inicialC,
        incremento_minimo_centavos: incrementoC,
        duracao_segundos: Number(duracao),
      },
      {
        onSuccess: () => {
          avisar('Leilão criado.')
          aoMudar(false)
        },
        onError: (erro) => avisar(mensagemDeErro(erro), 'erro'),
      },
    )
  }

  return (
    <Modal aberto={aberto} aoMudar={aoMudar} titulo="Criar leilão" descricao="Só anúncios seus podem virar leilão. O incremento mínimo padrão é R$ 5,00.">
      <form onSubmit={enviar} noValidate className="flex flex-col gap-4">
        <CampoTexto label="ID do anúncio" required value={oferta} onChange={(e) => setOferta(e.target.value)} hint="Ex.: an-rtx3060ti" />
        <CampoTexto label="Título do leilão" required value={titulo} onChange={(e) => setTitulo(e.target.value)} />
        <CampoTexto label="Lance inicial (R$)" required inputMode="decimal" value={inicial} onChange={(e) => setInicial(e.target.value)} />
        <CampoTexto label="Incremento mínimo (R$)" required inputMode="decimal" value={incremento} onChange={(e) => setIncremento(e.target.value)} />
        <div>
          <RotuloCampo htmlFor="duracao" label="Duração" required />
          <select id="duracao" value={duracao} onChange={(e) => setDuracao(e.target.value)} className="control-height mt-2 w-full rounded-md border border-line bg-field px-3 text-15">
            {DURACOES.map((d) => (
              <option key={d.valor} value={d.valor}>{d.rotulo}</option>
            ))}
          </select>
        </div>
        <Button type="submit" loading={criar.isPending} full>Criar leilão</Button>
      </form>
    </Modal>
  )
}

/** Detalhe do leilão com lance e cronômetro (EDTS-417). */
export function LeilaoPage() {
  const { id = '' } = useParams()
  const sessao = useSessao()
  const meuId = sessao.data?.id
  const leilao = useLeilao(id)
  const darLance = useDarLance(id)
  const [valor, setValor] = useState('')

  const restante = useRestante(leilao.data)

  if (leilao.isPending) return <Carregando texto="Carregando leilão…" />
  if (leilao.isError) {
    return (
      <CaixaInfo tom="danger" role="alert">
        <span className="text-fg">Não foi possível abrir o leilão. {mensagemDeErro(leilao.error)}</span>
      </CaixaInfo>
    )
  }
  const l = leilao.data
  const encerrado = l.status === 'ENCERRADO' || restante === 0
  const minimo = l.valor_vigente_centavos === 0 ? l.lance_inicial_centavos : l.valor_vigente_centavos + l.incremento_minimo_centavos
  const lidera = meuId !== undefined && l.vencedor_id === meuId

  function enviar(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const centavos = centavosDe(valor)
    if (!centavos || centavos < minimo) return avisar(`O lance mínimo agora é ${preco(minimo)}.`, 'erro')
    darLance.mutate(
      { valor_centavos: centavos, last_seen_bid_centavos: l.valor_vigente_centavos },
      {
        onSuccess: (r) => {
          setValor('')
          avisar(r.anti_sniping_extended ? 'Lance registrado. O tempo foi estendido em 3 min (anti-sniping).' : 'Lance registrado. Você está na liderança.')
        },
        onError: (erro) => {
          if (ehCodigo(erro, 'BID_OUTDATED')) {
            avisar('O valor mudou enquanto você olhava. Confira o valor atual.', 'erro')
            void leilao.refetch()
            return
          }
          avisar(mensagemDeErro(erro), 'erro')
        },
      },
    )
  }

  return (
    <div className="mx-auto grid w-full max-w-3xl gap-6">
      <MetaPagina titulo={l.titulo} descricao="Leilão exclusivo de hardware." />
      <header className="flex flex-col gap-3">
        <Estado leilao={l} restante={restante} />
        <h1 className="font-display text-24 font-bold">{l.titulo}</h1>
      </header>

      <Cartao className="grid gap-5 p-5">
        <div>
          <p className="text-13 text-muted">{l.valor_vigente_centavos === 0 ? 'Lance inicial' : 'Maior lance'}</p>
          <p className="font-display text-24 font-bold" aria-live="polite" aria-atomic="true">
            {preco(l.valor_vigente_centavos || l.lance_inicial_centavos)}
          </p>
          <p className="mt-1 text-13 text-muted">
            {l.prorrogacoes_anti_sniping > 0 ? `Tempo estendido ${l.prorrogacoes_anti_sniping} vez(es) pelo anti-sniping.` : `Lances nos últimos ${ANTI_SNIPING} estendem o tempo.`}
          </p>
        </div>

        {encerrado ? (
          <CaixaInfo tom="brand" icon={<Trophy aria-hidden="true" size={18} />}>
            <span className="text-fg">
              {lidera ? 'Você venceu este leilão.' : l.vencedor_id ? 'Leilão encerrado com vencedor.' : 'Leilão encerrado sem lances.'}
            </span>
          </CaixaInfo>
        ) : (
          <form onSubmit={enviar} noValidate className="grid gap-4">
            <CampoTexto
              label="Seu lance (R$)"
              required
              inputMode="decimal"
              value={valor}
              onChange={(e) => setValor(e.target.value)}
              hint={`Mínimo ${preco(minimo)}. Cada lance reserva 5 moedas.`}
            />
            <Button type="submit" loading={darLance.isPending} full>Dar lance</Button>
          </form>
        )}
      </Cartao>

      <p className="text-13 text-muted">
        Você só vê o valor atual e o seu lance. O histórico completo de lances não é exibido nesta versão.
      </p>
      <Link to="/leiloes" className="inline-flex min-h-11 items-center self-start text-14 font-semibold text-brand underline-offset-4 hover:underline">
        Voltar para leilões
      </Link>
    </div>
  )
}

export default LeilaoPage

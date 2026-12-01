import { useState } from 'react'
import { Link } from 'react-router'
import { Tabs, ToggleGroup } from 'radix-ui'
import { Cloud, Droplets, Gem, HeartHandshake, Info, Recycle, Share2 } from 'lucide-react'
import { useEsgPessoal, useEsgPlataforma, useEsgRegioes, useMetodologia, type EsgPessoal, type PontoSerie } from '@/api/esg'
import { mensagemDeErro } from '@/api/erros'
import { numeroInteiro, umaCasa } from '@/lib/formatar'
import { avisar } from '@/stores/avisos'
import { MetaPagina } from '@/components/MetaPagina'
import { Button } from '@/components/ui/Button'
import { RotuloCampo, classeEntrada } from '@/components/ui/Campo'
import { CaixaInfo, Cartao, Etiqueta } from '@/components/ui/Exibicao'
import { CabecalhoTela } from '@/components/ui/Fluxo'
import { Carregando } from '@/components/ui/Spinner'
import { GraficoBarras, type Barra } from './GraficoBarras'

const REGIOES = [
  { valor: 'BRASIL_CONSOLIDADO', rotulo: 'Brasil' },
  { valor: 'SUL', rotulo: 'Sul' },
  { valor: 'SUDESTE', rotulo: 'Sudeste' },
  { valor: 'CENTRO_OESTE', rotulo: 'Centro-Oeste' },
  { valor: 'NORDESTE', rotulo: 'Nordeste' },
  { valor: 'NORTE', rotulo: 'Norte' },
]
const MACRORREGIOES = REGIOES.slice(1)
const SIGLAS_REGIOES = MACRORREGIOES.map((r) => r.valor)
const rotuloRegiao = (v: string) => REGIOES.find((r) => r.valor === v)?.rotulo ?? v

const CATEGORIAS: Record<string, string> = {
  gpu: 'Placas de vídeo',
  motherboard: 'Placas-mãe',
  ram: 'Memórias',
  cpu: 'Processadores',
  psu: 'Fontes',
  cpu_cooler: 'Coolers',
  storage: 'Armazenamento',
  case_chassis: 'Gabinetes',
}
const categoria = (slug: string) => CATEGORIAS[slug] ?? slug

const PERIODOS = [
  { valor: '1', rotulo: 'Este mês' },
  { valor: '3', rotulo: '3 meses' },
  { valor: '12', rotulo: '12 meses' },
  { valor: 'tudo', rotulo: 'Desde o início' },
]

/** Primeiro dia do período (AAAA-MM-DD), contando o mês atual; `null` = sem corte. */
export function inicioDoPeriodo(periodo: string, hoje = new Date()): string | null {
  if (periodo === 'tudo') return null
  return new Date(Date.UTC(hoje.getFullYear(), hoje.getMonth() - (Number(periodo) - 1), 1)).toISOString().slice(0, 10)
}

const nomeMes = new Intl.DateTimeFormat('pt-BR', { month: 'short', timeZone: 'UTC' })

function barrasDaSerie(serie: PontoSerie[]): Barra[] {
  return serie.map((p) => {
    const data = new Date(`${p.mes}-01T00:00:00Z`)
    const mes = nomeMes.format(data).replace('.', '')
    return { rotulo: mes, nome: `${mes}/${data.getUTCFullYear()}`, valor: p.lixo_eletronico_evitado_kg }
  })
}

/** Acima de mil, a casa decimal não ajuda e estoura o cartão no celular. */
const massa = (kg: number) => (kg >= 1000 ? numeroInteiro(Math.round(kg)) : umaCasa(kg))

function Destaque({ rotulo, kg, detalhe, etiqueta }: { rotulo: string; kg: number; detalhe: string; etiqueta?: string }) {
  return (
    <Cartao className="flex flex-col gap-2 border-esg-line bg-esg-subtle p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-11 font-semibold uppercase tracking-wide text-esg">{rotulo}</p>
        <Recycle aria-hidden="true" className="size-5 text-esg" />
      </div>
      <p className="font-title text-24 font-bold">{massa(kg)} kg</p>
      <p className="text-13 text-muted">{detalhe}</p>
      {etiqueta && (
        <div>
          <Etiqueta tom="esg">{etiqueta}</Etiqueta>
        </div>
      )}
    </Cartao>
  )
}

function Indicadores({ co2, minerais, agua, extra }: { co2: number; minerais: number; agua: number; extra: { rotulo: string; valor: string } }) {
  const itens = [
    { rotulo: 'CO₂e evitado', valor: `${massa(co2)} kg`, icone: <Cloud className="size-5" /> },
    { rotulo: 'Minerais preservados', valor: `${numeroInteiro(Math.round(minerais))} g`, icone: <Gem className="size-5" /> },
    { rotulo: 'Água poupada', valor: `${numeroInteiro(Math.round(agua))} L`, icone: <Droplets className="size-5" /> },
    { ...extra, icone: <Recycle className="size-5" /> },
  ]
  return (
    <dl className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      {itens.map((i) => (
        <div key={i.rotulo} className="flex min-w-0 flex-col gap-2 rounded-md border border-line bg-surface p-4">
          <span aria-hidden="true" className="text-esg">
            {i.icone}
          </span>
          <dt className="order-last text-11 font-medium text-muted">{i.rotulo}</dt>
          <dd className="break-words font-title text-18 font-bold md:text-20">{i.valor}</dd>
        </div>
      ))}
    </dl>
  )
}

function Erro({ erro }: { erro: unknown }) {
  return (
    <CaixaInfo tom="danger" role="alert">
      <span className="text-fg">{mensagemDeErro(erro)}</span>
    </CaixaInfo>
  )
}

async function compartilhar(d: EsgPessoal) {
  const texto = `Meu impacto no Steely: ${umaCasa(d.lixo_eletronico_evitado_kg)} kg de lixo eletrônico e ${umaCasa(d.co2e_evitado_kg)} kg de CO₂e evitados.`
  try {
    if (navigator.share) await navigator.share({ text: texto })
    else {
      await navigator.clipboard.writeText(texto)
      avisar('Resumo copiado.')
    }
  } catch (erro) {
    // Fechar a janela de compartilhamento não é um erro.
    if ((erro as Error).name !== 'AbortError') avisar('Não foi possível compartilhar neste navegador.', 'erro')
  }
}

function Pessoal() {
  const [periodo, setPeriodo] = useState('12')
  const pessoal = useEsgPessoal(inicioDoPeriodo(periodo))
  const d = pessoal.data
  const rotulo = PERIODOS.find((p) => p.valor === periodo)?.rotulo ?? ''
  return (
    <div className="flex flex-col gap-4">
      <ToggleGroup.Root type="single" value={periodo} onValueChange={(v) => v && setPeriodo(v)} aria-label="Período" className="flex flex-wrap gap-2">
        {PERIODOS.map((p) => (
          <ToggleGroup.Item
            key={p.valor}
            value={p.valor}
            className="touch-target rounded-full border border-control bg-field px-4 text-13 font-semibold text-muted data-[state=on]:border-brand data-[state=on]:bg-brand data-[state=on]:text-on-brand"
          >
            {p.rotulo}
          </ToggleGroup.Item>
        ))}
      </ToggleGroup.Root>

      {pessoal.isPending && <Carregando texto="Calculando seu impacto…" />}
      {pessoal.isError && <Erro erro={pessoal.error} />}
      {d && (
        <>
          <Destaque
            rotulo="Resíduo eletrônico evitado"
            kg={d.lixo_eletronico_evitado_kg}
            detalhe={`Com base em ${numeroInteiro(d.total_transacoes)} ${d.total_transacoes === 1 ? 'negociação concluída' : 'negociações concluídas'}.`}
            etiqueta={`Selo ${d.selo_sustentabilidade.replace(/_/g, ' ').toLowerCase()}`}
          />
          <Indicadores co2={d.co2e_evitado_kg} minerais={d.minerais_preservados_g} agua={d.agua_poupada_litros} extra={{ rotulo: 'Itens reaproveitados', valor: numeroInteiro(d.total_transacoes) }} />
          {d.serie_mensal?.length ? (
            <GraficoBarras titulo="Evolução mensal (kg)" periodo={rotulo} unidade="kg" dados={barrasDaSerie(d.serie_mensal)} destacarUltimo />
          ) : (
            <CaixaInfo tom="esg">A evolução mês a mês aparece quando o servidor enviar a série do período.</CaixaInfo>
          )}
          <Button className="self-start" icon={<Share2 aria-hidden="true" className="size-4" />} onClick={() => void compartilhar(d)}>
            Compartilhar resumo
          </Button>
        </>
      )}
    </div>
  )
}

function ComparativoRegioes() {
  const consultas = useEsgRegioes(SIGLAS_REGIOES)
  if (consultas.some((c) => c.isPending)) return <Carregando texto="Comparando regiões…" />
  // Região sem amostra suficiente volta escalada para o Brasil: fica fora do comparativo (ADR-04).
  const dados = consultas
    .flatMap((c) => (c.data && c.data.k_anonimato_atendido && !c.data.escalonamento_aplicado ? [c.data] : []))
    .map((d) => ({ rotulo: rotuloRegiao(d.regiao_apurada), nome: rotuloRegiao(d.regiao_apurada), valor: d.lixo_eletronico_evitado_kg }))
    .sort((a, b) => b.valor - a.valor)
  const ocultas = SIGLAS_REGIOES.length - dados.length
  if (!dados.length) return null
  return (
    <div className="flex flex-col gap-2">
      <GraficoBarras titulo="Lixo eletrônico evitado por região (kg)" unidade="kg" forma="linhas" dados={dados} />
      {ocultas > 0 && <p className="text-11 font-medium text-muted">{ocultas === 1 ? '1 região fica' : `${ocultas} regiões ficam`} fora do gráfico por não ter negociações suficientes para preservar o anonimato.</p>}
    </div>
  )
}

function Plataforma() {
  const [regiao, setRegiao] = useState('BRASIL_CONSOLIDADO')
  const plataforma = useEsgPlataforma(regiao)
  const d = plataforma.data
  return (
    <div className="flex flex-col gap-4">
      <div className="flex max-w-xs flex-col gap-2">
        <RotuloCampo htmlFor="regiao" label="Região" />
        <select id="regiao" value={regiao} onChange={(e) => setRegiao(e.target.value)} className={classeEntrada}>
          {REGIOES.map((r) => (
            <option key={r.valor} value={r.valor} className="bg-surface">
              {r.rotulo}
            </option>
          ))}
        </select>
      </div>

      {plataforma.isPending && <Carregando texto="Carregando a plataforma…" />}
      {plataforma.isError && <Erro erro={plataforma.error} />}
      {d && !d.k_anonimato_atendido && (
        <CaixaInfo role="status">
          <span className="text-fg">Esta região ainda não tem {d.min_k_exigido} negociações, então os totais ficam ocultos para proteger quem negocia.</span>
        </CaixaInfo>
      )}
      {d?.k_anonimato_atendido && (
        <>
          {d.escalonamento_aplicado && (
            <CaixaInfo role="status">
              <span className="text-fg">
                {rotuloRegiao(d.regiao_solicitada)} ainda não tem {d.min_k_exigido} negociações. Para preservar o anonimato, os números abaixo são de{' '}
                <strong>{rotuloRegiao(d.regiao_apurada)}</strong>.
              </span>
            </CaixaInfo>
          )}
          <Destaque
            rotulo={`Resíduo evitado · ${rotuloRegiao(d.regiao_apurada)}`}
            kg={d.lixo_eletronico_evitado_kg}
            detalhe={`Amostra de ${numeroInteiro(d.amostra_transacoes)} negociações · metodologia ${d.metodologia_versao}.`}
          />
          <Indicadores co2={d.co2e_evitado_kg} minerais={d.minerais_preservados_g} agua={d.agua_poupada_litros} extra={{ rotulo: 'Negociações', valor: numeroInteiro(d.amostra_transacoes) }} />
          <div className="grid gap-4 lg:grid-cols-2 lg:items-start">
            {d.serie_mensal?.length ? <GraficoBarras titulo="Evolução mensal da plataforma (kg)" unidade="kg" dados={barrasDaSerie(d.serie_mensal)} destacarUltimo /> : null}
            {d.quebra_categoria?.length ? (
              <GraficoBarras
                titulo="Resíduo evitado por categoria (kg)"
                unidade="kg"
                forma="linhas"
                dados={d.quebra_categoria.map((c) => ({ rotulo: categoria(c.categoria), nome: categoria(c.categoria), valor: c.lixo_eletronico_evitado_kg }))}
              />
            ) : null}
          </div>
        </>
      )}
      <ComparativoRegioes />
    </div>
  )
}

function Metodologia() {
  const metodologia = useMetodologia()
  const m = metodologia.data
  if (!m) return null
  return (
    <details className="rounded-md border border-line bg-surface px-4">
      <summary className="flex min-h-12 cursor-pointer items-center gap-2 text-14 font-semibold">
        <Info aria-hidden="true" className="size-4 text-brand" /> Como calculamos · metodologia {m.versao}
      </summary>
      <p className="text-13 text-muted">
        Referência: {m.padrao_referencia}. Vigente desde {m.vigente_desde.slice(0, 10).split('-').reverse().join('/')}.
      </p>
      <ul className="my-3 flex flex-col gap-2">
        {m.fatores.map((f) => (
          <li key={f.categoria} className="text-13">
            <span className="font-semibold">{categoria(f.categoria)}</span>: {f.massa_media_kg.toLocaleString('pt-BR')} kg em média, {umaCasa(f.co2e_evitado_kg)} kg de CO₂e. Fonte: {f.fonte_metodologia}.
          </li>
        ))}
      </ul>
    </details>
  )
}

const abas = 'touch-target flex-1 rounded-sm px-4 text-14 font-semibold text-muted data-[state=active]:bg-brand data-[state=active]:text-on-brand md:flex-none'

/** Telas 050 · Dashboard ESG pessoal e global (STY054, ADR-22). */
export default function ImpactoEsgPage() {
  return (
    <div className="mx-auto flex w-full max-w-4xl flex-col gap-5">
      <MetaPagina titulo="Meu impacto ESG" descricao="Quanto lixo eletrônico e CO₂e você ajudou a evitar." privada />
      <CabecalhoTela
        titulo="Meu impacto ESG"
        voltar="/perfil"
        rotuloVoltar="Voltar ao perfil"
        subtitulo="Cada negociação de hardware reaproveitado entra aqui."
        acao={
          <Button asChild variant="secondary" size="sm">
            <Link to="/doar">
              <HeartHandshake aria-hidden="true" className="size-4" />
              Doar para ONG
            </Link>
          </Button>
        }
      />
      <Tabs.Root defaultValue="pessoal" className="flex flex-col gap-4">
        <Tabs.List aria-label="Escopo do painel" className="flex gap-1 rounded-md border border-line bg-surface p-1 md:self-start">
          <Tabs.Trigger value="pessoal" className={abas}>
            Pessoal
          </Tabs.Trigger>
          <Tabs.Trigger value="plataforma" className={abas}>
            Global
          </Tabs.Trigger>
        </Tabs.List>
        <Tabs.Content value="pessoal">
          <Pessoal />
        </Tabs.Content>
        <Tabs.Content value="plataforma">
          <Plataforma />
        </Tabs.Content>
      </Tabs.Root>
      <Metodologia />
    </div>
  )
}

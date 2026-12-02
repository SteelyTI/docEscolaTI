import { useState } from 'react'
import { Link } from 'react-router'
import { HeartHandshake, LocateFixed, MapPin, Navigation, TriangleAlert } from 'lucide-react'
import { useEcopontos, type Ecoponto } from '@/api/esg'
import { mensagemDeErro } from '@/api/erros'
import { cn } from '@/lib/cn'
import { umaCasa } from '@/lib/formatar'
import { avisar } from '@/stores/avisos'
import { MetaPagina } from '@/components/MetaPagina'
import { Button } from '@/components/ui/Button'
import { CampoTexto } from '@/components/ui/Campo'
import { CaixaInfo, Etiqueta } from '@/components/ui/Exibicao'
import { CabecalhoTela } from '@/components/ui/Fluxo'
import { Carregando } from '@/components/ui/Spinner'

type Posicao = { latitude: number; longitude: number }

const MATERIAIS: Record<string, string> = {
  PLACA_MAE: 'Placas-mãe',
  GPU: 'Placas de vídeo',
  FONTE: 'Fontes',
  GABINETE: 'Gabinetes',
  CABOS: 'Cabos',
  HARDWARE_COMPLETO: 'Computadores completos',
  PERIFERICOS: 'Periféricos',
  MEMORIA_RAM: 'Memórias',
  PROCESSADORES: 'Processadores',
  SSD: 'SSDs',
  TODOS_COMPONENTES: 'Todos os componentes',
}
const material = (m: string) => MATERIAIS[m] ?? m.replace(/_/g, ' ').toLowerCase()
const ACEITA_TUDO = ['TODOS_COMPONENTES', 'HARDWARE_COMPLETO']

/** Distância em linha reta (haversine), em km. */
export function distanciaKm(a: Posicao, b: Posicao) {
  const rad = (g: number) => (g * Math.PI) / 180
  const h = Math.sin(rad(b.latitude - a.latitude) / 2) ** 2 + Math.cos(rad(a.latitude)) * Math.cos(rad(b.latitude)) * Math.sin(rad(b.longitude - a.longitude) / 2) ** 2
  return 12742 * Math.asin(Math.sqrt(h))
}

const LARGURA = 360
const ALTURA = 220
const MARGEM = 36

/** Projeta latitude e longitude no quadro do mapa, mantendo a proporção entre os pontos. */
export function projetar(pontos: Posicao[]) {
  const lats = pontos.map((p) => p.latitude)
  const kx = Math.cos(((lats[0] ?? 0) * Math.PI) / 180)
  const xs = pontos.map((p) => p.longitude * kx)
  const [minX, maxX, minY, maxY] = [Math.min(...xs), Math.max(...xs), Math.min(...lats), Math.max(...lats)]
  const escala = Math.min((LARGURA - 2 * MARGEM) / (maxX - minX || 1), (ALTURA - 2 * MARGEM) / (maxY - minY || 1))
  return (p: Posicao) => ({
    x: LARGURA / 2 + (p.longitude * kx - (minX + maxX) / 2) * escala,
    y: ALTURA / 2 - (p.latitude - (minY + maxY) / 2) * escala,
  })
}

type MapaProps = { pontos: Ecoponto[]; numeros: Map<string, number>; selecionado: Ecoponto; aoSelecionar: (id: string) => void; eu: Posicao | null }

/**
 * Mapa esquemático desenhado no próprio site: mostra a posição relativa dos pontos de uma cidade,
 * sem chave de mapas e sem enviar a localização a terceiros. As ruas vêm do "Ver rota".
 */
function Mapa({ pontos, numeros, selecionado, aoSelecionar, eu }: MapaProps) {
  const euNoQuadro = eu && distanciaKm(eu, selecionado) <= 30 ? eu : null
  const xy = projetar(euNoQuadro ? [...pontos, euNoQuadro] : pontos)
  const usuario = euNoQuadro && xy(euNoQuadro)
  return (
    <figure className="flex flex-col gap-2">
      <svg viewBox={`0 0 ${LARGURA} ${ALTURA}`} role="group" aria-label={`Mapa esquemático dos ecopontos em ${selecionado.cidade}`} className="w-full rounded-md border border-line bg-surface">
        <g aria-hidden="true" className="stroke-raised" strokeWidth={8}>
          <path d={`M0 78H${LARGURA}M0 156H${LARGURA}M110 0V${ALTURA}M252 0V${ALTURA}`} fill="none" />
        </g>
        {usuario && (
          <g aria-hidden="true">
            <circle cx={usuario.x} cy={usuario.y} r={16} className="fill-brand-soft" />
            <circle cx={usuario.x} cy={usuario.y} r={6} className="fill-brand stroke-app" strokeWidth={3} />
          </g>
        )}
        {/* O ponto selecionado é desenhado por último, para ficar por cima dos vizinhos. */}
        {[...pontos].sort((a) => (a.id === selecionado.id ? 1 : -1)).map((p) => {
          const { x, y } = xy(p)
          const ativo = p.id === selecionado.id
          return (
            <g
              key={p.id}
              role="button"
              tabIndex={0}
              aria-label={`Ecoponto ${numeros.get(p.id)}: ${p.nome}`}
              aria-pressed={ativo}
              onClick={() => aoSelecionar(p.id)}
              onKeyDown={(e) => {
                if (e.key !== 'Enter' && e.key !== ' ') return
                e.preventDefault()
                aoSelecionar(p.id)
              }}
              className="cursor-pointer outline-none [&:focus-visible>circle]:stroke-fg"
            >
              <circle cx={x} cy={y} r={ativo ? 17 : 14} strokeWidth={3} className={cn('stroke-brand', ativo ? 'fill-brand' : 'fill-app')} />
              <text x={x} y={y} textAnchor="middle" dominantBaseline="central" className={cn('text-13 font-bold', ativo ? 'fill-on-brand' : 'fill-brand')}>
                {numeros.get(p.id)}
              </text>
            </g>
          )
        })}
      </svg>
      <figcaption className="text-11 font-medium text-muted">Mapa esquemático de {selecionado.cidade}: posições aproximadas, sem ruas reais.</figcaption>
    </figure>
  )
}

/** Tela 049 · Mapa de ecopontos para descarte de lixo eletrônico (STY058, ADR-26). Público. */
export default function EcopontosPage() {
  const [cidade, setCidade] = useState('')
  const [estado, setEstado] = useState('')
  const [filtro, setFiltro] = useState('')
  const [escolhido, setEscolhido] = useState('')
  const [eu, setEu] = useState<Posicao | null>(null)
  const [localizando, setLocalizando] = useState(false)
  const ecopontos = useEcopontos(cidade, estado)

  const todos = ecopontos.data ?? []
  const materiais = [...new Set(todos.flatMap((e) => e.tipo_coleta))].filter((m) => !ACEITA_TUDO.includes(m))
  const lista = todos
    .filter((e) => !filtro || e.tipo_coleta.includes(filtro) || e.tipo_coleta.some((m) => ACEITA_TUDO.includes(m)))
    .sort((a, b) => (eu ? distanciaKm(eu, a) - distanciaKm(eu, b) : 0))
  const numeros = new Map(lista.map((e, i) => [e.id, i + 1]))
  const selecionado = lista.find((e) => e.id === escolhido) ?? lista[0]

  function localizar() {
    if (!navigator.geolocation) return avisar('Seu navegador não informa a localização.', 'erro')
    setLocalizando(true)
    navigator.geolocation.getCurrentPosition(
      (p) => {
        setEu({ latitude: p.coords.latitude, longitude: p.coords.longitude })
        setEscolhido('')
        setLocalizando(false)
      },
      () => {
        setLocalizando(false)
        avisar('Não foi possível obter sua localização. Filtre por cidade.', 'erro')
      },
      { timeout: 10_000 },
    )
  }

  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-5">
      <MetaPagina titulo="Ecopontos" descricao="Locais homologados para descarte de lixo eletrônico." />
      <CabecalhoTela titulo="Ecopontos" voltar="/" rotuloVoltar="Voltar ao início" subtitulo="Descarte correto de placas, fontes e outras peças de computador." />

      <div className="grid gap-4 md:grid-cols-[1fr_7rem_auto] md:items-end">
        <CampoTexto label="Cidade" value={cidade} onChange={(e) => setCidade(e.target.value)} />
        <CampoTexto label="UF" maxLength={2} autoCapitalize="characters" value={estado} onChange={(e) => setEstado(e.target.value)} />
        <Button variant="secondary" loading={localizando} icon={<LocateFixed aria-hidden="true" className="size-4" />} onClick={localizar}>
          Usar minha localização
        </Button>
      </div>

      {materiais.length > 0 && (
        <div role="group" aria-label="Filtrar por material" className="flex flex-wrap gap-2">
          {['', ...materiais].map((m) => (
            <button
              key={m || 'todos'}
              type="button"
              aria-pressed={filtro === m}
              onClick={() => setFiltro(m)}
              className="touch-target rounded-full border border-control bg-field px-4 text-13 font-semibold text-muted aria-pressed:border-brand aria-pressed:bg-brand aria-pressed:text-on-brand"
            >
              {m ? material(m) : 'Todos'}
            </button>
          ))}
        </div>
      )}

      {ecopontos.isPending && <Carregando texto="Buscando ecopontos…" />}
      {ecopontos.isError && (
        <CaixaInfo tom="danger" role="alert">
          <span className="text-fg">{mensagemDeErro(ecopontos.error)}</span>
        </CaixaInfo>
      )}
      {ecopontos.data && lista.length === 0 && <p className="rounded-md border border-dashed border-line p-6 text-center text-14 text-muted">Nenhum ecoponto nesta busca.</p>}

      {selecionado && (
        <div className="grid gap-4 lg:grid-cols-2 lg:items-start">
          <div className="flex flex-col gap-3 lg:sticky lg:top-20">
            <Mapa pontos={lista.filter((e) => e.cidade === selecionado.cidade)} numeros={numeros} selecionado={selecionado} aoSelecionar={setEscolhido} eu={eu} />
            <Button asChild>
              <a href={`https://www.google.com/maps/dir/?api=1&destination=${selecionado.latitude},${selecionado.longitude}`} target="_blank" rel="noopener noreferrer">
                <Navigation aria-hidden="true" className="size-4" />
                Ver rota<span className="sr-only"> até {selecionado.nome} no Google Maps (abre em nova aba)</span>
              </a>
            </Button>
          </div>

          <div className="flex min-w-0 flex-col gap-3">
            <p role="status" className="text-14 font-semibold">
              {lista.length === 1 ? '1 ponto encontrado' : `${lista.length} pontos encontrados`}
            </p>
            <ul className="flex flex-col gap-3">
              {lista.map((e) => {
                const ativo = e.id === selecionado.id
                return (
                  <li key={e.id} className={cn('flex gap-3 rounded-md border p-4', ativo ? 'border-brand bg-brand-subtle' : 'border-line bg-surface')}>
                    <span aria-hidden="true" className={cn('flex size-8 shrink-0 items-center justify-center rounded-full border-2 border-brand text-13 font-bold', ativo ? 'bg-brand text-on-brand' : 'text-brand')}>
                      {numeros.get(e.id)}
                    </span>
                    <div className="flex min-w-0 flex-1 flex-col gap-2">
                      <h2 className="text-15 font-semibold">
                        <button type="button" aria-pressed={ativo} onClick={() => setEscolhido(e.id)} className="min-h-8 text-left hover:text-brand">
                          {e.nome}
                        </button>
                      </h2>
                      <p className="flex items-start gap-2 break-words text-13">
                        <MapPin aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-icon" />
                        <span>
                          {e.endereco_completo}, {e.cidade} · {e.estado}
                          {eu && <strong className="text-brand"> · {umaCasa(distanciaKm(eu, e))} km</strong>}
                        </span>
                      </p>
                      <p className="break-words text-11 font-medium text-muted">
                        {e.horario_funcionamento} · {e.contato}
                      </p>
                      <ul aria-label="Materiais aceitos" className="flex flex-wrap gap-2">
                        {e.tipo_coleta.map((t) => (
                          <li key={t}>
                            <Etiqueta tom="esg">{material(t)}</Etiqueta>
                          </li>
                        ))}
                      </ul>
                    </div>
                  </li>
                )
              })}
            </ul>
          </div>
        </div>
      )}

      <CaixaInfo tom="esg" icon={<TriangleAlert className="size-4" />}>
        Antes de levar, retire pilhas e baterias e apague seus dados dos discos.
      </CaixaInfo>
      <Button asChild variant="secondary" className="self-start">
        <Link to="/doar">
          <HeartHandshake aria-hidden="true" className="size-4" />
          Doar a uma ONG
        </Link>
      </Button>
    </div>
  )
}

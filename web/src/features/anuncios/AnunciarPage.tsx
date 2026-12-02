import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router'
import { ChevronLeft, ImagePlus, Info, LocateFixed, Plus, ScanLine, Trash2, X, Zap } from 'lucide-react'
import { useCriarAnuncio, useReferenciaPreco, type NovoAnuncio } from '@/api/anuncios'
import { cliente, resultado } from '@/api/cliente'
import { mensagemDeErro } from '@/api/erros'
import { ApiError, api } from '@/api/http'
import { CATEGORIAS, CIDADES_REFERENCIA, CONDICOES, categoria, centavosDe, erroDePreco, PRECO_MAXIMO_CENTAVOS, preco, precoForaDaFaixa, rotuloCondicao } from '@/lib/anuncios'
import { cn } from '@/lib/cn'
import { disponivel } from '@/lib/recursos'
import { avisar } from '@/stores/avisos'
import { MetaPagina } from '@/components/MetaPagina'
import { Button } from '@/components/ui/Button'
import { CampoArea, CampoTexto, RotuloCampo, classeEntrada } from '@/components/ui/Campo'
import { CaixaInfo, Cartao } from '@/components/ui/Exibicao'
import { CaixaSelecao } from '@/components/ui/Selecao'

const ETAPAS = ['Fotos', 'Detalhes', 'Preço e local', 'Revisão'] as const
const MAX_FOTOS = 6
const MAX_BYTES_FOTO = 10 * 1024 * 1024
const TIPOS_FOTO = ['image/jpeg', 'image/png', 'image/webp']

const UF_POR_ESTADO: Record<string, string> = {
  acre: 'AC', alagoas: 'AL', amapa: 'AP', amazonas: 'AM', bahia: 'BA', ceara: 'CE',
  'distrito federal': 'DF', 'espirito santo': 'ES', goias: 'GO', maranhao: 'MA',
  'mato grosso': 'MT', 'mato grosso do sul': 'MS', 'minas gerais': 'MG', para: 'PA',
  paraiba: 'PB', parana: 'PR', pernambuco: 'PE', piaui: 'PI', 'rio de janeiro': 'RJ',
  'rio grande do norte': 'RN', 'rio grande do sul': 'RS', rondonia: 'RO', roraima: 'RR',
  'santa catarina': 'SC', 'sao paulo': 'SP', sergipe: 'SE', tocantins: 'TO',
}

const SLUG_POR_CATEGORIA: Record<string, string> = {
  'placa de video': 'gpu',
  gpu: 'gpu',
  processador: 'cpu',
  cpu: 'cpu',
  'memoria ram': 'ram',
  memoria: 'ram',
  ram: 'ram',
  armazenamento: 'storage',
  storage: 'storage',
  'placa-mae': 'motherboard',
  'placa mae': 'motherboard',
  motherboard: 'motherboard',
  fonte: 'psu',
  psu: 'psu',
  cooler: 'cpu_cooler',
  'coolers e water coolers': 'cpu_cooler',
  cpu_cooler: 'cpu_cooler',
  ventoinha: 'case_fan',
  'ventoinhas (fans)': 'case_fan',
  case_fan: 'case_fan',
  gabinete: 'case_chassis',
  gabinetes: 'case_chassis',
  case_chassis: 'case_chassis',
}

function normalizarTexto(texto: string): string {
  return texto.normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase()
}

function ufDeEstado(nomeOuSigla: string | undefined): string {
  if (!nomeOuSigla) return ''
  const limpo = nomeOuSigla.trim()
  if (/^[A-Za-z]{2}$/.test(limpo)) return limpo.toUpperCase()
  return UF_POR_ESTADO[normalizarTexto(limpo)] ?? ''
}

function categoriaDeScanner(raw: string | undefined): string {
  if (!raw) return ''
  return SLUG_POR_CATEGORIA[normalizarTexto(raw)] ?? 'other'
}

type CandidatoScanner = {
  titulo: string
  categoria: string
  score: number
  especificacoes?: string[]
}

type RespostaScannerApi = {
  decisionBand: string
  confidence: number
  sugestao?: { titulo: string; categoria: string; especificacoes?: string[] } | null
  candidates?: CandidatoScanner[]
  categoria?: string | null
  categoriaConfianca?: number | null
  marca?: string | null
  marcaConfianca?: number | null
  orientacao?: string | null
  debugReason?: string | null
  upstreamStatus?: number | null
  elapsedMs?: number | null
  debugDetails?: {
    hierarchy?: Record<string, unknown>
    topHypotheses?: Array<Record<string, unknown>>
    ocr?: Record<string, unknown>
    detectorConfidence?: number | null
    componentsCount?: number
    pricing?: Record<string, unknown> | null
  } | null
}

type Spec = { chave: string; valor: string }
type Rascunho = {
  fotos: File[]
  titulo: string
  categoria: string
  marca: string
  modelo: string
  condicao: string
  descricao: string
  specs: Spec[]
  preco: string
  cidade: string
  estado: string
  bairro: string
  lat: number | null
  lon: number | null
  ciente: boolean
  /** Confirmou um preço muito fora da faixa de anúncios parecidos (STY016-RN04). */
  precoConfirmado: boolean
}

const vazio: Rascunho = {
  fotos: [],
  titulo: '',
  categoria: '',
  marca: '',
  modelo: '',
  condicao: 'USADO',
  descricao: '',
  specs: [{ chave: '', valor: '' }],
  preco: '',
  cidade: '',
  estado: '',
  bairro: '',
  lat: null,
  lon: null,
  ciente: false,
  precoConfirmado: false,
}

const UFS = 'AC AL AP AM BA CE DF ES GO MA MT MS MG PA PB PR PE PI RJ RN RS RO RR SC SP SE TO'.split(' ')

const semAcento = (t: string) => t.normalize('NFD').replace(/\p{Diacritic}/gu, '').trim().toLowerCase()

/**
 * Quem digitou uma cidade de referência (ex.: Maringá – PR) não precisa escolhê-la de novo nos
 * botões de localização: usa a posição aproximada dela.
 */
function comLocalDaCidade(r: Rascunho): Rascunho {
  if (r.lat !== null && r.lon !== null) return r
  const c = CIDADES_REFERENCIA.find((x) => semAcento(x.nome) === semAcento(r.cidade) && x.uf === r.estado.trim().toUpperCase())
  return c ? { ...r, lat: c.lat, lon: c.lon } : r
}

/** Validação de cada etapa (STY016; limites do backend EDTS-373). */
function errosDaEtapa(etapa: number, r: Rascunho, precoFora: 'abaixo' | 'acima' | null = null): Record<string, string> {
  const e: Record<string, string> = {}
  if (etapa === 0 && r.fotos.length === 0) e.fotos = 'Adicione pelo menos uma foto da peça.'
  if (etapa === 1) {
    if (r.titulo.trim().length < 3) e.titulo = 'Use pelo menos 3 caracteres.'
    if (!r.categoria) e.categoria = 'Escolha a categoria.'
    if (r.condicao === 'DEFEITO_SUCATA' && r.descricao.trim().length < 10) e.descricao = 'Descreva o defeito.'
  }
  if (etapa === 2) {
    const erroPreco = erroDePreco(r.preco)
    if (erroPreco) e.preco = erroPreco
    else if (precoFora && !r.precoConfirmado) e.precoConfirmado = 'Confira o valor: confirme o preço ou ajuste antes de continuar.'
    if (r.cidade.trim().length < 2) e.cidade = 'Informe a cidade.'
    if (!UFS.includes(r.estado.trim().toUpperCase())) e.estado = 'Use a sigla do estado, ex.: PR.'
    if (r.lat === null || r.lon === null) e.local = 'Use sua localização ou escolha uma cidade de referência.'
  }
  if (etapa === 3 && !r.ciente) e.ciente = 'Confirme que as informações são verdadeiras.'
  return e
}

function Etapas({ atual }: { atual: number }) {
  return (
    <div className="flex flex-col gap-2">
      <div aria-hidden="true" className="grid grid-cols-4 gap-1.5">
        {ETAPAS.map((n, i) => (
          <span key={n} className={cn('h-1 rounded-full', i <= atual ? 'bg-brand' : 'bg-raised')} />
        ))}
      </div>
      <ol aria-label="Etapas do anúncio" className="grid grid-cols-4 gap-1.5">
        {ETAPAS.map((n, i) => (
          <li key={n} aria-current={i === atual ? 'step' : undefined} className={cn('text-11 font-medium', i === atual ? 'text-brand' : i < atual ? 'text-fg' : 'text-muted')}>
            <span className="sr-only">Etapa {i + 1} de 4: </span>
            {n}
          </li>
        ))}
      </ol>
    </div>
  )
}

/** Telas 003 a 006 · Criar anúncio (STY016). As fotos viram WebP sem EXIF no servidor (ADR-11). */
export default function AnunciarPage() {
  const navigate = useNavigate()
  const criar = useCriarAnuncio()
  const [etapa, setEtapa] = useState(0)
  const [r, setR] = useState<Rascunho>(vazio)
  const [erros, setErros] = useState<Record<string, string>>({})
  const [localizando, setLocalizando] = useState(false)
  const [escaneando, setEscaneando] = useState(false)
  const [candidatosScanner, setCandidatosScanner] = useState<CandidatoScanner[]>([])
  const [avisoScanner, setAvisoScanner] = useState<string | null>(null)
  const entradaFotos = useRef<HTMLInputElement>(null)
  const titulo = useRef<HTMLHeadingElement>(null)

  const previas = useMemo(() => r.fotos.map((f) => URL.createObjectURL(f)), [r.fotos])
  useEffect(() => () => previas.forEach((u) => URL.revokeObjectURL(u)), [previas])
  useEffect(() => titulo.current?.focus(), [etapa])

  const atualizar = <K extends keyof Rascunho>(campo: K, valor: Rascunho[K]) =>
    // Mudou o preço: a confirmação de preço fora da faixa vale só para o valor que a pessoa viu.
    setR((atual) => ({ ...atual, [campo]: valor, ...(campo === 'preco' ? { precoConfirmado: false } : {}) }))
  const referencia = useReferenciaPreco(r.categoria, r.titulo)
  const centavosDigitados = centavosDe(r.preco)
  const precoFora = erroDePreco(r.preco) ? null : precoForaDaFaixa(centavosDigitados, referencia.data ?? undefined)

  function adicionarFotos(lista: FileList | null) {
    if (!lista) return
    const novas: File[] = []
    for (const f of Array.from(lista)) {
      if (!TIPOS_FOTO.includes(f.type)) return setErros({ fotos: 'Use fotos JPG, PNG ou WebP.' })
      if (f.size > MAX_BYTES_FOTO) return setErros({ fotos: 'Cada foto pode ter até 10 MB.' })
      novas.push(f)
    }
    const total = [...r.fotos, ...novas]
    if (total.length > MAX_FOTOS) return setErros({ fotos: `Máximo de ${MAX_FOTOS} fotos por anúncio.` })
    setErros({})
    atualizar('fotos', total)
  }

  function avancar() {
    const atual = etapa === 2 ? comLocalDaCidade(r) : r
    if (atual !== r) setR(atual)
    const e = errosDaEtapa(etapa, atual, precoFora)
    setErros(e)
    if (Object.keys(e).length) {
      // Leva até o primeiro campo com erro: no celular ele fica fora da tela.
      requestAnimationFrame(() => {
        const alvo = document.querySelector<HTMLElement>('main [aria-invalid="true"], main [role="alert"]')
        alvo?.focus()
        alvo?.scrollIntoView?.({ block: 'center' })
      })
      return
    }
    if (etapa < 3) return setEtapa(etapa + 1)

    const dados: NovoAnuncio = {
      titulo: r.titulo.trim(),
      descricao: r.descricao.trim() || null,
      categoria: r.categoria,
      marca: r.marca.trim() || null,
      modelo_ou_sku: r.modelo.trim() || null,
      condicao: r.condicao,
      preco_centavos: centavosDe(r.preco) ?? 0,
      bairro_aproximado: r.bairro.trim() || null,
      cidade: r.cidade.trim(),
      estado: r.estado.trim().toUpperCase(),
      latitude: r.lat ?? 0,
      longitude: r.lon ?? 0,
      specs: Object.fromEntries(r.specs.filter((s) => s.chave.trim() && s.valor.trim()).map((s) => [s.chave.trim(), s.valor.trim()])),
    }
    criar.mutate(
      { dados, fotos: r.fotos },
      {
        onSuccess: (anuncio) => {
          if (anuncio.erroFotos) {
            avisar(`Anúncio publicado sem as fotos. ${mensagemDeErro(anuncio.erroFotos)}`, 'erro')
          } else {
            avisar('Anúncio publicado!')
          }
          navigate(`/anuncios/${anuncio.id}`, { replace: true })
        },
      },
    )
  }

  function aplicarSugestaoScanner(sugestao: { titulo: string; categoria: string; especificacoes?: string[]; marca?: string | null }) {
    const specsParsed: Spec[] = (sugestao.especificacoes ?? []).slice(0, 6).map((item, idx) => {
      const sep = item.indexOf(':')
      if (sep > 0) return { chave: item.slice(0, sep).trim(), valor: item.slice(sep + 1).trim() }
      return { chave: `Detalhe ${idx + 1}`, valor: item.trim() }
    })
    setR((a) => ({
      ...a,
      titulo: sugestao.titulo || a.titulo,
      categoria: categoriaDeScanner(sugestao.categoria) || a.categoria,
      marca: sugestao.marca || a.marca,
      specs: specsParsed.length > 0 ? specsParsed : a.specs,
    }))
    setCandidatosScanner([])
  }

  async function analisarComScanner() {
    const primeira = r.fotos[0]
    if (!primeira || escaneando) return
    setEscaneando(true)
    setAvisoScanner('Analisando foto no Scanner IA…')
    setCandidatosScanner([])
    const t0 = performance.now()
    const controle = new AbortController()
    const avisoLento = setTimeout(() => {
      setAvisoScanner('Aguardando resposta da GPU (pode levar até 10 s)…')
      console.info('[Steely Scanner] Aguardando resposta da GPU (> 3 s)…')
    }, 3000)
    const cancelamento = setTimeout(() => {
      controle.abort()
    }, 10_000)
    console.info('[Steely Scanner] Enviando foto para análise:', {
      nome: primeira.name,
      tipo: primeira.type,
      tamanhoBytes: primeira.size,
    })
    try {
      const form = new FormData()
      form.append('file', primeira)
      const media = await resultado(
        cliente.POST('/api/v1/media', {
          body: form as never,
          bodySerializer: (b) => b as unknown as FormData,
        }),
      )
      console.info('[Steely Scanner] Foto salva em /media:', media)
      const res = await api<RespostaScannerApi>(
        '/scanner/analyze',
        { parse: (v: unknown) => v as RespostaScannerApi },
        {
          method: 'POST',
          body: { mediaIds: [media.mediaId] },
          signal: controle.signal,
        },
      )
      const ms = Math.round(performance.now() - t0)
      console.groupCollapsed(
        `[Steely Scanner] ${res.decisionBand} | motivo=${res.debugReason ?? 'n/a'} | upstream=${res.upstreamStatus ?? 'n/a'} | total=${ms}ms (gpu=${res.elapsedMs ?? 'n/a'}ms)`,
      )
      console.info('Resumo:', {
        decisionBand: res.decisionBand,
        confidence: res.confidence,
        categoria: res.categoria ?? null,
        categoriaConfianca: res.categoriaConfianca ?? null,
        marca: res.marca ?? null,
        marcaConfianca: res.marcaConfianca ?? null,
        debugReason: res.debugReason ?? null,
        upstreamStatus: res.upstreamStatus ?? null,
        backendElapsedMs: res.elapsedMs ?? null,
        clientElapsedMs: ms,
        mediaId: media.mediaId,
        mediaUrl: media.url,
      })
      if (res.debugDetails?.hierarchy) {
        console.info('Hierarquia (L1–L4):', res.debugDetails.hierarchy)
      }
      const maisProvaveis = res.debugDetails?.topHypotheses?.length
        ? res.debugDetails.topHypotheses
        : res.candidates ?? []
      if (maisProvaveis.length > 0) {
        console.info('Mais prováveis (L5):')
        console.table(maisProvaveis)
      }
      if (res.debugDetails?.ocr) {
        console.info('Resultado do OCR:', res.debugDetails.ocr)
      }
      if (res.debugDetails?.pricing) {
        console.info('Cotação estimada DaaS:', res.debugDetails.pricing)
      }
      console.info('Payload completo:', res)
      if (res.decisionBand === 'CIRCUIT_OPEN_FALLBACK') {
        const motivoExplicado: Record<string, string> = {
          missing_scanner_url: 'SCANNER_API_URL não configurada no backend (Render).',
          circuit_breaker_open: 'Circuit breaker aberto após 3 falhas consecutivas (~60 s de pausa).',
          auth_rejected_401: 'Scanner local recusou o token (HTTP 401): confira SCANNER_API_TOKEN no Render.',
          auth_rejected_403: 'Scanner local recusou o token (HTTP 403): confira SCANNER_API_TOKEN no Render.',
          invalid_upstream_json: 'Resposta inválida (não-JSON) do servidor de visão.',
        }
        const explicacao =
          (res.debugReason && motivoExplicado[res.debugReason]) ||
          (res.debugReason?.startsWith('timeout_after_')
            ? `Timeout no backend (${res.debugReason}): GPU ou túnel demorou mais que o limite.`
            : res.debugReason?.startsWith('network_error:')
              ? `Erro de rede entre Render e túnel (${res.debugReason}).`
              : `Motivo técnico: ${res.debugReason ?? 'não informado'}`)
        console.warn('[Steely Scanner] Fallback ativado:', explicacao)
      }
      console.groupEnd()
      if (res.decisionBand === 'AUTO_L5' && res.sugestao) {
        aplicarSugestaoScanner({ ...res.sugestao, marca: res.marca })
        setAvisoScanner(`Peça identificada (${Math.round(res.confidence * 100)}% de confiança). Detalhes preenchidos na próxima etapa!`)
      } else if (res.decisionBand === 'TOP3_HYPOTHESES' && res.candidates?.length) {
        if (res.marca && (res.marcaConfianca ?? 0) >= 0.5) {
          setR((a) => ({ ...a, marca: res.marca || a.marca }))
        }
        setCandidatosScanner(res.candidates.slice(0, 3))
        setAvisoScanner('Encontramos algumas opções parecidas. Escolha uma abaixo ou preencha manualmente:')
      } else if (res.decisionBand === 'LOW_QUALITY_RECAPTURE') {
        setAvisoScanner(res.orientacao || 'A foto não ficou nítida para o Scanner. Tente outra foto ou preencha manualmente.')
      } else if (res.decisionBand === 'MANUAL_CURATION') {
        const catSlug = res.categoria && (res.categoriaConfianca ?? 0) >= 0.45 ? categoriaDeScanner(res.categoria) : ''
        const marcaConfiavel = res.marca && (res.marcaConfianca ?? 0) >= 0.5 ? res.marca : ''
        if (catSlug || marcaConfiavel) {
          setR((a) => ({
            ...a,
            categoria: catSlug || a.categoria,
            marca: marcaConfiavel || a.marca,
          }))
          const partes = [
            catSlug && res.categoria ? `Categoria (${res.categoria})` : '',
            marcaConfiavel ? `Marca (${marcaConfiavel})` : '',
          ].filter(Boolean)
          setAvisoScanner(`Modelo exato incerto, mas pré-preenchemos ${partes.join(' e ')}. Confira na próxima etapa.`)
        } else {
          setAvisoScanner('Não identificamos o modelo exato. Continue para preencher os detalhes manualmente.')
        }
      } else if (res.debugReason?.startsWith('auth_rejected_')) {
        setAvisoScanner('Scanner recusou autenticação (HTTP 401/403). Preencha os detalhes manualmente.')
      } else if (res.debugReason?.startsWith('timeout_after_')) {
        setAvisoScanner('Scanner demorou para responder (timeout no servidor). Preencha os detalhes manualmente.')
      } else {
        setAvisoScanner('O Scanner está indisponível agora. Você pode preencher os detalhes normalmente.')
      }
    } catch (e) {
      const ms = Math.round(performance.now() - t0)
      console.error(`[Steely Scanner] Falha após ${ms} ms:`, e)
      if (e instanceof DOMException && e.name === 'AbortError') {
        setAvisoScanner('O Scanner demorou mais de 10 s e foi cancelado. Você pode preencher manualmente.')
      } else {
        setAvisoScanner(mensagemDeErro(e, 'Não foi possível analisar a foto agora. Continue manualmente.'))
      }
    } finally {
      clearTimeout(avisoLento)
      clearTimeout(cancelamento)
      setEscaneando(false)
    }
  }

  function usarLocalizacao() {
    if (!('geolocation' in navigator)) return setErros({ local: 'Seu navegador não informa a localização. Escolha uma cidade.' })
    setLocalizando(true)
    navigator.geolocation.getCurrentPosition(
      async ({ coords }) => {
        let cidade = ''
        let estado = ''
        let bairro = ''
        try {
          const resp = await fetch(
            `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${coords.latitude}&lon=${coords.longitude}&accept-language=pt-BR`,
          )
          if (resp.ok) {
            const data = (await resp.json()) as {
              address?: {
                city?: string
                town?: string
                municipality?: string
                village?: string
                state?: string
                'ISO3166-2-lvl4'?: string
                suburb?: string
                neighbourhood?: string
              }
            }
            const addr = data.address
            if (addr) {
              cidade = addr.city || addr.town || addr.municipality || addr.village || ''
              const iso = addr['ISO3166-2-lvl4']?.split('-')[1]
              estado = ufDeEstado(iso) || ufDeEstado(addr.state)
              bairro = addr.suburb || addr.neighbourhood || ''
            }
          }
        } catch {
          // Mantém só lat/lon se o reverse geocoding falhar
        } finally {
          setLocalizando(false)
        }
        setR((a) => ({
          ...a,
          lat: coords.latitude,
          lon: coords.longitude,
          cidade: cidade || a.cidade,
          estado: estado || a.estado,
          bairro: bairro || a.bairro,
        }))
        setErros({})
      },
      () => {
        setLocalizando(false)
        setErros({ local: 'Não foi possível usar sua localização. Escolha uma cidade.' })
      },
      { timeout: 10_000 },
    )
  }

  const cat = r.categoria ? categoria(r.categoria) : null

  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-6">
      <MetaPagina titulo="Anunciar" privada />
      <header className="flex flex-col gap-4">
        <h1 ref={titulo} tabIndex={-1} className="font-title text-24 font-bold outline-none">
          Criar anúncio · {ETAPAS[etapa]}
        </h1>
        <Etapas atual={etapa} />
      </header>

      <Cartao className="flex flex-col gap-5 p-5 md:p-6">
        {etapa === 0 && (
          <>
            <p className="text-14 text-muted">Até 6 fotos. A primeira vira a capa. Removemos a localização e outros metadados das imagens.</p>
            <ul aria-label="Fotos escolhidas" className="grid grid-cols-3 gap-3">
              {r.fotos.map((f, i) => (
                <li key={`${f.name}-${i}`} className="relative aspect-square overflow-hidden rounded-md border border-line bg-raised">
                  <img src={previas[i]} alt={`Foto ${i + 1}${i === 0 ? ' (capa)' : ''}`} className="size-full object-cover" />
                  {i === 0 && <span className="absolute bottom-2 left-2 rounded-full bg-overlay px-2 py-0.5 text-11 font-medium text-brand">Capa</span>}
                  <button
                    type="button"
                    aria-label={`Remover foto ${i + 1}`}
                    onClick={() => atualizar('fotos', r.fotos.filter((_, j) => j !== i))}
                    className="touch-target absolute right-0 top-0 flex items-center justify-center text-fg"
                  >
                    <span className="flex size-7 items-center justify-center rounded-full bg-overlay">
                      <X aria-hidden="true" className="size-4" />
                    </span>
                  </button>
                </li>
              ))}
              {r.fotos.length < MAX_FOTOS && (
                <li>
                  <button
                    type="button"
                    onClick={() => entradaFotos.current?.click()}
                    aria-describedby={erros.fotos ? 'erro-fotos' : undefined}
                    className="flex aspect-square w-full flex-col items-center justify-center gap-2 rounded-md border border-dashed border-brand bg-brand-subtle text-13 font-semibold text-brand"
                  >
                    <ImagePlus aria-hidden="true" className="size-6" />
                    Adicionar fotos
                  </button>
                </li>
              )}
            </ul>
            <input
              ref={entradaFotos}
              type="file"
              accept={TIPOS_FOTO.join(',')}
              multiple
              tabIndex={-1}
              aria-label="Escolher fotos da peça"
              className="sr-only"
              onChange={(e) => {
                adicionarFotos(e.target.files)
                e.target.value = ''
              }}
            />
            {erros.fotos && (
              <p id="erro-fotos" role="alert" className="text-13 text-danger">
                {erros.fotos}
              </p>
            )}
            <CaixaInfo icon={<Info className="size-4" />}>Fotografe a peça inteira, a etiqueta com o modelo e, se houver, o defeito.</CaixaInfo>
            {disponivel('scanner') && r.fotos.length > 0 && (
              <div className="flex flex-col gap-3 rounded-md border border-brand-line bg-brand-subtle p-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <p className="text-14 font-semibold">Auto-preenchimento com Scanner IA</p>
                    <p className="text-12 text-muted">Identifica o modelo e preenche título, categoria e especificações.</p>
                  </div>
                  <Button type="button" size="sm" loading={escaneando} icon={<ScanLine aria-hidden="true" className="size-4" />} onClick={analisarComScanner}>
                    Identificar peça
                  </Button>
                </div>
                {avisoScanner && <p className="text-13 text-fg">{avisoScanner}</p>}
                {candidatosScanner.length > 0 && (
                  <div className="flex flex-col gap-2">
                    {candidatosScanner.map((c) => (
                      <button
                        key={`${c.titulo}-${c.score}`}
                        type="button"
                        onClick={() => {
                          aplicarSugestaoScanner(c)
                          setAvisoScanner(`Selecionado: ${c.titulo}. Confira na próxima etapa!`)
                        }}
                        className="flex items-center justify-between rounded-md border border-line bg-surface px-3 py-2 text-left text-13 hover:border-brand"
                      >
                        <span className="font-semibold">{c.titulo}</span>
                        <span className="text-12 text-muted">{Math.round(c.score * 100)}%</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}
          </>
        )}

        {etapa === 1 && (
          <>
            <CampoTexto label="Título" required maxLength={150} placeholder="Ex.: RTX 3060 Ti 8 GB ASUS Dual" value={r.titulo} onChange={(e) => atualizar('titulo', e.target.value)} error={erros.titulo} />
            <div className="flex flex-col gap-2">
              <RotuloCampo htmlFor="anunciar-categoria" label="Categoria" required />
              <select
                id="anunciar-categoria"
                value={r.categoria}
                onChange={(e) => atualizar('categoria', e.target.value)}
                aria-invalid={erros.categoria ? true : undefined}
                aria-describedby={erros.categoria ? 'erro-categoria' : undefined}
                className={classeEntrada}
              >
                <option value="">Escolha</option>
                {CATEGORIAS.map((c) => (
                  <option key={c.valor} value={c.valor}>
                    {c.rotulo}
                  </option>
                ))}
              </select>
              {erros.categoria && (
                <p id="erro-categoria" className="text-13 text-danger">
                  {erros.categoria}
                </p>
              )}
            </div>
            <div className="grid gap-5 md:grid-cols-2">
              <CampoTexto label="Marca" maxLength={80} value={r.marca} onChange={(e) => atualizar('marca', e.target.value)} />
              <CampoTexto label="Modelo ou SKU" maxLength={120} value={r.modelo} onChange={(e) => atualizar('modelo', e.target.value)} />
            </div>
            <fieldset className="flex flex-col gap-2">
              <legend className="mb-2 text-13 text-muted">Condição</legend>
              <div className="grid grid-cols-2 gap-2">
                {CONDICOES.map((c) => (
                  <label key={c.valor} className="flex min-h-12 cursor-pointer items-center gap-3 rounded-md border border-line bg-field px-3 text-14 has-checked:border-brand has-checked:bg-brand-subtle">
                    <input type="radio" name="condicao" value={c.valor} checked={r.condicao === c.valor} onChange={() => atualizar('condicao', c.valor)} className="size-4 accent-brand" />
                    {c.rotulo}
                  </label>
                ))}
              </div>
            </fieldset>
            <CampoArea
              label="Descrição"
              required={r.condicao === 'DEFEITO_SUCATA'}
              maxLength={4000}
              rows={4}
              value={r.descricao}
              onChange={(e) => atualizar('descricao', e.target.value)}
              error={erros.descricao}
              hint="Não coloque telefone, e-mail ou endereço."
            />
            <fieldset className="flex flex-col gap-3">
              <legend className="mb-2 text-13 text-muted">Especificações (opcional)</legend>
              {r.specs.map((s, i) => (
                <div key={i} className="grid grid-cols-[1fr_1fr_auto] items-end gap-2">
                  <CampoTexto label={`Item ${i + 1}`} placeholder="Ex.: VRAM" value={s.chave} onChange={(e) => atualizar('specs', r.specs.map((x, j) => (j === i ? { ...x, chave: e.target.value } : x)))} />
                  <CampoTexto label={`Valor ${i + 1}`} placeholder="Ex.: 8 GB GDDR6" value={s.valor} onChange={(e) => atualizar('specs', r.specs.map((x, j) => (j === i ? { ...x, valor: e.target.value } : x)))} />
                  <button
                    type="button"
                    aria-label={`Remover especificação ${i + 1}`}
                    onClick={() => atualizar('specs', r.specs.length > 1 ? r.specs.filter((_, j) => j !== i) : [{ chave: '', valor: '' }])}
                    className="touch-target flex items-center justify-center rounded-md text-icon hover:text-danger"
                  >
                    <Trash2 aria-hidden="true" className="size-4" />
                  </button>
                </div>
              ))}
              {r.specs.length < 8 && (
                <Button variant="ghost" className="self-start text-13" icon={<Plus aria-hidden="true" className="size-4" />} onClick={() => atualizar('specs', [...r.specs, { chave: '', valor: '' }])}>
                  Adicionar especificação
                </Button>
              )}
            </fieldset>
          </>
        )}

        {etapa === 2 && (
          <>
            <CampoTexto
              label="Preço (R$)"
              required
              inputMode="decimal"
              placeholder="Ex.: 1.750,00"
              value={r.preco}
              onChange={(e) => atualizar('preco', e.target.value)}
              error={erros.preco}
              hint={
                erros.preco
                  ? undefined
                  : centavosDigitados !== null && !erroDePreco(r.preco)
                  ? `Vai aparecer no anúncio como ${preco(centavosDigitados)}.`
                  : `Use vírgula para os centavos. Até ${preco(PRECO_MAXIMO_CENTAVOS)}.`
              }
            />
            {referencia.data && (
              <p className="text-13 text-muted">
                Anúncios parecidos nesta categoria: <strong className="text-fg">{preco(referencia.data.minCents)}</strong> a{' '}
                <strong className="text-fg">{preco(referencia.data.maxCents)}</strong>.
              </p>
            )}
            {precoFora && referencia.data && (
              <CaixaInfo tom="danger" role="alert">
                <span className="flex flex-col gap-3 text-fg">
                  <span>
                    {precoFora === 'abaixo'
                      ? 'Esse preço está muito abaixo do que anúncios parecidos pedem.'
                      : 'Esse preço está muito acima do que anúncios parecidos pedem.'}{' '}
                    Preços muito fora do mercado são um sinal comum de golpe, e o anúncio pode passar pela moderação antes de aparecer.
                  </span>
                  <CaixaSelecao checked={r.precoConfirmado} onCheckedChange={(v) => setR((a) => ({ ...a, precoConfirmado: v }))} error={erros.precoConfirmado}>
                    Conferi: o preço de {preco(centavosDigitados ?? 0)} está certo.
                  </CaixaSelecao>
                </span>
              </CaixaInfo>
            )}
            <div className="grid grid-cols-[1fr_6rem] gap-3">
              <CampoTexto label="Cidade" required value={r.cidade} onChange={(e) => atualizar('cidade', e.target.value)} error={erros.cidade} />
              <CampoTexto label="UF" required maxLength={2} value={r.estado} onChange={(e) => atualizar('estado', e.target.value.toUpperCase())} error={erros.estado} />
            </div>
            <CampoTexto label="Bairro" value={r.bairro} onChange={(e) => atualizar('bairro', e.target.value)} hint="Só o bairro aparece. O endereço nunca fica público." />
            <fieldset className="flex flex-col gap-3">
              <legend className="mb-2 text-13 text-muted">Localização aproximada (para a busca por distância)</legend>
              <div className="flex flex-wrap gap-2">
                <Button variant="secondary" size="sm" loading={localizando} icon={<LocateFixed aria-hidden="true" className="size-4" />} onClick={usarLocalizacao}>
                  Usar minha localização
                </Button>
                {CIDADES_REFERENCIA.map((c) => (
                  <Button
                    key={c.nome}
                    variant="secondary"
                    size="sm"
                    aria-pressed={r.lat === c.lat && r.lon === c.lon}
                    className="aria-pressed:border-brand aria-pressed:text-brand"
                    onClick={() => setR((a) => ({ ...a, lat: c.lat, lon: c.lon, cidade: a.cidade || c.nome, estado: a.estado || c.uf }))}
                  >
                    {c.nome} – {c.uf}
                  </Button>
                ))}
              </div>
              <p aria-live="polite" className={cn('text-13', erros.local ? 'text-danger' : 'text-muted')}>
                {erros.local ?? (r.lat !== null ? 'Localização definida. Quem busca vê só uma posição aproximada.' : 'Nenhuma localização escolhida.')}
              </p>
            </fieldset>
          </>
        )}

        {etapa === 3 && (
          <>
            <dl className="grid gap-3 text-14 md:grid-cols-2">
              {[
                ['Título', r.titulo],
                ['Categoria', cat?.rotulo ?? ''],
                ['Condição', rotuloCondicao(r.condicao)],
                ['Preço', preco(centavosDe(r.preco) ?? 0)],
                ['Local', `${r.bairro ? `${r.bairro}, ` : ''}${r.cidade} – ${r.estado}`],
                ['Fotos', `${r.fotos.length} de ${MAX_FOTOS}`],
              ].map(([rotulo, valor]) => (
                <div key={rotulo} className="flex flex-col gap-0.5">
                  <dt className="text-11 font-medium text-muted">{rotulo}</dt>
                  <dd>{valor}</dd>
                </div>
              ))}
            </dl>
            <CaixaSelecao checked={r.ciente} onCheckedChange={(v) => atualizar('ciente', v)} error={erros.ciente}>
              Confirmo que as informações e fotos são verdadeiras. Sou responsável pelo anúncio{disponivel('scanner') && ', mesmo com sugestões da IA'}.
            </CaixaSelecao>
            {criar.isError && (
              <CaixaInfo tom="danger" role="alert">
                <span className="text-fg">
                  {criar.error instanceof ApiError && criar.error.status === 401 ? 'Sua sessão expirou. Entre de novo para publicar.' : mensagemDeErro(criar.error, 'Não foi possível publicar.')}
                </span>
              </CaixaInfo>
            )}
          </>
        )}

        <div className="flex flex-col-reverse gap-3 border-t border-line pt-5 md:flex-row md:justify-between">
          {/* Na primeira etapa não há para onde voltar: o botão desativado só ocupava espaço. */}
          {etapa > 0 && (
            <Button variant="secondary" icon={<ChevronLeft aria-hidden="true" className="size-4" />} disabled={criar.isPending} onClick={() => setEtapa(etapa - 1)}>
              Voltar
            </Button>
          )}
          <Button className="md:ml-auto" loading={criar.isPending} icon={etapa === 3 ? <Zap aria-hidden="true" className="size-4" /> : undefined} onClick={avancar}>
            {etapa === 3 ? 'Publicar anúncio' : 'Continuar'}
          </Button>
        </div>
      </Cartao>
    </div>
  )
}

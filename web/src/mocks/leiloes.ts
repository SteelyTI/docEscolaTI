import { delay, http, HttpResponse } from 'msw'
import { ID_ANA, ID_BRUNO } from './ids'

/**
 * Simulação do motor de leilões (EDTS-417). Regras do backend (branch EDTS-410): Idempotency-Key
 * obrigatório (422); lance abaixo do mínimo (valor vigente + incremento) é recusado; lance com
 * last_seen_bid desatualizado volta BID_OUTDATED (409); quem já lidera não pode cobrir o próprio
 * lance (ALREADY_LEADING); anti-sniping: lance nos últimos 3 min empurra o fim para 3 min à frente.
 * Cada lance reserva 5 moedas (taxa_moedas_retida). Os saldos devolvidos são simulados.
 */

type Usuario = { id: string }
type Autenticar = (request: Request) => { usuario: Usuario } | null

const BASE = '*/api/v1'
const LATENCIA = import.meta.env.MODE === 'test' ? 0 : 300
const ANTI_SNIPING_MS = 3 * 60_000
const TAXA_MOEDAS = 5

type Leilao = {
  id: string; oferta_id: string; seller_id: string; titulo: string; categoria: string
  lance_inicial_centavos: number; incremento_minimo_centavos: number; valor_vigente_centavos: number
  vencedor_id: string | null; termina_em: string; prorrogacoes_anti_sniping: number; status: 'ABERTO' | 'ENCERRADO'
  realtime_channel: string; lider_id: string | null
}

const leiloes = new Map<string, Leilao>()
const lancesPorChave = new Map<string, unknown>()

function semente() {
  const agora = Date.now()
  leiloes.set('auc-demo-rtx3060', {
    id: 'auc-demo-rtx3060', oferta_id: 'an-rtx3060ti', seller_id: ID_BRUNO, titulo: 'RTX 3060 Ti 8 GB (leilão exclusivo)',
    categoria: 'gpu', lance_inicial_centavos: 80_000, incremento_minimo_centavos: 500, valor_vigente_centavos: 0,
    vencedor_id: null, termina_em: new Date(agora + 2 * 3_600_000).toISOString(), prorrogacoes_anti_sniping: 0,
    status: 'ABERTO', realtime_channel: 'realtime:auctions:auc-demo-rtx3060', lider_id: null,
  })
  leiloes.set('auc-demo-ryzen', {
    id: 'auc-demo-ryzen', oferta_id: 'an-ryzen5600', seller_id: ID_BRUNO, titulo: 'Ryzen 5 5600 com cooler (leilão encerrado)',
    categoria: 'cpu', lance_inicial_centavos: 40_000, incremento_minimo_centavos: 500, valor_vigente_centavos: 46_500,
    vencedor_id: ID_ANA, termina_em: new Date(agora - 60_000).toISOString(), prorrogacoes_anti_sniping: 0,
    status: 'ENCERRADO', realtime_channel: 'realtime:auctions:auc-demo-ryzen', lider_id: ID_ANA,
  })
}
semente()

export function reiniciarLeiloes() {
  leiloes.clear()
  lancesPorChave.clear()
  semente()
}

function problema(status: number, code: string, detail: string) {
  return HttpResponse.json(
    { type: `https://steely.dev/erros/${code.toLowerCase()}`, title: detail, status, detail, code, correlationId: crypto.randomUUID() },
    { status, headers: { 'Content-Type': 'application/problem+json' } },
  )
}

/** Forma pública do leilão: quem consulta recebe o relógio do servidor para alinhar o cronômetro. */
function publico(l: Leilao) {
  const { lider_id: _lider, ...resto } = l
  const agora = Date.now()
  const encerrado = agora >= Date.parse(l.termina_em)
  return { ...resto, status: encerrado ? 'ENCERRADO' : l.status, vencedor_id: encerrado ? (l.vencedor_id ?? l.lider_id) : null, server_now: new Date(agora).toISOString() }
}

export function handlersLeiloes(autenticar: Autenticar) {
  const quem = (request: Request) => autenticar(request)?.usuario.id ?? null

  return [
    http.get(`${BASE}/leiloes/`, async () => {
      await delay(LATENCIA)
      return HttpResponse.json([...leiloes.values()].map(publico))
    }),

    http.post(`${BASE}/leiloes/`, async ({ request }) => {
      await delay(LATENCIA)
      const id = quem(request)
      if (!id) return problema(401, 'UNAUTHENTICATED', 'Envie Authorization: Bearer <jwt>.')
      const corpo = (await request.json()) as Record<string, unknown>
      const novo: Leilao = {
        id: `auc-${crypto.randomUUID().slice(0, 10)}`, oferta_id: String(corpo.oferta_id), seller_id: id, titulo: String(corpo.titulo),
        categoria: String(corpo.categoria ?? 'gpu').toLowerCase(), lance_inicial_centavos: Number(corpo.lance_inicial_centavos),
        incremento_minimo_centavos: Number(corpo.incremento_minimo_centavos ?? 500), valor_vigente_centavos: 0, vencedor_id: null,
        termina_em: new Date(Date.now() + Number(corpo.duracao_segundos ?? 3600) * 1000).toISOString(), prorrogacoes_anti_sniping: 0,
        status: 'ABERTO', realtime_channel: '', lider_id: null,
      }
      novo.realtime_channel = `realtime:auctions:${novo.id}`
      leiloes.set(novo.id, novo)
      return HttpResponse.json(publico(novo), { status: 201 })
    }),

    http.get(`${BASE}/leiloes/:id`, async ({ params }) => {
      await delay(LATENCIA)
      const l = leiloes.get(String(params.id))
      if (!l) return problema(404, 'AUCTION_NOT_FOUND', 'Leilão não encontrado.')
      return HttpResponse.json(publico(l))
    }),

    http.post(`${BASE}/leiloes/:id/lances`, async ({ request, params }) => {
      await delay(LATENCIA)
      const id = quem(request)
      if (!id) return problema(401, 'UNAUTHENTICATED', 'Envie Authorization: Bearer <jwt>.')
      const chave = request.headers.get('Idempotency-Key')?.trim()
      if (!chave) return problema(422, 'MISSING_IDEMPOTENCY_KEY', 'Cabeçalho Idempotency-Key é obrigatório para lances.')

      const idemEscopo = `${id}:${params.id}:${chave}`
      if (lancesPorChave.has(idemEscopo)) {
        return HttpResponse.json({ ...(lancesPorChave.get(idemEscopo) as object), idempotent_replay: true })
      }

      const l = leiloes.get(String(params.id))
      if (!l) return problema(404, 'AUCTION_NOT_FOUND', 'Leilão não encontrado.')
      const corpo = (await request.json()) as { valor_centavos: number; last_seen_bid_centavos: number }
      const agora = Date.now()
      if (l.status !== 'ABERTO' || agora >= Date.parse(l.termina_em)) return problema(409, 'AUCTION_CLOSED', 'Este leilão já foi encerrado.')
      if (corpo.last_seen_bid_centavos !== l.valor_vigente_centavos) {
        return problema(409, 'BID_OUTDATED', 'O valor mudou enquanto você olhava. Confira o valor atual e tente de novo.')
      }
      if (l.lider_id === id) return problema(409, 'ALREADY_LEADING', 'Você já está na liderança deste leilão.')
      const minimo = l.valor_vigente_centavos === 0 ? l.lance_inicial_centavos : l.valor_vigente_centavos + l.incremento_minimo_centavos
      if (corpo.valor_centavos < minimo) {
        return problema(422, 'BID_BELOW_MINIMUM_INCREMENT', `O lance mínimo agora é ${(minimo / 100).toFixed(2)}.`)
      }

      let estendido = false
      if (Date.parse(l.termina_em) - agora <= ANTI_SNIPING_MS) {
        l.termina_em = new Date(agora + ANTI_SNIPING_MS).toISOString()
        l.prorrogacoes_anti_sniping += 1
        estendido = true
      }
      l.valor_vigente_centavos = corpo.valor_centavos
      l.lider_id = id

      const resposta = {
        bid_id: `bid-${crypto.randomUUID().slice(0, 8)}`, auction_id: l.id, bidder_id: id, valor_centavos: corpo.valor_centavos,
        taxa_moedas_retida: TAXA_MOEDAS, saldo_disponivel_apos: 340 - TAXA_MOEDAS, saldo_bloqueado_apos: TAXA_MOEDAS,
        status: 'LEADING', termina_em: l.termina_em, anti_sniping_extended: estendido,
        prorrogacoes_anti_sniping: l.prorrogacoes_anti_sniping, idempotent_replay: false,
      }
      lancesPorChave.set(idemEscopo, resposta)
      return HttpResponse.json(resposta, { status: 201 })
    }),
  ]
}

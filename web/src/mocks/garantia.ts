import { delay, http, HttpResponse } from 'msw'
import { marcarDisputaNoPedido, obterPedido, papelDe } from './negocios'

/**
 * Simulação de garantia, disputas, laudos, arbitragem e denúncias (EDTS-470). Regras:
 * garantia só em pedido IN_CUSTODY e do comprador (STY031); laudo vazio vira
 * 422 EVIDENCE_INCOMPLETE (STY031-RN03); moderação só para papel MODERATOR; decisão de
 * arbitragem muda o pedido (REFUNDED ou liberado). Premissa: prazo de resposta do vendedor de 3 dias.
 */

type Usuario = { id: string }
type Autenticar = (request: Request) => { usuario: Usuario } | null

const BASE = '*/api/v1'
const LATENCIA = import.meta.env.MODE === 'test' ? 0 : 250
const DIAS = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString()
const agora = () => new Date().toISOString()

type Disputa = {
  id: string; orderId: string; buyerId: string; sellerId: string; openedBy: string; reason: string; description: string
  status: string; escalationLevel: number; createdAt: string; responseDeadline: string; updatedAt: string | null
  resolutionNotes: string | null; resolvedAt: string | null; escalationRequestDeadline: string | null
}
type Laudo = { id: string; disputeId: string; submittedBy: string; relato: string; videoUrl: string; serialNumberInformed: string; serialNumberMatches: boolean | null; photoUrls: string[]; createdAt: string }
type Decisao = Record<string, unknown> & { id: string; disputeId: string }
type Denuncia = { id: string; reporterId: string; reportedUserId: string; reason: string; description: string; createdAt: string; evidenceUrls: string[]; orderId: string | null; status: string; moderatorId: string | null; resolutionNotes: string | null; resolvedAt: string | null }

const disputas = new Map<string, Disputa>()
const laudos = new Map<string, Laudo[]>()
const decisoes = new Map<string, Decisao>()
const denuncias = new Map<string, Denuncia>()

export function reiniciarGarantia() {
  disputas.clear()
  laudos.clear()
  decisoes.clear()
  denuncias.clear()
}

function problema(status: number, code: string, detail: string, errors: unknown[] = []) {
  return HttpResponse.json(
    { type: `https://steely.app/problems/${code.toLowerCase()}`, title: detail, status, detail, code, correlationId: crypto.randomUUID(), errors },
    { status, headers: { 'Content-Type': 'application/problem+json' } },
  )
}

export function handlersGarantia(autenticar: Autenticar) {
  const quem = (request: Request) => autenticar(request)?.usuario.id ?? null
  const semLogin = () => problema(401, 'UNAUTHENTICATED', 'Envie Authorization: Bearer <jwt>.')
  const moderador = (request: Request) => {
    const id = quem(request)
    if (!id) return { erro: semLogin() }
    if (papelDe(id) !== 'MODERATOR') return { erro: problema(403, 'FORBIDDEN', 'Só a equipe de moderação acessa esta área.') }
    return { id }
  }
  const visiveis = (id: string) => [...disputas.values()].filter((d) => d.buyerId === id || d.sellerId === id)

  function abrir(request: Request, motivo: 'DEVOLUCAO' | 'RECLAMACAO', corpo: { orderId: string; descricao: string }) {
    return (async () => {
      const id = quem(request)
      if (!id) return semLogin()
      const pedido = obterPedido(corpo.orderId)
      if (!pedido) return problema(404, 'ORDER_NOT_FOUND', 'Pedido não encontrado.')
      if (motivo === 'DEVOLUCAO' && pedido.buyerId !== id) return problema(403, 'FORBIDDEN', 'Só o comprador pede garantia.')
      if (pedido.buyerId !== id && pedido.sellerId !== id) return problema(403, 'FORBIDDEN', 'Pedido de outra pessoa.')
      if (pedido.status !== 'IN_CUSTODY') return problema(409, 'WARRANTY_WINDOW_CLOSED', 'A garantia só pode ser pedida depois da entrega, durante os 7 dias.')
      if ([...disputas.values()].some((d) => d.orderId === pedido.id && d.status !== 'ENCERRADA' && d.status !== 'RESOLVIDA_VENDEDOR' && d.status !== 'RESOLVIDA_COMPRADOR')) {
        return problema(409, 'DISPUTE_ALREADY_OPEN', 'Já existe uma disputa aberta para este pedido.')
      }
      const d: Disputa = {
        id: `dsp-${crypto.randomUUID().slice(0, 8)}`,
        orderId: pedido.id as string,
        buyerId: pedido.buyerId as string,
        sellerId: pedido.sellerId as string,
        openedBy: id,
        reason: motivo,
        description: corpo.descricao,
        status: 'ABERTA',
        escalationLevel: 0,
        createdAt: agora(),
        responseDeadline: DIAS(3),
        updatedAt: null,
        resolutionNotes: null,
        resolvedAt: null,
        escalationRequestDeadline: null,
      }
      disputas.set(d.id, d)
      marcarDisputaNoPedido(pedido.id as string, 'EM_DISPUTA')
      return HttpResponse.json(d, { status: 201 })
    })()
  }

  return [
    http.post(`${BASE}/garantia/solicitacoes`, async ({ request }) => {
      await delay(LATENCIA)
      return abrir(request, 'DEVOLUCAO', (await request.json()) as { orderId: string; descricao: string })
    }),

    http.post(`${BASE}/disputas`, async ({ request }) => {
      await delay(LATENCIA)
      return abrir(request, 'RECLAMACAO', (await request.json()) as { orderId: string; descricao: string })
    }),

    http.get(`${BASE}/disputas`, async ({ request }) => {
      await delay(LATENCIA)
      const id = quem(request)
      if (!id) return semLogin()
      return HttpResponse.json(visiveis(id))
    }),

    http.get(`${BASE}/disputas/:id`, async ({ request, params }) => {
      await delay(LATENCIA)
      const id = quem(request)
      if (!id) return semLogin()
      const d = disputas.get(String(params.id))
      if (!d || (d.buyerId !== id && d.sellerId !== id)) return problema(404, 'DISPUTE_NOT_FOUND', 'Disputa não encontrada.')
      return HttpResponse.json(d)
    }),

    http.post(`${BASE}/disputas/:id/laudos`, async ({ request, params }) => {
      await delay(LATENCIA)
      const id = quem(request)
      if (!id) return semLogin()
      const d = disputas.get(String(params.id))
      if (!d || (d.buyerId !== id && d.sellerId !== id)) return problema(404, 'DISPUTE_NOT_FOUND', 'Disputa não encontrada.')
      const corpo = (await request.json()) as { relato?: string; videoUrl?: string; serialNumberInformed?: string; photoUrls?: string[] }
      const vazio = !corpo.relato?.trim() && !corpo.videoUrl && !corpo.serialNumberInformed && !(corpo.photoUrls?.length)
      if (vazio) {
        return problema(422, 'EVIDENCE_INCOMPLETE', 'Envie relato, vídeo, número de série ou fotos do defeito para complementar a garantia.')
      }
      const laudo: Laudo = {
        id: `lau-${crypto.randomUUID().slice(0, 8)}`,
        disputeId: d.id,
        submittedBy: id,
        relato: corpo.relato ?? '',
        videoUrl: corpo.videoUrl ?? '',
        serialNumberInformed: corpo.serialNumberInformed ?? '',
        serialNumberMatches: null,
        photoUrls: corpo.photoUrls ?? [],
        createdAt: agora(),
      }
      laudos.set(d.id, [...(laudos.get(d.id) ?? []), laudo])
      return HttpResponse.json(laudo, { status: 201 })
    }),

    http.get(`${BASE}/disputas/:id/laudos`, async ({ request, params }) => {
      await delay(LATENCIA)
      const id = quem(request)
      if (!id) return semLogin()
      return HttpResponse.json(laudos.get(String(params.id)) ?? [])
    }),

    http.post(`${BASE}/disputas/:id/escalonar`, async ({ request, params }) => {
      await delay(LATENCIA)
      const id = quem(request)
      if (!id) return semLogin()
      const d = disputas.get(String(params.id))
      if (!d || (d.buyerId !== id && d.sellerId !== id)) return problema(404, 'DISPUTE_NOT_FOUND', 'Disputa não encontrada.')
      if (d.escalationLevel >= 1) return problema(409, 'ALREADY_ESCALATED', 'A disputa já foi escalonada.')
      d.escalationLevel = 1
      d.status = 'AGUARDANDO_DUPLA_APROVACAO'
      d.updatedAt = agora()
      return HttpResponse.json(d)
    }),

    // ---------------- Arbitragem (moderação) ----------------
    http.get(`${BASE}/arbitragem/fila`, async ({ request }) => {
      await delay(LATENCIA)
      const m = moderador(request)
      if ('erro' in m) return m.erro
      return HttpResponse.json([...disputas.values()].filter((d) => !decisoes.has(d.id) && d.status !== 'ENCERRADA'))
    }),

    http.get(`${BASE}/arbitragem/disputas/:id`, async ({ request, params }) => {
      await delay(LATENCIA)
      const m = moderador(request)
      if ('erro' in m) return m.erro
      return HttpResponse.json(decisoes.get(String(params.id)) ?? null)
    }),

    http.post(`${BASE}/arbitragem/disputas/:id/decisoes`, async ({ request, params }) => {
      await delay(LATENCIA)
      const m = moderador(request)
      if ('erro' in m) return m.erro
      const d = disputas.get(String(params.id))
      if (!d) return problema(404, 'DISPUTE_NOT_FOUND', 'Disputa não encontrada.')
      if (decisoes.has(d.id)) return problema(409, 'DECISION_ALREADY_EXISTS', 'Esta disputa já tem decisão.')
      const corpo = (await request.json()) as { outcome: 'REFUND_BUYER' | 'RELEASE_SELLER'; motivo: string; rubrica?: Record<string, unknown> }
      const reembolso = corpo.outcome === 'REFUND_BUYER'
      const decisao: Decisao = {
        id: `dec-${crypto.randomUUID().slice(0, 8)}`,
        disputeId: d.id,
        orderId: d.orderId,
        decisionType: 'MODERADOR',
        outcome: corpo.outcome,
        amountCents: 0,
        reason: corpo.motivo,
        rubricCriteria: corpo.rubrica ?? {},
        requiresDualApproval: false,
        escalationLevel: d.escalationLevel,
        moderator1Id: m.id,
        moderator2Id: null,
        finalized: true,
        decidedAt: agora(),
        finalizedAt: agora(),
      }
      decisoes.set(d.id, decisao)
      d.status = reembolso ? 'RESOLVIDA_COMPRADOR' : 'RESOLVIDA_VENDEDOR'
      d.resolutionNotes = corpo.motivo
      d.resolvedAt = agora()
      d.updatedAt = agora()
      marcarDisputaNoPedido(d.orderId, reembolso ? 'REFUNDED' : 'COMPLETED')
      return HttpResponse.json(decisao, { status: 201 })
    }),

    // ---------------- Denúncias ----------------
    http.post(`${BASE}/denuncias`, async ({ request }) => {
      await delay(LATENCIA)
      const id = quem(request)
      if (!id) return semLogin()
      const c = (await request.json()) as { reportedUserId: string; reason: string; description: string; evidenceUrls?: string[]; orderId?: string }
      if (c.reportedUserId === id) return problema(422, 'SELF_REPORT', 'Você não pode denunciar a si mesmo.')
      const d: Denuncia = {
        id: `den-${crypto.randomUUID().slice(0, 8)}`,
        reporterId: id,
        reportedUserId: c.reportedUserId,
        reason: c.reason,
        description: c.description,
        createdAt: agora(),
        evidenceUrls: c.evidenceUrls ?? [],
        orderId: c.orderId ?? null,
        status: 'ABERTA',
        moderatorId: null,
        resolutionNotes: null,
        resolvedAt: null,
      }
      denuncias.set(d.id, d)
      return HttpResponse.json(d, { status: 201 })
    }),

    http.get(`${BASE}/denuncias`, async ({ request }) => {
      await delay(LATENCIA)
      const id = quem(request)
      if (!id) return semLogin()
      return HttpResponse.json([...denuncias.values()].filter((d) => d.reporterId === id))
    }),

    http.get(`${BASE}/denuncias/fila`, async ({ request }) => {
      await delay(LATENCIA)
      const m = moderador(request)
      if ('erro' in m) return m.erro
      return HttpResponse.json([...denuncias.values()].filter((d) => d.status === 'ABERTA' || d.status === 'EM_ANALISE'))
    }),

    http.get(`${BASE}/denuncias/:id`, async ({ request, params }) => {
      await delay(LATENCIA)
      const id = quem(request)
      if (!id) return semLogin()
      const d = denuncias.get(String(params.id))
      if (!d || (d.reporterId !== id && papelDe(id) !== 'MODERATOR')) return problema(404, 'COMPLAINT_NOT_FOUND', 'Denúncia não encontrada.')
      return HttpResponse.json(d)
    }),

    http.post(`${BASE}/denuncias/:id/decisao`, async ({ request, params }) => {
      await delay(LATENCIA)
      const m = moderador(request)
      if ('erro' in m) return m.erro
      const d = denuncias.get(String(params.id))
      if (!d) return problema(404, 'COMPLAINT_NOT_FOUND', 'Denúncia não encontrada.')
      const corpo = (await request.json()) as { procedente: boolean; motivo: string }
      d.status = corpo.procedente ? 'PROCEDENTE' : 'IMPROCEDENTE'
      d.moderatorId = m.id
      d.resolutionNotes = corpo.motivo
      d.resolvedAt = agora()
      return HttpResponse.json(d)
    }),

    http.post(`${BASE}/denuncias/:id/sancao`, async ({ request, params }) => {
      await delay(LATENCIA)
      const m = moderador(request)
      if ('erro' in m) return m.erro
      const d = denuncias.get(String(params.id))
      if (!d) return problema(404, 'COMPLAINT_NOT_FOUND', 'Denúncia não encontrada.')
      if (d.status !== 'PROCEDENTE') return problema(409, 'COMPLAINT_NOT_UPHELD', 'Só denúncias procedentes geram sanção.')
      const corpo = (await request.json()) as { tipo: string; motivo: string; diasSuspensao?: number }
      return HttpResponse.json(
        {
          id: `san-${crypto.randomUUID().slice(0, 8)}`,
          userId: d.reportedUserId,
          type: corpo.tipo,
          reason: corpo.motivo,
          moderator1Id: m.id,
          appliedAt: agora(),
          complaintId: d.id,
          expiresAt: corpo.tipo === 'TEMP_SUSPENSION' && corpo.diasSuspensao ? DIAS(corpo.diasSuspensao) : null,
          requiresDualApproval: corpo.tipo === 'PERMANENT_BAN',
          moderator2Id: null,
          finalized: corpo.tipo !== 'PERMANENT_BAN',
        },
        { status: 201 },
      )
    }),
  ]
}

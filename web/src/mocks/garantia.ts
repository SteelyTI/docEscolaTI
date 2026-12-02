import { delay, http, HttpResponse } from 'msw'
import { abrirDisputaNoPedido, encerrarDisputaNoPedido, obterPedido, papelDe } from './negocios'

/**
 * Simulação de garantia, disputas, laudos, arbitragem e denúncias, seguindo as regras do backend
 * (EDTS-470: app/services/disputes.py e complaints.py), para o web não passar na simulação e
 * falhar no servidor:
 * - POSTs exigem Idempotency-Key (ADR-14);
 * - só o comprador abre, depois da entrega e dentro de 7 dias;
 * - o laudo exige relato, vídeo e número de série (STY031-RN03);
 * - estorno ou valor acima de R$ 500 exige dois moderadores (ADR-06);
 * - escalamento só depois de uma decisão, em até 10 dias (STY034);
 * - sanção só com denúncia procedente; banimento definitivo exige dois moderadores (STY050-RN03).
 */

type Usuario = { id: string }
type Autenticar = (request: Request) => { usuario: Usuario } | null

const BASE = '*/api/v1'
const LATENCIA = import.meta.env.MODE === 'test' ? 0 : 250
const DIA = 86_400_000
const LIMIAR_DUPLA_CENTAVOS = 50_000
const DIAS = (n: number) => new Date(Date.now() + n * DIA).toISOString()
const agora = () => new Date().toISOString()

type Disputa = {
  id: string; orderId: string; buyerId: string; sellerId: string; openedBy: string; reason: string; description: string
  status: string; escalationLevel: number; createdAt: string; responseDeadline: string; updatedAt: string | null
  resolutionNotes: string | null; resolvedAt: string | null; escalationRequestDeadline: string | null
}
type Laudo = { id: string; disputeId: string; submittedBy: string; relato: string; videoUrl: string; serialNumberInformed: string; serialNumberMatches: boolean | null; photoUrls: string[]; createdAt: string }
type Decisao = {
  id: string; disputeId: string; orderId: string; decisionType: string; outcome: 'REFUND_BUYER' | 'RELEASE_SELLER'; amountCents: number; reason: string
  rubricCriteria: Record<string, unknown>; requiresDualApproval: boolean; escalationLevel: number; moderator1Id: string; moderator2Id: string | null
  finalized: boolean; decidedAt: string; finalizedAt: string | null
}
type Denuncia = { id: string; reporterId: string; reportedUserId: string; reason: string; description: string; createdAt: string; evidenceUrls: string[]; orderId: string | null; status: string; moderatorId: string | null; resolutionNotes: string | null; resolvedAt: string | null }
type Sancao = { id: string; userId: string; type: string; reason: string; moderator1Id: string; appliedAt: string; complaintId: string; expiresAt: string | null; requiresDualApproval: boolean; moderator2Id: string | null; finalized: boolean }

const disputas = new Map<string, Disputa>()
const laudos = new Map<string, Laudo[]>()
const decisoes = new Map<string, Decisao>()
const denuncias = new Map<string, Denuncia>()
const sancoes: Sancao[] = []

export function reiniciarGarantia() {
  disputas.clear()
  laudos.clear()
  decisoes.clear()
  denuncias.clear()
  sancoes.length = 0
}

/** A exclusão de conta é bloqueada com reclamação em andamento (STY010-RN01, ADR-07). */
export function temDisputaAberta(usuarioId: string) {
  return [...disputas.values()].some((d) => (d.buyerId === usuarioId || d.sellerId === usuarioId) && !resolvida(d))
}

const resolvida = (d: Disputa) => d.status === 'RESOLVIDA_COMPRADOR' || d.status === 'RESOLVIDA_VENDEDOR' || d.status === 'ENCERRADA'

function problema(status: number, code: string, detail: string, errors: unknown[] = []) {
  return HttpResponse.json(
    { type: `https://steely.app/problems/${code.toLowerCase().replace(/_/g, '-')}`, title: detail, status, detail, code, correlationId: crypto.randomUUID(), errors },
    { status, headers: { 'Content-Type': 'application/problem+json' } },
  )
}

export function handlersGarantia(autenticar: Autenticar) {
  const quem = (request: Request) => autenticar(request)?.usuario.id ?? null
  const semLogin = () => problema(401, 'UNAUTHENTICATED', 'Envie Authorization: Bearer <jwt>.')
  const semChave = (request: Request) =>
    request.headers.get('Idempotency-Key') ? null : problema(400, 'IDEMPOTENCY_KEY_REQUIRED', 'O cabeçalho Idempotency-Key (UUID v4) é obrigatório.')
  const moderador = (request: Request) => {
    const id = quem(request)
    if (!id) return { erro: semLogin() }
    if (papelDe(id) !== 'moderador') return { erro: problema(403, 'MODERATOR_ROLE_REQUIRED', 'Esta ação é restrita à mesa de arbitragem.') }
    return { id }
  }
  /** Disputa visível só para as partes (o backend responde 404 para os demais, inclusive moderadores). */
  const daParte = (request: Request, disputaId: unknown) => {
    const id = quem(request)
    if (!id) return { erro: semLogin() }
    const d = disputas.get(String(disputaId))
    if (!d || (d.buyerId !== id && d.sellerId !== id)) return { erro: problema(404, 'NOT_FOUND', 'Disputa não encontrada.') }
    return { id, d }
  }

  async function abrir(request: Request, motivo: 'DEVOLUCAO' | 'RECLAMACAO') {
    await delay(LATENCIA)
    const faltaChave = semChave(request)
    if (faltaChave) return faltaChave
    const id = quem(request)
    if (!id) return semLogin()
    const corpo = (await request.json()) as { orderId: string; descricao: string }
    if ((corpo.descricao ?? '').trim().length < 10) return problema(422, 'VALIDATION_ERROR', 'Um ou mais campos são inválidos.')
    const pedido = obterPedido(corpo.orderId)
    if (!pedido || (pedido.buyerId !== id && pedido.sellerId !== id)) return problema(404, 'NOT_FOUND', 'Pedido não encontrado.')
    if (pedido.buyerId !== id) return problema(403, 'FORBIDDEN', 'Só o comprador pode abrir garantia ou disputa.')
    const entregue = pedido.deliveredAt as string | null
    if (!entregue) return problema(409, 'CONFLICT', 'A garantia só começa a contar depois da entrega confirmada.')
    if ([...disputas.values()].some((d) => d.orderId === pedido.id && !resolvida(d))) return problema(409, 'DISPUTE_ALREADY_OPEN', 'Já existe uma disputa em aberto.')
    if (Date.now() > Date.parse(entregue) + 7 * DIA) return problema(422, 'DISPUTE_WINDOW_EXPIRED', 'A garantia de 7 dias já terminou.')
    const d: Disputa = {
      id: `dsp-${crypto.randomUUID().slice(0, 8)}`,
      orderId: pedido.id,
      buyerId: pedido.buyerId,
      sellerId: pedido.sellerId,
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
    abrirDisputaNoPedido(pedido.id, motivo === 'DEVOLUCAO' ? 'Garantia solicitada' : 'Reclamação aberta')
    return HttpResponse.json(d, { status: 201 })
  }

  return [
    http.post(`${BASE}/garantia/solicitacoes`, ({ request }) => abrir(request, 'DEVOLUCAO')),
    http.post(`${BASE}/disputas`, ({ request }) => abrir(request, 'RECLAMACAO')),

    http.get(`${BASE}/disputas`, async ({ request }) => {
      await delay(LATENCIA)
      const id = quem(request)
      if (!id) return semLogin()
      return HttpResponse.json([...disputas.values()].filter((d) => d.buyerId === id || d.sellerId === id))
    }),

    http.get(`${BASE}/disputas/:id`, async ({ request, params }) => {
      await delay(LATENCIA)
      const acesso = daParte(request, params.id)
      return 'erro' in acesso ? acesso.erro : HttpResponse.json(acesso.d)
    }),

    http.post(`${BASE}/disputas/:id/laudos`, async ({ request, params }) => {
      await delay(LATENCIA)
      const faltaChave = semChave(request)
      if (faltaChave) return faltaChave
      const acesso = daParte(request, params.id)
      if ('erro' in acesso) return acesso.erro
      const { id, d } = acesso
      if (!['ABERTA', 'EM_MEDIACAO', 'EM_ANALISE_TECNICA'].includes(d.status)) return problema(409, 'DISPUTE_NOT_OPEN', 'Esta disputa já foi decidida.')
      const corpo = (await request.json()) as { relato?: string; videoUrl?: string; serialNumberInformed?: string; photoUrls?: string[] }
      if (!corpo.relato?.trim() || !corpo.videoUrl?.trim() || !corpo.serialNumberInformed?.trim()) {
        return problema(422, 'EVIDENCE_INCOMPLETE', 'Relato, vídeo e número de série são obrigatórios (STY031-RN03); complemente o pedido.')
      }
      const laudo: Laudo = {
        id: `lau-${crypto.randomUUID().slice(0, 8)}`,
        disputeId: d.id,
        submittedBy: id,
        relato: corpo.relato,
        videoUrl: corpo.videoUrl,
        serialNumberInformed: corpo.serialNumberInformed,
        serialNumberMatches: null,
        photoUrls: corpo.photoUrls ?? [],
        createdAt: agora(),
      }
      laudos.set(d.id, [...(laudos.get(d.id) ?? []), laudo])
      d.status = 'EM_ANALISE_TECNICA'
      d.updatedAt = agora()
      return HttpResponse.json(laudo, { status: 201 })
    }),

    http.get(`${BASE}/disputas/:id/laudos`, async ({ request, params }) => {
      await delay(LATENCIA)
      const acesso = daParte(request, params.id)
      return 'erro' in acesso ? acesso.erro : HttpResponse.json(laudos.get(acesso.d.id) ?? [])
    }),

    http.post(`${BASE}/disputas/:id/escalonar`, async ({ request, params }) => {
      await delay(LATENCIA)
      const faltaChave = semChave(request)
      if (faltaChave) return faltaChave
      const acesso = daParte(request, params.id)
      if ('erro' in acesso) return acesso.erro
      const { d } = acesso
      if (d.status !== 'RESOLVIDA_COMPRADOR' && d.status !== 'RESOLVIDA_VENDEDOR') return problema(409, 'ESCALATION_NOT_ALLOWED', 'Só dá para escalar após uma decisão.')
      if (d.escalationLevel >= 2) return problema(409, 'ESCALATION_NOT_ALLOWED', 'Já está no segundo nível de atendimento.')
      if (!d.escalationRequestDeadline || Date.now() > Date.parse(d.escalationRequestDeadline)) return problema(409, 'ESCALATION_WINDOW_CLOSED', 'O prazo para pedir escalamento acabou.')
      d.escalationLevel = 2
      d.status = 'EM_ANALISE_TECNICA'
      d.resolvedAt = null
      d.escalationRequestDeadline = null
      d.updatedAt = agora()
      decisoes.delete(d.id)
      return HttpResponse.json(d)
    }),

    // ---------------- Arbitragem (moderação) ----------------
    http.get(`${BASE}/arbitragem/fila`, async ({ request }) => {
      await delay(LATENCIA)
      const m = moderador(request)
      if ('erro' in m) return m.erro
      return HttpResponse.json([...disputas.values()].filter((d) => !resolvida(d)))
    }),

    http.get(`${BASE}/arbitragem/disputas/:id`, async ({ request, params }) => {
      await delay(LATENCIA)
      const m = moderador(request)
      if ('erro' in m) return m.erro
      return HttpResponse.json(decisoes.get(String(params.id)) ?? null)
    }),

    http.post(`${BASE}/arbitragem/disputas/:id/decisoes`, async ({ request, params }) => {
      await delay(LATENCIA)
      const faltaChave = semChave(request)
      if (faltaChave) return faltaChave
      const m = moderador(request)
      if ('erro' in m) return m.erro
      const d = disputas.get(String(params.id))
      if (!d) return problema(404, 'NOT_FOUND', 'Disputa não encontrada.')
      if (resolvida(d)) return problema(409, 'DECISION_ALREADY_FINALIZED', 'Esta disputa já foi decidida.')
      const corpo = (await request.json()) as { outcome: 'REFUND_BUYER' | 'RELEASE_SELLER'; motivo: string; rubrica?: Record<string, unknown> }
      let decisao = decisoes.get(d.id)
      if (!decisao) {
        const valor = Number(obterPedido(d.orderId)?.amountCents ?? 0)
        const dupla = corpo.outcome === 'REFUND_BUYER' || valor > LIMIAR_DUPLA_CENTAVOS
        decisao = {
          id: `dec-${crypto.randomUUID().slice(0, 8)}`,
          disputeId: d.id,
          orderId: d.orderId,
          decisionType: 'MODERADOR',
          outcome: corpo.outcome,
          amountCents: valor,
          reason: corpo.motivo,
          rubricCriteria: corpo.rubrica ?? {},
          requiresDualApproval: dupla,
          escalationLevel: d.escalationLevel,
          moderator1Id: m.id,
          moderator2Id: null,
          finalized: !dupla,
          decidedAt: agora(),
          finalizedAt: dupla ? null : agora(),
        }
        decisoes.set(d.id, decisao)
        if (dupla) {
          d.status = 'AGUARDANDO_DUPLA_APROVACAO'
          d.updatedAt = agora()
          return HttpResponse.json(decisao)
        }
      } else {
        if (decisao.moderator1Id === m.id) return problema(403, 'DISTINCT_SECOND_MODERATOR_REQUIRED', 'O segundo aprovador precisa ser um moderador diferente (R-04).')
        decisao.moderator2Id = m.id
        decisao.finalized = true
        decisao.finalizedAt = agora()
      }
      const reembolso = decisao.outcome === 'REFUND_BUYER'
      d.status = reembolso ? 'RESOLVIDA_COMPRADOR' : 'RESOLVIDA_VENDEDOR'
      d.resolutionNotes = decisao.reason
      d.resolvedAt = agora()
      d.updatedAt = agora()
      d.escalationRequestDeadline = DIAS(10)
      encerrarDisputaNoPedido(d.orderId, reembolso)
      return HttpResponse.json(decisao)
    }),

    // ---------------- Denúncias ----------------
    http.post(`${BASE}/denuncias`, async ({ request }) => {
      await delay(LATENCIA)
      const faltaChave = semChave(request)
      if (faltaChave) return faltaChave
      const id = quem(request)
      if (!id) return semLogin()
      const c = (await request.json()) as { reportedUserId: string; reason: string; description: string; evidenceUrls?: string[]; orderId?: string }
      if (c.reportedUserId === id) return problema(422, 'VALIDATION_ERROR', 'Não é possível denunciar a si mesmo.')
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

    http.post(`${BASE}/denuncias/:id/decisao`, async ({ request, params }) => {
      await delay(LATENCIA)
      const faltaChave = semChave(request)
      if (faltaChave) return faltaChave
      const m = moderador(request)
      if ('erro' in m) return m.erro
      const d = denuncias.get(String(params.id))
      if (!d) return problema(404, 'NOT_FOUND', 'Denúncia não encontrada.')
      if (d.status !== 'ABERTA' && d.status !== 'EM_ANALISE') return problema(409, 'CONFLICT', 'Esta denúncia já foi julgada.')
      const corpo = (await request.json()) as { procedente: boolean; motivo: string }
      d.status = corpo.procedente ? 'PROCEDENTE' : 'IMPROCEDENTE'
      d.moderatorId = m.id
      d.resolutionNotes = corpo.motivo
      d.resolvedAt = agora()
      return HttpResponse.json(d)
    }),

    http.post(`${BASE}/denuncias/:id/sancao`, async ({ request, params }) => {
      await delay(LATENCIA)
      const faltaChave = semChave(request)
      if (faltaChave) return faltaChave
      const m = moderador(request)
      if ('erro' in m) return m.erro
      const d = denuncias.get(String(params.id))
      if (!d) return problema(404, 'NOT_FOUND', 'Denúncia não encontrada.')
      if (d.status !== 'PROCEDENTE') return problema(422, 'COMPLAINT_NOT_PROCEDENTE', 'Só é possível sancionar depois de julgar a denúncia procedente.')
      const corpo = (await request.json()) as { tipo: string; motivo: string; diasSuspensao?: number }
      const pendente = sancoes.find((s) => s.complaintId === d.id && s.type === corpo.tipo && !s.finalized)
      if (pendente) {
        if (pendente.moderator1Id === m.id) return problema(403, 'DISTINCT_SECOND_MODERATOR_REQUIRED', 'O segundo aprovador precisa ser um moderador diferente (STY050-RN03).')
        pendente.moderator2Id = m.id
        pendente.finalized = true
        return HttpResponse.json(pendente, { status: 201 })
      }
      const dupla = corpo.tipo === 'PERMANENT_BAN'
      const sancao: Sancao = {
        id: `san-${crypto.randomUUID().slice(0, 8)}`,
        userId: d.reportedUserId,
        type: corpo.tipo,
        reason: corpo.motivo,
        moderator1Id: m.id,
        appliedAt: agora(),
        complaintId: d.id,
        expiresAt: corpo.tipo === 'TEMP_SUSPENSION' ? DIAS(corpo.diasSuspensao ?? 30) : null,
        requiresDualApproval: dupla,
        moderator2Id: null,
        finalized: !dupla,
      }
      sancoes.push(sancao)
      return HttpResponse.json(sancao, { status: 201 })
    }),
  ]
}

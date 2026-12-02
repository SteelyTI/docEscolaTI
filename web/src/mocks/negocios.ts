import { delay, http, HttpResponse } from 'msw'
import { obterAnuncio } from './anuncios'
import { db } from './db'
import { ID_ANA, ID_BRUNO, ID_CARLA } from './ids'

/**
 * Simulação de carteira, checkout, pedidos, propostas, chat, encontros e notificações, no
 * formato dos contratos em src/api/contratos.ts (EDTS-411). Regras de negócio das ações
 * (valores, prazos e transições) seguem os enums e os nomes dos módulos do backend.
 * Premissas (não estão em nenhum contrato ainda): 1 moeda = R$ 0,10; garantia de 7 dias;
 * prazo de 24 h para propostas e para confirmar o encontro; código de entrega de demonstração 123456.
 */

type Usuario = { id: string }
type Autenticar = (request: Request) => { usuario: Usuario } | null

const BASE = '*/api/v1'
const LATENCIA = import.meta.env.MODE === 'test' ? 0 : 250
const VALOR_MOEDA_CENTAVOS = 10
const CODIGO_DEMO = '123456'
const HORA = 3_600_000

const agora = () => new Date().toISOString()
const emHoras = (h: number) => new Date(Date.now() + h * HORA).toISOString()
const eventos = (...lista: Array<[string, string]>) => lista.map(([code, label]) => ({ code, label, at: agora() }))

type Carteira = { moedas: number; saldoCentavos: number; vendasEmCustodia: number; comprasEmCustodia: number }
type Lanc = { id: string; currency: 'COINS' | 'BRL'; type: string; category: string; description: string; amount: number; createdAt: string }
type Pedido = Record<string, unknown> & { id: string; buyerId: string; sellerId: string; status: string; timeline: unknown[]; meetup: unknown }
type Proposta = Record<string, unknown> & { id: string; offerId: string; buyerId: string; sellerId: string; status: string; awaiting: string; counterRounds: number; amountCents: number }
type Mensagem = { id: string; chatId: string; senderId: string; content: string; createdAt: string; readAt: string | null }
type Chat = Record<string, unknown> & { id: string; offerId: string; buyerId: string; sellerId: string; mensagens: Mensagem[] }
type Notif = { id: string; category: string; title: string; body: string; readAt: string | null; createdAt: string; type: string; referenceType: null; referenceId: null }

const carteiras = new Map<string, Carteira>()
const lancamentos = new Map<string, Lanc[]>()
const pedidos = new Map<string, Pedido>()
const propostas = new Map<string, Proposta>()
const chats = new Map<string, Chat>()
const notificacoes = new Map<string, Notif[]>()
const qrs = new Map<string, { jti: string }>()
type Avaliacao = { id: string; orderId: string; reviewerId: string; reviewedId: string; rating: number; tags: string[]; comment: string; createdAt: string }
const avaliacoes = new Map<string, Avaliacao>()

function carteiraDe(id: string): Carteira {
  let c = carteiras.get(id)
  if (!c) {
    c = { moedas: id === ID_ANA ? 340 : 0, saldoCentavos: 0, vendasEmCustodia: 0, comprasEmCustodia: 0 }
    carteiras.set(id, c)
  }
  return c
}

function lancar(id: string, lanc: Omit<Lanc, 'id' | 'createdAt'>) {
  const lista = lancamentos.get(id) ?? []
  lista.unshift({ ...lanc, id: `lan-${crypto.randomUUID().slice(0, 8)}`, createdAt: agora() })
  lancamentos.set(id, lista)
}

function notificar(id: string, titulo: string, corpo: string, categoria = 'NEGOCIACOES') {
  const lista = notificacoes.get(id) ?? []
  lista.unshift({ id: `not-${crypto.randomUUID().slice(0, 8)}`, category: categoria, title: titulo, body: corpo, readAt: null, createdAt: agora(), type: categoria, referenceType: null, referenceId: null })
  notificacoes.set(id, lista)
}

function carteiraJson(id: string) {
  const c = carteiraDe(id)
  return {
    coins: {
      available: c.moedas,
      locked: 0,
      pending: 0,
      pendingReleaseAt: null,
      referenceValueCents: c.moedas * VALOR_MOEDA_CENTAVOS,
      expiringSoon: { amount: 0, withinDays: 30, firstExpiresAt: null },
    },
    money: { availableCents: c.saldoCentavos, salesHeldCents: c.vendasEmCustodia, purchasesHeldCents: c.comprasEmCustodia, simulated: true },
    isFrozen: false,
    updatedAt: agora(),
  }
}

const pagina = <T>(itens: T[], limite = 20) => ({ data: itens.slice(0, limite), meta: { nextCursor: null, limit: limite, hasMore: itens.length > limite } })

function problema(status: number, code: string, detail: string) {
  return HttpResponse.json(
    { type: `https://steely.app/problems/${code.toLowerCase()}`, title: detail, status, detail, code, correlationId: crypto.randomUUID(), errors: [] },
    { status, headers: { 'Content-Type': 'application/problem+json' } },
  )
}

function pedidoDe(pedidoId: string) {
  return pedidos.get(pedidoId)
}

export function handlersNegocios(autenticar: Autenticar) {
  const quem = (request: Request) => autenticar(request)?.usuario.id ?? null
  const semLogin = () => problema(401, 'UNAUTHENTICATED', 'Envie Authorization: Bearer <jwt>.')

  return [
    // ---------------- Carteira ----------------
    http.get(`${BASE}/wallet`, async ({ request }) => {
      await delay(LATENCIA)
      const id = quem(request)
      return id ? HttpResponse.json(carteiraJson(id)) : semLogin()
    }),

    http.get(`${BASE}/wallet/statement`, async ({ request }) => {
      await delay(LATENCIA)
      const id = quem(request)
      if (!id) return semLogin()
      const cat = new URL(request.url).searchParams.get('category')
      const itens = (lancamentos.get(id) ?? []).filter((l) => !cat || l.category === cat).map((l) => ({
        id: l.id,
        currency: l.currency,
        type: l.type,
        category: l.category,
        description: l.description,
        amount: l.amount,
        deltaAvailable: l.amount,
        deltaLocked: 0,
        deltaPending: 0,
        referenceType: null,
        referenceId: null,
        consumedLots: [],
        lotRemaining: null,
        lotExpiresAt: null,
        createdAt: l.createdAt,
      }))
      return HttpResponse.json(pagina(itens))
    }),

    http.get(`${BASE}/wallet/coins/lots`, async ({ request }) => {
      await delay(LATENCIA)
      const id = quem(request)
      if (!id) return semLogin()
      const c = carteiraDe(id)
      const lotes = c.moedas > 0 ? [{ entryId: 'lan-boas-vindas', initialAmount: c.moedas, remainingAmount: c.moedas, expiresAt: emHoras(180 * 24), createdAt: agora() }] : []
      return HttpResponse.json({ data: lotes })
    }),

    http.post(`${BASE}/wallet/deposits`, async ({ request }) => {
      await delay(LATENCIA)
      const id = quem(request)
      if (!id) return semLogin()
      const { amountCents } = (await request.json()) as { amountCents: number }
      const c = carteiraDe(id)
      c.saldoCentavos += amountCents
      lancar(id, { currency: 'BRL', type: 'DEPOSIT', category: 'GANHO', description: 'Depósito simulado', amount: amountCents })
      return HttpResponse.json({ entry: null, wallet: carteiraJson(id) }, { status: 201 })
    }),

    http.post(`${BASE}/wallet/withdrawals`, async ({ request }) => {
      await delay(LATENCIA)
      const id = quem(request)
      if (!id) return semLogin()
      const { amountCents } = (await request.json()) as { amountCents: number }
      const c = carteiraDe(id)
      if (amountCents > c.saldoCentavos) return problema(422, 'INSUFFICIENT_BALANCE', 'Saldo insuficiente para o saque.')
      c.saldoCentavos -= amountCents
      lancar(id, { currency: 'BRL', type: 'WITHDRAWAL', category: 'GASTO', description: 'Saque simulado', amount: -amountCents })
      return HttpResponse.json({ entry: null, wallet: carteiraJson(id) }, { status: 201 })
    }),

    // ---------------- Checkout e pedidos ----------------
    http.get(`${BASE}/checkout/preview`, async ({ request }) => {
      await delay(LATENCIA)
      const id = quem(request)
      if (!id) return semLogin()
      const p = new URL(request.url).searchParams
      const anuncio = obterAnuncio(p.get('offerId') ?? '')
      if (!anuncio) return problema(404, 'OFFER_NOT_AVAILABLE', 'Anúncio indisponível.')
      if (anuncio.seller_id === id) return problema(422, 'OWN_OFFER', 'Não é possível comprar o próprio anúncio.')
      const proposta = p.get('proposalId') ? propostas.get(p.get('proposalId') as string) : undefined
      if (p.get('proposalId') && (!proposta || proposta.status !== 'ACEITA' || proposta.offerId !== anuncio.id)) {
        return problema(409, 'PROPOSAL_NOT_ACCEPTED', 'Essa proposta não vale mais para este anúncio.')
      }
      const valor = proposta ? proposta.amountCents : anuncio.preco_centavos
      const moedas = carteiraDe(id).moedas
      return HttpResponse.json({
        offerId: anuncio.id,
        offerTitle: anuncio.titulo,
        proposalId: proposta?.id ?? null,
        amountCents: valor,
        platformFeeCents: 0,
        coinsAvailable: moedas,
        maxCoinsDiscount: Math.min(moedas, Math.floor((valor * 0.5) / VALOR_MOEDA_CENTAVOS)),
        coinValueCents: VALOR_MOEDA_CENTAVOS,
        paymentMethods: ['PIX_SANDBOX', 'CARTAO_SANDBOX'],
        gatewayProvider: 'Gateway simulado',
        custodyDays: 7,
        sandbox: true,
      })
    }),

    http.post(`${BASE}/checkout`, async ({ request }) => {
      await delay(LATENCIA)
      const id = quem(request)
      if (!id) return semLogin()
      const d = (await request.json()) as { offerId: string; paymentMethod: string; expectedAmountCents: number; coinsDiscount: number; proposalId?: string }
      const anuncio = obterAnuncio(d.offerId)
      if (!anuncio) return problema(404, 'OFFER_NOT_AVAILABLE', 'Anúncio indisponível.')
      if (anuncio.seller_id === id) return problema(422, 'OWN_OFFER', 'Você não pode comprar o próprio anúncio.')
      const proposta = d.proposalId ? propostas.get(d.proposalId) : undefined
      const valor = proposta ? proposta.amountCents : anuncio.preco_centavos
      if (valor !== d.expectedAmountCents) return problema(409, 'PRICE_CHANGED', 'O preço mudou. Confira o total e tente de novo.')
      const c = carteiraDe(id)
      if (d.coinsDiscount > c.moedas) return problema(422, 'INSUFFICIENT_COINS', 'Você não tem moedas suficientes.')
      const desconto = d.coinsDiscount * VALOR_MOEDA_CENTAVOS
      const pago = valor - desconto
      c.moedas -= d.coinsDiscount
      c.comprasEmCustodia += pago
      const pedidoId = `ped-${crypto.randomUUID().slice(0, 8)}`
      const numero = `ST-${String(pedidos.size + 1).padStart(5, '0')}`
      const pedido: Pedido = {
        id: pedidoId,
        number: numero,
        offerId: anuncio.id,
        offerTitle: anuncio.titulo,
        buyerId: id,
        sellerId: anuncio.seller_id,
        proposalId: proposta?.id ?? null,
        status: 'AWAITING_MEETUP',
        amountCents: valor,
        platformFeeCents: 0,
        paymentMethod: d.paymentMethod,
        coinsDiscountUsed: d.coinsDiscount,
        discountCents: desconto,
        paidCents: pago,
        cashbackCoins: Math.floor(pago / 1000),
        escrow: {
          status: 'RETIDO',
          amountCents: valor,
          gatewayProvider: 'Gateway simulado',
          gatewayTransactionId: `sim-${crypto.randomUUID().slice(0, 10)}`,
          custodyReleaseStatus: 'AGUARDANDO_QR',
          heldAt: agora(),
          custodyReleasesAt: null,
          finalizedAt: null,
          finalType: null,
        },
        meetup: null,
        timeline: eventos(['PAGO', 'Pagamento recebido e retido em custódia']),
        createdAt: agora(),
        deliveredAt: null,
        completedAt: null,
      }
      pedidos.set(pedidoId, pedido)
      lancar(id, { currency: 'BRL', type: 'PURCHASE_HOLD', category: 'BLOQUEIO', description: `Compra ${numero}`, amount: -pago })
      notificar(anuncio.seller_id, 'Nova venda', `${anuncio.titulo}: marque o encontro para entregar.`)
      return HttpResponse.json(pedido, { status: 201 })
    }),

    http.get(`${BASE}/orders`, async ({ request }) => {
      await delay(LATENCIA)
      const id = quem(request)
      if (!id) return semLogin()
      return HttpResponse.json(pagina([...pedidos.values()].filter((p) => p.buyerId === id || p.sellerId === id)))
    }),

    http.get(`${BASE}/orders/:id`, async ({ request, params }) => {
      await delay(LATENCIA)
      const id = quem(request)
      if (!id) return semLogin()
      const p = pedidoDe(String(params.id))
      if (!p || (p.buyerId !== id && p.sellerId !== id)) return problema(404, 'ORDER_NOT_FOUND', 'Pedido não encontrado.')
      return HttpResponse.json(p)
    }),

    // ---------------- Cancelar (CancelOrderIn) e avaliar (sem rota no backend) ----------------
    http.post(`${BASE}/orders/:id/cancel`, async ({ request, params }) => {
      await delay(LATENCIA)
      const id = quem(request)
      if (!id) return semLogin()
      const p = pedidoDe(String(params.id))
      if (!p || (p.buyerId !== id && p.sellerId !== id)) return problema(404, 'NOT_FOUND', 'Pedido não encontrado.')
      if (p.status === 'CANCELLED') return HttpResponse.json(p)
      if (p.status !== 'AWAITING_MEETUP') return problema(409, 'ORDER_NOT_CANCELLABLE', 'Só é possível cancelar antes da entrega.')
      const corpo = (await request.json()) as { reason?: string | null }
      const fora = Object.keys(corpo).some((campo) => campo !== 'reason')
      if (fora || (corpo.reason?.length ?? 0) > 300) return problema(422, 'VALIDATION_ERROR', 'Um ou mais campos são inválidos.')
      const c = carteiraDe(p.buyerId)
      c.moedas += Number(p.coinsDiscountUsed ?? 0)
      c.comprasEmCustodia = Math.max(0, c.comprasEmCustodia - Number(p.paidCents ?? 0))
      c.saldoCentavos += Number(p.paidCents ?? 0)
      p.status = 'CANCELLED'
      p.escrow = { ...(p.escrow as object), status: 'ESTORNADO', custodyReleaseStatus: 'ESTORNADO_GATEWAY' }
      if (p.meetup) p.meetup = { ...(p.meetup as object), status: 'CANCELADO' }
      qrs.delete(p.id)
      p.timeline = [...(p.timeline as object[]), ...eventos(['ORDER_CANCELLED_BEFORE_DELIVERY', corpo.reason || 'Pedido cancelado antes da entrega'])]
      notificar(id === p.buyerId ? p.sellerId : p.buyerId, 'Pedido cancelado', `${String(p.offerTitle)}: ${id === p.buyerId ? 'o comprador' : 'o vendedor'} cancelou o pedido.`)
      return HttpResponse.json(p)
    }),

    http.get(`${BASE}/orders/:id/review`, async ({ request, params }) => {
      await delay(LATENCIA)
      const id = quem(request)
      if (!id) return semLogin()
      return HttpResponse.json(avaliacoes.get(`${String(params.id)}:${id}`) ?? null)
    }),

    http.post(`${BASE}/orders/:id/review`, async ({ request, params }) => {
      await delay(LATENCIA)
      const id = quem(request)
      if (!id) return semLogin()
      const p = pedidoDe(String(params.id))
      if (!p || (p.buyerId !== id && p.sellerId !== id)) return problema(404, 'NOT_FOUND', 'Pedido não encontrado.')
      if (!p.deliveredAt) return problema(409, 'REVIEW_NOT_ALLOWED', 'A avaliação abre depois da entrega confirmada.')
      const chave = `${p.id}:${id}`
      if (avaliacoes.has(chave)) return problema(409, 'REVIEW_ALREADY_EXISTS', 'Você já avaliou este pedido.')
      const d = (await request.json()) as { rating: number; tags?: string[]; comment?: string }
      if (!Number.isInteger(d.rating) || d.rating < 1 || d.rating > 5) return problema(422, 'VALIDATION_ERROR', 'A nota vai de 1 a 5.')
      if (/\b\d{2}[\s-]?9?\d{4}[\s-]?\d{4}\b|@[a-z0-9.-]+\.[a-z]{2,}/i.test(d.comment ?? '')) {
        return problema(422, 'PII_OR_CONTACT_DETECTED', 'Não escreva telefone, e-mail ou endereço no comentário.')
      }
      const avaliacao: Avaliacao = {
        id: `ava-${crypto.randomUUID().slice(0, 8)}`,
        orderId: p.id,
        reviewerId: id,
        reviewedId: id === p.buyerId ? p.sellerId : p.buyerId,
        rating: d.rating,
        tags: d.tags ?? [],
        comment: d.comment ?? '',
        createdAt: agora(),
      }
      avaliacoes.set(chave, avaliacao)
      return HttpResponse.json(avaliacao, { status: 201 })
    }),

    http.post(`${BASE}/orders/:id/meetups`, async ({ request, params }) => {
      await delay(LATENCIA)
      const id = quem(request)
      if (!id) return semLogin()
      const p = pedidoDe(String(params.id))
      if (!p || (p.buyerId !== id && p.sellerId !== id)) return problema(404, 'ORDER_NOT_FOUND', 'Pedido não encontrado.')
      const d = (await request.json()) as { scheduledAt: string; safePointId?: string; customPlace?: { name: string; address: string }; notes?: string }
      const lugar = d.customPlace ?? { name: 'Ponto seguro', address: 'Local combinado' }
      const encontro = {
        id: `enc-${crypto.randomUUID().slice(0, 8)}`,
        orderId: p.id,
        safePointId: d.safePointId ?? null,
        placeName: lugar.name,
        placeAddress: lugar.address,
        scheduledAt: d.scheduledAt,
        status: 'PENDENTE',
        confirmBy: emHoras(24),
        notes: d.notes ?? null,
      }
      p.meetup = encontro
      p.timeline = [...(p.timeline as object[]), ...eventos(['ENCONTRO_MARCADO', 'Encontro marcado'])]
      notificar(p.sellerId, 'Encontro marcado', `${lugar.name} · confirme até ${new Date(encontro.confirmBy).toLocaleString('pt-BR')}`)
      return HttpResponse.json(encontro, { status: 201 })
    }),

    http.post(`${BASE}/meetups/:id/confirm`, async ({ request, params }) => {
      await delay(LATENCIA)
      const pedido = [...pedidos.values()].find((p) => (p.meetup as { id?: string } | null)?.id === params.id)
      if (!pedido || !quem(request)) return problema(404, 'MEETUP_NOT_FOUND', 'Encontro não encontrado.')
      pedido.meetup = { ...(pedido.meetup as object), status: 'CONFIRMADO' }
      return HttpResponse.json(pedido.meetup as Record<string, string>)
    }),

    http.post(`${BASE}/meetups/:id/cancel`, async ({ request, params }) => {
      await delay(LATENCIA)
      const pedido = [...pedidos.values()].find((p) => (p.meetup as { id?: string } | null)?.id === params.id)
      if (!pedido || !quem(request)) return problema(404, 'MEETUP_NOT_FOUND', 'Encontro não encontrado.')
      pedido.meetup = { ...(pedido.meetup as object), status: 'CANCELADO' }
      return HttpResponse.json(pedido.meetup as Record<string, string>)
    }),

    http.post(`${BASE}/orders/:id/qr-code`, async ({ request, params }) => {
      await delay(LATENCIA)
      const id = quem(request)
      if (!id) return semLogin()
      const p = pedidoDe(String(params.id))
      if (!p || p.buyerId !== id) return problema(403, 'FORBIDDEN', 'Só o comprador gera o QR de entrega.')
      const jti = crypto.randomUUID()
      qrs.set(p.id, { jti })
      return HttpResponse.json(
        {
          payload: `eyJhbGciOiJFZERTQSJ9.${btoa(p.id)}.${btoa(jti)}`,
          manualCode: CODIGO_DEMO,
          keyId: 'demo-ed25519-1',
          jti,
          validFrom: agora(),
          validUntil: emHoras(48),
        },
        { status: 201 },
      )
    }),

    http.get(`${BASE}/safe-points`, async ({ request }) => {
      await delay(LATENCIA)
      if (!quem(request)) return semLogin()
      return HttpResponse.json({
        data: [
          { id: 'sp-central', name: 'Shopping Cidade Maringá · praça de alimentação', address: 'Av. Colombo, 5790 — Zona 7' },
          { id: 'sp-ponto', name: 'Ponto Verde UniCesumar', address: 'Av. Guedner, 1610 — Jardim Aclimação' },
          { id: 'sp-cwb', name: 'Recicla Curitiba · recepção', address: 'Rua Marechal Deodoro, 630 — Centro' },
        ],
      })
    }),

    http.post(`${BASE}/orders/:id/delivery-confirmation`, async ({ request, params }) => {
      await delay(LATENCIA)
      const id = quem(request)
      if (!id) return semLogin()
      const p = pedidoDe(String(params.id))
      if (!p || p.sellerId !== id) return problema(403, 'FORBIDDEN', 'Só o vendedor confirma a entrega.')
      const { manualCode } = (await request.json()) as { manualCode?: string; qrPayload?: string }
      if (manualCode !== CODIGO_DEMO) return problema(422, 'QR_SIGNATURE_INVALID', 'Código de entrega incorreto.')
      p.status = 'IN_CUSTODY'
      p.deliveredAt = agora()
      if (p.meetup) p.meetup = { ...(p.meetup as object), status: 'CONCLUIDO' }
      p.escrow = { ...(p.escrow as object), custodyReleaseStatus: 'EM_GARANTIA_7D', custodyReleasesAt: emHoras(7 * 24) } as typeof p.escrow
      p.timeline = [...(p.timeline as object[]), ...eventos(['ENTREGUE', 'Entrega confirmada: garantia de 7 dias'])]
      return HttpResponse.json({ orderId: p.id, status: p.status, deliveredAt: p.deliveredAt, custodyReleasesAt: emHoras(7 * 24), cashbackCoins: p.cashbackCoins })
    }),

    // ---------------- Propostas ----------------
    http.get(`${BASE}/proposals`, async ({ request }) => {
      await delay(LATENCIA)
      const id = quem(request)
      if (!id) return semLogin()
      const papel = new URL(request.url).searchParams.get('role') ?? 'VENDEDOR'
      const lista = [...propostas.values()].filter((p) => (papel === 'COMPRADOR' ? p.buyerId === id : p.sellerId === id))
      return HttpResponse.json(pagina(lista))
    }),

    http.get(`${BASE}/proposals/:id`, async ({ request, params }) => {
      await delay(LATENCIA)
      const id = quem(request)
      if (!id) return semLogin()
      const p = propostas.get(String(params.id))
      if (!p || (p.buyerId !== id && p.sellerId !== id)) return problema(404, 'PROPOSAL_NOT_FOUND', 'Proposta não encontrada.')
      return HttpResponse.json(p)
    }),

    http.post(`${BASE}/offers/:id/proposals`, async ({ request, params }) => {
      await delay(LATENCIA)
      const id = quem(request)
      if (!id) return semLogin()
      const anuncio = obterAnuncio(String(params.id))
      if (!anuncio) return problema(404, 'OFFER_NOT_AVAILABLE', 'Anúncio indisponível.')
      if (anuncio.seller_id === id) return problema(422, 'OWN_OFFER', 'Você não pode propor no próprio anúncio.')
      const d = (await request.json()) as { amountCents: number; deliveryMode: string; safePointId?: string; tradeItem?: { description: string; estimatedValueCents: number }; message?: string }
      const troca = d.tradeItem?.estimatedValueCents ?? 0
      const proposta: Proposta = {
        id: `prp-${crypto.randomUUID().slice(0, 8)}`,
        offerId: anuncio.id,
        buyerId: id,
        sellerId: anuncio.seller_id,
        amountCents: d.amountCents,
        cashAmountCents: d.amountCents - troca,
        tradeDescription: d.tradeItem?.description ?? null,
        tradeValueCents: troca,
        deliveryMode: d.deliveryMode,
        safePointId: d.safePointId ?? null,
        message: d.message ?? null,
        status: 'PENDENTE',
        awaiting: 'VENDEDOR',
        counterRounds: 0,
        expiresAt: emHoras(24),
        createdAt: agora(),
        updatedAt: agora(),
      }
      propostas.set(proposta.id, proposta)
      notificar(anuncio.seller_id, 'Nova proposta', `${anuncio.titulo}: ${(d.amountCents / 100).toFixed(2)} reais.`)
      return HttpResponse.json(proposta, { status: 201 })
    }),

    http.post(`${BASE}/proposals/:id/counter`, async ({ request, params }) => {
      await delay(LATENCIA)
      const id = quem(request)
      if (!id) return semLogin()
      const p = propostas.get(String(params.id))
      if (!p || (p.buyerId !== id && p.sellerId !== id)) return problema(404, 'PROPOSAL_NOT_FOUND', 'Proposta não encontrada.')
      if (p.status !== 'PENDENTE') return problema(409, 'PROPOSAL_CLOSED', 'Esta proposta já foi encerrada.')
      const d = (await request.json()) as { amountCents: number; message?: string }
      p.amountCents = d.amountCents
      p.cashAmountCents = d.amountCents - Number(p.tradeValueCents)
      p.counterRounds = Number(p.counterRounds) + 1
      p.awaiting = p.awaiting === 'VENDEDOR' ? 'COMPRADOR' : 'VENDEDOR'
      p.message = d.message ?? null
      p.updatedAt = agora()
      return HttpResponse.json(p)
    }),

    http.post(`${BASE}/proposals/:id/accept`, async ({ request, params }) => {
      await delay(LATENCIA)
      const id = quem(request)
      if (!id) return semLogin()
      const p = propostas.get(String(params.id))
      if (!p || p.sellerId !== id) return problema(403, 'FORBIDDEN', 'Só o vendedor aceita a proposta.')
      if (p.status !== 'PENDENTE') return problema(409, 'PROPOSAL_CLOSED', 'Esta proposta já foi encerrada.')
      p.status = 'ACEITA'
      p.updatedAt = agora()
      notificar(p.buyerId, 'Proposta aceita', 'Finalize a compra no checkout.')
      return HttpResponse.json(p)
    }),

    http.post(`${BASE}/proposals/:id/reject`, async ({ request, params }) => {
      await delay(LATENCIA)
      const id = quem(request)
      if (!id) return semLogin()
      const p = propostas.get(String(params.id))
      if (!p || p.sellerId !== id) return problema(403, 'FORBIDDEN', 'Só o vendedor recusa a proposta.')
      if (p.status !== 'PENDENTE') return problema(409, 'PROPOSAL_CLOSED', 'Esta proposta já foi encerrada.')
      p.status = 'RECUSADA'
      p.updatedAt = agora()
      notificar(p.buyerId, 'Proposta recusada', 'Você pode fazer outra oferta.')
      return HttpResponse.json(p)
    }),

    // ---------------- Chat ----------------
    http.post(`${BASE}/chats`, async ({ request }) => {
      await delay(LATENCIA)
      const id = quem(request)
      if (!id) return semLogin()
      const { offerId } = (await request.json()) as { offerId: string }
      const anuncio = obterAnuncio(offerId)
      if (!anuncio) return problema(404, 'OFFER_NOT_AVAILABLE', 'Anúncio indisponível.')
      const existente = [...chats.values()].find((c) => c.offerId === offerId && c.buyerId === id)
      if (existente) return HttpResponse.json(chatJson(existente, id))
      const chat: Chat = {
        id: `cht-${crypto.randomUUID().slice(0, 8)}`,
        offerId,
        buyerId: id,
        sellerId: anuncio.seller_id,
        offer: { id: anuncio.id, title: anuncio.titulo, priceCents: anuncio.preco_centavos, status: anuncio.status },
        contactsReleased: false,
        readOnly: false,
        createdAt: agora(),
        updatedAt: agora(),
        mensagens: [],
      } as Chat
      chats.set(chat.id, chat)
      return HttpResponse.json(chatJson(chat, id), { status: 201 })
    }),

    http.get(`${BASE}/chats`, async ({ request }) => {
      await delay(LATENCIA)
      const id = quem(request)
      if (!id) return semLogin()
      const lista = [...chats.values()].filter((c) => c.buyerId === id || c.sellerId === id)
      return HttpResponse.json(pagina(lista.map((c) => chatJson(c, id))))
    }),

    http.get(`${BASE}/chats/:id`, async ({ request, params }) => {
      await delay(LATENCIA)
      const id = quem(request)
      if (!id) return semLogin()
      const c = chats.get(String(params.id))
      if (!c || (c.buyerId !== id && c.sellerId !== id)) return problema(404, 'CHAT_NOT_FOUND', 'Conversa não encontrada.')
      return HttpResponse.json(chatJson(c, id))
    }),

    http.get(`${BASE}/chats/:id/messages`, async ({ request, params }) => {
      await delay(LATENCIA)
      const id = quem(request)
      if (!id) return semLogin()
      const c = chats.get(String(params.id))
      if (!c || (c.buyerId !== id && c.sellerId !== id)) return problema(404, 'CHAT_NOT_FOUND', 'Conversa não encontrada.')
      return HttpResponse.json(pagina([...c.mensagens].reverse(), 100))
    }),

    http.post(`${BASE}/chats/:id/messages`, async ({ request, params }) => {
      await delay(LATENCIA)
      const id = quem(request)
      if (!id) return semLogin()
      const c = chats.get(String(params.id))
      if (!c || (c.buyerId !== id && c.sellerId !== id)) return problema(404, 'CHAT_NOT_FOUND', 'Conversa não encontrada.')
      const { content } = (await request.json()) as { content: string }
      if (/\b\d{2}[\s-]?9?\d{4}[\s-]?\d{4}\b|@[a-z0-9.-]+\.[a-z]{2,}/i.test(content)) {
        return problema(422, 'PII_OR_CONTACT_DETECTED', 'Não envie telefone, e-mail ou endereço no chat. Os contatos ficam bloqueados até a reserva.')
      }
      const msg: Mensagem = { id: `msg-${crypto.randomUUID().slice(0, 8)}`, chatId: c.id, senderId: id, content, createdAt: agora(), readAt: null }
      c.mensagens.push(msg)
      c.updatedAt = agora()
      notificar(c.buyerId === id ? c.sellerId : c.buyerId, 'Nova mensagem', content.slice(0, 80), 'NEGOCIACOES')
      return HttpResponse.json(msg, { status: 201 })
    }),

    // ---------------- Notificações ----------------
    http.get(`${BASE}/notifications`, async ({ request }) => {
      await delay(LATENCIA)
      const id = quem(request)
      if (!id) return semLogin()
      return HttpResponse.json(pagina(notificacoes.get(id) ?? []))
    }),

    http.post(`${BASE}/notifications/read-all`, async ({ request }) => {
      await delay(LATENCIA)
      const id = quem(request)
      if (!id) return semLogin()
      const lista = notificacoes.get(id) ?? []
      let lidas = 0
      for (const n of lista) if (!n.readAt) { n.readAt = agora(); lidas++ }
      return HttpResponse.json({ readCount: lidas })
    }),

    http.post(`${BASE}/notifications/:id/read`, async ({ request, params }) => {
      await delay(LATENCIA)
      const id = quem(request)
      if (!id) return semLogin()
      const n = (notificacoes.get(id) ?? []).find((x) => x.id === params.id)
      if (!n) return problema(404, 'NOTIFICATION_NOT_FOUND', 'Notificação não encontrada.')
      n.readAt ??= agora()
      return HttpResponse.json(n)
    }),
  ]
}

function chatJson(c: Chat, quemVe: string) {
  const { mensagens, ...resto } = c
  const ultima = mensagens.at(-1) ?? null
  const naoLidas = mensagens.filter((m) => m.senderId !== quemVe && !m.readAt).length
  const propostaDoChat = [...propostas.values()].filter((p) => p.offerId === c.offerId && p.buyerId === c.buyerId).at(-1) ?? null
  const outroId = c.buyerId === quemVe ? c.sellerId : c.buyerId
  const outro = db.usuarios.find((u) => u.id === outroId)
  const other = { id: outroId, displayName: outro?.displayName ?? 'Usuário Steely', avatarUrl: outro?.avatarUrl ?? null }
  return { ...resto, other, lastMessage: ultima, unreadCount: naoLidas, proposal: propostaDoChat }
}

export function reiniciarNegocios() {
  carteiras.clear()
  lancamentos.clear()
  pedidos.clear()
  propostas.clear()
  chats.clear()
  notificacoes.clear()
  qrs.clear()
  avaliacoes.clear()
  for (const id of [ID_ANA, ID_BRUNO]) {
    notificar(id, 'Bem-vindo ao Steely', 'Veja anúncios perto de você e faça sua primeira proposta.', 'CONTA')
  }
}

reiniciarNegocios()
export type { Lanc, Pedido }

/** Leitura de um pedido simulado (garantia, disputas e denúncias validam dono e status). */
export function obterPedido(id: string) {
  return pedidos.get(id)
}

/** Disputa aberta: o pedido segue entregue, com a liberação do valor pausada (ADR-03). */
export function abrirDisputaNoPedido(id: string, rotulo: string) {
  const p = pedidos.get(id)
  if (p) p.timeline = [...(p.timeline as object[]), ...eventos(['DISPUTE_OPENED', rotulo])]
}

/** Decisão da mesa: estorna ao comprador ou libera o valor ao vendedor. */
export function encerrarDisputaNoPedido(id: string, reembolso: boolean) {
  const p = pedidos.get(id)
  if (!p) return
  p.status = reembolso ? 'REFUNDED' : 'COMPLETED'
  p.completedAt = agora()
  p.escrow = {
    ...(p.escrow as object),
    status: reembolso ? 'ESTORNADO' : 'LIBERADO',
    custodyReleaseStatus: reembolso ? 'ESTORNADO_GATEWAY' : 'LIBERADO_GATEWAY',
    custodyReleasesAt: null,
  }
  p.timeline = [...(p.timeline as object[]), ...eventos([reembolso ? 'ESTORNADO' : 'LIBERADO', reembolso ? 'Estornado após decisão da arbitragem' : 'Valor liberado após decisão da arbitragem'])]
}

/** Pedido em andamento bloqueia a exclusão da conta (STY010-RN01, ADR-07). */
export function temPedidoEmAndamento(usuarioId: string) {
  return [...pedidos.values()].some((p) => (p.buyerId === usuarioId || p.sellerId === usuarioId) && (p.status === 'AWAITING_MEETUP' || p.status === 'IN_CUSTODY'))
}

/** Papel do usuário, como no JWT do backend (`moderador` decide disputas e denúncias). */
export function papelDe(id: string): 'moderador' | 'authenticated' {
  return id === ID_BRUNO || id === ID_CARLA ? 'moderador' : 'authenticated'
}

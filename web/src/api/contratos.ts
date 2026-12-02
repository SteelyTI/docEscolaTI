/**
 * Contratos de negócio (carteira, checkout, pedidos, propostas, chat, encontros, notificações),
 * copiados dos schemas do FastAPI nos branches EDTS-411 (carteira) e EDTS-470 (garantia).
 * Campos em camelCase, como o backend devolve (ADR-13). Valores em reais: centavos inteiros.
 * Moedas do Steely: inteiros. Ainda não há snapshot OpenAPI desses módulos na main; quando
 * houver, trocar por `npm run api:types` e apagar este arquivo.
 */

export type Moeda = 'COINS' | 'BRL'
export type CategoriaLancamento = 'GANHO' | 'GASTO' | 'BLOQUEIO'
export type TipoLancamento =
  | 'DEPOSIT' | 'WITHDRAWAL' | 'PURCHASE_HOLD' | 'PURCHASE_RELEASE' | 'SALE_HOLD' | 'SALE_RELEASE'
  | 'SIGNUP_BONUS' | 'SCANNER_REWARD' | 'CAPTCHA_REWARD' | 'REVIEW_REWARD' | 'ECOPONTO_REWARD'
  | 'BOOST_PURCHASE' | 'SERVICE_DISCOUNT' | 'CASHBACK_HOLD' | 'CASHBACK_RELEASE' | 'CASHBACK_CANCEL' | 'DEBIT_EXPIRATION'
export type MetodoPagamento = 'PIX_SANDBOX' | 'CARTAO_SANDBOX'
export type ModoEntrega = 'PONTO_SEGURO' | 'LOCAL_COMBINADO'
export type StatusProposta = 'PENDENTE' | 'ACEITA' | 'RECUSADA' | 'CANCELADA' | 'EXPIRADA'
export type StatusPedido = 'AWAITING_MEETUP' | 'IN_CUSTODY' | 'COMPLETED' | 'CANCELLED' | 'REFUNDED'
export type StatusEscrow = 'RETIDO' | 'LIBERADO' | 'ESTORNADO'
export type StatusCustodia = 'AGUARDANDO_QR' | 'EM_GARANTIA_7D' | 'LIBERADO_GATEWAY' | 'ESTORNADO_GATEWAY'
export type StatusEncontro = 'PENDENTE' | 'CONFIRMADO' | 'CONCLUIDO' | 'CANCELADO' | 'EXPIRADO'
export type Categoria = 'GANHO' | 'GASTO' | 'BLOQUEIO'

/** Envelope de lista do backend: itens em data; cursor e total de página em meta (ADR-13). */
export type Pagina<T> = { data: T[]; meta: { nextCursor: string | null; limit: number; hasMore: boolean } }

export type Carteira = {
  coins: {
    available: number
    locked: number
    pending: number
    pendingReleaseAt: string | null
    referenceValueCents: number
    expiringSoon: { amount: number; withinDays: number; firstExpiresAt: string | null }
  }
  money: { availableCents: number; salesHeldCents: number; purchasesHeldCents: number; simulated: boolean }
  isFrozen: boolean
  updatedAt: string
}

export type Lancamento = {
  id: string
  currency: Moeda
  type: TipoLancamento
  category: Categoria
  description: string
  amount: number
  deltaAvailable: number
  deltaLocked: number
  deltaPending: number
  referenceType: string | null
  referenceId: string | null
  consumedLots: { lotEntryId: string; amount: number }[]
  lotRemaining: number | null
  lotExpiresAt: string | null
  createdAt: string
}

export type LoteMoeda = { entryId: string; initialAmount: number; remainingAmount: number; expiresAt: string; createdAt: string }

export type Escrow = {
  status: StatusEscrow
  amountCents: number
  gatewayProvider: string
  gatewayTransactionId: string
  custodyReleaseStatus: StatusCustodia
  heldAt: string
  custodyReleasesAt: string | null
  finalizedAt: string | null
  finalType: string | null
}

export type Encontro = {
  id: string
  orderId: string
  safePointId: string | null
  placeName: string
  placeAddress: string
  scheduledAt: string
  status: StatusEncontro
  confirmBy: string
  notes: string | null
}

export type EventoLinha = { code: string; label: string; at: string }

/** Avaliação da transação (tela 037, STY012). Contrato assumido: o backend ainda não tem a rota. */
export type Avaliacao = { id: string; orderId: string; reviewerId: string; reviewedId: string; rating: number; tags: string[]; comment: string; createdAt: string }

export type Pedido = {
  id: string
  number: string
  offerId: string
  offerTitle: string
  buyerId: string
  sellerId: string
  proposalId: string | null
  status: StatusPedido
  amountCents: number
  platformFeeCents: number
  paymentMethod: MetodoPagamento
  coinsDiscountUsed: number
  discountCents: number
  paidCents: number
  cashbackCoins: number
  escrow: Escrow
  meetup: Encontro | null
  timeline: EventoLinha[]
  createdAt: string
  deliveredAt: string | null
  completedAt: string | null
}

export type Proposta = {
  id: string
  offerId: string
  buyerId: string
  sellerId: string
  amountCents: number
  cashAmountCents: number
  tradeDescription: string | null
  tradeValueCents: number
  deliveryMode: ModoEntrega
  safePointId: string | null
  message: string | null
  status: StatusProposta
  awaiting: 'COMPRADOR' | 'VENDEDOR'
  counterRounds: number
  expiresAt: string
  createdAt: string
  updatedAt: string
}

export type Chat = {
  id: string
  offer: { id: string; title: string; priceCents: number; status: string }
  buyerId: string
  sellerId: string
  contactsReleased: boolean
  readOnly: boolean
  unreadCount: number
  lastMessage: Mensagem | null
  proposal: Proposta | null
  createdAt: string
  updatedAt: string
}

export type Mensagem = { id: string; chatId: string; senderId: string; content: string; createdAt: string; readAt: string | null }

export type Notificacao = {
  id: string
  category: 'NEGOCIACOES' | 'ANUNCIOS' | 'CONTA'
  title: string
  body: string
  readAt: string | null
  createdAt: string
  reference: { type: string; id: string } | null
}

export type PreviaCheckout = {
  offerId: string
  offerTitle: string
  proposalId: string | null
  amountCents: number
  platformFeeCents: number
  coinsAvailable: number
  maxCoinsDiscount: number
  coinValueCents: number
  paymentMethods: MetodoPagamento[]
  gatewayProvider: string
  custodyDays: number
  sandbox: boolean
}

export type QrCode = {
  payload: string
  manualCode: string
  keyId: string
  jti: string
  validFrom: string
  validUntil: string
}

export type LocalSeguro = { id: string; name: string; address: string }

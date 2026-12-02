import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from './http'
import type {
  Avaliacao, Carteira, Chat, Encontro, LocalSeguro, LoteMoeda, Lancamento, Mensagem, MetodoPagamento, Notificacao, Pagina, Pedido,
  PreviaCheckout, Proposta, QrCode, Categoria,
} from './contratos'

/**
 * Carteira, checkout, pedidos, propostas, chat, encontros e notificações (EDTS-411).
 * Corpos em camelCase: o backend recusa campos desconhecidos (422).
 * Rotas que movimentam dinheiro ou moedas levam Idempotency-Key (UUID v4, ADR-14).
 */

const passa = <T>(): { parse: (d: unknown) => T } => ({ parse: (d) => d as T })
const chaveNova = () => crypto.randomUUID()

const k = {
  carteira: ['negocios', 'carteira'] as const,
  extrato: (categoria?: string) => ['negocios', 'extrato', categoria ?? 'TUDO'] as const,
  lotes: ['negocios', 'lotes'] as const,
  checkout: (oferta: string, proposta?: string) => ['negocios', 'checkout', oferta, proposta ?? ''] as const,
  pedidos: ['negocios', 'pedidos'] as const,
  pedido: (id: string) => ['negocios', 'pedido', id] as const,
  propostas: ['negocios', 'propostas'] as const,
  proposta: (id: string) => ['negocios', 'proposta', id] as const,
  chats: ['negocios', 'chats'] as const,
  chat: (id: string) => ['negocios', 'chat', id] as const,
  mensagens: (id: string) => ['negocios', 'mensagens', id] as const,
  seguros: ['negocios', 'seguros'] as const,
  notificacoes: ['negocios', 'notificacoes'] as const,
}

// ---------------- Carteira ----------------

export function useCarteira() {
  return useQuery({ queryKey: k.carteira, queryFn: () => api<Carteira>('/wallet', passa<Carteira>()) })
}

export function useExtrato(categoria?: Categoria) {
  return useInfiniteQuery({
    queryKey: k.extrato(categoria),
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) => {
      const q = new URLSearchParams({ limit: '20' })
      if (categoria) q.set('category', categoria)
      if (pageParam) q.set('cursor', pageParam)
      return api<Pagina<Lancamento>>(`/wallet/statement?${q}`, passa<Pagina<Lancamento>>())
    },
    getNextPageParam: (p) => (p.meta.hasMore ? (p.meta.nextCursor ?? undefined) : undefined),
  })
}

export function useLotesMoeda() {
  return useQuery({
    queryKey: k.lotes,
    queryFn: () => api<{ data: LoteMoeda[] }>('/wallet/coins/lots', passa<{ data: LoteMoeda[] }>()),
  })
}

function useInvalidarCarteira() {
  const qc = useQueryClient()
  return () => Promise.all([qc.invalidateQueries({ queryKey: k.carteira }), qc.invalidateQueries({ queryKey: ['negocios', 'extrato'] })])
}

/** Depósito simulado (sandbox, sem dinheiro real). Idempotente: a mesma chave em todo retry. */
export function useDepositar() {
  const invalidar = useInvalidarCarteira()
  return useMutation({
    mutationFn: ({ amountCents, method }: { amountCents: number; method: MetodoPagamento }) =>
      api('/wallet/deposits', passa(), { method: 'POST', body: { amountCents, method }, idempotencyKey: chaveNova() }),
    onSuccess: invalidar,
  })
}

export function useSacar() {
  const invalidar = useInvalidarCarteira()
  return useMutation({
    mutationFn: ({ amountCents }: { amountCents: number }) =>
      api('/wallet/withdrawals', passa(), { method: 'POST', body: { amountCents }, idempotencyKey: chaveNova() }),
    onSuccess: invalidar,
  })
}

// ---------------- Checkout e pedidos ----------------

export function usePreviaCheckout(oferta: string, proposta?: string) {
  const q = new URLSearchParams({ offerId: oferta })
  if (proposta) q.set('proposalId', proposta)
  return useQuery({
    queryKey: k.checkout(oferta, proposta),
    enabled: Boolean(oferta),
    queryFn: () => api<PreviaCheckout>(`/checkout/preview?${q}`, passa<PreviaCheckout>()),
  })
}

export function useFinalizarCompra() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (dados: { offerId: string; paymentMethod: MetodoPagamento; expectedAmountCents: number; coinsDiscount: number; proposalId?: string }) =>
      api<Pedido>('/checkout', passa<Pedido>(), { method: 'POST', body: dados, idempotencyKey: chaveNova() }),
    onSuccess: () => qc.invalidateQueries({ queryKey: k.pedidos }),
  })
}

export function usePedidos() {
  return useQuery({ queryKey: k.pedidos, queryFn: () => api<Pagina<Pedido>>('/orders', passa<Pagina<Pedido>>()) })
}

export function usePedido(id: string, ativo = true) {
  return useQuery({ enabled: ativo, queryKey: k.pedido(id), queryFn: () => api<Pedido>(`/orders/${id}`, passa<Pedido>()) })
}

/**
 * Cancelar (036) e avaliar (037). Contrato assumido a partir dos protótipos, de STY012 e da tabela
 * user_reputation_reviews: o backend ainda não publica estas rotas; confirme ao criá-las.
 */
export function useCancelarPedido(id: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (dados: { reason: string; message?: string }) =>
      api<Pedido>(`/orders/${id}/cancel`, passa<Pedido>(), { method: 'POST', body: dados, idempotencyKey: chaveNova() }),
    // Sem devolver a promessa: o formulário some quando o pedido volta cancelado.
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['negocios'] }),
  })
}

export function useAvaliacao(id: string) {
  return useQuery({ queryKey: ['negocios', 'avaliacao', id], queryFn: () => api<Avaliacao | null>(`/orders/${id}/review`, passa<Avaliacao | null>()), retry: false })
}

export function useAvaliar(id: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (dados: { rating: number; tags: string[]; comment: string }) =>
      api<Avaliacao>(`/orders/${id}/review`, passa<Avaliacao>(), { method: 'POST', body: dados, idempotencyKey: chaveNova() }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['negocios', 'avaliacao', id] }),
  })
}

export function useAgendarEncontro(pedidoId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (dados: { scheduledAt: string; safePointId?: string; customPlace?: { name: string; address: string }; acceptUnsafePlace?: boolean; notes?: string }) =>
      api<Encontro>(`/orders/${pedidoId}/meetups`, passa<Encontro>(), { method: 'POST', body: dados }),
    onSuccess: () => qc.invalidateQueries({ queryKey: k.pedido(pedidoId) }),
  })
}

export function useCancelarEncontro(pedidoId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (encontroId: string) => api<Encontro>(`/meetups/${encontroId}/cancel`, passa<Encontro>(), { method: 'POST' }),
    onSuccess: () => qc.invalidateQueries({ queryKey: k.pedido(pedidoId) }),
  })
}

export function useConfirmarEncontro(pedidoId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ encontroId, aceitarLocalInseguro }: { encontroId: string; aceitarLocalInseguro?: boolean }) =>
      api<Encontro>(`/meetups/${encontroId}/confirm`, passa<Encontro>(), { method: 'POST', body: { acceptUnsafePlace: Boolean(aceitarLocalInseguro) } }),
    onSuccess: () => qc.invalidateQueries({ queryKey: k.pedido(pedidoId) }),
  })
}

/** QR de entrega, gerado pelo comprador no encontro (JWS Ed25519, ADR-24). */
export function useGerarQr(pedidoId: string) {
  return useMutation({
    mutationFn: () => api<QrCode>(`/orders/${pedidoId}/qr-code`, passa<QrCode>(), { method: 'POST' }),
  })
}

/** Confirmação da entrega pelo vendedor: lê o QR ou digita o código de 6 dígitos (STY028). */
export function useConfirmarEntrega(pedidoId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (dados: { qrPayload?: string; manualCode?: string }) =>
      api(`/orders/${pedidoId}/delivery-confirmation`, passa(), { method: 'POST', body: dados, idempotencyKey: chaveNova() }),
    onSuccess: () => qc.invalidateQueries({ queryKey: k.pedido(pedidoId) }),
  })
}

export function useLocaisSeguros() {
  return useQuery({
    queryKey: k.seguros,
    queryFn: () => api<{ data: LocalSeguro[] }>('/safe-points', passa<{ data: LocalSeguro[] }>()),
  })
}

// ---------------- Propostas ----------------

/** `recebidas` = propostas que chegaram ao seu anúncio (vendedor); `enviadas` = as que você fez (comprador). */
export function usePropostas(papel: 'recebidas' | 'enviadas' = 'recebidas') {
  const role = papel === 'recebidas' ? 'VENDEDOR' : 'COMPRADOR'
  return useQuery({
    queryKey: [...k.propostas, papel],
    queryFn: () => api<Pagina<Proposta>>(`/proposals?role=${role}`, passa<Pagina<Proposta>>()),
  })
}

export function useProposta(id: string) {
  return useQuery({ queryKey: k.proposta(id), queryFn: () => api<Proposta>(`/proposals/${id}`, passa<Proposta>()) })
}

export function useEnviarProposta(ofertaId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (dados: {
      amountCents: number
      deliveryMode: 'PONTO_SEGURO' | 'LOCAL_COMBINADO'
      safePointId?: string
      tradeItem?: { description: string; estimatedValueCents: number }
      message?: string
    }) => api<Proposta>(`/offers/${ofertaId}/proposals`, passa<Proposta>(), { method: 'POST', body: dados }),
    onSuccess: () => qc.invalidateQueries({ queryKey: k.propostas }),
  })
}

function acaoProposta(acao: 'accept' | 'reject') {
  return (id: string) => api<Proposta>(`/proposals/${id}/${acao}`, passa<Proposta>(), { method: 'POST' })
}

export function useAceitarProposta() {
  const qc = useQueryClient()
  return useMutation({ mutationFn: acaoProposta('accept'), onSuccess: () => qc.invalidateQueries({ queryKey: k.propostas }) })
}

/** Recusa (vendedor) ou cancela (comprador): a API usa a mesma rota. */
export function useRecusarProposta() {
  const qc = useQueryClient()
  return useMutation({ mutationFn: acaoProposta('reject'), onSuccess: () => qc.invalidateQueries({ queryKey: k.propostas }) })
}

export function useContraproposta(id: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (dados: { amountCents: number; message?: string }) =>
      api<Proposta>(`/proposals/${id}/counter`, passa<Proposta>(), { method: 'POST', body: dados }),
    onSuccess: () => qc.invalidateQueries({ queryKey: k.propostas }),
  })
}

// ---------------- Chat ----------------

export function useConversas() {
  return useQuery({ queryKey: k.chats, queryFn: () => api<Pagina<Chat>>('/chats?limit=50', passa<Pagina<Chat>>()) })
}

export function useConversa(id: string) {
  return useQuery({ queryKey: k.chat(id), queryFn: () => api<Chat>(`/chats/${id}`, passa<Chat>()) })
}

export function useMensagens(id: string) {
  return useQuery({
    queryKey: k.mensagens(id),
    queryFn: () => api<Pagina<Mensagem>>(`/chats/${id}/messages?limit=100`, passa<Pagina<Mensagem>>()),
    refetchInterval: 15_000,
  })
}

export function useAbrirConversa() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (ofertaId: string) => api<Chat>('/chats', passa<Chat>(), { method: 'POST', body: { offerId: ofertaId } }),
    onSuccess: () => qc.invalidateQueries({ queryKey: k.chats }),
  })
}

export function useEnviarMensagem(id: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (conteudo: string) => api<Mensagem>(`/chats/${id}/messages`, passa<Mensagem>(), { method: 'POST', body: { content: conteudo } }),
    onSuccess: () => Promise.all([qc.invalidateQueries({ queryKey: k.mensagens(id) }), qc.invalidateQueries({ queryKey: k.chats })]),
  })
}

// ---------------- Notificações ----------------

export function useNotificacoes() {
  return useQuery({
    queryKey: k.notificacoes,
    queryFn: () => api<Pagina<Notificacao>>('/notifications?limit=50', passa<Pagina<Notificacao>>()),
    refetchInterval: 30_000,
  })
}

export function useMarcarLidas() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (id?: string) => api(id ? `/notifications/${id}/read` : '/notifications/read-all', passa(), { method: 'POST' }),
    onSuccess: () => qc.invalidateQueries({ queryKey: k.notificacoes }),
  })
}

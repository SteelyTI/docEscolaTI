import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from './http'
import { comChave } from './idempotencia'
import { queryKeys } from './queryKeys'
import type {
  Avaliacao, CancelamentoPedido, Carteira, Categoria, Chat, ConfirmacaoEntrega, Encontro, Entrega, LocalSeguro, LoteMoeda, Lancamento, Mensagem, MetodoDeposito,
  Movimento, Notificacao, NovaCompra, NovaContraproposta, NovaProposta, NovoEncontro, Pagina, PaginaNotificacoes, Pedido, PreviaCheckout, Proposta, QrCode,
} from './contratos'

/**
 * Carteira, checkout, pedidos, propostas, chat, encontros e notificações (EDTS-411).
 * Corpos em camelCase: o backend recusa campos desconhecidos (422).
 * Rotas que movimentam dinheiro ou moedas levam Idempotency-Key (UUID v4, ADR-14).
 */

const passa = <T>(): { parse: (d: unknown) => T } => ({ parse: (d) => d as T })
/** POST com Idempotency-Key que se repete enquanto o resultado for incerto (ADR-14). */
const enviarUmaVez = <T>(rota: string, body?: unknown) =>
  comChave(rota, body, (chave) => api<T>(rota, passa<T>(), { method: 'POST', body, idempotencyKey: chave }))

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

/** Lista por cursor (ADR-13): a página seguinte vem de meta.nextCursor. */
function paginado<T, P extends Pagina<T> = Pagina<T>>(rota: string, parametros: Record<string, string>) {
  return {
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }: { pageParam: string | undefined }) => {
      const q = new URLSearchParams(parametros)
      if (pageParam) q.set('cursor', pageParam)
      return api<P>(`${rota}?${q}`, passa<P>())
    },
    getNextPageParam: (p: P) => (p.meta.hasMore ? (p.meta.nextCursor ?? undefined) : undefined),
  }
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
    mutationFn: ({ amountCents, method }: { amountCents: number; method: MetodoDeposito }) =>
      enviarUmaVez<Movimento>('/wallet/deposits', { amountCents, method }),
    onSuccess: invalidar,
  })
}

export function useSacar() {
  const invalidar = useInvalidarCarteira()
  return useMutation({
    mutationFn: ({ amountCents }: { amountCents: number }) =>
      enviarUmaVez<Movimento>('/wallet/withdrawals', { amountCents }),
    onSuccess: invalidar,
  })
}

// ---------------- Checkout e pedidos ----------------

/** O resumo recebe `offerId` e, com proposta aceita, `proposalId` (camelCase). Se a proposta não vale mais, a API responde 409. */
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
    mutationFn: (dados: NovaCompra) =>
      enviarUmaVez<Pedido>('/checkout', dados),
    onSuccess: () => qc.invalidateQueries({ queryKey: k.pedidos }),
  })
}

async function todosOsPedidos(role: 'COMPRADOR' | 'VENDEDOR') {
  const pedidos: Pedido[] = []
  for (let cursor: string | null | undefined = null; ; ) {
    const q = new URLSearchParams({ role, limit: '50' })
    if (cursor) q.set('cursor', cursor)
    const pagina: Pagina<Pedido> = await api<Pagina<Pedido>>(`/orders?${q}`, passa<Pagina<Pedido>>())
    pedidos.push(...pagina.data)
    cursor = pagina.meta.nextCursor
    if (!pagina.meta.hasMore || !cursor) return pedidos
  }
}

/** Compras e vendas: a API lista um papel por vez (sem `role`, só as compras). */
export function usePedidos() {
  return useQuery({
    queryKey: k.pedidos,
    queryFn: async () => {
      const [compras, vendas] = await Promise.all([todosOsPedidos('COMPRADOR'), todosOsPedidos('VENDEDOR')])
      const unicos = new Map([...compras, ...vendas].map((p) => [p.id, p]))
      return { data: [...unicos.values()].sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt)) }
    },
  })
}

export function usePedido(id: string, ativo = true) {
  return useQuery({ enabled: ativo, queryKey: k.pedido(id), queryFn: () => api<Pedido>(`/orders/${id}`, passa<Pedido>()) })
}

/**
 * Cancelar o pedido antes da entrega (036): comprador ou vendedor (CancelOrderIn). O anúncio reabre,
 * por isso a busca também é atualizada.
 * A avaliação (037) segue sem rota no contrato e só existe na demonstração.
 */
export function useCancelarPedido(id: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (dados: CancelamentoPedido) =>
      enviarUmaVez<Pedido>(`/orders/${id}/cancel`, dados),
    // Sem devolver a promessa: o formulário some quando o pedido volta cancelado.
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['negocios'] })
      void qc.invalidateQueries({ queryKey: queryKeys.anuncios.todos })
    },
  })
}

export function useAvaliacao(id: string) {
  return useQuery({ queryKey: ['negocios', 'avaliacao', id], queryFn: () => api<Avaliacao | null>(`/orders/${id}/review`, passa<Avaliacao | null>()), retry: false })
}

export function useAvaliar(id: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (dados: { rating: number; tags: string[]; comment: string }) =>
      enviarUmaVez<Avaliacao>(`/orders/${id}/review`, dados),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['negocios', 'avaliacao', id] }),
  })
}

export function useAgendarEncontro(pedidoId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (dados: NovoEncontro) =>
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
    mutationFn: (dados: ConfirmacaoEntrega) =>
      enviarUmaVez<Entrega>(`/orders/${pedidoId}/delivery-confirmation`, dados),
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
  return useInfiniteQuery({
    queryKey: [...k.propostas, papel],
    ...paginado<Proposta>('/proposals', { role, limit: '20' }),
  })
}

export function useProposta(id: string) {
  return useQuery({ queryKey: k.proposta(id), queryFn: () => api<Proposta>(`/proposals/${id}`, passa<Proposta>()) })
}

export function useEnviarProposta(ofertaId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (dados: NovaProposta) => api<Proposta>(`/offers/${ofertaId}/proposals`, passa<Proposta>(), { method: 'POST', body: dados }),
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
    mutationFn: (dados: NovaContraproposta) =>
      api<Proposta>(`/proposals/${id}/counter`, passa<Proposta>(), { method: 'POST', body: dados }),
    onSuccess: () => qc.invalidateQueries({ queryKey: k.propostas }),
  })
}

// ---------------- Chat ----------------

export function useConversas() {
  return useInfiniteQuery({ queryKey: k.chats, ...paginado<Chat>('/chats', { limit: '50' }) })
}

export function useConversa(id: string) {
  return useQuery({ queryKey: k.chat(id), queryFn: () => api<Chat>(`/chats/${id}`, passa<Chat>()) })
}

export function useMensagens(id: string) {
  return useInfiniteQuery({
    queryKey: k.mensagens(id),
    ...paginado<Mensagem>(`/chats/${id}/messages`, { limit: '50' }),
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
  return useInfiniteQuery({
    queryKey: k.notificacoes,
    ...paginado<Notificacao, PaginaNotificacoes>('/notifications', { limit: '50' }),
    refetchInterval: 30_000,
  })
}

export function useMarcarLidas() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (id?: string): Promise<Notificacao | { updated?: number }> =>
      id ? api<Notificacao>(`/notifications/${id}/read`, passa<Notificacao>(), { method: 'POST' }) : api('/notifications/read-all', passa(), { method: 'POST' }),
    onSuccess: () => qc.invalidateQueries({ queryKey: k.notificacoes }),
  })
}

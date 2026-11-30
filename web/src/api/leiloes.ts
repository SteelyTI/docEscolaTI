import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from './http'

/**
 * Leilões exclusivos de hardware (EDTS-417, branch EDTS-410: motor com SELECT FOR UPDATE e
 * anti-sniping de 3 min). Campos em snake_case, como o backend devolve. O lance exige
 * Idempotency-Key (ADR-14) e last_seen_bid_centavos (ADR-15): se o valor mudou, volta 409.
 * Tempo real: o backend expõe um canal (realtime_channel); enquanto o WebSocket não está
 * no front, a tela atualiza por consulta curta e usa server_now para alinhar o cronômetro.
 */

export type StatusLeilao = 'ABERTO' | 'ENCERRADO'

export type Leilao = {
  id: string
  oferta_id: string
  seller_id: string
  titulo: string
  categoria: string
  lance_inicial_centavos: number
  incremento_minimo_centavos: number
  valor_vigente_centavos: number
  vencedor_id: string | null
  termina_em: string
  server_now: string
  prorrogacoes_anti_sniping: number
  status: StatusLeilao
  realtime_channel: string
}

export type LanceFeito = {
  bid_id: string
  auction_id: string
  bidder_id: string
  valor_centavos: number
  taxa_moedas_retida: number
  saldo_disponivel_apos: number
  saldo_bloqueado_apos: number
  status: string
  termina_em: string
  anti_sniping_extended: boolean
  prorrogacoes_anti_sniping: number
  idempotent_replay: boolean
}

export type NovoLeilao = {
  oferta_id: string
  titulo: string
  categoria: string
  lance_inicial_centavos: number
  incremento_minimo_centavos: number
  duracao_segundos: number
}

const passa = <T>(): { parse: (d: unknown) => T } => ({ parse: (d) => d as T })
const chaves = {
  todos: ['leiloes'] as const,
  um: (id: string) => ['leiloes', id] as const,
}

/** Lista leilões; a consulta curta mantém a lista próxima do valor atual. */
export function useLeiloes() {
  return useQuery({
    queryKey: chaves.todos,
    queryFn: () => api<Leilao[]>('/leiloes/', passa<Leilao[]>()),
    refetchInterval: 5000,
  })
}

/** Um leilão. Enquanto estiver aberto, consulta a cada 2 s para refletir lances de outras pessoas. */
export function useLeilao(id: string) {
  return useQuery({
    queryKey: chaves.um(id),
    queryFn: () => api<Leilao>(`/leiloes/${id}`, passa<Leilao>()),
    refetchInterval: (consulta) => (consulta.state.data?.status === 'ABERTO' ? 2000 : false),
  })
}

export function useCriarLeilao() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (dados: NovoLeilao) => api<Leilao>('/leiloes/', passa<Leilao>(), { method: 'POST', body: dados }),
    onSuccess: () => qc.invalidateQueries({ queryKey: chaves.todos }),
  })
}

export function useDarLance(id: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (dados: { valor_centavos: number; last_seen_bid_centavos: number }) =>
      api<LanceFeito>(`/leiloes/${id}/lances`, passa<LanceFeito>(), { method: 'POST', body: dados, idempotencyKey: crypto.randomUUID() }),
    onSuccess: () => Promise.all([qc.invalidateQueries({ queryKey: chaves.um(id) }), qc.invalidateQueries({ queryKey: chaves.todos })]),
  })
}

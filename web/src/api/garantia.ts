import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from './http'

/**
 * Garantia, disputas, laudos, arbitragem e denúncias (EDTS-470). Contratos copiados dos
 * schemas do branch; corpos em camelCase. Moderação exige papel MODERATOR (dependência
 * Moderator do backend) e aparece só para quem tem esse papel em /me.
 */

export type MotivoDisputa = 'DEVOLUCAO' | 'RECLAMACAO'
export type StatusDisputa = 'ABERTA' | 'EM_MEDIACAO' | 'EM_ANALISE_TECNICA' | 'AGUARDANDO_DUPLA_APROVACAO' | 'RESOLVIDA_COMPRADOR' | 'RESOLVIDA_VENDEDOR' | 'ENCERRADA'
export type ResultadoArbitragem = 'REFUND_BUYER' | 'RELEASE_SELLER'
export type MotivoDenuncia = 'ANUNCIO_FALSO' | 'GOLPE' | 'CONDUTA_INADEQUADA' | 'SPAM' | 'OUTRO'
export type StatusDenuncia = 'ABERTA' | 'EM_ANALISE' | 'PROCEDENTE' | 'IMPROCEDENTE'
export type TipoSancao = 'WARNING' | 'TEMP_SUSPENSION' | 'PERMANENT_BAN'

export type Disputa = {
  id: string
  orderId: string
  buyerId: string
  sellerId: string
  openedBy: string
  reason: MotivoDisputa
  description: string
  status: StatusDisputa
  escalationLevel: number
  createdAt: string
  responseDeadline: string
  updatedAt: string | null
  resolutionNotes: string | null
  resolvedAt: string | null
  escalationRequestDeadline: string | null
}

export type Laudo = {
  id: string
  disputeId: string
  submittedBy: string
  relato: string
  videoUrl: string
  serialNumberInformed: string
  serialNumberMatches: boolean | null
  photoUrls: string[]
  createdAt: string
}

export type DecisaoArbitragem = {
  id: string
  disputeId: string
  orderId: string
  decisionType: 'REVELIA' | 'MODERADOR'
  outcome: ResultadoArbitragem
  amountCents: number
  reason: string
  rubricCriteria: Record<string, unknown>
  requiresDualApproval: boolean
  escalationLevel: number
  moderator1Id: string | null
  moderator2Id: string | null
  finalized: boolean
  decidedAt: string
  finalizedAt: string | null
}

export type Denuncia = {
  id: string
  reporterId: string
  reportedUserId: string
  reason: MotivoDenuncia
  description: string
  createdAt: string
  evidenceUrls: string[]
  orderId: string | null
  status: StatusDenuncia
  moderatorId: string | null
  resolutionNotes: string | null
  resolvedAt: string | null
}

export type Sancao = {
  id: string
  userId: string
  type: TipoSancao
  reason: string
  moderator1Id: string
  appliedAt: string
  complaintId: string | null
  expiresAt: string | null
  requiresDualApproval: boolean
  moderator2Id: string | null
  finalized: boolean
}

const passa = <T>(): { parse: (d: unknown) => T } => ({ parse: (d) => d as T })
const chaves = {
  disputas: ['garantia', 'disputas'] as const,
  disputa: (id: string) => ['garantia', 'disputa', id] as const,
  laudos: (id: string) => ['garantia', 'laudos', id] as const,
  decisao: (id: string) => ['garantia', 'decisao', id] as const,
  filaArbitragem: ['garantia', 'fila-arbitragem'] as const,
  denuncias: ['garantia', 'denuncias'] as const,
  filaDenuncias: ['garantia', 'fila-denuncias'] as const,
  denuncia: (id: string) => ['garantia', 'denuncia', id] as const,
}

export function useAbrirGarantia() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (dados: { orderId: string; descricao: string }) =>
      api<Disputa>('/garantia/solicitacoes', passa<Disputa>(), { method: 'POST', body: dados }),
    onSuccess: () => qc.invalidateQueries({ queryKey: chaves.disputas }),
  })
}

export function useDisputas() {
  return useQuery({ queryKey: chaves.disputas, queryFn: () => api<Disputa[]>('/disputas', passa<Disputa[]>()) })
}

export function useDisputa(id: string) {
  return useQuery({ queryKey: chaves.disputa(id), queryFn: () => api<Disputa>(`/disputas/${id}`, passa<Disputa>()) })
}

export function useLaudos(id: string) {
  return useQuery({ queryKey: chaves.laudos(id), queryFn: () => api<Laudo[]>(`/disputas/${id}/laudos`, passa<Laudo[]>()) })
}

export function useEnviarLaudo(id: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (dados: { relato: string; videoUrl: string; serialNumberInformed: string; photoUrls: string[] }) =>
      api<Laudo>(`/disputas/${id}/laudos`, passa<Laudo>(), { method: 'POST', body: dados }),
    onSuccess: () => qc.invalidateQueries({ queryKey: chaves.laudos(id) }),
  })
}

export function useEscalonar(id: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: () => api<Disputa>(`/disputas/${id}/escalonar`, passa<Disputa>(), { method: 'POST' }),
    onSuccess: () => qc.invalidateQueries({ queryKey: chaves.disputa(id) }),
  })
}

export function useFilaArbitragem() {
  return useQuery({ queryKey: chaves.filaArbitragem, queryFn: () => api<Disputa[]>('/arbitragem/fila', passa<Disputa[]>()) })
}

export function useDecisaoArbitragem(id: string) {
  return useQuery({ queryKey: chaves.decisao(id), queryFn: () => api<DecisaoArbitragem | null>(`/arbitragem/disputas/${id}`, passa()) })
}

export function useDecidirArbitragem(id: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (dados: { outcome: ResultadoArbitragem; motivo: string; rubrica: Record<string, unknown> }) =>
      api<DecisaoArbitragem>(`/arbitragem/disputas/${id}/decisoes`, passa<DecisaoArbitragem>(), { method: 'POST', body: dados }),
    onSuccess: () => Promise.all([qc.invalidateQueries({ queryKey: chaves.decisao(id) }), qc.invalidateQueries({ queryKey: chaves.filaArbitragem })]),
  })
}

export function useAbrirDenuncia() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (dados: { reportedUserId: string; reason: MotivoDenuncia; description: string; evidenceUrls: string[]; orderId?: string }) =>
      api<Denuncia>('/denuncias', passa<Denuncia>(), { method: 'POST', body: dados }),
    onSuccess: () => qc.invalidateQueries({ queryKey: chaves.denuncias }),
  })
}

export function useMinhasDenuncias() {
  return useQuery({ queryKey: chaves.denuncias, queryFn: () => api<Denuncia[]>('/denuncias', passa<Denuncia[]>()) })
}

export function useFilaDenuncias() {
  return useQuery({ queryKey: chaves.filaDenuncias, queryFn: () => api<Denuncia[]>('/denuncias/fila', passa<Denuncia[]>()) })
}

export function useDecidirDenuncia(id: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (dados: { procedente: boolean; motivo: string }) =>
      api<Denuncia>(`/denuncias/${id}/decisao`, passa<Denuncia>(), { method: 'POST', body: dados }),
    onSuccess: () => Promise.all([qc.invalidateQueries({ queryKey: chaves.filaDenuncias }), qc.invalidateQueries({ queryKey: chaves.denuncia(id) })]),
  })
}

export function useSancionar(id: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (dados: { tipo: TipoSancao; motivo: string; diasSuspensao?: number }) =>
      api<Sancao>(`/denuncias/${id}/sancao`, passa<Sancao>(), { method: 'POST', body: dados }),
    onSuccess: () => qc.invalidateQueries({ queryKey: chaves.filaDenuncias }),
  })
}

/** Papel do usuário logado (GET /me). Decide se a área de moderação aparece. */
export function useMeuPapel() {
  return useQuery({
    queryKey: ['sessao', 'papel'],
    queryFn: () => api<{ id: string; role: string }>('/me', passa<{ id: string; role: string }>()),
    retry: false,
  })
}

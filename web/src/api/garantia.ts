import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from './http'

/**
 * Garantia, disputas, laudos, arbitragem e denúncias (EDTS-470). Contratos copiados dos
 * schemas do branch; corpos em camelCase. Todo POST daqui exige Idempotency-Key (ADR-14).
 * Moderação exige o papel `moderador` (MODERATOR_ROLE em app/api/deps.py) e aparece só para
 * quem tem esse papel em /me.
 */

export const PAPEL_MODERADOR = 'moderador'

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
const chaveNova = () => crypto.randomUUID()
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

export type Evidencias = { relato: string; videoUrl: string; serialNumberInformed: string; photoUrls: string[] }

/**
 * Abre a garantia (DEVOLUCAO) ou a reclamação (RECLAMACAO) e, em seguida, anexa o laudo com as
 * evidências: o backend recebe os dois em rotas separadas. Se só o laudo falhar, a disputa já
 * existe: `erroLaudo` avisa a tela para pedir o reenvio no detalhe, sem abrir outra.
 */
function useAbrir(rota: '/garantia/solicitacoes' | '/disputas') {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ evidencias, ...dados }: { orderId: string; descricao: string; evidencias?: Evidencias }) => {
      const disputa = await api<Disputa>(rota, passa<Disputa>(), { method: 'POST', body: dados, idempotencyKey: chaveNova() })
      let erroLaudo: unknown = null
      if (evidencias) {
        try {
          await api<Laudo>(`/disputas/${disputa.id}/laudos`, passa<Laudo>(), { method: 'POST', body: evidencias, idempotencyKey: chaveNova() })
        } catch (erro) {
          erroLaudo = erro
        }
      }
      return { disputa, erroLaudo }
    },
    // Sem devolver a promessa: esperar a recarga desmonta o formulário (passa a existir disputa)
    // e o react-query deixa de chamar o aviso e a navegação passados ao mutate.
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: chaves.disputas })
      void qc.invalidateQueries({ queryKey: ['negocios'] })
    },
  })
}

export const useAbrirGarantia = () => useAbrir('/garantia/solicitacoes')
export const useAbrirReclamacao = () => useAbrir('/disputas')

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
    mutationFn: (dados: Evidencias) =>
      api<Laudo>(`/disputas/${id}/laudos`, passa<Laudo>(), { method: 'POST', body: dados, idempotencyKey: chaveNova() }),
    onSuccess: () => Promise.all([qc.invalidateQueries({ queryKey: chaves.laudos(id) }), qc.invalidateQueries({ queryKey: chaves.disputa(id) })]),
  })
}

export function useEscalonar(id: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: () => api<Disputa>(`/disputas/${id}/escalonar`, passa<Disputa>(), { method: 'POST', idempotencyKey: chaveNova() }),
    onSuccess: () => qc.invalidateQueries({ queryKey: chaves.disputa(id) }),
  })
}

export function useFilaArbitragem(ativo = true) {
  return useQuery({ enabled: ativo, queryKey: chaves.filaArbitragem, queryFn: () => api<Disputa[]>('/arbitragem/fila', passa<Disputa[]>()) })
}

/** Decisão e aprovações de uma disputa. Rota só da moderação. */
export function useDecisaoArbitragem(id: string) {
  return useQuery({
    queryKey: chaves.decisao(id),
    queryFn: () => api<DecisaoArbitragem | null>(`/arbitragem/disputas/${id}`, passa<DecisaoArbitragem | null>()),
  })
}

export function useDecidirArbitragem(id: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (dados: { outcome: ResultadoArbitragem; motivo: string; rubrica: Record<string, unknown> }) =>
      api<DecisaoArbitragem>(`/arbitragem/disputas/${id}/decisoes`, passa<DecisaoArbitragem>(), { method: 'POST', body: dados, idempotencyKey: chaveNova() }),
    // Sem devolver a promessa: o caso sai da fila na recarga e o aviso do mutate se perderia.
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: chaves.decisao(id) })
      void qc.invalidateQueries({ queryKey: chaves.filaArbitragem })
      void qc.invalidateQueries({ queryKey: chaves.disputa(id) })
      void qc.invalidateQueries({ queryKey: chaves.disputas })
    },
  })
}

export function useAbrirDenuncia() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (dados: { reportedUserId: string; reason: MotivoDenuncia; description: string; evidenceUrls: string[]; orderId?: string }) =>
      api<Denuncia>('/denuncias', passa<Denuncia>(), { method: 'POST', body: dados, idempotencyKey: chaveNova() }),
    onSuccess: () => qc.invalidateQueries({ queryKey: chaves.denuncias }),
  })
}

export function useMinhasDenuncias() {
  return useQuery({ queryKey: chaves.denuncias, queryFn: () => api<Denuncia[]>('/denuncias', passa<Denuncia[]>()) })
}

export function useFilaDenuncias(ativo = true) {
  return useQuery({ enabled: ativo, queryKey: chaves.filaDenuncias, queryFn: () => api<Denuncia[]>('/denuncias/fila', passa<Denuncia[]>()) })
}

export type PedidoSancao = { tipo: TipoSancao; motivo: string; diasSuspensao?: number }

function sancionar(denunciaId: string, dados: PedidoSancao) {
  return api<Sancao>(`/denuncias/${encodeURIComponent(denunciaId)}/sancao`, passa<Sancao>(), { method: 'POST', body: dados, idempotencyKey: chaveNova() })
}

/**
 * Julga a denúncia e, se procedente, já aplica a sanção escolhida. Precisa ser uma ação só:
 * depois de julgada, a denúncia sai da fila (`/denuncias/fila` só traz as pendentes). Se só a
 * sanção falhar, `erroSancao` devolve o motivo (a decisão já está registrada).
 */
export function useJulgarDenuncia(id: string, aoJulgar: (r: { denuncia: Denuncia; sancao: Sancao | null; erroSancao: unknown }) => void) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ procedente, motivo, sancao }: { procedente: boolean; motivo: string; sancao?: PedidoSancao }) => {
      const denuncia = await api<Denuncia>(`/denuncias/${id}/decisao`, passa<Denuncia>(), { method: 'POST', body: { procedente, motivo }, idempotencyKey: chaveNova() })
      let aplicada: Sancao | null = null
      let erroSancao: unknown = null
      if (procedente && sancao) {
        try {
          aplicada = await sancionar(id, sancao)
        } catch (erro) {
          erroSancao = erro
        }
      }
      return { denuncia, sancao: aplicada, erroSancao }
    },
    // O aviso fica no hook: o cartão da denúncia some da fila assim que ela é recarregada.
    onSuccess: (resultado) => {
      aoJulgar(resultado)
      return qc.invalidateQueries({ queryKey: chaves.filaDenuncias })
    },
  })
}

/** Segunda aprovação de um banimento definitivo (STY050-RN03), pelo protocolo da denúncia. */
export function useAprovarBanimento() {
  return useMutation({
    mutationFn: ({ denunciaId, motivo }: { denunciaId: string; motivo: string }) => sancionar(denunciaId, { tipo: 'PERMANENT_BAN', motivo }),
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

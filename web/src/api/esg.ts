import { useMutation, useQueries, useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from './http'
import type { Ecoponto } from './contratos'

/**
 * Impacto ESG, ecopontos e doação para ONG (EDTS-447). Ecopontos seguem o contrato atual (EcopontoOut,
 * EDTS-445). Impacto ESG e doação ainda usam o contrato antigo (esg/plataforma e ong/doacao), que o
 * backend trocou: ficam fora do site até as telas serem refeitas (lib/recursos.ts).
 */

export type PontoSerie = { mes: string; lixo_eletronico_evitado_kg: number }

export type EsgPessoal = {
  user_id: string
  total_transacoes: number
  lixo_eletronico_evitado_kg: number
  co2e_evitado_kg: number
  minerais_preservados_g: number
  agua_poupada_litros: number
  selo_sustentabilidade: string
  periodo_apuracao: { de: string | null; ate: string | null }
  serie_mensal?: PontoSerie[]
}

export type EsgPlataforma = {
  regiao_solicitada: string
  regiao_apurada: string
  k_anonimato_atendido: boolean
  amostra_transacoes: number
  min_k_exigido: number
  lixo_eletronico_evitado_kg: number
  co2e_evitado_kg: number
  minerais_preservados_g: number
  agua_poupada_litros: number
  metodologia_versao: string
  escalonamento_aplicado: boolean
  serie_mensal?: PontoSerie[]
  quebra_categoria?: { categoria: string; lixo_eletronico_evitado_kg: number }[]
}

export type FatorLca = {
  categoria: string
  massa_media_kg: number
  co2e_evitado_kg: number
  minerais_preservados_g: number
  agua_poupada_litros: number
  fonte_metodologia: string
}

export type Metodologia = { versao: string; vigente_desde: string; padrao_referencia: string; fatores: FatorLca[]; k_anonimato_minimo: number }

/** `HARDWARE` e `descricao_hardware` são assumidos: o teste do backend só mostra a doação de moedas. */
export type PedidoDoacao = { ong_id: string; mensagem_apoio?: string } & (
  | { tipo_doacao: 'MOEDAS'; moedas_doacao: number }
  | { tipo_doacao: 'HARDWARE'; descricao_hardware: string }
)

export type ResultadoDoacao = {
  success: boolean
  protocolo_doacao: string
  ong_id: string
  status: string
  moedas_transferidas: number
  impacto_estimado: { vidas_impactadas_estimadas: number; pontos_esg_creditados: number }
  created_at: string
}

const passa = <T>(): { parse: (d: unknown) => T } => ({ parse: (d) => d as T })

export function useEsgPessoal(de: string | null) {
  return useQuery({
    queryKey: ['esg', 'pessoal', de],
    queryFn: () => api<EsgPessoal>(`/esg/me${de ? `?de=${de}` : ''}`, passa<EsgPessoal>()),
  })
}

const consultaPlataforma = (regiao: string) => ({
  queryKey: ['esg', 'plataforma', regiao],
  queryFn: () => api<EsgPlataforma>(`/esg/plataforma?regiao=${encodeURIComponent(regiao)}`, passa<EsgPlataforma>()),
})

export function useEsgPlataforma(regiao: string) {
  return useQuery(consultaPlataforma(regiao))
}

/** Uma consulta por região, para o comparativo (o backend não devolve a quebra por região). */
export function useEsgRegioes(regioes: readonly string[]) {
  return useQueries({ queries: regioes.map(consultaPlataforma) })
}

export function useMetodologia() {
  return useQuery({ queryKey: ['esg', 'metodologia'], queryFn: () => api<Metodologia>('/esg/metodologia', passa<Metodologia>()), staleTime: Infinity })
}

export function useEcopontos(cidade: string, estado: string) {
  const busca = new URLSearchParams()
  if (cidade.trim()) busca.set('cidade', cidade.trim())
  if (estado.trim()) busca.set('estado', estado.trim().toUpperCase())
  const sufixo = busca.toString() ? `?${busca}` : ''
  return useQuery({
    queryKey: ['ecopontos', cidade.trim(), estado.trim().toUpperCase()],
    queryFn: () => api<Ecoponto[]>(`/ong/ecopontos${sufixo}`, passa<Ecoponto[]>()),
    // Mantém a lista na tela enquanto a nova busca carrega (sem piscar a cada letra).
    placeholderData: (anterior) => anterior,
  })
}

export function useDoar() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (dados: PedidoDoacao) =>
      api<ResultadoDoacao>('/ong/doacao', passa<ResultadoDoacao>(), { method: 'POST', body: dados, idempotencyKey: crypto.randomUUID() }),
    onSuccess: () => Promise.all([qc.invalidateQueries({ queryKey: ['esg'] }), qc.invalidateQueries({ queryKey: ['negocios'] })]),
  })
}

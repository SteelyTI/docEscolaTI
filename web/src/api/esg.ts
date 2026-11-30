import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from './http'

/**
 * Impacto ESG, ecopontos e doação para ONG (EDTS-447). Contratos do backend (esg.py, ong.py na main).
 * Campos em snake_case. Os prefixos /esg e os caminhos de ecopontos/doação seguem o que o backend
 * declara nos módulos; confirme ao integrar. A plataforma só mostra números com k-anonimato (k >= 30).
 */

export type EsgPessoal = {
  user_id: string
  total_transacoes: number
  lixo_eletronico_evitado_kg: number
  co2e_evitado_kg: number
  minerais_preservados_g: number
  agua_poupada_litros: number
  selo_sustentabilidade: string
  periodo_apuracao: { de: string | null; ate: string | null }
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

export type Ecoponto = {
  id: string
  nome: string
  entidade_responsavel: string
  tipo_coleta: string[]
  endereco_completo: string
  cidade: string
  estado: string
  latitude: number
  longitude: number
  horario_funcionamento: string
  contato: string
}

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

export function useEsgPessoal() {
  return useQuery({ queryKey: ['esg', 'pessoal'], queryFn: () => api<EsgPessoal>('/esg/me', passa<EsgPessoal>()) })
}

export function useEsgPlataforma(regiao: string) {
  return useQuery({
    queryKey: ['esg', 'plataforma', regiao],
    queryFn: () => api<EsgPlataforma>(`/esg/plataforma?regiao=${encodeURIComponent(regiao)}`, passa<EsgPlataforma>()),
  })
}

export function useMetodologia() {
  return useQuery({ queryKey: ['esg', 'metodologia'], queryFn: () => api<Metodologia>('/esg/metodologia', passa<Metodologia>()), staleTime: Infinity })
}

export function useEcopontos(cidade: string, estado: string) {
  const busca = new URLSearchParams()
  if (cidade.trim()) busca.set('cidade', cidade.trim())
  if (estado.trim()) busca.set('estado', estado.trim().toUpperCase())
  const sufixo = busca.toString() ? `?${busca}` : ''
  return useQuery({ queryKey: ['ecopontos', cidade.trim(), estado.trim().toUpperCase()], queryFn: () => api<Ecoponto[]>(`/ecopontos${sufixo}`, passa<Ecoponto[]>()) })
}

export function useDoar() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (dados: { ong_id: string; moedas_doacao: number }) =>
      api<ResultadoDoacao>('/doacao', passa<ResultadoDoacao>(), { method: 'POST', body: dados }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['esg'] }),
  })
}

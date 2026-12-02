import { useMutation, useQueryClient } from '@tanstack/react-query'
import { api } from './http'

/**
 * Scanner IA e desafio de verificação por hardware (EDTS-418, telas 041 e 042; branch EDTS-410).
 * O limiar do ADR-12 tem quatro faixas: LOW_QUALITY_RECAPTURE (foto ruim), AUTO_L5 (>= 80%,
 * preenche sozinho e dá 20 moedas), TOP3_HYPOTHESES (50% a 79%, escolhe entre 3) e
 * MANUAL_CURATION (< 50%, vai para a fila de curadoria). Campos em snake_case, como o backend devolve.
 * O cliente envia a confiança do modelo: o modelo de visão ainda não está ligado ao backend.
 */

export type FaixaDecisao = 'LOW_QUALITY_RECAPTURE' | 'AUTO_L5' | 'TOP3_HYPOTHESES' | 'MANUAL_CURATION'

export type Hipotese = { sku: string; model_name: string; manufacturer: string; category: string; confidence: number }

export type DecisaoScanner = {
  decision_band: FaixaDecisao
  confidence: number
  auto_filled_sku: string | null
  badge: string
  coins_awarded: number
  candidates: Hipotese[]
  sent_to_curation_queue: boolean
}

export type PedidoScanner = {
  image_hash: string
  top_confidence: number
  detected_sku: string
  detected_category: string
  is_blurry_or_low_light: boolean
  selected_hypothesis_sku?: string | null
}

export type VotoDesafio = {
  challenge_id: string
  voter_id: string
  chosen_sku: string
  total_votes: number
  required_votes: number
  consensus_reached: boolean
  winning_sku: string | null
  agreement_ratio: number
  coins_rewarded: number
  wallet_available_balance: number
}

const passa = <T>(): { parse: (d: unknown) => T } => ({ parse: (d) => d as T })

/** Analisa a foto pela confiança do modelo e devolve a faixa de decisão (ADR-12). */
export function useAnalisarScanner() {
  return useMutation({
    mutationFn: (dados: PedidoScanner) => api<DecisaoScanner>('/scanner/analyze', passa<DecisaoScanner>(), { method: 'POST', body: dados }),
  })
}

/** Voto no desafio de hardware (tela 041). Com 5 votos e maioria clara, o consenso fecha o desafio. */
export function useVotarDesafio(id: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (dados: { chosen_sku: string }) =>
      api<VotoDesafio>(`/scanner/desafios/${id}/votar`, passa<VotoDesafio>(), { method: 'POST', body: dados }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['scanner', 'desafio', id] }),
  })
}

/** Hardwares do catálogo que o desafio oferece como opções (vem da navegação; o backend não expõe leitura do desafio). */
export const CATALOGO_SCANNER: Hipotese[] = [
  { sku: 'RTX-3060-12GB', model_name: 'GeForce RTX 3060 12 GB', manufacturer: 'NVIDIA', category: 'gpu', confidence: 0 },
  { sku: 'RTX-3060TI-8GB', model_name: 'GeForce RTX 3060 Ti 8 GB', manufacturer: 'NVIDIA', category: 'gpu', confidence: 0 },
  { sku: 'GTX-1660-6GB', model_name: 'GeForce GTX 1660 6 GB', manufacturer: 'NVIDIA', category: 'gpu', confidence: 0 },
  { sku: 'RX-6600-8GB', model_name: 'Radeon RX 6600 8 GB', manufacturer: 'AMD', category: 'gpu', confidence: 0 },
]

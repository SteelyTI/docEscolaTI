import { delay, http, HttpResponse } from 'msw'
import { CATALOGO_SCANNER } from '@/api/scanner'

/**
 * Simulação do Scanner IA (EDTS-418): faixas do ADR-12 (>= 80% AUTO_L5 com 20 moedas; 50 a 79%
 * TOP3_HYPOTHESES; < 50% MANUAL_CURATION; foto tremida LOW_QUALITY_RECAPTURE) e desafio de
 * hardware de 5 votos com consenso (tela 041). Moedas e saldo são simulados.
 */

type Autenticar = (request: Request) => { usuario: { id: string } } | null

const BASE = '*/api/v1'
const LATENCIA = import.meta.env.MODE === 'test' ? 0 : 300
const VOTOS_NECESSARIOS = 5
const CONSENSO_MINIMO = 0.6

const votos = new Map<string, Map<string, string>>()

export function reiniciarScanner() {
  votos.clear()
}

function problema(status: number, code: string, detail: string) {
  return HttpResponse.json(
    { type: `https://steely.dev/erros/${code.toLowerCase()}`, title: detail, status, detail, code, correlationId: crypto.randomUUID() },
    { status, headers: { 'Content-Type': 'application/problem+json' } },
  )
}

export function handlersScanner(autenticar: Autenticar) {
  const quem = (request: Request) => autenticar(request)?.usuario.id ?? null

  return [
    http.post(`${BASE}/scanner/analyze`, async ({ request }) => {
      await delay(LATENCIA)
      if (!quem(request)) return problema(401, 'UNAUTHENTICATED', 'Envie Authorization: Bearer <jwt>.')
      const c = (await request.json()) as {
        top_confidence: number; detected_sku: string; detected_category: string; is_blurry_or_low_light: boolean; selected_hypothesis_sku?: string | null
      }
      const base = { confidence: c.top_confidence, candidates: [], sent_to_curation_queue: false }
      if (c.is_blurry_or_low_light) {
        return HttpResponse.json({ ...base, decision_band: 'LOW_QUALITY_RECAPTURE', confidence: 0, auto_filled_sku: null, badge: 'Recaptura necessária', coins_awarded: 0 })
      }
      if (c.top_confidence >= 0.8) {
        return HttpResponse.json({ ...base, decision_band: 'AUTO_L5', auto_filled_sku: c.detected_sku, badge: 'Identificado por IA', coins_awarded: 20 })
      }
      if (c.top_confidence >= 0.5) {
        if (c.selected_hypothesis_sku) {
          return HttpResponse.json({ ...base, decision_band: 'TOP3_HYPOTHESES', auto_filled_sku: c.selected_hypothesis_sku, badge: 'Escolha confirmada', coins_awarded: 10 })
        }
        const candidatos = CATALOGO_SCANNER.slice(0, 3).map((h, i) => ({ ...h, confidence: Number((c.top_confidence - i * 0.07).toFixed(2)) }))
        return HttpResponse.json({ ...base, decision_band: 'TOP3_HYPOTHESES', auto_filled_sku: null, badge: 'Escolha uma das 3 opções', coins_awarded: 0, candidates: candidatos })
      }
      return HttpResponse.json({ ...base, decision_band: 'MANUAL_CURATION', auto_filled_sku: null, badge: 'Revisão manual', coins_awarded: 0, sent_to_curation_queue: true })
    }),

    http.post(`${BASE}/scanner/desafios/:challengeId/votar`, async ({ request, params }) => {
      await delay(LATENCIA)
      const id = quem(request)
      if (!id) return problema(401, 'UNAUTHENTICATED', 'Envie Authorization: Bearer <jwt>.')
      const { chosen_sku } = (await request.json()) as { chosen_sku: string }
      const desafio = String(params.challengeId)
      const mapa = votos.get(desafio) ?? new Map<string, string>()
      if (mapa.has(id)) return problema(409, 'ALREADY_VOTED', 'Você já votou neste desafio.')
      mapa.set(id, chosen_sku)
      votos.set(desafio, mapa)

      const total = mapa.size
      const contagem = new Map<string, number>()
      mapa.forEach((sku) => contagem.set(sku, (contagem.get(sku) ?? 0) + 1))
      const ordenados = [...contagem.entries()].sort((a, b) => b[1] - a[1])
      const vencedor = ordenados[0]?.[0] ?? chosen_sku
      const quantos = ordenados[0]?.[1] ?? 0
      const razao = quantos / total
      const consenso = total >= VOTOS_NECESSARIOS && razao >= CONSENSO_MINIMO

      return HttpResponse.json(
        {
          challenge_id: desafio,
          voter_id: id,
          chosen_sku,
          total_votes: total,
          required_votes: VOTOS_NECESSARIOS,
          consensus_reached: consenso,
          winning_sku: consenso ? vencedor : null,
          agreement_ratio: Number(razao.toFixed(2)),
          coins_rewarded: 2,
          wallet_available_balance: 340 + 2,
        },
        { status: 201 },
      )
    }),
  ]
}

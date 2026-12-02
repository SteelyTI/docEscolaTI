import { delay, http, HttpResponse } from 'msw'

/**
 * Simulação de ESG, ecopontos e doação (EDTS-447), com os caminhos e as regras do backend
 * (esg.py e ong.py): ecopontos e doação ficam sob /ong; região com menos de 30 negociações é
 * escalada para o Brasil (k-anonimato, ADR-04). As séries mensais e a quebra por categoria são o
 * que o ADR-22 prevê e o backend ainda não devolve.
 */

type Autenticar = (request: Request) => { usuario: { id: string } } | null

const BASE = '*/api/v1'
const LATENCIA = import.meta.env.MODE === 'test' ? 0 : 250
const K_MINIMO = 30

const FATORES = [
  { categoria: 'gpu', massa_media_kg: 1.25, co2e_evitado_kg: 42.5, minerais_preservados_g: 185.0, agua_poupada_litros: 1200.0, fonte_metodologia: 'LCA Ecoinvent 3.8 / Circular Electronics Partnership' },
  { categoria: 'motherboard', massa_media_kg: 0.95, co2e_evitado_kg: 31.2, minerais_preservados_g: 310.0, agua_poupada_litros: 950.0, fonte_metodologia: 'E-waste Inventory & Precious Metals Recovery Benchmark' },
  { categoria: 'ram', massa_media_kg: 0.045, co2e_evitado_kg: 4.8, minerais_preservados_g: 22.5, agua_poupada_litros: 180.0, fonte_metodologia: 'Semiconductor Energy Intensity Studies - DDR4/DDR5' },
  { categoria: 'cpu', massa_media_kg: 0.035, co2e_evitado_kg: 18.4, minerais_preservados_g: 48.0, agua_poupada_litros: 640.0, fonte_metodologia: 'Silicon Ingot Refining & Fabrication Embodied Carbon Model' },
]

/** Amostra de negociações por região, como no backend: o Norte fica abaixo do k mínimo. */
const AMOSTRAS: Record<string, number> = { BRASIL_CONSOLIDADO: 1420, SUDESTE: 810, SUL: 430, CENTRO_OESTE: 115, NORDESTE: 50, NORTE: 15 }

const ECOPONTOS = [
  {
    id: 'eco-mga-01', name: 'Ecoponto Central Maringá', responsibleEntity: 'Associação Maringaense de Reciclagem Eletrônica', ecopontoType: 'ECOPONTO', mailIn: false,
    acceptedMaterials: ['Placas', 'Cabos', 'Baterias'], preparation: ['Apague seus dados de HDs e SSDs', 'Retire pilhas e baterias'],
    address: 'Av. Colombo, 5790 - Zona 7', city: 'Maringá', state: 'PR', latitude: -23.4075, longitude: -51.9389, openingHours: 'Seg a sex, 8h às 18h', contactInfo: null,
  },
  {
    id: 'eco-mga-02', name: 'Ponto Verde UniCesumar', responsibleEntity: 'Projeto Steely Circular', ecopontoType: 'PARCEIRO', mailIn: true,
    acceptedMaterials: ['Periféricos', 'Processadores'], preparation: [],
    address: 'Av. Guedner, 1610 - Jardim Aclimação', city: 'Maringá', state: 'PR', latitude: -23.4419, longitude: -51.9167, openingHours: 'Seg a sex, 7h às 22h', contactInfo: 'Recepção do bloco',
  },
  {
    id: 'eco-cwb-01', name: 'Ponto Verde Curitiba - Centro', responsibleEntity: 'Rede Paranaense de Descarte Eletrônico', ecopontoType: 'ECOPONTO', mailIn: false,
    acceptedMaterials: ['Placas', 'Processadores'], preparation: ['Leve os cabos enrolados e separados'],
    address: 'Rua XV de Novembro, 1000', city: 'Curitiba', state: 'PR', latitude: -25.4284, longitude: -49.2733, openingHours: null, contactInfo: null,
  },
]

function problema(status: number, code: string, detail: string) {
  return HttpResponse.json(
    { type: `https://steely.app/problems/${code.toLowerCase().replace(/_/g, '-')}`, title: detail, status, detail, code, correlationId: crypto.randomUUID() },
    { status, headers: { 'Content-Type': 'application/problem+json' } },
  )
}

/** Últimos `meses` meses até hoje, repartindo o total com um crescimento gradual. */
function serieMensal(total: number, meses: number) {
  const pesos = Array.from({ length: meses }, (_, i) => i + 2 + (i % 2 === 0 ? 1 : 0))
  const soma = pesos.reduce((a, b) => a + b, 0)
  const hoje = new Date()
  return pesos.map((peso, i) => {
    const d = new Date(Date.UTC(hoje.getUTCFullYear(), hoje.getUTCMonth() - (meses - 1 - i), 1))
    return { mes: d.toISOString().slice(0, 7), lixo_eletronico_evitado_kg: Math.round(((total * peso) / soma) * 100) / 100 }
  })
}

/** Meses cobertos pelo período pedido em ?de= (sem `de`, o histórico todo: 10 meses). */
function mesesDoPeriodo(de: string | null) {
  if (!de) return 10
  const inicio = new Date(`${de}T00:00:00Z`)
  const hoje = new Date()
  const meses = (hoje.getUTCFullYear() - inicio.getUTCFullYear()) * 12 + hoje.getUTCMonth() - inicio.getUTCMonth() + 1
  return Math.max(1, Math.min(12, meses))
}

export function handlersEsg(autenticar: Autenticar) {
  const quem = (request: Request) => autenticar(request)?.usuario.id ?? null

  return [
    http.get(`${BASE}/esg/me`, async ({ request }) => {
      await delay(LATENCIA)
      const id = quem(request)
      if (!id) return problema(401, 'UNAUTHENTICATED', 'Envie Authorization: Bearer <jwt>.')
      const q = new URL(request.url).searchParams
      const meses = mesesDoPeriodo(q.get('de'))
      const parte = meses / 10 > 1 ? 1 : meses / 10
      const arred = (v: number) => Math.round(v * parte * 100) / 100
      return HttpResponse.json({
        user_id: id, total_transacoes: Math.max(1, Math.round(4 * parte)), lixo_eletronico_evitado_kg: arred(4.09), co2e_evitado_kg: arred(96.9),
        minerais_preservados_g: arred(562.5), agua_poupada_litros: arred(2750), selo_sustentabilidade: 'CIRCULAR_PRATA',
        periodo_apuracao: { de: q.get('de'), ate: q.get('ate') }, serie_mensal: serieMensal(arred(4.09), meses),
      })
    }),

    http.get(`${BASE}/esg/plataforma`, async ({ request }) => {
      await delay(LATENCIA)
      const q = new URL(request.url).searchParams
      const pedida = (q.get('regiao') ?? 'BRASIL_CONSOLIDADO').toUpperCase()
      const escalar = (AMOSTRAS[pedida] ?? 0) < K_MINIMO
      const apurada = escalar ? 'BRASIL_CONSOLIDADO' : pedida
      const amostra = AMOSTRAS[apurada] as number
      const fator = amostra / 100
      const lixo = Math.round(872.4 * fator * 100) / 100
      return HttpResponse.json({
        regiao_solicitada: pedida, regiao_apurada: apurada, k_anonimato_atendido: true, amostra_transacoes: amostra, min_k_exigido: K_MINIMO,
        lixo_eletronico_evitado_kg: lixo, co2e_evitado_kg: Math.round(24150 * fator), minerais_preservados_g: Math.round(112400 * fator),
        agua_poupada_litros: Math.round(682000 * fator), metodologia_versao: 'v1.0-2026', escalonamento_aplicado: escalar,
        serie_mensal: serieMensal(lixo, mesesDoPeriodo(q.get('de'))),
        quebra_categoria: [
          { categoria: 'gpu', lixo_eletronico_evitado_kg: Math.round(lixo * 0.46) },
          { categoria: 'motherboard', lixo_eletronico_evitado_kg: Math.round(lixo * 0.31) },
          { categoria: 'cpu', lixo_eletronico_evitado_kg: Math.round(lixo * 0.14) },
          { categoria: 'ram', lixo_eletronico_evitado_kg: Math.round(lixo * 0.09) },
        ],
      })
    }),

    http.get(`${BASE}/esg/metodologia`, async () => {
      await delay(LATENCIA)
      return HttpResponse.json({
        versao: 'v1.0-2026', vigente_desde: '2026-01-01T00:00:00Z', padrao_referencia: 'LCA Ecoinvent 3.8 + Circular Electronics Partnership (CEP)',
        fatores: FATORES, k_anonimato_minimo: K_MINIMO,
      })
    }),

    http.get(`${BASE}/ong/ecopontos`, async ({ request }) => {
      await delay(LATENCIA)
      if (!quem(request)) return problema(401, 'UNAUTHENTICATED', 'Envie Authorization: Bearer <jwt>.')
      const url = new URL(request.url)
      const cidade = url.searchParams.get('cidade')?.toLowerCase()
      const estado = url.searchParams.get('estado')?.toUpperCase()
      return HttpResponse.json(ECOPONTOS.filter((e) => (!cidade || e.city.toLowerCase() === cidade) && (!estado || e.state === estado)))
    }),

    http.post(`${BASE}/ong/doacao`, async ({ request }) => {
      await delay(LATENCIA)
      const id = quem(request)
      if (!id) return problema(401, 'UNAUTHENTICATED', 'Envie Authorization: Bearer <jwt>.')
      const corpo = (await request.json()) as { ong_id: string; tipo_doacao?: string; moedas_doacao?: number; descricao_hardware?: string }
      if (!corpo.ong_id || !corpo.tipo_doacao) return problema(422, 'VALIDATION_ERROR', 'Informe a ONG parceira e o tipo da doação.')
      const emMoedas = corpo.tipo_doacao === 'MOEDAS'
      const moedas = emMoedas ? (corpo.moedas_doacao ?? 0) : 0
      if (emMoedas && (moedas <= 0 || moedas > 340)) return problema(409, 'INSUFFICIENT_COINS', 'Saldo de moedas insuficiente para a doação.')
      const protocolo = `DON-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${crypto.randomUUID().slice(0, 6).toUpperCase()}`
      return HttpResponse.json({
        success: true, protocolo_doacao: protocolo, ong_id: corpo.ong_id, status: 'CONFIRMADA', moedas_transferidas: moedas,
        impacto_estimado: { vidas_impactadas_estimadas: Math.max(1, Math.floor((moedas || 10) / 10)), pontos_esg_creditados: (moedas || 10) * 2 },
        created_at: new Date().toISOString(),
      })
    }),
  ]
}

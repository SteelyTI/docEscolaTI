import { delay, http, HttpResponse } from 'msw'

/**
 * Simulação de ESG, ecopontos e doação (EDTS-447). Fatores LCA e totais seguem a lógica do backend
 * (esg.py / ong.py): plataforma só mostra números com k-anonimato (k >= 30 transações); a região
 * sem amostra suficiente volta com k_anonimato_atendido = false e sem totais úteis.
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

const ECOPONTOS = [
  {
    id: 'eco-mga-01', nome: 'Ecoponto Central Maringá - ReciclaTech', entidade_responsavel: 'Associação Maringaense de Reciclagem Eletrônica',
    tipo_coleta: ['PLACA_MAE', 'GPU', 'FONTE', 'GABINETE', 'CABOS'], endereco_completo: 'Av. Colombo, 5790 - Zona 7', cidade: 'Maringá', estado: 'PR',
    latitude: -23.4075, longitude: -51.9389, horario_funcionamento: 'Seg a Sex: 08h às 18h | Sáb: 08h às 12h', contato: '(44) 3011-4000',
  },
  {
    id: 'eco-cwb-01', nome: 'Ponto Verde Curitiba - Centro', entidade_responsavel: 'Rede Paranaense de Descarte Eletrônico',
    tipo_coleta: ['RAM', 'SSD', 'CPU', 'PLACA_MAE'], endereco_completo: 'Rua XV de Novembro, 1000', cidade: 'Curitiba', estado: 'PR',
    latitude: -25.4284, longitude: -49.2733, horario_funcionamento: 'Seg a Sáb: 09h às 17h', contato: '(41) 3221-5000',
  },
]

function problema(status: number, code: string, detail: string) {
  return HttpResponse.json(
    { type: `https://steely.dev/erros/${code.toLowerCase()}`, title: detail, status, detail, code, correlationId: crypto.randomUUID() },
    { status, headers: { 'Content-Type': 'application/problem+json' } },
  )
}

export function handlersEsg(autenticar: Autenticar) {
  const quem = (request: Request) => autenticar(request)?.usuario.id ?? null

  return [
    http.get(`${BASE}/esg/me`, async ({ request }) => {
      await delay(LATENCIA)
      const id = quem(request)
      if (!id) return problema(401, 'UNAUTHENTICATED', 'Envie Authorization: Bearer <jwt>.')
      return HttpResponse.json({
        user_id: id, total_transacoes: 4, lixo_eletronico_evitado_kg: 4.09, co2e_evitado_kg: 96.9, minerais_preservados_g: 562.5,
        agua_poupada_litros: 2750, selo_sustentabilidade: 'CIRCULAR_PRATA', periodo_apuracao: { de: null, ate: null },
      })
    }),

    http.get(`${BASE}/esg/plataforma`, async ({ request }) => {
      await delay(LATENCIA)
      const regiao = new URL(request.url).searchParams.get('regiao') ?? 'BRASIL_CONSOLIDADO'
      const amostra = regiao === 'BRASIL_CONSOLIDADO' ? 1240 : 12
      const atendido = amostra >= K_MINIMO
      return HttpResponse.json({
        regiao_solicitada: regiao, regiao_apurada: atendido ? regiao : 'BRASIL_CONSOLIDADO', k_anonimato_atendido: atendido,
        amostra_transacoes: amostra, min_k_exigido: K_MINIMO,
        lixo_eletronico_evitado_kg: atendido ? 872.4 : 0, co2e_evitado_kg: atendido ? 15410.2 : 0,
        minerais_preservados_g: atendido ? 112400 : 0, agua_poupada_litros: atendido ? 682000 : 0,
        metodologia_versao: 'v1.0-2026', escalonamento_aplicado: !atendido,
      })
    }),

    http.get(`${BASE}/esg/metodologia`, async () => {
      await delay(LATENCIA)
      return HttpResponse.json({
        versao: 'v1.0-2026', vigente_desde: '2026-01-01T00:00:00Z', padrao_referencia: 'LCA Ecoinvent 3.8 + Circular Electronics Partnership (CEP)',
        fatores: FATORES, k_anonimato_minimo: K_MINIMO,
      })
    }),

    http.get(`${BASE}/ecopontos`, async ({ request }) => {
      await delay(LATENCIA)
      const url = new URL(request.url)
      const cidade = url.searchParams.get('cidade')?.toLowerCase()
      const estado = url.searchParams.get('estado')?.toUpperCase()
      return HttpResponse.json(
        ECOPONTOS.filter((e) => (!cidade || e.cidade.toLowerCase() === cidade) && (!estado || e.estado === estado)),
      )
    }),

    http.post(`${BASE}/doacao`, async ({ request }) => {
      await delay(LATENCIA)
      const id = quem(request)
      if (!id) return problema(401, 'UNAUTHENTICATED', 'Envie Authorization: Bearer <jwt>.')
      const corpo = (await request.json()) as { ong_id: string; moedas_doacao: number }
      if (!corpo.ong_id) return problema(422, 'VALIDATION_ERROR', 'Informe a ONG parceira.')
      if (!corpo.moedas_doacao || corpo.moedas_doacao > 340) return problema(409, 'INSUFFICIENT_COINS', 'Saldo de moedas insuficiente para a doação.')
      const protocolo = `DON-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${crypto.randomUUID().slice(0, 6).toUpperCase()}`
      return HttpResponse.json(
        {
          success: true, protocolo_doacao: protocolo, ong_id: corpo.ong_id, status: 'CONFIRMADA', moedas_transferidas: corpo.moedas_doacao,
          impacto_estimado: { vidas_impactadas_estimadas: Math.max(1, Math.floor(corpo.moedas_doacao / 10)), pontos_esg_creditados: corpo.moedas_doacao * 2 },
          created_at: new Date().toISOString(),
        },
        { status: 201 },
      )
    }),
  ]
}

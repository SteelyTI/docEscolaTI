import { responder, erro, lerQuery, temDadoPessoal, respostaMock } from './mock'

const POR_PAGINA = 2

const PALAVRAS: any = {
  'Placa de vídeo': /placa de v[ií]deo/i,
  'Memória RAM': /mem[oó]ria/i,
  'Processador': /processador/i,
  'Placa-mãe': /placa-m[aã]e/i,
  'Fonte': /fonte/i,
  'Gabinete': /gabinete/i,
}

const MESES = [
  {month: '2026-02', kg: 0.4},
  {month: '2026-03', kg: 0.5},
  {month: '2026-04', kg: 0.4},
  {month: '2026-05', kg: 0.7},
  {month: '2026-06', kg: 0.6},
  {month: '2026-07', kg: 0.85},
  {month: '2026-08', kg: 0.75},
  {month: '2026-09', kg: 1.1},
  {month: '2026-10', kg: 0.9},
  {month: '2026-11', kg: 1.2},
]

const PERIODOS: any = {
  MONTH: {totalKg: 1.2, regionPercentile: 58, co2Kg: 6, mineralsG: 34, items: 2, transactions: 2, meses: 1, sources: {sales: {kg: 0.8, count: 1}, donations: {kg: 0.4, count: 1}, ecopoint: {kg: 0, count: 0, estimated: true}}},
  QUARTER: {totalKg: 3.2, regionPercentile: 65, co2Kg: 16, mineralsG: 92, items: 4, transactions: 5, meses: 3, sources: {sales: {kg: 2.2, count: 3}, donations: {kg: 0.8, count: 1}, ecopoint: {kg: 0.2, count: 1, estimated: true}}},
  YEAR: {totalKg: 7.4, regionPercentile: 72, co2Kg: 38, mineralsG: 212, items: 9, transactions: 11, meses: 12, sources: {sales: {kg: 5.1, count: 8}, donations: {kg: 1.6, count: 2}, ecopoint: {kg: 0.7, count: 1, estimated: true}}},
  ALL: {totalKg: 7.4, regionPercentile: 72, co2Kg: 38, mineralsG: 212, items: 9, transactions: 11, meses: 99, sources: {sales: {kg: 5.1, count: 8}, donations: {kg: 1.6, count: 2}, ecopoint: {kg: 0.7, count: 1, estimated: true}}},
}

const METODOLOGIA = {
  version: '1.2',
  updatedAt: '2026-09-01',
  summary: 'Cada peça reaproveitada evita o descarte da massa média da categoria. CO₂ e minerais vêm de fatores de ciclo de vida (LCA) por categoria. Descarte em ecoponto usa a média da categoria quando o peso não é informado.',
  factors: [
    {category: 'Placa de vídeo', avgMassKg: 1.25, co2Kg: 42.5, mineralsG: 185},
    {category: 'Placa-mãe', avgMassKg: 0.95, co2Kg: 31.2, mineralsG: 310},
    {category: 'Memória RAM', avgMassKg: 0.045, co2Kg: 4.8, mineralsG: 22.5},
    {category: 'Processador', avgMassKg: 0.035, co2Kg: 18.4, mineralsG: 48},
    {category: 'Fonte', avgMassKg: 1.85, co2Kg: 24.6, mineralsG: 45},
    {category: 'Armazenamento', avgMassKg: 0.08, co2Kg: 9.6, mineralsG: 34},
    {category: 'Gabinete', avgMassKg: 6.2, co2Kg: 16.8, mineralsG: 5},
  ],
}

let pedidos: any[] = []
let doacoes: any[] = []
let chaves: any = {}
let doados: string[] = []
let semImpacto = false
let contador = 1

function pedidosIniciais(){
  return [
    {id: 'r1', ong: {id: 'o1', name: 'Instituto Bits do Bem', verified: true, distanceKm: 4.2}, title: 'Computadores para o laboratório de robótica', categories: ['Placa de vídeo', 'Memória RAM'], requirement: 'Mín. 2 GB', received: 3, goal: 8, openUntil: '2027-01-15', daysOnBoard: 60, status: 'ABERTO'},
    {id: 'r2', ong: {id: 'o2', name: 'Escola Comunitária Nova Era', verified: true, distanceKm: 6.8}, title: 'Montar 4 computadores para a sala de informática', categories: ['Processador', 'Placa-mãe', 'Fonte'], requirement: 'Funcionando', received: 5, goal: 12, openUntil: '2027-02-10', daysOnBoard: 60, status: 'ABERTO'},
    {id: 'r3', ong: {id: 'o3', name: 'Associação Recomeço Digital', verified: true, distanceKm: 9.1}, title: 'Gabinetes para cursos de manutenção', categories: ['Gabinete'], requirement: 'Pode ter defeito', received: 1, goal: 5, openUntil: '2026-12-20', daysOnBoard: 30, status: 'ABERTO'},
  ]
}

export function resetarEsg(){
  pedidos = pedidosIniciais()
  doacoes = []
  chaves = {}
  doados = []
  semImpacto = false
  contador = 1
}

export function esgSemImpacto(){
  semImpacto = true
}

export function encherPedido(id: string){
  const p = pedidos.find(x => x.id == id)
  if(p){
    p.received = p.goal
    p.status = 'ATENDIDO'
  }
}

export function pegarDoacoes(){
  return doacoes
}

function impacto(periodo: string){
  const base = PERIODOS[periodo]
  if(semImpacto){
    return {period: periodo, totalKg: 0, deltaKg: 0, currentMonth: '2026-11', regionPercentile: null, co2Kg: 0, mineralsG: 0, items: 0, transactions: 0, monthly: [], sources: {sales: {kg: 0, count: 0}, donations: {kg: 0, count: 0}, ecopoint: {kg: 0, count: 0, estimated: true}}, methodologyVersion: METODOLOGIA.version}
  }
  return {
    period: periodo,
    totalKg: base.totalKg,
    deltaKg: 1.2,
    currentMonth: '2026-11',
    regionPercentile: base.regionPercentile,
    co2Kg: base.co2Kg,
    mineralsG: base.mineralsG,
    items: base.items,
    transactions: base.transactions,
    monthly: MESES.slice(-base.meses),
    sources: base.sources,
    methodologyVersion: METODOLOGIA.version,
  }
}

function compativel(pedido: any, titulo: string){
  return pedido.categories.some((c: any)=> PALAVRAS[c] && PALAVRAS[c].test(titulo))
}

async function meusItens(){
  const res = await respostaMock('/offers/me', 'GET', null, {Authorization: 'Bearer access-mock-1'})
  const dados = await res.json()
  return dados.data || []
}

async function itensCompativeis(pedido: any){
  const lista = await meusItens()
  return lista
    .filter((a: any)=> (a.status == 'ATIVA' || a.status == 'PAUSADA') && !doados.includes(a.id) && compativel(pedido, a.title))
    .map((a: any)=> ({offerId: a.id, title: a.title, status: a.status}))
}

function resumo(p: any){
  return {id: p.id, ong: p.ong, title: p.title, categories: p.categories, requirement: p.requirement, received: p.received, goal: p.goal, openUntil: p.openUntil, daysOnBoard: p.daysOnBoard, status: p.status}
}

async function doar(pedido: any, body: any, cabecalho: any){
  const chave = cabecalho['Idempotency-Key']
  if(!chave) return erro(400, 'IDEMPOTENCY_KEY_REQUIRED', 'Falta a chave de idempotência')
  const corpo = JSON.stringify(body || {})
  if(chaves[chave]){
    if(chaves[chave].corpo != corpo) return erro(422, 'IDEMPOTENCY_KEY_REUSED', 'Chave já usada', 'Essa chave já foi usada em outra doação.')
    return responder(201, chaves[chave].resposta)
  }
  if(pedido.status != 'ABERTO' || pedido.received >= pedido.goal) return erro(409, 'REQUEST_FULFILLED', 'Pedido já atendido', 'Essa ONG já recebeu tudo o que pediu. Veja outros pedidos no mural.')
  const offerId = body && body.offerId
  const lista = await meusItens()
  const item = lista.find((a: any)=> a.id == offerId)
  if(!item) return erro(404, 'OFFER_NOT_FOUND', 'Item não encontrado')
  if(doados.includes(item.id) || (item.status != 'ATIVA' && item.status != 'PAUSADA')) return erro(409, 'ITEM_NOT_AVAILABLE', 'Item indisponível', 'Esse item já foi doado, vendido ou removido.')
  if(!compativel(pedido, item.title)) return erro(422, 'ITEM_NOT_COMPATIBLE', 'Item não combina com o pedido', 'Essa ONG pediu ' + pedido.categories.join(', ') + '.')
  if(temDadoPessoal((body && body.message) || '')) return erro(422, 'PII_OR_CONTACT_DETECTED', 'Dados de contato na mensagem', 'Tire telefone ou e-mail da mensagem. A entrega é confirmada pelo QR Code.')

  contador++
  const resposta = {id: 'd' + contador, requestId: pedido.id, offerId: item.id, status: 'AGUARDANDO_ENTREGA', coinsEarned: 15, createdAt: new Date().toISOString()}
  doados.push(item.id)
  pedido.received++
  doacoes.push(resposta)
  chaves[chave] = {corpo: corpo, resposta: resposta}
  return responder(201, resposta)
}

export async function rotasEsg(caminho: string, metodo: string, body: any, cabecalho: any = {}): Promise<any>{
  const rota = caminho.split('?')[0]

  if(metodo == 'GET' && rota == '/esg/me'){
    const periodo = lerQuery(caminho).period || 'YEAR'
    if(!PERIODOS[periodo]) return erro(400, 'INVALID_PERIOD', 'Período inválido')
    return responder(200, impacto(periodo))
  }

  if(metodo == 'GET' && rota == '/esg/methodology') return responder(200, METODOLOGIA)

  if(metodo == 'GET' && rota == '/ong/requests'){
    const abertos = pedidos.filter(p => p.status == 'ABERTO')
    const inicio = Number(lerQuery(caminho).cursor || 0)
    const pagina = abertos.slice(inicio, inicio + POR_PAGINA)
    const proximo = inicio + POR_PAGINA < abertos.length ? String(inicio + POR_PAGINA) : null
    return responder(200, {data: pagina.map(resumo), meta: {nextCursor: proximo, limit: POR_PAGINA, hasMore: proximo != null}})
  }

  const partes = rota.split('/')
  if(partes[1] == 'ong' && partes[2] == 'requests' && partes[3]){
    const pedido = pedidos.find(p => p.id == partes[3])
    if(!pedido) return erro(404, 'REQUEST_NOT_FOUND', 'Pedido não encontrado', 'Esse pedido saiu do mural.')
    if(metodo == 'GET' && partes.length == 4) return responder(200, {...resumo(pedido), compatibleItems: await itensCompativeis(pedido)})
    if(metodo == 'POST' && partes[4] == 'donations' && partes.length == 5) return doar(pedido, body, cabecalho)
  }

  return null
}

import { URL_API } from './config'
import { rotasLeilao, resetarLeilao } from './mockLeilao'
import { rotasAvisos, resetarAvisos } from './mockAvisos'
import { rotasMapa, resetarMapa } from './mockMapa'
import { rotasEncontro, resetarEncontro } from './mockEncontro'
import { rotasEntrega, resetarEntrega, chavePublica, KID_MOCK } from './mockEntrega'
import { rotasPedidos, resetarPedidos, listarPedidos } from './mockPedidos'
import { rotasEsg, resetarEsg } from './mockEsg'
import { rotasDisputas, resetarDisputas } from './mockDisputas'

let cenarioScanner = 'AUTO_L5'
let anuncios: any[] = []
let contador = 1
let chavesAnuncio: any = {}
let fetchOriginal: any = null

export function mudarCenarioScanner(cenario: string){
  cenarioScanner = cenario
}

function meuAnuncio(dados: any, diasAtras: number){
  const quando = new Date(Date.now() - diasAtras * 86400000).toISOString()
  return {category: 'Placa de vídeo', neighborhood: 'Zona 7', distanceKm: null, boostedUntil: null, inAuction: false, sellerId: 'u1', description: null, views: 0, chats: 0, openProposals: 0, hasSchedule: false, auctionId: null, createdAt: quando, updatedAt: quando, version: new Date(quando).getTime(), ...dados}
}

function anunciosIniciais(){
  return [
    meuAnuncio({id: 'a1', title: 'Placa de vídeo genérica 8GB', priceCents: 165000, status: 'ATIVA', operationalState: 'FUNCIONA', views: 238, chats: 5, openProposals: 2}, 10),
    meuAnuncio({id: 'a2', title: 'Processador 6 núcleos + cooler', category: 'Processador', priceCents: 72000, status: 'ATIVA', operationalState: 'FUNCIONA', views: 96, chats: 2, hasSchedule: true}, 9),
    meuAnuncio({id: 'a3', title: 'Kit memória 16GB DDR4', category: 'Memória RAM', priceCents: 26000, status: 'PAUSADA', operationalState: 'FUNCIONA', views: 41}, 3),
    meuAnuncio({id: 'a4', title: 'Fonte 500W', category: 'Fonte', priceCents: 18000, status: 'REMOVIDA', operationalState: 'FUNCIONA_COM_DEFEITO', views: 12}, 5),
    meuAnuncio({id: 'a5', title: 'Gabinete mid tower', category: 'Gabinete', priceCents: 15000, status: 'EXPIRADA', operationalState: 'FUNCIONA', views: 30, chats: 1}, 40),
  ]
}

const CATEGORIAS_BACKEND = ['Placa de vídeo', 'Processador', 'Placa-mãe', 'Memória RAM', 'Fonte', 'Cooler', 'Ventoinha', 'Gabinete', 'Armazenamento', 'Outros']
const ESTADOS_BACKEND = ['FUNCIONA', 'FUNCIONA_COM_DEFEITO', 'FUNCIONA_EM_PARTES', 'NAO_FUNCIONA_CONHECIDO', 'NAO_FUNCIONA_DESCONHECIDO']
const CAMPOS_NOVO = ['title', 'category', 'operationalState', 'priceCents', 'mediaIds', 'sellerDeclarationAccepted', 'usageTime', 'specs', 'description', 'offerType', 'model', 'serialNumber', 'dataStatus', 'hazardousMaterial', 'allowsProposals', 'minPriceCents', 'deliveryMethod', 'neighborhood', 'defectMediaIds', 'fieldOrigin', 'usedScanner']
const CAMPOS_EDITAR = ['title', 'description', 'priceCents', 'operationalState', 'version']

let endereco: any = null
let fotosSoltas: string[] = []

export function mudarEndereco(novo: any){
  endereco = novo
}

function enderecoInicial(){
  return {neighborhood: 'Zona 7', city: 'Maringá', state: 'PR', latitude: -23.42, longitude: -51.93}
}

function campoAMais(body: any, aceitos: string[]){
  return Object.keys(body || {}).find(k => !aceitos.includes(k))
}

function erroDeCampo(field: string, message: string){
  return responder(422, {type: 'about:blank', title: 'Dados inválidos', status: 422, detail: message, code: 'VALIDATION_ERROR', correlationId: 'mock', errors: [{field: field, message: message}]})
}

function tocar(a: any){
  let agora = Date.now()
  if(agora <= a.version) agora = a.version + 1
  a.updatedAt = new Date(agora).toISOString()
  a.version = agora
}

function detalheDoMeu(a: any){
  return {id: a.id, title: a.title, priceCents: a.priceCents, category: a.category, operationalState: a.operationalState, status: a.status, neighborhood: a.neighborhood, distanceKm: null, boostedUntil: a.boostedUntil, inAuction: a.inAuction, sellerId: a.sellerId, description: a.description, specs: a.specs || [], photos: a.photos || [], auctionId: a.auctionId, views: a.views, createdAt: a.createdAt, hasSchedule: a.hasSchedule, seller: {id: 'u1', displayName: conta.displayName, verified: false, trustScore: null, average: null, reviews: 0}}
}

let vitrine: any[] = []

export function pegarVitrine(){
  return vitrine
}

function vitrineInicial(){
  const dia = 86400000
  const ate = new Date(Date.now() + 2 * dia).toISOString()
  return [
    {id: 'v1', title: 'Placa de vídeo 8GB GDDR6', priceCents: 165000, category: 'Placa de vídeo', operationalState: 'FUNCIONA', status: 'ATIVA', neighborhood: 'Zona 7', distanceKm: 3.4, boostedUntil: ate, inAuction: false, sellerId: 's1'},
    {id: 'v2', title: 'Processador 8 núcleos AM4', priceCents: 98000, category: 'Processador', operationalState: 'FUNCIONA', status: 'ATIVA', neighborhood: 'Zona 5', distanceKm: 4.8, boostedUntil: ate, inAuction: false, sellerId: 's2'},
    {id: 'v3', title: 'Kit 16GB DDR4 3200', priceCents: 26000, category: 'Memória RAM', operationalState: 'FUNCIONA', status: 'ATIVA', neighborhood: 'Centro', distanceKm: 1.2, boostedUntil: ate, inAuction: false, sellerId: 's3'},
    {id: 'v4', title: 'Placa de vídeo 6GB', priceCents: 89000, category: 'Placa de vídeo', operationalState: 'FUNCIONA', status: 'ATIVA', neighborhood: 'Zona 1', distanceKm: 2.1, boostedUntil: null, inAuction: true, sellerId: 's1'},
    {id: 'v5', title: 'Placa-mãe B450 micro ATX', priceCents: 42000, category: 'Placa-mãe', operationalState: 'FUNCIONA', status: 'ATIVA', neighborhood: 'Jardim Alvorada', distanceKm: 5.6, boostedUntil: null, inAuction: false, sellerId: 's4'},
    {id: 'v6', title: 'SSD NVMe 1TB', priceCents: 31000, category: 'Armazenamento', operationalState: 'FUNCIONA', status: 'ATIVA', neighborhood: 'Zona 7', distanceKm: 3.9, boostedUntil: null, inAuction: false, sellerId: 's2'},
    {id: 'v7', title: 'Processador 4 núcleos com defeito no cooler', priceCents: 15000, category: 'Processador', operationalState: 'FUNCIONA_COM_DEFEITO', status: 'ATIVA', neighborhood: 'Vila Operária', distanceKm: 6.3, boostedUntil: null, inAuction: false, sellerId: 's5'},
    {id: 'v8', title: 'Memória 8GB DDR4 notebook', priceCents: 12000, category: 'Memória RAM', operationalState: 'FUNCIONA', status: 'ATIVA', neighborhood: 'Zona 2', distanceKm: 7.1, boostedUntil: null, inAuction: false, sellerId: 's3'},
    {id: 'v9', title: 'Placa de vídeo 4GB antiga', priceCents: 35000, category: 'Placa de vídeo', operationalState: 'FUNCIONA', status: 'ATIVA', neighborhood: 'Zona 3', distanceKm: 8.0, boostedUntil: null, inAuction: false, sellerId: 's5'},
    {id: 'v10', title: 'Gabinete mid tower com 3 fans', priceCents: 22000, category: 'Gabinete', operationalState: 'FUNCIONA', status: 'ATIVA', neighborhood: 'Centro', distanceKm: 8.7, boostedUntil: null, inAuction: false, sellerId: 's4'},
    {id: 'v11', title: 'HD 2TB 7200rpm', priceCents: 18000, category: 'Armazenamento', operationalState: 'FUNCIONA', status: 'ATIVA', neighborhood: 'Zona 6', distanceKm: 9.4, boostedUntil: null, inAuction: false, sellerId: 's2'},
    {id: 'v12', title: 'Placa-mãe para sucata', priceCents: 5000, category: 'Placa-mãe', operationalState: 'NAO_FUNCIONA_CONHECIDO', status: 'ATIVA', neighborhood: 'Zona 4', distanceKm: 11.2, boostedUntil: null, inAuction: false, sellerId: 's1'},
    {id: 'v13', title: 'Processador pausado', priceCents: 50000, category: 'Processador', operationalState: 'FUNCIONA', status: 'PAUSADA', neighborhood: 'Centro', distanceKm: 1.0, boostedUntil: null, inAuction: false, sellerId: 's3'},
    {id: 'v14', title: 'Placa de vídeo 12GB', priceCents: 210000, category: 'Placa de vídeo', operationalState: 'FUNCIONA', status: 'ATIVA', neighborhood: 'Sarandi', distanceKm: 38.5, boostedUntil: null, inAuction: false, sellerId: 's4'},
  ]
}

const VENDEDORES: any = {
  s1: {id: 's1', displayName: 'Lucas M.', region: 'Zona 7, Maringá – PR', memberSince: '2025-08-10T00:00:00Z', verified: true, trustScore: 98, reputation: {average: 4.9, reviews: 41, deals: 57}, esg: {kgAvoided: 12.3}},
  s2: {id: 's2', displayName: 'Ana P.', region: 'Zona 5, Maringá – PR', memberSince: '2026-01-22T00:00:00Z', verified: true, trustScore: 91, reputation: {average: 4.7, reviews: 18, deals: 22}, esg: {kgAvoided: 4.1}},
  s3: {id: 's3', displayName: 'Bruno K.', region: 'Centro, Maringá – PR', memberSince: '2026-04-03T00:00:00Z', verified: false, trustScore: 76, reputation: {average: 4.3, reviews: 6, deals: 7}, esg: {kgAvoided: 1.8}},
  s4: {id: 's4', displayName: 'Carla R.', region: 'Jardim Alvorada, Maringá – PR', memberSince: '2025-11-15T00:00:00Z', verified: true, trustScore: 88, reputation: {average: 4.6, reviews: 12, deals: 15}, esg: {kgAvoided: 6.0}},
  s5: {id: 's5', displayName: 'Diego S.', region: 'Vila Operária, Maringá – PR', memberSince: '2026-06-30T00:00:00Z', verified: false, trustScore: 64, reputation: {average: 4.0, reviews: 3, deals: 4}, esg: {kgAvoided: 0.9}},
}

function detalhePublico(v: any){
  const s = VENDEDORES[v.sellerId]
  return {
    ...v,
    description: v.description || 'Peça usada em PC de casa, sem overclock. Testada antes de anunciar. Retirada em ponto seguro combinado pelo app.',
    specs: v.specs || [v.category, v.operationalState == 'FUNCIONA' ? 'Testada e funcionando' : 'Tem defeito descrito no anúncio'],
    photos: [],
    auctionId: v.inAuction ? 'l' + v.id : null,
    views: 120,
    createdAt: new Date(Date.now() - 5 * 86400000).toISOString(),
    seller: {id: s.id, displayName: s.displayName, verified: s.verified, trustScore: s.trustScore, average: s.reputation.average, reviews: s.reputation.reviews},
  }
}

let conversas: any[] = []
let propostas: any[] = []

function conversasIniciais(){
  const min = 60000
  const agora = Date.now()
  const quando = (m: number)=> new Date(agora - m * min).toISOString()
  return [
    {id: 't1', offerId: 'v1', buyerId: 'u1', sellerId: 's1', createdAt: quando(55), mensagens: [
      {id: 'm1', senderId: 'u1', content: 'Oi! A placa nunca foi aberta?', createdAt: quando(50), readAt: quando(48)},
      {id: 'm2', senderId: 's1', content: 'Nunca abri, lacre intacto e laudo IA aprovado.', createdAt: quando(45), readAt: null},
    ]},
    {id: 't2', offerId: 'a1', buyerId: 'c1', sellerId: 'u1', createdAt: quando(140), mensagens: [
      {id: 'm3', senderId: 'c1', content: 'Boa tarde! Ainda está disponível?', createdAt: quando(130), readAt: null},
    ]},
    {id: 't3', offerId: 'a1', buyerId: 'c2', sellerId: 'u1', createdAt: quando(310), mensagens: []},
  ]
}

const HORA = 3600000
const MAXIMO_CONTRAPROPOSTAS = 3
const PAPEIS = ['COMPRADOR', 'VENDEDOR']
const STATUS_PROPOSTA = ['PENDENTE', 'ACEITA', 'RECUSADA', 'CANCELADA', 'EXPIRADA']
const CAMPOS_PROPOSTA = ['amountCents', 'deliveryMode', 'safePointId', 'tradeItem', 'message']
const CAMPOS_CONTRA = ['amountCents', 'message']

function propostasIniciais(){
  const agora = Date.now()
  const quando = (h: number)=> new Date(agora + h * HORA).toISOString()
  const base = {sellerId: 'u1', deliveryMode: 'PONTO_SEGURO', safePointId: null, tradeDescription: null, tradeValueCents: 0, counterRounds: 0}
  return [
    {...base, id: 'p1', offerId: 'a1', buyerId: 'c1', amountCents: 155000, message: 'Consigo buscar amanhã às 18h no ponto seguro.', status: 'PENDENTE', awaiting: 'VENDEDOR', expiresAt: quando(18), createdAt: quando(-2), updatedAt: quando(-2)},
    {...base, id: 'p2', offerId: 'a1', buyerId: 'c2', amountCents: 140000, message: null, status: 'PENDENTE', awaiting: 'VENDEDOR', expiresAt: quando(9), createdAt: quando(-5), updatedAt: quando(-5)},
    {...base, id: 'p3', offerId: 'a2', buyerId: 'c2', amountCents: 70000, message: null, status: 'ACEITA', awaiting: 'VENDEDOR', expiresAt: quando(-20), createdAt: quando(-40), updatedAt: quando(-30)},
    {...base, id: 'p4', offerId: 'a2', buyerId: 'c1', amountCents: 50000, message: null, status: 'RECUSADA', awaiting: 'VENDEDOR', expiresAt: quando(-30), createdAt: quando(-50), updatedAt: quando(-45)},
  ]
}

function expirarPropostas(){
  const agora = Date.now()
  propostas.forEach(p => {
    if(p.status == 'PENDENTE' && new Date(p.expiresAt).getTime() <= agora){
      p.status = 'EXPIRADA'
      p.updatedAt = new Date(agora).toISOString()
    }
  })
}

function propostaPublica(p: any){
  return {
    id: p.id,
    offerId: p.offerId,
    buyerId: p.buyerId,
    sellerId: p.sellerId,
    amountCents: p.amountCents,
    cashAmountCents: p.amountCents - p.tradeValueCents,
    tradeDescription: p.tradeDescription,
    tradeValueCents: p.tradeValueCents,
    deliveryMode: p.deliveryMode,
    safePointId: p.safePointId,
    message: p.message,
    status: p.status,
    awaiting: p.awaiting,
    counterRounds: p.counterRounds,
    expiresAt: p.expiresAt,
    createdAt: p.createdAt,
    updatedAt: p.updatedAt,
  }
}

function valorValido(n: any){
  return typeof n == 'number' && Number.isInteger(n) && n > 0 && n <= 100000000
}

function anuncioDaProposta(p: any){
  return anuncios.find(a => a.id == p.offerId) || vitrine.find(v => v.id == p.offerId) || null
}

function anuncioDaConversa(t: any){
  return vitrine.find(v => v.id == t.offerId) || anuncios.find(a => a.id == t.offerId) || {id: t.offerId, title: 'Anúncio', priceCents: 0, status: 'REMOVIDA'}
}

function temPedido(t: any){
  return listarPedidos().some((p: any)=> p.offerId == t.offerId && p.buyerId == t.buyerId)
}

function conversaSoLeitura(t: any){
  const status = anuncioDaConversa(t).status
  if(status == 'ATIVA' || status == 'RESERVADA') return false
  if(status == 'VENDIDA') return !temPedido(t)
  return true
}

function contatosLiberados(t: any){
  const a = anuncioDaConversa(t)
  return (a.status == 'RESERVADA' && a.reservedFor == t.buyerId) || temPedido(t)
}

function mensagemPublica(t: any, m: any){
  return {id: m.id, chatId: t.id, senderId: m.senderId, content: m.content, createdAt: m.createdAt, readAt: m.readAt}
}

function resumoConversa(t: any, eu: string){
  expirarPropostas()
  const ultima = t.mensagens[t.mensagens.length - 1]
  const a = anuncioDaConversa(t)
  const daConversa = propostas.filter(p => p.offerId == t.offerId && p.buyerId == t.buyerId)
  daConversa.sort((x, y)=> String(y.createdAt).localeCompare(String(x.createdAt)))
  return {
    id: t.id,
    offer: {id: a.id, title: a.title, priceCents: a.priceCents, status: a.status},
    buyerId: t.buyerId,
    sellerId: t.sellerId,
    contactsReleased: contatosLiberados(t),
    readOnly: conversaSoLeitura(t),
    unreadCount: t.mensagens.filter((m: any)=> m.senderId != eu && !m.readAt).length,
    lastMessage: ultima ? mensagemPublica(t, ultima) : null,
    proposal: daConversa.length > 0 ? propostaPublica(daConversa[0]) : null,
    createdAt: t.createdAt,
    updatedAt: ultima ? ultima.createdAt : t.createdAt,
  }
}

export function semAcento(t: string){
  return (t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
}

export function lerQuery(caminho: string){
  const q: any = {}
  const partes = caminho.split('?')
  if(partes.length < 2) return q
  partes[1].split('&').forEach(p => {
    const [k, v] = p.split('=')
    q[k] = decodeURIComponent((v || '').replace(/\+/g, ' '))
  })
  return q
}

let falhasLogin = 0
let carenciaAte: any = null
let conta: any = {}
let seguranca: any = {}
let perfilCompleto = false
let bloqueioExclusao: any = null
let pedidoExclusao: any = null
let chavesExclusao: any = {}

export const CONTA_TESTE = {identifier: 'teste@steely.dev', password: 'Steely@2026x'}
export const CONTA_2FA = {identifier: 'doisfatores@steely.dev', password: 'Steely@2026x', code: '123456', recuperacao: 'STEEL-Y2026'}

function contaInicial(){
  return {
    id: 'u1',
    displayName: 'Usuário Teste',
    bio: 'Monto PCs nas horas vagas.',
    region: 'Zona 7, Maringá – PR',
    memberSince: '2026-03-01T00:00:00Z',
    avatarUrl: null,
    emailMasked: 'te•••@steely.dev',
    emailVerified: true,
    twoFactorEnabled: true,
    reputation: {average: 4.8, reviews: 23, deals: 31, criteria: [
      {key: 'communication', average: 4.9},
      {key: 'punctuality', average: 4.6},
      {key: 'listingAccuracy', average: 4.8},
    ]},
    esg: {kgAvoided: 7.4, badges: [{id: 'b1', kind: 'recycler'}, {id: 'b2', kind: 'donor'}]},
    listings: {active: 3, paused: 1},
    coins: 340,
    version: 1,
  }
}

function segurancaInicial(){
  const dia = 86400000
  return {
    twoFactor: {enabled: true, method: 'APP'},
    passwordChangedAt: new Date(Date.now() - 60 * dia).toISOString(),
    sessions: [
      {id: 's1', device: 'Android · este aparelho', kind: 'mobile', location: 'Maringá, PR', lastActiveAt: new Date().toISOString(), current: true},
      {id: 's2', device: 'Chrome no Windows', kind: 'desktop', location: 'Maringá, PR', lastActiveAt: new Date(Date.now() - 3 * dia).toISOString(), current: false},
    ],
  }
}

function sessaoNova(){
  contador++
  return {status: 'AUTHENTICATED', accessToken: 'access-mock-' + contador, refreshToken: 'refresh-mock-' + contador, expiresIn: 900, qrPublicKey: chavePublica(), qrKeyId: KID_MOCK, user: {id: conta.id, displayName: conta.displayName, avatarUrl: conta.avatarUrl}}
}

function codigosRecuperacao(){
  const lista = []
  for(let i = 0; i < 8; i++) lista.push(Math.random().toString(36).slice(2, 7).toUpperCase() + '-' + Math.random().toString(36).slice(2, 7).toUpperCase())
  return lista
}

export function mudarConta(dados: any){
  Object.assign(conta, dados)
}

export function ligarPerfilCompleto(ligar = true){
  perfilCompleto = ligar
}

export function mudarBloqueioExclusao(codigo: any){
  bloqueioExclusao = codigo
}

const BLOQUEIOS_EXCLUSAO: any = {
  ACTIVE_ORDER_OR_ESCROW_BLOCKS_DELETION: 'Há um pedido em andamento, em custódia ou em disputa. Conclua antes de excluir a conta.',
  ACTIVE_AUCTION_BLOCKS_DELETION: 'Você lidera um leilão em aberto. Aguarde o fim do leilão para excluir a conta.',
  NON_ZERO_COIN_BALANCE_BLOCKS_DELETION: 'Ainda há saldo de moedas. Use ou doe o saldo antes de excluir a conta.',
}

function lerCookie(cabecalho: any, nome: string){
  const texto = String(cabecalho.Cookie || cabecalho.cookie || '')
  const achou = texto.split(';').map(t => t.trim()).find(t => t.startsWith(nome + '='))
  return achou ? achou.slice(nome.length + 1) : ''
}

export function resetarMock(){
  chavesAnuncio = {}
  anuncios = anunciosIniciais()
  endereco = enderecoInicial()
  fotosSoltas = []
  vitrine = vitrineInicial()
  conversas = conversasIniciais()
  propostas = propostasIniciais()
  cenarioScanner = 'AUTO_L5'
  falhasLogin = 0
  carenciaAte = null
  conta = contaInicial()
  seguranca = segurancaInicial()
  perfilCompleto = false
  bloqueioExclusao = null
  pedidoExclusao = null
  chavesExclusao = {}
  resetarLeilao()
  resetarAvisos()
  resetarMapa()
  resetarEncontro()
  resetarEntrega()
  resetarPedidos()
  resetarEsg()
  resetarDisputas()
}

export function responder(status: number, corpo: any){
  return new Response(JSON.stringify(corpo), {status: status, headers: {'Content-Type': status >= 400 ? 'application/problem+json' : 'application/json'}})
}

export function erro(status: number, code: string, title: string, detail?: string){
  return responder(status, {type: 'about:blank', title: title, status: status, detail: detail || title, code: code, correlationId: 'mock'})
}

export function temDadoPessoal(texto: string){
  return /\S+@\S+\.\S+/.test(texto) || /\d[\d\s().-]{7,}\d/.test(texto)
}

export async function respostaMock(caminho: string, metodo: string, body: any, cabecalho: any = {}){
  await new Promise(r => setTimeout(r, 300))

  if(metodo == 'POST' && caminho == '/auth/login'){
    if(falhasLogin >= 5) return responder(429, {type: 'about:blank', title: 'Muitas tentativas', status: 429, detail: 'Muitas tentativas. Tente de novo em 15 minutos.', code: 'LOGIN_LOCKED', retryAfter: 900})
    if(falhasLogin >= 3 && !cabecalho['X-Turnstile-Token']) return erro(403, 'CAPTCHA_REQUIRED', 'Confirme que você é humano')
    const certo = body && (body.identifier == CONTA_TESTE.identifier || body.identifier == CONTA_2FA.identifier) && body.password == CONTA_TESTE.password
    if(!certo){
      falhasLogin++
      if(falhasLogin >= 5) return responder(429, {type: 'about:blank', title: 'Muitas tentativas', status: 429, detail: 'Muitas tentativas. Tente de novo em 15 minutos.', code: 'LOGIN_LOCKED', retryAfter: 900})
      return erro(401, 'INVALID_CREDENTIALS', 'E-mail, CPF ou senha incorretos.')
    }
    falhasLogin = 0
    if(carenciaAte) return responder(403, {type: 'about:blank', title: 'Conta em exclusão', status: 403, detail: 'Sua conta está em processo de exclusão.', code: 'ACCOUNT_IN_GRACE_PERIOD', effectiveAt: carenciaAte})
    if(perfilCompleto && body.identifier == CONTA_2FA.identifier) return responder(200, {status: 'TWO_FACTOR_REQUIRED', challengeId: 'c1', method: 'APP'})
    return responder(200, sessaoNova())
  }

  if(metodo == 'POST' && caminho == '/auth/reactivate'){
    const certo = body && (body.identifier == CONTA_TESTE.identifier || body.identifier == CONTA_2FA.identifier) && body.password == CONTA_TESTE.password
    if(!certo) return erro(401, 'INVALID_CREDENTIALS', 'E-mail, CPF ou senha incorretos.')
    if(perfilCompleto && body.identifier == CONTA_2FA.identifier) return responder(200, {status: 'TWO_FACTOR_REQUIRED', challengeId: 'r1', method: 'APP'})
    carenciaAte = null
    pedidoExclusao = null
    return responder(200, sessaoNova())
  }

  if(metodo == 'POST' && caminho == '/auth/login/2fa'){
    if(!perfilCompleto) return erro(404, 'NOT_FOUND', 'Not Found')
    if(!body || (body.code != CONTA_2FA.code && body.code != CONTA_2FA.recuperacao)) return erro(422, 'CODE_INVALID', 'Código inválido.')
    if(body.challengeId == 'r1'){
      carenciaAte = null
      pedidoExclusao = null
    }
    return responder(200, sessaoNova())
  }

  if(metodo == 'POST' && caminho == '/auth/refresh'){
    const token = (body && body.refreshToken) || lerCookie(cabecalho, 'steely_refresh')
    if(!token) return erro(401, 'UNAUTHENTICATED', 'Sem sessão ativa.')
    if(!String(token).startsWith('refresh-mock')) return erro(401, 'TOKEN_EXPIRED', 'Sessão expirada.')
    return responder(200, sessaoNova())
  }

  if(metodo == 'POST' && caminho == '/auth/logout') return new Response(null, {status: 204})

  const interno = cabecalho.Authorization == 'Bearer access-mock-pedidos'
  if(!perfilCompleto && !interno && caminho.startsWith('/me/') && !caminho.startsWith('/me/address')) return erro(404, 'NOT_FOUND', 'Not Found')

  if((caminho == '/me' || caminho.startsWith('/me/') || caminho.startsWith('/lgpd/')) && !String(cabecalho.Authorization || '').startsWith('Bearer access-mock')){
    return erro(401, 'TOKEN_EXPIRED', 'Sessão expirada.')
  }

  if(metodo == 'GET' && caminho == '/me') return responder(200, {id: conta.id, displayName: conta.displayName, avatarUrl: conta.avatarUrl, email: 'teste@steely.dev', role: 'authenticated'})

  if(metodo == 'GET' && caminho == '/me/profile') return responder(200, conta)

  if(metodo == 'PATCH' && caminho == '/me/profile'){
    if(!body.displayName || body.displayName.trim().length < 2) return erro(422, 'VALIDATION_ERROR', 'Use pelo menos 2 caracteres.')
    if(/@|\d{4,}/.test(body.displayName)) return erro(422, 'VALIDATION_ERROR', 'Não use e-mail ou telefone no nome de exibição.')
    if(temDadoPessoal(body.bio || '')) return erro(422, 'PII_OR_CONTACT_DETECTED', 'Dados pessoais no perfil', 'Tire telefone, e-mail ou endereço do "Sobre você".')
    if(body.version && body.version != conta.version) return erro(409, 'CONFLICT', 'O perfil mudou', 'Seu perfil foi alterado em outro aparelho.')
    conta.displayName = body.displayName.trim()
    conta.bio = body.bio || ''
    conta.region = body.region
    conta.version++
    return responder(200, conta)
  }

  if(metodo == 'POST' && caminho == '/me/avatar'){
    conta.avatarUrl = 'https://exemplo.invalid/avatars/' + conta.id + '.webp'
    return responder(200, conta)
  }

  if(metodo == 'GET' && caminho == '/me/security') return responder(200, seguranca)

  if(metodo == 'PUT' && caminho == '/me/password'){
    if(body.currentPassword != CONTA_TESTE.password) return erro(422, 'CURRENT_PASSWORD_INVALID', 'Senha atual incorreta.')
    if(body.newPassword == body.currentPassword) return erro(422, 'PASSWORD_REUSED', 'A nova senha precisa ser diferente da atual.')
    seguranca.passwordChangedAt = new Date().toISOString()
    seguranca.sessions = seguranca.sessions.filter((x: any)=> x.current)
    return new Response(null, {status: 204})
  }

  if(metodo == 'POST' && caminho == '/me/2fa/setup') return responder(200, {secret: 'JBSWY3DPEHPK3PXP', otpauthUrl: 'otpauth://totp/Steely:teste?secret=JBSWY3DPEHPK3PXP&issuer=Steely'})

  if(metodo == 'POST' && caminho == '/me/2fa/enable'){
    if(!body || body.code != CONTA_2FA.code) return erro(422, 'CODE_INVALID', 'Código inválido.')
    seguranca.twoFactor = {enabled: true, method: 'APP'}
    conta.twoFactorEnabled = true
    return responder(200, {codes: codigosRecuperacao()})
  }

  if(metodo == 'POST' && caminho == '/me/2fa/disable'){
    if(body.password != CONTA_TESTE.password) return erro(422, 'CURRENT_PASSWORD_INVALID', 'Senha atual incorreta.')
    if(body.code != CONTA_2FA.code) return erro(422, 'CODE_INVALID', 'Código inválido.')
    seguranca.twoFactor = {enabled: false, method: null}
    conta.twoFactorEnabled = false
    return new Response(null, {status: 204})
  }

  if(metodo == 'POST' && caminho == '/me/2fa/recovery-codes'){
    if(!seguranca.twoFactor.enabled) return erro(409, 'TWO_FACTOR_DISABLED', 'Ative a verificação em duas etapas primeiro.')
    return responder(200, {codes: codigosRecuperacao()})
  }

  const sessao = caminho.match(/^\/me\/sessions\/(\w+)$/)
  if(metodo == 'DELETE' && sessao){
    const s = seguranca.sessions.find((x: any)=> x.id == sessao[1])
    if(!s) return erro(404, 'NOT_FOUND', 'Sessão não encontrada')
    if(s.current) return erro(400, 'CURRENT_SESSION', 'Para sair deste aparelho use "Sair da conta".')
    seguranca.sessions = seguranca.sessions.filter((x: any)=> x.id != s.id)
    return new Response(null, {status: 204})
  }

  if(metodo == 'DELETE' && caminho == '/me/sessions'){
    seguranca.sessions = []
    return new Response(null, {status: 204})
  }

  if(metodo == 'POST' && caminho == '/lgpd/solicitar-exclusao'){
    const chave = cabecalho['Idempotency-Key']
    if(!chave) return erro(400, 'IDEMPOTENCY_KEY_REQUIRED', 'Bad Request', 'Mande o cabeçalho Idempotency-Key.')
    if(chavesExclusao[chave]) return responder(201, chavesExclusao[chave])
    if(!pedidoExclusao){
      if(bloqueioExclusao) return erro(409, bloqueioExclusao, 'Conflict', BLOQUEIOS_EXCLUSAO[bloqueioExclusao])
      const agora = new Date()
      carenciaAte = new Date(agora.getTime() + 30 * 86400000).toISOString()
      pedidoExclusao = {id: 'del-1', status: 'EM_CARENCIA', graceDays: 30, requestedAt: agora.toISOString(), effectiveAt: carenciaAte}
    }
    chavesExclusao[chave] = pedidoExclusao
    return responder(201, pedidoExclusao)
  }

  if(metodo == 'GET' && caminho == '/lgpd/exclusao'){
    if(!pedidoExclusao) return erro(404, 'NOT_FOUND', 'Pedido de exclusão não encontrado')
    return responder(200, pedidoExclusao)
  }

  if(metodo == 'POST' && caminho == '/media'){
    contador++
    const partes: any[] = body && body.getParts ? body.getParts() : []
    const proposito = body && body.get ? body.get('purpose') : null
    const ehVideo = proposito == 'DISPUTE_EVIDENCE' || partes.some((p: any)=> String(p.type || '').startsWith('video/') || p.string == 'DISPUTE_EVIDENCE')
    if(ehVideo) return responder(201, {mediaId: 'm' + contador, url: 'https://exemplo.invalid/disputes-laudos/m' + contador + '.mp4'})
    fotosSoltas.push('m' + contador)
    return responder(201, {mediaId: 'm' + contador, url: 'https://exemplo.invalid/offers-media/m' + contador + '.webp'})
  }

  if(caminho == '/me/address'){
    if(metodo == 'GET'){
      if(!endereco) return erro(404, 'NOT_FOUND', 'Endereço não cadastrado', 'Você ainda não cadastrou o bairro onde faz a retirada.')
      return responder(200, endereco)
    }
    if(metodo == 'PUT'){
      const extra = campoAMais(body, ['neighborhood', 'city', 'state', 'latitude', 'longitude'])
      if(extra) return erroDeCampo(extra, 'Campo não aceito')
      if(!body.neighborhood || body.neighborhood.trim().length < 2) return erroDeCampo('neighborhood', 'Informe o bairro')
      if(!body.city || body.city.trim().length < 2) return erroDeCampo('city', 'Informe a cidade')
      if(!/^[A-Za-z]{2}$/.test(body.state || '')) return erroDeCampo('state', 'UF inválida')
      if(typeof body.latitude != 'number' || typeof body.longitude != 'number') return erroDeCampo('latitude', 'Posição inválida')
      if(body.latitude < -34 || body.latitude > 6 || body.longitude < -74.5 || body.longitude > -28) return erroDeCampo('latitude', 'Posição fora do Brasil')
      endereco = {neighborhood: body.neighborhood.trim(), city: body.city.trim(), state: body.state.toUpperCase(), latitude: Math.round(body.latitude * 100) / 100, longitude: Math.round(body.longitude * 100) / 100}
      return responder(200, endereco)
    }
  }

  if(metodo == 'POST' && caminho == '/scanner/analyze'){
    if(cenarioScanner == 'AUTO_L5') return responder(200, {decisionBand: 'AUTO_L5', confidence: 0.94, sugestao: {titulo: 'Placa de vídeo genérica 8GB', categoria: 'Placa de vídeo', especificacoes: ['8 GB GDDR6', 'PCIe 4.0', '200 W']}})
    if(cenarioScanner == 'TOP3_HYPOTHESES') return responder(200, {decisionBand: 'TOP3_HYPOTHESES', confidence: 0.62, candidates: [
      {titulo: 'Processador 6 núcleos geração 3', categoria: 'Processador', score: 0.62},
      {titulo: 'Processador 6 núcleos geração 2', categoria: 'Processador', score: 0.31},
      {titulo: 'Processador 8 núcleos geração 3', categoria: 'Processador', score: 0.27},
      {titulo: 'Processador 4 núcleos', categoria: 'Processador', score: 0.1},
    ]})
    if(cenarioScanner == 'MANUAL_CURATION') return responder(200, {decisionBand: 'MANUAL_CURATION', confidence: 0.3, categoria: 'Placa-mãe', categoriaConfianca: 0.74})
    if(cenarioScanner == 'LOW_QUALITY_RECAPTURE') return responder(200, {decisionBand: 'LOW_QUALITY_RECAPTURE', orientacao: 'Iluminação insuficiente — tente em um local mais claro'})
    if(cenarioScanner == 'DEMORA') return new Promise(()=>{})
    return responder(200, {decisionBand: 'CIRCUIT_OPEN_FALLBACK'})
  }

  if(metodo == 'GET' && caminho.startsWith('/offers/search')){
    const q = lerQuery(caminho)
    const limite = Math.min(Math.max(Number(q.limit) || 20, 1), 50)
    const inicio = Number(q.cursor) || 0
    const raio = Number(q.radiusKm) || 25
    const min = q.minPriceCents ? Number(q.minPriceCents) : null
    const max = q.maxPriceCents ? Number(q.maxPriceCents) : null
    if(raio < 1 || raio > 100) return erro(422, 'VALIDATION_ERROR', 'Raio inválido', 'O raio vai de 1 a 100 km.')
    if(min != null && max != null && min > max) return erro(422, 'VALIDATION_ERROR', 'Faixa de preço inválida', 'O preço mínimo é maior que o máximo.')
    if(q.condition && !ESTADOS_BACKEND.includes(q.condition)) return erro(422, 'VALIDATION_ERROR', 'Estado inválido', 'Estado de funcionamento inválido.')
    let lista = vitrine.filter(v => v.status == 'ATIVA' && v.distanceKm <= raio)
    if(q.q){
      const termos = semAcento(q.q).split(' ').filter((t: string) => t)
      lista = lista.filter(v => termos.every((t: string) => semAcento(v.title + ' ' + v.category).includes(t)))
    }
    if(q.category) lista = lista.filter(v => v.category == q.category)
    if(q.condition) lista = lista.filter(v => v.operationalState == q.condition)
    if(min != null) lista = lista.filter(v => v.priceCents >= min)
    if(max != null) lista = lista.filter(v => v.priceCents <= max)
    if(q.sort == 'price_asc') lista.sort((a, b)=> a.priceCents - b.priceCents)
    else if(q.sort == 'price_desc') lista.sort((a, b)=> b.priceCents - a.priceCents)
    else lista.sort((a, b)=> a.distanceKm - b.distanceKm)
    const pagina = lista.slice(inicio, inicio + limite)
    const temMais = inicio + limite < lista.length
    return responder(200, {data: pagina, meta: {nextCursor: temMais ? String(inicio + limite) : null, limit: limite, hasMore: temMais}})
  }

  if(metodo == 'GET' && caminho.startsWith('/offers/feed')){
    const q = lerQuery(caminho)
    const limite = Math.min(Math.max(Number(q.limit) || 20, 1), 50)
    let lista = vitrine.filter(v => v.status == 'ATIVA')
    if(q.category) lista = lista.filter(v => v.category == q.category)
    const agora = Date.now()
    lista.sort((a, b)=>{
      const ia = a.boostedUntil && new Date(a.boostedUntil).getTime() > agora ? 0 : 1
      const ib = b.boostedUntil && new Date(b.boostedUntil).getTime() > agora ? 0 : 1
      if(ia != ib) return ia - ib
      return a.distanceKm - b.distanceKm
    })
    const inicio = q.cursor ? lista.findIndex(v => v.id == q.cursor) + 1 : 0
    const pagina = lista.slice(inicio, inicio + limite)
    const temMais = inicio + limite < lista.length
    return responder(200, {data: pagina.map(v => ({...v, distanceKm: null})), meta: {nextCursor: temMais && pagina.length > 0 ? pagina[pagina.length - 1].id : null, limit: limite, hasMore: temMais}})
  }

  if(metodo == 'GET' && caminho.startsWith('/offers/me')){
    return responder(200, {data: anuncios.filter(a => a.status != 'CANCELADA'), meta: {nextCursor: null, limit: 20, hasMore: false}})
  }

  if(metodo == 'GET' && caminho.startsWith('/offers/price-reference')){
    if(caminho.includes(encodeURIComponent('Placa de vídeo'))) return responder(200, {minCents: 155000, maxCents: 180000})
    return erro(404, 'PRICE_REFERENCE_NOT_FOUND', 'Sem referência para esse modelo')
  }

  if(metodo == 'POST' && caminho == '/offers'){
    const chave = cabecalho['Idempotency-Key']
    if(chave && chavesAnuncio[chave]) return responder(201, chavesAnuncio[chave])
    const extra = campoAMais(body, CAMPOS_NOVO)
    if(extra) return erroDeCampo(extra, 'Campo não aceito')
    if(!body.title || body.title.trim().length < 3) return erroDeCampo('title', 'Título muito curto')
    if(!ESTADOS_BACKEND.includes(body.operationalState)) return erroDeCampo('operationalState', 'Estado inválido')
    if(!Number.isInteger(body.priceCents) || body.priceCents < 0) return erroDeCampo('priceCents', 'Preço inválido')
    if(!Array.isArray(body.mediaIds) || body.mediaIds.length < 1 || body.mediaIds.length > 6) return erroDeCampo('mediaIds', 'Envie de 1 a 6 fotos')
    if(body.deliveryMethod != null && !['ENCONTRO', 'RETIRADA', 'PONTO_SEGURO'].includes(body.deliveryMethod)) return erroDeCampo('deliveryMethod', 'Entrega inválida')
    if(!body.sellerDeclarationAccepted) return erroDeCampo('sellerDeclarationAccepted', 'Aceite a declaração do vendedor')
    if(body.hazardousMaterial) return erroDeCampo('hazardousMaterial', 'Item com risco químico')
    if(!CATEGORIAS_BACKEND.includes(body.category)) return erroDeCampo('category', 'Categoria inválida')
    if(body.minPriceCents != null && body.minPriceCents > body.priceCents) return erroDeCampo('minPriceCents', 'O mínimo é maior que o preço')
    if(temDadoPessoal(body.title) || temDadoPessoal(body.description || '') || temDadoPessoal(body.model || '')) return erro(422, 'PII_OR_CONTACT_DETECTED', 'Dados pessoais na descrição', 'Tire telefone, e-mail ou endereço da descrição.')
    if(!endereco) return erro(422, 'ADDRESS_REQUIRED', 'Endereço não cadastrado', 'Cadastre o bairro onde você faz a retirada para publicar anúncios.')
    if(anuncios.filter(a => a.status == 'ATIVA').length >= 20) return erro(422, 'OFFER_LIMIT_REACHED', 'Limite de anúncios atingido', 'Você já tem 20 anúncios ativos.')
    const fotos = [...body.mediaIds, ...(body.defectMediaIds || [])]
    if(new Set(fotos).size != fotos.length || fotos.some((m: string)=> !fotosSoltas.includes(m))) return erro(422, 'VALIDATION_ERROR', 'Foto inválida', 'Uma das fotos não existe ou já foi usada em outro anúncio.')
    fotosSoltas = fotosSoltas.filter(m => !fotos.includes(m))
    contador++
    const novo = meuAnuncio({id: 'novo' + contador, title: body.title, category: body.category, description: body.description || null, priceCents: body.priceCents, operationalState: body.operationalState, status: 'ATIVA', neighborhood: endereco.neighborhood, specs: body.specs || [], photos: fotos.map((m: string)=> 'https://exemplo.invalid/offers-media/' + m + '.webp')}, 0)
    anuncios.push(novo)
    if(chave) chavesAnuncio[chave] = novo
    return responder(201, novo)
  }

  const acao = caminho.match(/^\/offers\/(\w+)\/(pause|reactivate|cancel)$/)
  if(metodo == 'POST' && acao){
    const a = anuncios.find(x => x.id == acao[1])
    if(!a || a.status == 'REMOVIDA' || a.status == 'CANCELADA') return erro(404, 'NOT_FOUND', 'Anúncio não encontrado')

    if(acao[2] == 'pause'){
      if(!body || !body.reason || !String(body.reason).trim()) return erroDeCampo('reason', 'Informe o motivo')
      const sobra = campoAMais(body, ['reason'])
      if(sobra) return erroDeCampo(sobra, 'Campo não aceito')
      if(a.status != 'ATIVA') return erro(409, 'OFFER_INVALID_STATUS', 'Não dá para pausar', 'Só anúncio ativo pode ser pausado.')
      if(a.hasSchedule) return erro(409, 'OFFER_HAS_SCHEDULE', 'Não dá para pausar', 'Esse anúncio tem um pedido em andamento. Conclua ou cancele antes.')
      if(a.auctionId) return erro(409, 'OFFER_IN_AUCTION', 'Não dá para pausar', 'Esse anúncio está em um leilão ativo.')
      a.status = 'PAUSADA'
    }
    if(acao[2] == 'reactivate'){
      if(a.status != 'PAUSADA' && a.status != 'EXPIRADA') return erro(409, 'OFFER_INVALID_STATUS', 'Não dá para reabrir', 'Só anúncio pausado ou expirado pode ser reaberto.')
      if(anuncios.filter(x => x.status == 'ATIVA').length >= 20) return erro(422, 'OFFER_LIMIT_REACHED', 'Limite de anúncios atingido', 'Você já tem 20 anúncios ativos.')
      a.status = 'ATIVA'
    }
    if(acao[2] == 'cancel'){
      if(!['ATIVA', 'PAUSADA', 'EM_TRIAGEM', 'EXPIRADA'].includes(a.status)) return erro(409, 'OFFER_INVALID_STATUS', 'Não dá para excluir', 'Esse anúncio não pode mais ser excluído.')
      if(a.hasSchedule) return erro(409, 'OFFER_HAS_ACTIVE_LINKS', 'Não dá para excluir', 'Esse anúncio tem um pedido em andamento. Conclua ou cancele antes.')
      if(a.auctionId) return erro(409, 'OFFER_HAS_ACTIVE_LINKS', 'Não dá para excluir', 'Esse anúncio está em um leilão ativo.')
      a.status = 'CANCELADA'
    }
    tocar(a)
    return responder(200, a)
  }

  const COMPRADORES: any = {c1: 'Marina C.', c2: 'Pedro A.'}
  const comOutro = (t: any)=>{
    const id = t.buyerId == 'u1' ? t.sellerId : t.buyerId
    const nome = VENDEDORES[id] ? VENDEDORES[id].displayName : COMPRADORES[id] || 'Usuário Steely'
    return {...resumoConversa(t, 'u1'), other: {id: id, displayName: nome, avatarUrl: null}}
  }

  if(metodo == 'GET' && caminho.split('?')[0] == '/chats'){
    const lista = conversas.filter(t => t.buyerId == 'u1' || t.sellerId == 'u1').map(t => comOutro(t))
    return responder(200, {data: lista, meta: {nextCursor: null, limit: 20, hasMore: false}})
  }

  if(metodo == 'POST' && caminho == '/chats'){
    const v = vitrine.find(x => x.id == (body && body.offerId))
    if(!v) return erro(404, 'NOT_FOUND', 'Anúncio não encontrado')
    if(v.sellerId == 'u1') return erro(422, 'OWN_OFFER', 'Esse anúncio é seu')
    let t = conversas.find(x => x.offerId == v.id && x.buyerId == 'u1')
    if(t) return responder(200, comOutro(t))
    if(v.status != 'ATIVA' && v.status != 'RESERVADA') return erro(409, 'OFFER_NOT_AVAILABLE', 'Anúncio indisponível', 'O anúncio não está disponível.')
    t = {id: 't' + (conversas.length + 1) + contador++, offerId: v.id, buyerId: 'u1', sellerId: v.sellerId, createdAt: new Date().toISOString(), mensagens: []}
    conversas.push(t)
    return responder(201, comOutro(t))
  }

  const chat = caminho.match(/^\/chats\/(\w+)(\/messages)?(\?.*)?$/)
  if(chat){
    const t = conversas.find(x => x.id == chat[1])
    if(!t || (t.buyerId != 'u1' && t.sellerId != 'u1')) return erro(404, 'NOT_FOUND', 'Conversa não encontrada')
    if(metodo == 'GET' && !chat[2]) return responder(200, comOutro(t))
    if(metodo == 'GET'){
      const q = lerQuery(caminho)
      const limite = q.limit == undefined ? 50 : Number(q.limit)
      if(!Number.isInteger(limite) || limite < 1 || limite > 100) return erro(422, 'VALIDATION_ERROR', 'Limite inválido')
      const agora = new Date().toISOString()
      const novasPrimeiro = t.mensagens.slice().reverse()
      const inicio = Number(q.cursor) || 0
      const pagina = novasPrimeiro.slice(inicio, inicio + limite)
      const temMais = inicio + limite < novasPrimeiro.length
      const lista = pagina.map((m: any)=> mensagemPublica(t, m))
      pagina.forEach((m: any)=>{ if(m.senderId != 'u1' && !m.readAt) m.readAt = agora })
      return responder(200, {data: lista, meta: {nextCursor: temMais ? String(inicio + limite) : null, limit: limite, hasMore: temMais}})
    }
    if(metodo == 'POST'){
      const b = body || {}
      if(Object.keys(b).some(k => k != 'content')) return erro(422, 'VALIDATION_ERROR', 'Campo desconhecido no corpo')
      const texto = String(b.content || '').trim()
      if(!texto) return erro(422, 'VALIDATION_ERROR', 'Mensagem vazia')
      if(texto.length > 2000) return erro(422, 'VALIDATION_ERROR', 'Mensagem muito longa', 'Use até 2000 caracteres.')
      if(conversaSoLeitura(t)) return erro(409, 'CHAT_READ_ONLY', 'Conversa só para leitura', 'O anúncio foi encerrado: a conversa é só para leitura.')
      if(!contatosLiberados(t) && (temDadoPessoal(texto) || /\bpix\b/i.test(texto))) return erro(422, 'PII_OR_CONTACT_DETECTED', 'Dados de contato na mensagem', 'Por segurança, não mande telefone, e-mail ou chave PIX pelo chat.')
      const m = {id: 'm' + Date.now() + contador++, senderId: 'u1', content: texto, createdAt: new Date().toISOString(), readAt: null}
      t.mensagens.push(m)
      return responder(201, mensagemPublica(t, m))
    }
  }

  const fazerProposta = caminho.match(/^\/offers\/(v\d+)\/proposals$/)
  if(metodo == 'POST' && fazerProposta){
    const v = vitrine.find(x => x.id == fazerProposta[1])
    if(!v) return erro(404, 'NOT_FOUND', 'Anúncio não encontrado')
    const b = body || {}
    if(Object.keys(b).some(k => !CAMPOS_PROPOSTA.includes(k))) return erro(422, 'VALIDATION_ERROR', 'Campo desconhecido no corpo')
    if(!valorValido(b.amountCents)) return erro(422, 'VALIDATION_ERROR', 'Valor inválido', 'Informe o valor da proposta.')
    if(b.deliveryMode != undefined && b.deliveryMode != 'PONTO_SEGURO' && b.deliveryMode != 'LOCAL_COMBINADO') return erro(422, 'VALIDATION_ERROR', 'Forma de entrega inválida')
    if(b.message != undefined && b.message != null && String(b.message).length > 500) return erro(422, 'VALIDATION_ERROR', 'Mensagem muito longa', 'Use até 500 caracteres.')
    if(v.sellerId == 'u1') return erro(422, 'OWN_OFFER', 'Esse anúncio é seu', 'Não é possível fazer proposta no próprio anúncio.')
    if(v.status != 'ATIVA') return erro(409, 'OFFER_NOT_AVAILABLE', 'Anúncio indisponível', 'O anúncio não está disponível.')
    if(v.inAuction) return erro(422, 'PROPOSALS_NOT_ALLOWED', 'Anúncio sem propostas', 'O anúncio não aceita propostas.')
    if(b.tradeItem) return erro(422, 'TRADE_NOT_ALLOWED', 'Anúncio sem troca', 'O anúncio não aceita troca.')
    if(temDadoPessoal(b.message || '')) return erro(422, 'PII_OR_CONTACT_DETECTED', 'Dados de contato na mensagem', 'Tire telefone ou e-mail da mensagem.')
    expirarPropostas()
    if(propostas.find(p => p.offerId == v.id && p.buyerId == 'u1' && p.status == 'PENDENTE')) return erro(409, 'PROPOSAL_ALREADY_PENDING', 'Proposta pendente', 'Você já tem uma proposta pendente neste anúncio.')
    const agora = new Date().toISOString()
    const p = {id: 'p' + Date.now() + contador++, offerId: v.id, buyerId: 'u1', sellerId: v.sellerId, amountCents: b.amountCents, deliveryMode: b.deliveryMode || 'PONTO_SEGURO', safePointId: b.safePointId || null, tradeDescription: null, tradeValueCents: 0, message: b.message || null, status: 'PENDENTE', awaiting: 'VENDEDOR', counterRounds: 0, expiresAt: new Date(Date.now() + 24 * HORA).toISOString(), createdAt: agora, updatedAt: agora}
    propostas.push(p)
    return responder(201, propostaPublica(p))
  }

  if(metodo == 'GET' && (caminho == '/proposals' || caminho.startsWith('/proposals?'))){
    const q = lerQuery(caminho)
    const papel = q.role || 'VENDEDOR'
    const limite = q.limit == undefined ? 20 : Number(q.limit)
    if(!PAPEIS.includes(papel)) return erro(422, 'VALIDATION_ERROR', 'Papel inválido')
    if(q.status && !STATUS_PROPOSTA.includes(q.status)) return erro(422, 'VALIDATION_ERROR', 'Status inválido')
    if(!Number.isInteger(limite) || limite < 1 || limite > 100) return erro(422, 'VALIDATION_ERROR', 'Limite inválido')
    expirarPropostas()
    let lista = propostas.filter(p => papel == 'VENDEDOR' ? p.sellerId == 'u1' : p.buyerId == 'u1')
    if(q.status) lista = lista.filter(p => p.status == q.status)
    if(q.offer_id) lista = lista.filter(p => p.offerId == q.offer_id)
    lista.sort((a, b)=> String(b.createdAt).localeCompare(String(a.createdAt)))
    const inicio = Number(q.cursor) || 0
    const temMais = inicio + limite < lista.length
    return responder(200, {data: lista.slice(inicio, inicio + limite).map(propostaPublica), meta: {nextCursor: temMais ? String(inicio + limite) : null, limit: limite, hasMore: temMais}})
  }

  const umaProposta = caminho.match(/^\/proposals\/(\w+)$/)
  if(metodo == 'GET' && umaProposta){
    expirarPropostas()
    const p = propostas.find(x => x.id == umaProposta[1])
    if(!p || (p.sellerId != 'u1' && p.buyerId != 'u1')) return erro(404, 'NOT_FOUND', 'Proposta não encontrada')
    return responder(200, propostaPublica(p))
  }

  const responderProposta = caminho.match(/^\/proposals\/(\w+)\/(accept|reject|counter)$/)
  if(metodo == 'POST' && responderProposta){
    expirarPropostas()
    const p = propostas.find(x => x.id == responderProposta[1])
    if(!p || (p.sellerId != 'u1' && p.buyerId != 'u1')) return erro(404, 'NOT_FOUND', 'Proposta não encontrada')
    const acao = responderProposta[2]
    const meuPapel = p.buyerId == 'u1' ? 'COMPRADOR' : 'VENDEDOR'
    if(p.status != 'PENDENTE') return erro(409, 'PROPOSAL_NOT_PENDING', 'Proposta encerrada', 'A proposta está ' + p.status.toLowerCase() + '.')
    if(acao != 'reject' && p.awaiting != meuPapel) return erro(409, 'PROPOSAL_NOT_YOUR_TURN', 'Não é sua vez', 'Aguarde a resposta da outra parte.')
    const a = anuncioDaProposta(p)
    if(acao != 'reject' && a && a.status != 'ATIVA') return erro(409, 'OFFER_NOT_AVAILABLE', 'Anúncio indisponível', 'O anúncio não está disponível.')
    const agora = new Date().toISOString()
    if(acao == 'counter'){
      const b = body || {}
      if(Object.keys(b).some(k => !CAMPOS_CONTRA.includes(k))) return erro(422, 'VALIDATION_ERROR', 'Campo desconhecido no corpo')
      if(!valorValido(b.amountCents)) return erro(422, 'VALIDATION_ERROR', 'Valor inválido', 'Informe o valor da contraproposta.')
      if(p.counterRounds >= MAXIMO_CONTRAPROPOSTAS) return erro(409, 'COUNTER_LIMIT_REACHED', 'Limite de contrapropostas', 'Limite de contrapropostas atingido: aceite ou recuse.')
      if(b.amountCents <= p.tradeValueCents) return erro(422, 'VALIDATION_ERROR', 'Valor inválido', 'O valor precisa ser maior que o da peça de troca.')
      if(temDadoPessoal(b.message || '')) return erro(422, 'PII_OR_CONTACT_DETECTED', 'Dados de contato na mensagem', 'Tire telefone ou e-mail da mensagem.')
      p.amountCents = b.amountCents
      p.message = b.message || null
      p.counterRounds++
      p.awaiting = meuPapel == 'COMPRADOR' ? 'VENDEDOR' : 'COMPRADOR'
      p.expiresAt = new Date(Date.now() + 24 * HORA).toISOString()
    }
    if(acao == 'accept'){
      p.status = 'ACEITA'
      propostas.forEach(x => {
        if(x.id != p.id && x.offerId == p.offerId && x.status == 'PENDENTE'){
          x.status = 'CANCELADA'
          x.updatedAt = agora
        }
      })
    }
    if(acao == 'reject') p.status = p.awaiting == meuPapel ? 'RECUSADA' : 'CANCELADA'
    p.updatedAt = agora
    return responder(200, propostaPublica(p))
  }

  const vendedor = caminho.match(/^\/users\/(\w+)\/(profile|offers)/)
  if(metodo == 'GET' && vendedor){
    const v = VENDEDORES[vendedor[1]]
    if(vendedor[2] == 'offers'){
      const dele = vitrine.filter(x => x.sellerId == vendedor[1] && x.status == 'ATIVA').map(x => ({...x, distanceKm: null}))
      return responder(200, {data: dele, meta: {nextCursor: null, limit: dele.length || 20, hasMore: false}})
    }
    if(!v) return erro(404, 'NOT_FOUND', 'Vendedor não encontrado')
    if(vendedor[2] == 'profile') return responder(200, {...v, activeOffers: vitrine.filter(x => x.sellerId == v.id && x.status == 'ATIVA').length})
    const dele = vitrine.filter(x => x.sellerId == v.id && x.status == 'ATIVA')
    return responder(200, {data: dele, meta: {nextCursor: null, limit: 20, hasMore: false}})
  }

  const publico = caminho.match(/^\/offers\/(v\d+)$/)
  if(metodo == 'GET' && publico){
    const v = vitrine.find(x => x.id == publico[1])
    if(!v || v.status == 'CANCELADA') return erro(404, 'NOT_FOUND', 'Anúncio não encontrado')
    return responder(200, detalhePublico(v))
  }

  const um = caminho.match(/^\/offers\/(\w+)$/)
  if(um){
    const a = anuncios.find(x => x.id == um[1])
    if(!a || a.status == 'REMOVIDA' || a.status == 'CANCELADA') return erro(404, 'NOT_FOUND', 'Anúncio não encontrado')
    if(metodo == 'GET') return responder(200, detalheDoMeu(a))
    if(metodo == 'PATCH'){
      const extra = campoAMais(body, CAMPOS_EDITAR)
      if(extra) return erroDeCampo(extra, 'Campo não aceito')
      if(body.title != null && body.title.trim().length < 3) return erroDeCampo('title', 'Título muito curto')
      if(body.priceCents != null && (!Number.isInteger(body.priceCents) || body.priceCents < 0)) return erroDeCampo('priceCents', 'Preço inválido')
      if(body.operationalState != null && !ESTADOS_BACKEND.includes(body.operationalState)) return erroDeCampo('operationalState', 'Estado inválido')
      if(!['ATIVA', 'PAUSADA', 'EM_TRIAGEM'].includes(a.status)) return erro(409, 'OFFER_INVALID_STATUS', 'Não dá para editar', 'Esse anúncio não pode mais ser editado.')
      if(body.version != null && body.version != a.version) return erro(409, 'OFFER_VERSION_CONFLICT', 'O anúncio mudou', 'Alguém alterou esse anúncio. Recarregue antes de salvar.')
      if(temDadoPessoal(body.title || '') || temDadoPessoal(body.description || '')) return erro(422, 'PII_OR_CONTACT_DETECTED', 'Dados pessoais na descrição', 'Tire telefone, e-mail ou endereço da descrição.')
      const mudou = ['title', 'description', 'priceCents', 'operationalState'].filter(k => body[k] != null)
      mudou.forEach(k => { a[k] = body[k] })
      if(mudou.length > 0) tocar(a)
      return responder(200, a)
    }
  }

  if(metodo == 'GET' && caminho.startsWith('/sync/pull')){
    return responder(200, {changes: {routes: {created: [], updated: [], deleted: []}, appointments: {created: [], updated: [], deleted: []}, meeting_points: {created: [], updated: [], deleted: []}}, timestamp: Date.now()})
  }

  const leilao = await rotasLeilao(caminho, metodo, body, cabecalho)
  if(leilao) return leilao
  const avisos = await rotasAvisos(caminho, metodo, body, cabecalho)
  if(avisos) return avisos
  const mapa = await rotasMapa(caminho, metodo, body, cabecalho)
  if(mapa) return mapa
  const encontro = await rotasEncontro(caminho, metodo, body, cabecalho)
  if(encontro) return encontro
  const entrega = await rotasEntrega(caminho, metodo, body, cabecalho)
  if(entrega) return entrega
  const pedidos = await rotasPedidos(caminho, metodo, body, cabecalho)
  if(pedidos) return pedidos
  const esg = await rotasEsg(caminho, metodo, body, cabecalho)
  if(esg) return esg
  const disputas = await rotasDisputas(caminho, metodo, body, cabecalho)
  if(disputas) return disputas

  return erro(501, 'NOT_IMPLEMENTED', 'mock ainda nao tem ' + metodo + ' ' + caminho)
}

export function ligarMock(){
  resetarMock()
  if(fetchOriginal) return
  fetchOriginal = globalThis.fetch
  globalThis.fetch = (async (url: any, opcoes: any = {})=>{
    const texto = String(url)
    if(!texto.startsWith(URL_API)) return fetchOriginal(url, opcoes)
    let body = opcoes.body
    if(typeof body == 'string') body = JSON.parse(body)
    return respostaMock(texto.replace(URL_API, ''), opcoes.method || 'GET', body, opcoes.headers || {})
  }) as any
}

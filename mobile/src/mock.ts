import { URL_API } from './config'

let cenarioScanner = 'AUTO_L5'
let anuncios: any[] = []
let contador = 1
let fetchOriginal: any = null

export function mudarCenarioScanner(cenario: string){
  cenarioScanner = cenario
}

function anunciosIniciais(){
  const dia = 86400000
  return [
    {id: 'a1', title: 'Placa de vídeo genérica 8GB', priceCents: 165000, status: 'ATIVA', operationalState: 'FUNCIONA', views: 238, chats: 5, openProposals: 2, hasSchedule: false, inAuction: false, neighborhood: 'Bairro Centro', version: 1},
    {id: 'a2', title: 'Processador 6 núcleos + cooler', priceCents: 72000, status: 'ATIVA', operationalState: 'FUNCIONA', views: 96, chats: 2, openProposals: 0, hasSchedule: true, inAuction: false, neighborhood: 'Bairro Centro', version: 1},
    {id: 'a3', title: 'Kit memória 16GB DDR4', priceCents: 26000, status: 'PAUSADA', operationalState: 'FUNCIONA', views: 41, chats: 0, openProposals: 0, hasSchedule: false, inAuction: false, neighborhood: 'Bairro Centro', pausedAt: new Date(Date.now() - 3 * dia).toISOString(), version: 1},
    {id: 'a4', title: 'Fonte 500W', priceCents: 18000, status: 'REMOVIDA', operationalState: 'FUNCIONA_COM_DEFEITO', views: 12, chats: 0, openProposals: 0, hasSchedule: false, inAuction: false, neighborhood: 'Bairro Centro', moderationReason: 'Fotos de outro anúncio', version: 1},
    {id: 'a5', title: 'Gabinete mid tower', priceCents: 15000, status: 'EXPIRADA', operationalState: 'FUNCIONA', views: 30, chats: 1, openProposals: 0, hasSchedule: false, inAuction: false, neighborhood: 'Bairro Centro', closedAt: new Date(Date.now() - 40 * dia).toISOString(), version: 1},
  ]
}

let vitrine: any[] = []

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

function semAcento(t: string){
  return (t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
}

function lerQuery(caminho: string){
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
let conta: any = {}
let seguranca: any = {}

export const CONTA_TESTE = {identifier: 'teste@steely.dev', password: 'Steely@2026x'}
export const CONTA_2FA = {identifier: 'doisfatores@steely.dev', password: 'Steely@2026x', code: '123456'}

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
  return {status: 'AUTHENTICATED', accessToken: 'access-mock-' + contador, refreshToken: 'refresh-mock-' + contador, expiresIn: 900, qrPublicKey: 'A'.repeat(43) + '=', user: {id: conta.id, displayName: conta.displayName, avatarUrl: conta.avatarUrl}}
}

function codigosRecuperacao(){
  const lista = []
  for(let i = 0; i < 8; i++) lista.push(Math.random().toString(36).slice(2, 7).toUpperCase() + '-' + Math.random().toString(36).slice(2, 7).toUpperCase())
  return lista
}

export function mudarConta(dados: any){
  Object.assign(conta, dados)
}

export function resetarMock(){
  anuncios = anunciosIniciais()
  vitrine = vitrineInicial()
  cenarioScanner = 'AUTO_L5'
  falhasLogin = 0
  conta = contaInicial()
  seguranca = segurancaInicial()
}

function responder(status: number, corpo: any){
  return new Response(JSON.stringify(corpo), {status: status, headers: {'Content-Type': status >= 400 ? 'application/problem+json' : 'application/json'}})
}

function erro(status: number, code: string, title: string, detail?: string){
  return responder(status, {type: 'about:blank', title: title, status: status, detail: detail || title, code: code, correlationId: 'mock'})
}

function temDadoPessoal(texto: string){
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
    if(body.identifier == CONTA_2FA.identifier) return responder(200, {status: 'TWO_FACTOR_REQUIRED', challengeId: 'c1', method: 'APP'})
    return responder(200, sessaoNova())
  }

  if(metodo == 'POST' && caminho == '/auth/login/2fa'){
    if(!body || body.code != CONTA_2FA.code) return erro(422, 'CODE_INVALID', 'Código inválido.')
    return responder(200, sessaoNova())
  }

  if(metodo == 'POST' && caminho == '/auth/refresh'){
    if(!body || !String(body.refreshToken || '').startsWith('refresh-mock')) return erro(401, 'TOKEN_EXPIRED', 'Sessão expirada.')
    return responder(200, sessaoNova())
  }

  if(metodo == 'POST' && caminho == '/auth/logout') return new Response(null, {status: 204})

  if((caminho == '/me' || caminho.startsWith('/me/')) && !String(cabecalho.Authorization || '').startsWith('Bearer access-mock')){
    return erro(401, 'TOKEN_EXPIRED', 'Sessão expirada.')
  }

  if(metodo == 'GET' && caminho == '/me') return responder(200, {id: conta.id, displayName: conta.displayName, avatarUrl: conta.avatarUrl, email: 'teste@steely.dev', role: 'USER'})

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

  if(metodo == 'POST' && caminho == '/me/deletion'){
    if(body.confirmation != 'EXCLUIR') return erro(422, 'VALIDATION_ERROR', 'Digite EXCLUIR em letras maiúsculas.')
    if(body.password != CONTA_TESTE.password) return erro(422, 'CURRENT_PASSWORD_INVALID', 'Senha atual incorreta.')
    if(conta.coins > 0 && !body.acknowledgeCoins) return responder(409, {type: 'about:blank', title: 'Você ainda tem moedas', status: 409, detail: 'Você ainda tem ' + conta.coins + ' moedas. Elas serão perdidas.', code: 'DELETION_BLOCKED', pending: [{kind: 'COINS', amount: conta.coins}]})
    return responder(202, {effectiveAt: new Date(Date.now() + 30 * 86400000).toISOString()})
  }

  if(metodo == 'POST' && caminho == '/media'){
    contador++
    return responder(201, {mediaId: 'm' + contador, url: 'https://exemplo.invalid/offers-media/m' + contador + '.webp'})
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
    const inicio = Number(q.cursor) || 0
    let lista = vitrine.filter(v => v.status == 'ATIVA')
    if(q.category) lista = lista.filter(v => v.category == q.category)
    const agora = Date.now()
    lista.sort((a, b)=>{
      const ia = a.boostedUntil && new Date(a.boostedUntil).getTime() > agora ? 0 : 1
      const ib = b.boostedUntil && new Date(b.boostedUntil).getTime() > agora ? 0 : 1
      if(ia != ib) return ia - ib
      return a.distanceKm - b.distanceKm
    })
    const pagina = lista.slice(inicio, inicio + limite)
    const temMais = inicio + limite < lista.length
    return responder(200, {data: pagina, meta: {nextCursor: temMais ? String(inicio + limite) : null, limit: limite, hasMore: temMais}})
  }

  if(metodo == 'GET' && caminho.startsWith('/offers/me')){
    return responder(200, {data: anuncios.filter(a => a.status != 'CANCELADA'), meta: {nextCursor: null, limit: 20, hasMore: false}})
  }

  if(metodo == 'GET' && caminho.startsWith('/offers/price-reference')){
    if(caminho.includes(encodeURIComponent('Placa de vídeo'))) return responder(200, {minCents: 155000, maxCents: 180000})
    return erro(404, 'PRICE_REFERENCE_NOT_FOUND', 'Sem referência para esse modelo')
  }

  if(metodo == 'POST' && caminho == '/offers'){
    if(anuncios.filter(a => a.status == 'ATIVA').length >= 20) return erro(422, 'OFFER_LIMIT_REACHED', 'Limite de anúncios atingido', 'Você já tem 20 anúncios ativos.')
    if(temDadoPessoal(body.description || '')) return erro(422, 'PII_OR_CONTACT_DETECTED', 'Dados pessoais na descrição', 'Tire telefone, e-mail ou endereço da descrição.')
    if(body.hazardousMaterial) return erro(422, 'VALIDATION_ERROR', 'Item com risco químico')
    contador++
    const novo = {id: 'novo' + contador, title: body.title, description: body.description, priceCents: body.priceCents, operationalState: body.operationalState, status: 'EM_TRIAGEM', views: 0, chats: 0, openProposals: 0, hasSchedule: false, inAuction: false, neighborhood: body.neighborhood, version: 1}
    anuncios.push(novo)
    return responder(201, novo)
  }

  const acao = caminho.match(/^\/offers\/(\w+)\/(pause|reactivate|cancel)$/)
  if(metodo == 'POST' && acao){
    const a = anuncios.find(x => x.id == acao[1])
    if(!a) return erro(404, 'NOT_FOUND', 'Anúncio não encontrado')

    if(acao[2] == 'pause'){
      if(a.status != 'ATIVA') return erro(409, 'OFFER_INVALID_STATUS', 'Não dá para pausar', 'Só anúncio ativo pode ser pausado.')
      if(a.hasSchedule) return erro(409, 'OFFER_HAS_SCHEDULE', 'Não dá para pausar', 'Esse anúncio tem um encontro agendado. Cancele ou conclua o encontro antes.')
      if(a.inAuction) return erro(409, 'OFFER_IN_AUCTION', 'Não dá para pausar', 'Esse anúncio está em um leilão ativo.')
      if(!body || !body.reason) return erro(422, 'VALIDATION_ERROR', 'Informe o motivo')
      a.status = 'PAUSADA'
      a.pausedAt = new Date().toISOString()
    }
    if(acao[2] == 'reactivate'){
      if(a.status == 'REMOVIDA') return erro(409, 'OFFER_REMOVED_BY_MODERATION', 'Não dá para reabrir', 'Removido pela moderação: ' + a.moderationReason)
      if(a.status != 'PAUSADA' && a.status != 'EXPIRADA') return erro(409, 'OFFER_INVALID_STATUS', 'Não dá para reabrir', 'Só anúncio pausado ou expirado pode ser reaberto.')
      if(a.closedAt && Date.now() - new Date(a.closedAt).getTime() > 30 * 86400000) return erro(409, 'REOPEN_WINDOW_EXPIRED', 'Prazo de reabertura expirado', 'Passou o prazo de 30 dias. Crie um novo anúncio com os mesmos dados.')
      if(anuncios.filter(x => x.status == 'ATIVA').length >= 20) return erro(422, 'OFFER_LIMIT_REACHED', 'Limite de anúncios atingido', 'Você já tem 20 anúncios ativos.')
      if(body && body.priceCents) a.priceCents = body.priceCents
      if(body && body.operationalState) a.operationalState = body.operationalState
      a.status = 'EM_TRIAGEM'
    }
    if(acao[2] == 'cancel'){
      if(a.hasSchedule) return erro(409, 'OFFER_HAS_ACTIVE_LINKS', 'Não dá para excluir', 'Esse anúncio tem um encontro agendado.')
      a.status = 'CANCELADA'
    }
    return responder(200, a)
  }

  const vendedor = caminho.match(/^\/users\/(\w+)\/(profile|offers)/)
  if(metodo == 'GET' && vendedor){
    const v = VENDEDORES[vendedor[1]]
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
    if(!a) return erro(404, 'NOT_FOUND', 'Anúncio não encontrado')
    if(metodo == 'GET') return responder(200, a)
    if(metodo == 'PATCH'){
      if(!['ATIVA', 'PAUSADA', 'EM_TRIAGEM'].includes(a.status)) return erro(409, 'OFFER_INVALID_STATUS', 'Não dá para editar', 'Esse anúncio não pode mais ser editado.')
      if(body.version && a.version && body.version != a.version) return erro(409, 'OFFER_VERSION_CONFLICT', 'O anúncio mudou', 'Alguém alterou esse anúncio. Recarregue antes de salvar.')
      if(temDadoPessoal(body.description || '')) return erro(422, 'PII_OR_CONTACT_DETECTED', 'Dados pessoais na descrição', 'Tire telefone, e-mail ou endereço da descrição.')
      Object.assign(a, body, {status: a.status == 'ATIVA' ? 'EM_TRIAGEM' : a.status, version: (a.version || 1) + 1})
      return responder(200, a)
    }
  }

  if(metodo == 'GET' && caminho.startsWith('/sync/pull')){
    return responder(200, {changes: {routes: {created: [], updated: [], deleted: []}, appointments: {created: [], updated: [], deleted: []}, meeting_points: {created: [], updated: [], deleted: []}}, timestamp: Date.now()})
  }

  if(metodo == 'POST' && caminho.startsWith('/orders/') && caminho.endsWith('/delivery-confirmation')){
    return responder(200, {status: 'ENTREGUE'})
  }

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

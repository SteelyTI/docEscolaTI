import { responder, erro, lerQuery, respostaMock, pegarVitrine, mudarConta } from './mock'

let pedidos: any[] = []
let chaves: any = {}
let carteira = 42000
let contador = 0

const DIA = 86400000
const GARANTIA = 7 * DIA
const CENTAVOS_POR_MOEDA = 1
const MAXIMO_MOEDAS = 500
const PARCELAS = 10

const ESG: any = {
  'Placa de vídeo': {kgEwaste: 1.4, kgCo2: 38, coins: 35},
  'Processador':    {kgEwaste: 0.3, kgCo2: 12, coins: 15},
  'Memória RAM':    {kgEwaste: 0.1, kgCo2: 4,  coins: 8},
  'Armazenamento':  {kgEwaste: 0.2, kgCo2: 6,  coins: 10},
  'Placa-mãe':      {kgEwaste: 0.9, kgCo2: 25, coins: 25},
  'Fonte':          {kgEwaste: 1.6, kgCo2: 20, coins: 20},
  'Gabinete':       {kgEwaste: 5.0, kgCo2: 30, coins: 20},
}

const EXTRAS: any = {
  o1: {threadId: 't1', category: 'Placa de vídeo', itemCents: 156200, coinsUsed: 0, discountCents: 0, installments: 1, neighborhood: 'Zona 7'},
  o2: {threadId: null, category: 'Armazenamento', itemCents: 31000, coinsUsed: 0, discountCents: 0, installments: 1, neighborhood: 'Zona 7'},
  o3: {threadId: null, category: 'Memória RAM', itemCents: 18000, coinsUsed: 0, discountCents: 0, installments: 1, neighborhood: 'Centro'},
  o4: {threadId: null, category: 'Fonte', itemCents: 27000, coinsUsed: 0, discountCents: 0, installments: 1, neighborhood: 'Zona 1'},
  o5: {threadId: 't2', category: 'Placa de vídeo', itemCents: 155000, coinsUsed: 0, discountCents: 0, installments: 1, neighborhood: 'Bairro Centro'},
}

function pedidosIniciais(){
  const agora = Date.now()
  const dia = 86400000
  return [
    {id: 'o1', code: 'STY-4829', offerId: 'v1', offerTitle: 'Placa de vídeo 8GB GDDR6', amountCents: 156200, buyerId: 'u1', sellerId: 's1', seller: {id: 's1', displayName: 'Lucas M.', trustScore: 92}, buyer: {id: 'u1', displayName: 'Usuário Teste', trustScore: 95}, status: 'AWAITING_MEETUP', paymentMethod: 'PIX', meetupId: 'm1', meetupAt: new Date(agora + dia).toISOString(), meetupPlace: 'Ponto seguro · Shopping Catuaí', createdAt: new Date(agora - 2 * dia).toISOString(), deliveredAt: null, custodyReleasesAt: null, disputeId: null, returnId: null},
    {id: 'o2', code: 'STY-4711', offerId: 'v6', offerTitle: 'SSD NVMe 1TB', amountCents: 31000, buyerId: 'u1', sellerId: 's2', seller: {id: 's2', displayName: 'Ana P.', trustScore: 88}, buyer: {id: 'u1', displayName: 'Usuário Teste', trustScore: 95}, status: 'IN_CUSTODY', paymentMethod: 'PIX', meetupId: 'm2', meetupAt: new Date(agora - 2 * dia).toISOString(), meetupPlace: 'Ponto seguro · Praça da Catedral', createdAt: new Date(agora - 4 * dia).toISOString(), deliveredAt: new Date(agora - 2 * dia).toISOString(), custodyReleasesAt: new Date(agora + 5 * dia).toISOString(), disputeId: null, returnId: null},
    {id: 'o3', code: 'STY-4590', offerId: 'v3', offerTitle: 'Memória RAM 16GB DDR4', amountCents: 18000, buyerId: 'u1', sellerId: 's3', seller: {id: 's3', displayName: 'Bruno K.', trustScore: 81}, buyer: {id: 'u1', displayName: 'Usuário Teste', trustScore: 95}, status: 'COMPLETED', paymentMethod: 'SALDO', meetupId: 'm3', meetupAt: new Date(agora - 20 * dia).toISOString(), meetupPlace: 'Ponto seguro · UniCesumar', createdAt: new Date(agora - 22 * dia).toISOString(), deliveredAt: new Date(agora - 20 * dia).toISOString(), custodyReleasesAt: new Date(agora - 13 * dia).toISOString(), disputeId: null, returnId: null},
    {id: 'o4', code: 'STY-4502', offerId: 'v5', offerTitle: 'Fonte 650W 80 Plus', amountCents: 27000, buyerId: 'u1', sellerId: 's1', seller: {id: 's1', displayName: 'Lucas M.', trustScore: 92}, buyer: {id: 'u1', displayName: 'Usuário Teste', trustScore: 95}, status: 'DISPUTED', paymentMethod: 'PIX', meetupId: 'm4', meetupAt: new Date(agora - 6 * dia).toISOString(), meetupPlace: 'Ponto seguro · Shopping Catuaí', createdAt: new Date(agora - 8 * dia).toISOString(), deliveredAt: new Date(agora - 6 * dia).toISOString(), custodyReleasesAt: new Date(agora + 1 * dia).toISOString(), disputeId: 'd142', returnId: null},
    {id: 'o5', code: 'STY-4833', offerId: 'a1', offerTitle: 'Placa de vídeo genérica 8GB', amountCents: 155000, buyerId: 'c1', sellerId: 'u1', seller: {id: 'u1', displayName: 'Usuário Teste', trustScore: 95}, buyer: {id: 'c1', displayName: 'Marina C.', trustScore: 92}, status: 'AWAITING_MEETUP', paymentMethod: 'PIX', meetupId: 'm5', meetupAt: new Date(agora + 3 * 3600000).toISOString(), meetupPlace: 'Ponto seguro · Shopping Catuaí', createdAt: new Date(agora - dia).toISOString(), deliveredAt: null, custodyReleasesAt: null, disputeId: null, returnId: null},
  ]
}

export function pegarPedido(id: string){
  return pedidos.find(p => p.id == id) || null
}

export function listarPedidos(){
  return pedidos
}

export function resetarPedidos(){
  pedidos = pedidosIniciais().map(p => ({...EXTRAS[p.id], ...p}))
  chaves = {}
  carteira = 42000
  contador = 0
}

export function mudarCarteira(centavos: number){
  carteira = centavos
}

resetarPedidos()

const INTERNO = {Authorization: 'Bearer access-mock-pedidos'}

function somarDias(data: string, ms: number){
  return new Date(new Date(data).getTime() + ms).toISOString()
}

function participa(p: any){
  return p.buyerId == 'u1' || p.sellerId == 'u1'
}

function custodia(p: any){
  const liberaEm = p.deliveredAt ? somarDias(p.deliveredAt, GARANTIA) : p.custodyReleasesAt
  let status = 'HELD'
  if(p.status == 'DISPUTED') status = 'BLOCKED'
  if(p.status == 'COMPLETED') status = 'RELEASED'
  if(p.status == 'CANCELLED' || p.status == 'REFUNDED') status = 'REFUNDED'
  return {status: status, amountCents: p.amountCents, releasesAt: liberaEm, simulated: true}
}

function linhaDoTempo(p: any){
  const garantiaAte = p.deliveredAt ? somarDias(p.deliveredAt, GARANTIA) : null
  return [
    {kind: 'CONFIRMED', done: true, at: p.createdAt},
    {kind: 'MEETUP', done: !!p.meetupAt, at: p.meetupAt, place: p.meetupPlace},
    {kind: 'DELIVERED', done: !!p.deliveredAt, at: p.deliveredAt},
    {kind: 'WARRANTY', done: !!garantiaAte && new Date(garantiaAte).getTime() <= Date.now(), at: garantiaAte},
  ]
}

function publico(p: any){
  const souComprador = p.buyerId == 'u1'
  return {
    id: p.id,
    code: p.code,
    offerId: p.offerId,
    offerTitle: p.offerTitle,
    category: p.category || null,
    neighborhood: p.neighborhood || null,
    role: souComprador ? 'BUYER' : 'SELLER',
    seller: p.seller,
    buyer: p.buyer,
    counterpart: souComprador ? p.seller : p.buyer,
    status: p.status,
    paymentMethod: p.paymentMethod,
    installments: p.installments || 1,
    itemCents: p.itemCents || p.amountCents,
    coinsUsed: p.coinsUsed || 0,
    discountCents: p.discountCents || 0,
    feeCents: 0,
    amountCents: p.amountCents,
    meetupAt: p.meetupAt,
    meetupPlace: p.meetupPlace,
    createdAt: p.createdAt,
    deliveredAt: p.deliveredAt,
    warrantyUntil: p.deliveredAt ? somarDias(p.deliveredAt, GARANTIA) : null,
    custodyReleasesAt: custodia(p).releasesAt,
    escrow: custodia(p),
    timeline: linhaDoTempo(p),
    esg: ESG[p.category] || null,
    threadId: p.threadId || null,
    disputeId: p.disputeId,
    returnId: p.returnId,
  }
}

async function lerMoedas(){
  const res = await respostaMock('/me/profile', 'GET', null, INTERNO)
  if(!res.ok) return 0
  const conta = await res.json()
  return conta.coins || 0
}

async function lerAnuncio(id: string){
  if(!/^[A-Za-z0-9-]+$/.test(id || '')) return null
  const res = await respostaMock('/offers/' + id, 'GET', null)
  if(!res.ok) return null
  return res.json()
}

function moedasUsaveis(disponivel: number, precoCents: number){
  const pelaRegra = Math.floor(precoCents * 0.15 / CENTAVOS_POR_MOEDA)
  return Math.max(0, Math.min(disponivel, MAXIMO_MOEDAS, pelaRegra))
}

async function previa(caminho: string){
  const q = lerQuery(caminho)
  const a = await lerAnuncio(q.offerId)
  if(!a) return erro(404, 'OFFER_NOT_FOUND', 'Anúncio não encontrado', 'Esse anúncio não existe mais.')
  if(!a.seller) return erro(422, 'OWN_OFFER', 'Esse anúncio é seu', 'Você não pode comprar o seu próprio anúncio.')
  const moedas = await lerMoedas()
  return responder(200, {
    offer: {id: a.id, title: a.title, priceCents: a.priceCents, category: a.category, neighborhood: a.neighborhood, status: a.status, inAuction: a.inAuction, seller: a.seller},
    available: a.status == 'ATIVA' && !a.inAuction,
    walletBalanceCents: carteira,
    coins: {available: moedas, usable: moedasUsaveis(moedas, a.priceCents), centsPerCoin: CENTAVOS_POR_MOEDA, maxPerOrder: MAXIMO_MOEDAS},
    maxInstallments: PARCELAS,
    feeCents: 0,
    esg: ESG[a.category] || null,
  })
}

function repetir(resposta: any){
  return new Response(JSON.stringify(resposta), {status: 201, headers: {'Content-Type': 'application/json', 'Idempotent-Replayed': 'true'}})
}

async function threadDoPedido(offerId: string){
  const res = await respostaMock('/chats', 'GET', null)
  if(res.ok){
    const dados = await res.json()
    const t = (dados.data || []).find((c: any)=> c.offer && c.offer.id == offerId && c.role == 'BUYER')
    if(t) return t.id
  }
  const res2 = await respostaMock('/chats', 'POST', {offerId: offerId})
  if(!res2.ok) return null
  const nova = await res2.json()
  return nova.id
}

async function comprar(body: any, cabecalho: any){
  const chave = cabecalho['Idempotency-Key']
  if(!chave) return erro(400, 'IDEMPOTENCY_KEY_REQUIRED', 'Falta a chave de idempotência')
  const corpo = JSON.stringify(body || {})
  if(chaves[chave]){
    if(chaves[chave].corpo != corpo) return erro(422, 'IDEMPOTENCY_KEY_REUSED', 'Chave já usada', 'Essa compra já foi enviada com outros dados. Tente de novo.')
    return repetir(chaves[chave].resposta)
  }

  const b = body || {}
  if(!b.offerId) return erro(422, 'VALIDATION_ERROR', 'Escolha o anúncio')
  if(!['PIX', 'SALDO', 'CARTAO'].includes(b.paymentMethod)) return erro(422, 'VALIDATION_ERROR', 'Forma de pagamento inválida', 'Escolha PIX, saldo ou cartão.')
  const parcelas = b.installments == undefined ? 1 : Number(b.installments)
  if(!Number.isInteger(parcelas) || parcelas < 1 || parcelas > PARCELAS) return erro(422, 'VALIDATION_ERROR', 'Parcelas inválidas', 'Parcele em até ' + PARCELAS + 'x.')
  if(b.paymentMethod != 'CARTAO' && parcelas != 1) return erro(422, 'VALIDATION_ERROR', 'Parcelas inválidas', 'Só dá para parcelar no cartão.')
  const moedas = b.coinsToUse == undefined ? 0 : Number(b.coinsToUse)
  if(!Number.isInteger(moedas) || moedas < 0) return erro(422, 'VALIDATION_ERROR', 'Moedas inválidas')

  const a = await lerAnuncio(b.offerId)
  if(!a) return erro(404, 'OFFER_NOT_FOUND', 'Anúncio não encontrado', 'Esse anúncio não existe mais.')
  if(!a.seller || a.seller.id == 'u1') return erro(422, 'OWN_OFFER', 'Esse anúncio é seu', 'Você não pode comprar o seu próprio anúncio.')
  if(a.status != 'ATIVA' || a.inAuction) return erro(409, 'OFFER_NOT_AVAILABLE', 'Anúncio indisponível', 'Esse anúncio não está mais disponível para compra.')

  const disponivel = moedas > 0 ? await lerMoedas() : 0
  if(moedas > disponivel) return erro(422, 'INSUFFICIENT_COINS', 'Moedas insuficientes', 'Você tem só ' + disponivel + ' moedas.')
  if(moedas > moedasUsaveis(disponivel, a.priceCents)) return erro(422, 'COINS_LIMIT_EXCEEDED', 'Limite de moedas', 'Dá para usar até ' + moedasUsaveis(disponivel, a.priceCents) + ' moedas nessa compra.')

  const desconto = moedas * CENTAVOS_POR_MOEDA
  const total = a.priceCents - desconto
  if(b.paymentMethod == 'SALDO' && total > carteira) return erro(422, 'INSUFFICIENT_BALANCE', 'Saldo insuficiente', 'Seu saldo é de R$ ' + (carteira / 100).toLocaleString('pt-BR', {minimumFractionDigits: 2}) + '. Escolha PIX ou cartão.')

  const thread = await threadDoPedido(a.id)

  const v = pegarVitrine().find((x: any)=> x.id == a.id)
  if(v) v.status = 'RESERVADA'
  if(b.paymentMethod == 'SALDO') carteira = carteira - total
  if(moedas > 0) mudarConta({coins: disponivel - moedas})

  contador++
  const agora = new Date().toISOString()
  const novo = {
    id: 'n' + contador,
    code: 'STY-' + (4900 + contador),
    offerId: a.id,
    offerTitle: a.title,
    amountCents: total,
    buyerId: 'u1',
    sellerId: a.seller.id,
    seller: {id: a.seller.id, displayName: a.seller.displayName, trustScore: a.seller.trustScore},
    buyer: {id: 'u1', displayName: 'Usuário Teste', trustScore: 95},
    status: 'AWAITING_MEETUP',
    paymentMethod: b.paymentMethod,
    meetupId: null,
    meetupAt: null,
    meetupPlace: null,
    createdAt: agora,
    deliveredAt: null,
    custodyReleasesAt: null,
    disputeId: null,
    returnId: null,
    threadId: thread,
    category: a.category,
    neighborhood: a.neighborhood,
    itemCents: a.priceCents,
    coinsUsed: moedas,
    discountCents: desconto,
    installments: parcelas,
    idempotencyKey: chave,
  }
  pedidos.unshift(novo)
  const resposta = publico(novo)
  chaves[chave] = {corpo: corpo, resposta: resposta}
  return responder(201, resposta)
}

function listar(caminho: string){
  const q = lerQuery(caminho)
  const limite = Math.min(Number(q.limit) || 10, 50)
  const inicio = Number(q.cursor) || 0
  let lista = pedidos.filter(participa)
  if(q.role == 'BUYER') lista = lista.filter(p => p.buyerId == 'u1')
  if(q.role == 'SELLER') lista = lista.filter(p => p.sellerId == 'u1')
  if(q.status){
    const quais = q.status.split(',')
    lista = lista.filter(p => quais.includes(p.status))
  }
  if(q.q){
    const busca = q.q.toLowerCase().replace('#', '')
    lista = lista.filter(p => p.offerTitle.toLowerCase().includes(busca) || p.code.toLowerCase().includes(busca))
  }
  lista = [...lista].sort((x, y)=> String(y.createdAt).localeCompare(String(x.createdAt)))
  const pagina = lista.slice(inicio, inicio + limite).map(publico)
  const temMais = inicio + limite < lista.length
  return responder(200, {data: pagina, meta: {nextCursor: temMais ? String(inicio + limite) : null, limit: limite, hasMore: temMais, total: lista.length}})
}

export async function rotasPedidos(caminho: string, metodo: string, body: any, cabecalho: any = {}): Promise<any>{
  if(!caminho.startsWith('/orders')) return null

  if(metodo == 'GET' && caminho.startsWith('/orders/checkout')) return previa(caminho)
  if(metodo == 'POST' && caminho == '/orders') return comprar(body, cabecalho)
  if(metodo == 'GET' && (caminho == '/orders' || caminho.startsWith('/orders?'))) return listar(caminho)

  const m = caminho.match(/^\/orders\/(\w+)(\?.*)?$/)
  if(metodo == 'GET' && m){
    const p = pegarPedido(m[1])
    if(!p || !participa(p)) return erro(404, 'ORDER_NOT_FOUND', 'Pedido não encontrado', 'Esse pedido não existe ou não é seu.')
    return responder(200, publico(p))
  }

  return null
}

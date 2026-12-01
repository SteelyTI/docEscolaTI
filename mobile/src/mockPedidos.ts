import { responder, erro, lerQuery, respostaMock, pegarVitrine, mudarConta } from './mock'

let pedidos: any[] = []
let chaves: any = {}
let contador = 0

const DIA = 86400000
const GARANTIA = 7 * DIA
const VALOR_MOEDA = 1
const MAXIMO_MOEDAS = 500
const PERCENTUAL_MOEDAS = 15
const CASHBACK = 50
const GATEWAY = 'ASAAS_SANDBOX'
const FORMAS = ['PIX_SANDBOX', 'CARTAO_SANDBOX']
const STATUS = ['AWAITING_MEETUP', 'IN_CUSTODY', 'COMPLETED']
const CAMPOS_CHECKOUT = ['offerId', 'paymentMethod', 'expectedAmountCents', 'coinsDiscount', 'proposalId']

const EXTRAS: any = {
  o1: {itemCents: 156200},
  o2: {itemCents: 31000},
  o3: {itemCents: 18000},
  o4: {itemCents: 27000},
  o5: {itemCents: 155000},
}

function pedidosIniciais(){
  const agora = Date.now()
  const dia = 86400000
  return [
    {id: 'o1', code: 'STY-4829', offerId: 'v1', offerTitle: 'Placa de vídeo 8GB GDDR6', amountCents: 156200, buyerId: 'u1', sellerId: 's1', seller: {id: 's1', displayName: 'Lucas M.', trustScore: 92}, buyer: {id: 'u1', displayName: 'Usuário Teste', trustScore: 95}, status: 'AWAITING_MEETUP', paymentMethod: 'PIX_SANDBOX', meetupId: 'm1', meetupAt: new Date(agora + dia).toISOString(), meetupPlace: 'Ponto seguro · Shopping Catuaí', createdAt: new Date(agora - 2 * dia).toISOString(), deliveredAt: null, custodyReleasesAt: null, disputeId: null, returnId: null},
    {id: 'o2', code: 'STY-4711', offerId: 'v6', offerTitle: 'SSD NVMe 1TB', amountCents: 31000, buyerId: 'u1', sellerId: 's2', seller: {id: 's2', displayName: 'Ana P.', trustScore: 88}, buyer: {id: 'u1', displayName: 'Usuário Teste', trustScore: 95}, status: 'IN_CUSTODY', paymentMethod: 'PIX_SANDBOX', meetupId: 'm2', meetupAt: new Date(agora - 2 * dia).toISOString(), meetupPlace: 'Ponto seguro · Praça da Catedral', createdAt: new Date(agora - 4 * dia).toISOString(), deliveredAt: new Date(agora - 2 * dia).toISOString(), custodyReleasesAt: new Date(agora + 5 * dia).toISOString(), disputeId: null, returnId: null},
    {id: 'o3', code: 'STY-4590', offerId: 'v3', offerTitle: 'Memória RAM 16GB DDR4', amountCents: 18000, buyerId: 'u1', sellerId: 's3', seller: {id: 's3', displayName: 'Bruno K.', trustScore: 81}, buyer: {id: 'u1', displayName: 'Usuário Teste', trustScore: 95}, status: 'COMPLETED', paymentMethod: 'PIX_SANDBOX', meetupId: 'm3', meetupAt: new Date(agora - 20 * dia).toISOString(), meetupPlace: 'Ponto seguro · UniCesumar', createdAt: new Date(agora - 22 * dia).toISOString(), deliveredAt: new Date(agora - 20 * dia).toISOString(), custodyReleasesAt: new Date(agora - 13 * dia).toISOString(), disputeId: null, returnId: null},
    {id: 'o4', code: 'STY-4502', offerId: 'v5', offerTitle: 'Fonte 650W 80 Plus', amountCents: 27000, buyerId: 'u1', sellerId: 's1', seller: {id: 's1', displayName: 'Lucas M.', trustScore: 92}, buyer: {id: 'u1', displayName: 'Usuário Teste', trustScore: 95}, status: 'DISPUTED', paymentMethod: 'PIX_SANDBOX', meetupId: 'm4', meetupAt: new Date(agora - 6 * dia).toISOString(), meetupPlace: 'Ponto seguro · Shopping Catuaí', createdAt: new Date(agora - 8 * dia).toISOString(), deliveredAt: new Date(agora - 6 * dia).toISOString(), custodyReleasesAt: new Date(agora + 1 * dia).toISOString(), disputeId: 'd142', returnId: null},
    {id: 'o5', code: 'STY-4833', offerId: 'a1', offerTitle: 'Placa de vídeo genérica 8GB', amountCents: 155000, buyerId: 'c1', sellerId: 'u1', seller: {id: 'u1', displayName: 'Usuário Teste', trustScore: 95}, buyer: {id: 'c1', displayName: 'Marina C.', trustScore: 92}, status: 'AWAITING_MEETUP', paymentMethod: 'PIX_SANDBOX', meetupId: 'm5', meetupAt: new Date(agora + 3 * 3600000).toISOString(), meetupPlace: 'Ponto seguro · Shopping Catuaí', createdAt: new Date(agora - dia).toISOString(), deliveredAt: null, custodyReleasesAt: null, disputeId: null, returnId: null},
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
  contador = 0
}

resetarPedidos()

const INTERNO = {Authorization: 'Bearer access-mock-pedidos'}

function somarDias(data: string, ms: number){
  return new Date(new Date(data).getTime() + ms).toISOString()
}

function participa(p: any){
  return p.buyerId == 'u1' || p.sellerId == 'u1'
}

function liberaEm(p: any){
  return p.deliveredAt ? somarDias(p.deliveredAt, GARANTIA) : null
}

function custodia(p: any){
  const concluido = p.status == 'COMPLETED'
  let liberacao = 'AGUARDANDO_QR'
  if(p.deliveredAt) liberacao = 'EM_GARANTIA_7D'
  if(concluido) liberacao = 'LIBERADO_GATEWAY'
  return {
    status: concluido ? 'LIBERADO' : 'RETIDO',
    amountCents: p.itemCents || p.amountCents,
    gatewayProvider: GATEWAY,
    gatewayTransactionId: 'sbx_' + p.id,
    custodyReleaseStatus: liberacao,
    heldAt: p.createdAt,
    custodyReleasesAt: liberaEm(p),
    finalizedAt: concluido ? liberaEm(p) : null,
    finalType: concluido ? 'LIBERACAO_AUTOMATICA' : null,
  }
}

function linhaDoTempo(p: any){
  const lista = [{code: 'PAYMENT_HELD', label: 'Pagamento confirmado e retido em custódia', at: p.createdAt}]
  if(p.deliveredAt && p.meetupPlace) lista.push({code: 'MEETUP_CONFIRMED', label: 'Encontro confirmado: ' + p.meetupPlace.replace('Ponto seguro · ', ''), at: p.meetupAt})
  if(p.deliveredAt) lista.push({code: 'DELIVERED', label: 'Entrega confirmada por QR Code', at: p.deliveredAt})
  if(p.status == 'COMPLETED') lista.push({code: 'ESCROW_RELEASED', label: 'Valor liberado ao vendedor', at: liberaEm(p)})
  return lista
}

function publico(p: any){
  const venda = p.itemCents || p.amountCents
  return {
    id: p.id,
    number: p.code,
    offerId: p.offerId,
    offerTitle: p.offerTitle,
    buyerId: p.buyerId,
    sellerId: p.sellerId,
    proposalId: p.proposalId || null,
    status: p.status,
    amountCents: venda,
    platformFeeCents: 0,
    paymentMethod: p.paymentMethod,
    coinsDiscountUsed: p.coinsUsed || 0,
    discountCents: venda - p.amountCents,
    paidCents: p.amountCents,
    cashbackCoins: p.deliveredAt ? CASHBACK : 0,
    escrow: custodia(p),
    meetup: null,
    timeline: linhaDoTempo(p),
    createdAt: p.createdAt,
    deliveredAt: p.deliveredAt,
    completedAt: p.status == 'COMPLETED' ? liberaEm(p) : null,
    role: p.buyerId == 'u1' ? 'BUYER' : 'SELLER',
    disputeId: p.disputeId || null,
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

function limiteMoedas(precoCents: number){
  return Math.min(Math.floor(precoCents * PERCENTUAL_MOEDAS / 100 / VALOR_MOEDA), MAXIMO_MOEDAS)
}

async function cotar(offerId: string){
  const a = await lerAnuncio(offerId)
  if(!a) return {erro: erro(404, 'NOT_FOUND', 'Anúncio não encontrado', 'Anúncio não encontrado.')}
  if(!a.seller || a.seller.id == 'u1') return {erro: erro(422, 'OWN_OFFER', 'Esse anúncio é seu', 'Não é possível comprar o próprio anúncio.')}
  if(a.status != 'ATIVA' || a.inAuction) return {erro: erro(409, 'OFFER_NOT_AVAILABLE', 'Anúncio indisponível', 'O anúncio não está disponível.')}
  return {anuncio: a}
}

async function previa(caminho: string){
  const q = lerQuery(caminho)
  if(!q.offerId) return erro(422, 'VALIDATION_ERROR', 'Falta o offerId')
  const cotacao: any = await cotar(q.offerId)
  if(cotacao.erro) return cotacao.erro
  const a = cotacao.anuncio
  const moedas = await lerMoedas()
  return responder(200, {
    offerId: a.id,
    offerTitle: a.title,
    proposalId: null,
    amountCents: a.priceCents,
    platformFeeCents: 0,
    coinsAvailable: moedas,
    maxCoinsDiscount: Math.min(limiteMoedas(a.priceCents), moedas),
    coinValueCents: VALOR_MOEDA,
    paymentMethods: FORMAS,
    gatewayProvider: GATEWAY,
    custodyDays: 7,
    sandbox: true,
  })
}

function repetir(resposta: any){
  return new Response(JSON.stringify(resposta), {status: 201, headers: {'Content-Type': 'application/json', 'Idempotent-Replayed': 'true'}})
}

function inteiro(n: any){
  return typeof n == 'number' && Number.isInteger(n)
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
  if(Object.keys(b).some(k => !CAMPOS_CHECKOUT.includes(k))) return erro(422, 'VALIDATION_ERROR', 'Campo desconhecido no corpo')
  if(typeof b.offerId != 'string') return erro(422, 'VALIDATION_ERROR', 'Escolha o anúncio')
  if(!FORMAS.includes(b.paymentMethod)) return erro(422, 'VALIDATION_ERROR', 'Forma de pagamento inválida')
  if(!inteiro(b.expectedAmountCents) || b.expectedAmountCents <= 0) return erro(422, 'VALIDATION_ERROR', 'Informe o total exibido')
  const moedas = b.coinsDiscount == undefined ? 0 : b.coinsDiscount
  if(!inteiro(moedas) || moedas < 0) return erro(422, 'VALIDATION_ERROR', 'Moedas inválidas')

  const cotacao: any = await cotar(b.offerId)
  if(cotacao.erro) return cotacao.erro
  const a = cotacao.anuncio
  if(b.proposalId != undefined) return erro(409, 'PROPOSAL_NOT_ACCEPTED', 'Proposta não aceita', 'Esta proposta não está aceita para o anúncio.')

  const limite = limiteMoedas(a.priceCents)
  if(moedas > limite) return erro(422, 'COIN_DISCOUNT_LIMIT_EXCEEDED', 'Limite de moedas', 'Nesta compra o desconto vai até ' + limite + ' moedas.')
  const disponivel = moedas > 0 ? await lerMoedas() : 0
  if(moedas > disponivel) return erro(409, 'INSUFFICIENT_BALANCE', 'Moedas insuficientes', 'Moedas insuficientes.')

  const total = a.priceCents - moedas * VALOR_MOEDA
  if(b.expectedAmountCents != total) return erro(409, 'PRICE_CHANGED', 'O valor mudou', 'O total a pagar é de ' + total + ' centavos. Confira e confirme de novo.')

  const v = pegarVitrine().find((x: any)=> x.id == a.id)
  if(v) v.status = 'RESERVADA'
  if(moedas > 0) mudarConta({coins: disponivel - moedas})

  contador++
  const novo = {
    id: 'n' + contador,
    code: 'STY-' + (4900 + contador),
    offerId: a.id,
    offerTitle: a.title,
    itemCents: a.priceCents,
    amountCents: total,
    buyerId: 'u1',
    sellerId: a.seller.id,
    seller: {id: a.seller.id, displayName: a.seller.displayName, trustScore: a.seller.trustScore},
    buyer: {id: 'u1', displayName: 'Usuário Teste', trustScore: 95},
    status: 'AWAITING_MEETUP',
    paymentMethod: b.paymentMethod,
    coinsUsed: moedas,
    proposalId: null,
    meetupId: null,
    meetupAt: null,
    meetupPlace: null,
    createdAt: new Date().toISOString(),
    deliveredAt: null,
    custodyReleasesAt: null,
    disputeId: null,
    returnId: null,
  }
  pedidos.unshift(novo)
  const resposta = publico(novo)
  chaves[chave] = {corpo: corpo, resposta: resposta}
  return responder(201, resposta)
}

function listar(caminho: string){
  const q = lerQuery(caminho)
  const papel = q.role || 'COMPRADOR'
  const limite = q.limit == undefined ? 20 : Number(q.limit)
  if(papel != 'COMPRADOR' && papel != 'VENDEDOR') return erro(422, 'VALIDATION_ERROR', 'Papel inválido')
  if(q.status && !STATUS.includes(q.status)) return erro(422, 'VALIDATION_ERROR', 'Status inválido')
  if(!Number.isInteger(limite) || limite < 1 || limite > 100) return erro(422, 'VALIDATION_ERROR', 'Limite inválido')
  const inicio = Number(q.cursor) || 0
  let lista = pedidos.filter(p => papel == 'VENDEDOR' ? p.sellerId == 'u1' : p.buyerId == 'u1')
  if(q.status) lista = lista.filter(p => p.status == q.status)
  lista = [...lista].sort((x, y)=> String(y.createdAt).localeCompare(String(x.createdAt)))
  const pagina = lista.slice(inicio, inicio + limite).map(publico)
  const temMais = inicio + limite < lista.length
  return responder(200, {data: pagina, meta: {nextCursor: temMais ? String(inicio + limite) : null, limit: limite, hasMore: temMais}})
}

export async function rotasPedidos(caminho: string, metodo: string, body: any, cabecalho: any = {}): Promise<any>{
  if(metodo == 'GET' && caminho.startsWith('/checkout/preview')) return previa(caminho)
  if(metodo == 'POST' && caminho == '/checkout') return comprar(body, cabecalho)
  if(!caminho.startsWith('/orders')) return null

  if(metodo == 'GET' && (caminho == '/orders' || caminho.startsWith('/orders?'))) return listar(caminho)

  const m = caminho.match(/^\/orders\/(\w+)(\?.*)?$/)
  if(metodo == 'GET' && m){
    const p = pegarPedido(m[1])
    if(!p || !participa(p)) return erro(404, 'NOT_FOUND', 'Pedido não encontrado', 'Pedido não encontrado.')
    return responder(200, publico(p))
  }

  return null
}

import { responder, erro, lerQuery, temDadoPessoal, pegarVitrine, respostaMock } from './mock'

const JANELA = 180
const EXTENSAO = 180
const MAX_PRORROGACOES = 10

const NOMES: any = {
  u1: 'Você',
  s1: 'Lucas M.',
  s2: 'Ana P.',
  s3: 'Bruno K.',
  s4: 'Carla R.',
  c1: 'Marina C.',
  c2: 'Pedro A.',
}

let leiloes: any[] = []
let chaves: any = {}
let tentativas: number[] = []
let contador = 1

function lance(id: string, quem: string, valor: number, minutos: number, status: string){
  return {id: id, bidderId: quem, amountCents: valor, status: status, idempotencyKey: 'seed-' + id, createdAt: new Date(Date.now() - minutos * 60000).toISOString()}
}

function leiloesIniciais(){
  const agora = Date.now()
  const min = 60000
  return [
    {id: 'lv4', offerId: 'v4', title: 'Placa de vídeo 6GB', sellerId: 's1', neighborhood: 'Zona 1', startingPriceCents: 80000, minIncrementCents: 2000, startsAt: new Date(agora - 2 * 86400000).toISOString(), endsAt: new Date(agora + 2 * 3600000 + 14 * min + 37000).toISOString(), status: 'ABERTO', antiSniping: true, extensions: 0, winnerId: null, lances: [
      lance('b3', 's2', 89000, 3, 'LEADING'),
      lance('b2', 'u1', 87000, 9, 'OUTBID'),
      lance('b1', 'c1', 85000, 25, 'OUTBID'),
    ]},
    {id: 'lv12', offerId: 'v12', title: 'Placa-mãe para sucata', sellerId: 's1', neighborhood: 'Zona 4', startingPriceCents: 3000, minIncrementCents: 500, startsAt: new Date(agora - 86400000).toISOString(), endsAt: new Date(agora + 45000).toISOString(), status: 'ABERTO', antiSniping: true, extensions: 0, winnerId: null, lances: [
      lance('b5', 'c2', 4500, 2, 'LEADING'),
    ]},
    {id: 'lv7', offerId: 'v7', title: 'Processador 4 núcleos com defeito no cooler', sellerId: 's5', neighborhood: 'Vila Operária', startingPriceCents: 10000, minIncrementCents: 500, startsAt: new Date(agora - 3 * 86400000).toISOString(), endsAt: new Date(agora - 3600000).toISOString(), status: 'ENCERRADO', antiSniping: true, extensions: 1, winnerId: 'u1', retirada: true, lances: [
      lance('b9', 'u1', 13500, 70, 'WON'),
      lance('b8', 's3', 13000, 80, 'OUTBID'),
      lance('b7', 'u1', 11000, 300, 'OUTBID'),
    ]},
  ]
}

export function resetarLeilao(){
  leiloes = leiloesIniciais()
  chaves = {}
  tentativas = []
  contador = 1
}

export function lanceDeOutro(id: string, valor: number, quem = 'c2'){
  const l = leiloes.find(x => x.id == id)
  if(!l) return
  l.lances.forEach((b: any)=>{ if(b.status == 'LEADING') b.status = 'OUTBID' })
  contador++
  l.lances.unshift({id: 'o' + contador, bidderId: quem, amountCents: valor, status: 'LEADING', idempotencyKey: 'outro-' + contador, createdAt: new Date().toISOString()})
}

export function mudarFim(id: string, ms: number){
  const l = leiloes.find(x => x.id == id)
  if(l) l.endsAt = new Date(Date.now() + ms).toISOString()
}

export function mudarProrrogacoes(id: string, n: number){
  const l = leiloes.find(x => x.id == id)
  if(l) l.extensions = n
}

function mascarar(id: string){
  if(id == 'u1') return 'Você'
  const nome = NOMES[id] || 'Participante'
  const partes = nome.split(' ')
  return partes.map((p: string, i: number)=> i == 0 ? p[0] + '***' : p).join(' ')
}

function atual(l: any){
  const lider = l.lances.find((b: any)=> b.status == 'LEADING' || b.status == 'WON')
  return lider || null
}

function fecharSePassou(l: any){
  const agora = Date.now()
  if(l.status == 'AGENDADO' && new Date(l.startsAt).getTime() <= agora) l.status = 'ABERTO'
  if(l.status == 'ABERTO' && new Date(l.endsAt).getTime() <= agora){
    l.status = 'ENCERRADO'
    const lider = atual(l)
    if(lider){
      lider.status = 'WON'
      l.winnerId = lider.bidderId
      l.retirada = true
    }
  }
}

function publico(l: any){
  fecharSePassou(l)
  const lider = atual(l)
  const v = pegarVitrine().find((x: any)=> x.id == l.offerId)
  const valor = lider ? lider.amountCents : 0
  const pessoas: any = {}
  l.lances.forEach((b: any)=>{ pessoas[b.bidderId] = true })
  return {
    id: l.id,
    offerId: l.offerId,
    title: v ? v.title : l.title,
    neighborhood: v ? v.neighborhood : l.neighborhood,
    seller: {id: l.sellerId, displayName: l.sellerId == 'u1' ? 'Você' : NOMES[l.sellerId] || 'Vendedor', verified: l.sellerId != 's3' && l.sellerId != 's5'},
    status: l.status,
    startingPriceCents: l.startingPriceCents,
    minIncrementCents: l.minIncrementCents,
    currentPriceCents: valor,
    minNextBidCents: lider ? valor + l.minIncrementCents : l.startingPriceCents,
    bidsCount: l.lances.length,
    participants: Object.keys(pessoas).length,
    startsAt: l.startsAt,
    endsAt: l.endsAt,
    antiSniping: {enabled: true, windowSeconds: JANELA, extensionSeconds: EXTENSAO, maxExtensions: MAX_PRORROGACOES},
    extensions: l.extensions,
    isSeller: l.sellerId == 'u1',
    isLeading: !!lider && lider.bidderId == 'u1' && l.status == 'ABERTO',
    winner: l.status == 'ENCERRADO' && l.winnerId ? {displayName: mascarar(l.winnerId), amountCents: valor, isMe: l.winnerId == 'u1'} : null,
    awaitingPickup: !!l.retirada,
    serverTime: new Date().toISOString(),
  }
}

function lancePublico(b: any){
  return {id: b.id, bidderName: mascarar(b.bidderId), mine: b.bidderId == 'u1', amountCents: b.amountCents, status: b.status, createdAt: b.createdAt}
}

async function comChave(rota: string, body: any, cabecalho: any, fazer: any){
  const chave = cabecalho['Idempotency-Key']
  if(!chave) return erro(400, 'IDEMPOTENCY_KEY_REQUIRED', 'Falta a chave de idempotência')
  const corpo = JSON.stringify(body || {})
  const guardada = chaves[rota + ':' + chave]
  if(guardada){
    if(guardada.corpo != corpo) return erro(422, 'IDEMPOTENCY_KEY_REUSED', 'Chave já usada', 'Essa chave já foi usada em outro pedido.')
    return responder(guardada.status, guardada.resposta)
  }
  const res = await fazer()
  if(res.status != 403 && res.status < 500){
    chaves[rota + ':' + chave] = {corpo: corpo, status: res.status, resposta: await res.clone().json()}
  }
  return res
}

async function darLance(l: any, body: any, cabecalho: any){
  const agora = Date.now()
  tentativas = tentativas.filter(t => agora - t < 60000)
  const token = cabecalho['X-Turnstile-Token']
  if(tentativas.length >= 2 && (!token || token == 'invalido')){
    return erro(403, 'CAPTCHA_REQUIRED', 'Confirme que você é humano', 'Muitos lances seguidos. Confirme que você é uma pessoa para continuar.')
  }
  if(token && token != 'invalido') tentativas = []
  tentativas.push(agora)

  fecharSePassou(l)
  if(l.status == 'AGENDADO') return erro(409, 'AUCTION_NOT_STARTED', 'Leilão ainda não abriu', 'Esse leilão ainda não começou.')
  if(l.status != 'ABERTO') return erro(409, 'AUCTION_ENDED', 'Leilão encerrado', 'Esse leilão já foi encerrado.')
  if(l.sellerId == 'u1') return erro(422, 'OWN_AUCTION', 'Leilão seu', 'Você não pode dar lance no seu próprio leilão.')

  const lider = atual(l)
  const valorAtual = lider ? lider.amountCents : 0
  if(body.lastSeenBid != undefined && body.lastSeenBid != valorAtual){
    return responder(409, {type: 'about:blank', title: 'Lance desatualizado', status: 409, detail: 'Alguém deu um lance antes de você.', code: 'BID_OUTDATED', correlationId: 'mock', auction: publico(l)})
  }
  if(lider && lider.bidderId == 'u1') return erro(409, 'ALREADY_LEADING', 'Você já está na frente', 'Seu lance já é o maior. Espere alguém cobrir.')

  const minimo = lider ? valorAtual + l.minIncrementCents : l.startingPriceCents
  const valor = Number(body.amountCents)
  if(!valor || !Number.isInteger(valor) || valor < minimo){
    return erro(422, 'BID_TOO_LOW', 'Lance abaixo do mínimo', 'O lance mínimo agora é R$ ' + (minimo / 100).toLocaleString('pt-BR') + '.')
  }

  let prorrogou = false
  if(new Date(l.endsAt).getTime() - agora <= JANELA * 1000){
    l.endsAt = new Date(new Date(l.endsAt).getTime() + EXTENSAO * 1000).toISOString()
    l.extensions++
    prorrogou = true
  }

  if(lider) lider.status = 'OUTBID'
  contador++
  const novo = {id: 'b' + contador + 'x', bidderId: 'u1', amountCents: valor, status: 'LEADING', idempotencyKey: cabecalho['Idempotency-Key'], createdAt: new Date().toISOString()}
  l.lances.unshift(novo)
  return responder(201, {bid: lancePublico(novo), auction: publico(l), extended: prorrogou})
}

async function criar(body: any){
  if(!body || !body.offerId) return erro(422, 'VALIDATION_ERROR', 'Escolha o anúncio')
  const res = await respostaMock('/offers/me', 'GET', null)
  const meus = (await res.json()).data || []
  const a = meus.find((x: any)=> x.id == body.offerId)
  if(!a) return erro(404, 'NOT_FOUND', 'Anúncio não encontrado')
  if(a.status != 'ATIVA') return erro(409, 'OFFER_NOT_AVAILABLE', 'Anúncio indisponível', 'Só anúncio ativo pode ir para leilão.')
  if(a.hasSchedule || a.inAuction) return erro(409, 'OFFER_NOT_AVAILABLE', 'Anúncio com negociação', 'Esse anúncio tem um encontro agendado. Conclua ou cancele antes de leiloar.')
  if(leiloes.find(x => x.offerId == a.id && x.status != 'CANCELADO')) return erro(409, 'AUCTION_ALREADY_EXISTS', 'Já tem leilão', 'Esse anúncio já está em um leilão.')

  const errosCampos: any[] = []
  const titulo = (body.title || '').trim()
  if(titulo.length < 5) errosCampos.push({field: 'title', message: 'Título muito curto'})
  if(titulo.length > 120) errosCampos.push({field: 'title', message: 'Título muito longo'})
  if(temDadoPessoal(titulo)) return erro(422, 'PII_OR_CONTACT_DETECTED', 'Dados pessoais no título', 'Tire telefone ou e-mail do título.')
  if(!Number.isInteger(body.startingPriceCents) || body.startingPriceCents <= 0) errosCampos.push({field: 'startingPriceCents', message: 'Lance inicial inválido'})
  if(!Number.isInteger(body.minIncrementCents) || body.minIncrementCents < 500) errosCampos.push({field: 'minIncrementCents', message: 'Incremento mínimo de R$ 5,00'})
  const inicio = new Date(body.startsAt).getTime()
  const fim = new Date(body.endsAt).getTime()
  if(!inicio || !fim || fim <= inicio) errosCampos.push({field: 'endsAt', message: 'O encerramento tem que ser depois da abertura'})
  else if(fim - inicio > 7 * 86400000 + 60000) errosCampos.push({field: 'endsAt', message: 'O leilão dura no máximo 7 dias'})
  else if(fim - inicio < 3600000) errosCampos.push({field: 'endsAt', message: 'O leilão dura no mínimo 1 hora'})
  if(errosCampos.length > 0){
    return responder(422, {type: 'about:blank', title: 'Dados inválidos', status: 422, detail: errosCampos[0].message, code: 'VALIDATION_ERROR', correlationId: 'mock', errors: errosCampos})
  }

  const novo = {
    id: 'l' + a.id,
    offerId: a.id,
    title: a.title,
    sellerId: 'u1',
    neighborhood: a.neighborhood,
    startingPriceCents: body.startingPriceCents,
    minIncrementCents: body.minIncrementCents,
    startsAt: new Date(inicio).toISOString(),
    endsAt: new Date(fim).toISOString(),
    status: inicio > Date.now() + 60000 ? 'AGENDADO' : 'ABERTO',
    antiSniping: true,
    extensions: 0,
    winnerId: null,
    retirada: false,
    lances: [],
  }
  leiloes.push(novo)
  return responder(201, publico(novo))
}

export async function rotasLeilao(caminho: string, metodo: string, body: any, cabecalho: any = {}): Promise<any>{
  if(!caminho.startsWith('/auctions')) return null

  if(metodo == 'POST' && caminho == '/auctions') return comChave('criar', body, cabecalho, ()=> criar(body))

  const m = caminho.match(/^\/auctions\/(\w+)(\/bids)?(\?.*)?$/)
  if(!m) return null
  const l = leiloes.find(x => x.id == m[1])
  if(!l) return erro(404, 'AUCTION_NOT_FOUND', 'Leilão não encontrado', 'Esse leilão não existe ou foi cancelado.')

  if(metodo == 'GET' && !m[2]) return responder(200, publico(l))

  if(metodo == 'GET' && m[2]){
    const q = lerQuery(caminho)
    const limite = Math.min(Number(q.limit) || 10, 50)
    const inicio = Number(q.cursor) || 0
    fecharSePassou(l)
    const lista = l.lances.slice(inicio, inicio + limite).map(lancePublico)
    const temMais = inicio + limite < l.lances.length
    return responder(200, {data: lista, meta: {nextCursor: temMais ? String(inicio + limite) : null, limit: limite, hasMore: temMais}})
  }

  if(metodo == 'POST' && m[2]) return comChave('lance' + l.id, body, cabecalho, ()=> darLance(l, body, cabecalho))

  return null
}

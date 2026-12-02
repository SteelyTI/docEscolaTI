import { responder, erro, lerQuery } from './mock'
import { rotasPedidos } from './mockPedidos'

const TOLERANCIA = 60
const HORAS_CONFIRMAR = 24
const MINUTO = 60000
const HORA = 3600000

export const PONTOS_SEGUROS = [
  {id: 'catuai-maringa', name: 'Ponto Seguro · Shopping Catuaí Maringá', address: 'Piso L2 · Bancada monitorada com tomada 110V/220V'},
  {id: 'ecoponto-unicesumar', name: 'Ecoponto Homologado · UniCesumar', address: 'Av. Guedner, 1610 · Bloco 7 · Vistoria técnica assistida'},
]

const POSICOES: any = {
  'catuai-maringa': {lat: -23.4268, lng: -51.9606},
  'ecoponto-unicesumar': {lat: -23.4431, lng: -51.9196},
}

const CENTRO = {lat: -23.4205, lng: -51.9333}

const VELOCIDADE: any = {DRIVE: 8.3, WALK: 1.3, TRANSIT: 5}

const CAMPOS_ENTRADA = ['scheduledAt', 'safePointId', 'customPlace', 'acceptUnsafePlace', 'notes']

let pedidos: any[] = []
let encontros: any[] = []
let chaves: any = {}
let contador = 1

function pedidosIniciais(){
  return [
    {id: 'o1', code: 'STY-4829', chatId: 't1', offerId: 'v1', title: 'Placa de vídeo 8GB GDDR6', buyerId: 'u1', sellerId: 's1', sellerName: 'Lucas M.', buyerName: 'Você', neighborhood: 'Zona 7', amountCents: 156200, status: 'AWAITING_MEETUP', proposal: {id: 'p0', status: 'ACEITA', amountCents: 156200}},
    {id: 'o5', code: 'STY-4833', chatId: null, offerId: 'a1', title: 'Placa de vídeo genérica 8GB', buyerId: 'c1', sellerId: 'u1', sellerName: 'Você', buyerName: 'Marina C.', neighborhood: 'Bairro Centro', amountCents: 155000, status: 'AWAITING_MEETUP', proposal: null},
  ]
}

function encontrosIniciais(){
  const agora = Date.now()
  const quando = new Date(agora + 2 * 86400000)
  quando.setHours(14, 0, 0, 0)
  return [
    {id: 'mt1', seq: 1, orderId: 'o5', safePointId: 'catuai-maringa', placeName: PONTOS_SEGUROS[0].name, placeAddress: PONTOS_SEGUROS[0].address, scheduledAt: quando.toISOString(), status: 'PENDENTE', confirmBy: new Date(Math.min(quando.getTime(), agora + HORAS_CONFIRMAR * HORA)).toISOString(), notes: null, checkIns: {buyer: null, seller: null}},
  ]
}

export function resetarEncontro(){
  pedidos = pedidosIniciais()
  encontros = encontrosIniciais()
  chaves = {}
  contador = 1
}

export function mudarHorarioEncontro(id: string, ms: number){
  const m = encontros.find(x => x.id == id)
  if(m) m.scheduledAt = new Date(Date.now() + ms).toISOString()
}

export function mudarStatusEncontro(id: string, status: string){
  const m = encontros.find(x => x.id == id)
  if(m) m.status = status
}

function ativo(m: any){
  return m.status == 'PENDENTE' || m.status == 'CONFIRMADO'
}

function expirar(m: any){
  if(m.status == 'PENDENTE' && new Date(m.confirmBy).getTime() <= Date.now()) m.status = 'EXPIRADO'
}

function publico(m: any){
  expirar(m)
  return {
    id: m.id,
    orderId: m.orderId,
    safePointId: m.safePointId,
    placeName: m.placeName,
    placeAddress: m.placeAddress,
    scheduledAt: m.scheduledAt,
    status: m.status,
    confirmBy: m.confirmBy,
    notes: m.notes,
    checkIns: {...m.checkIns},
  }
}

function doPedido(id: string){
  const lista = encontros.filter(x => x.orderId == id)
  if(lista.length == 0) return null
  return lista.reduce((a, b)=> b.seq > a.seq ? b : a)
}

function invalido(detalhe: string, campo: string){
  return responder(422, {type: 'about:blank', title: 'Dados inválidos', status: 422, detail: detalhe, code: 'VALIDATION_ERROR', correlationId: 'mock', errors: [{field: campo, message: detalhe}]})
}

function comFuso(texto: any){
  return typeof texto == 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/.test(texto)
}

function texto(v: any){
  return typeof v == 'string' ? v.trim() : ''
}

function criar(p: any, body: any){
  const corpo = body || {}
  const sobra = Object.keys(corpo).find(k => !CAMPOS_ENTRADA.includes(k))
  if(sobra) return invalido('Campo desconhecido.', sobra)
  if(!comFuso(corpo.scheduledAt)) return invalido('Informe a data e a hora com fuso.', 'scheduledAt')
  const lugar = corpo.customPlace
  if(!!corpo.safePointId == !!lugar) return invalido('Informe safePointId ou customPlace (um dos dois).', 'safePointId')
  if(corpo.notes != null && String(corpo.notes).length > 300) return invalido('Observação com mais de 300 caracteres.', 'notes')
  let nome = ''
  let endereco = ''
  if(lugar){
    if(typeof lugar != 'object' || Object.keys(lugar).some(k => k != 'name' && k != 'address')) return invalido('Campo desconhecido.', 'customPlace')
    nome = texto(lugar.name)
    endereco = texto(lugar.address)
    if(nome.length < 3 || nome.length > 200) return invalido('O nome do local precisa de 3 a 200 letras.', 'customPlace.name')
    if(endereco.length < 5 || endereco.length > 300) return invalido('O endereço precisa de 5 a 300 letras.', 'customPlace.address')
  }

  if(p.buyerId != 'u1') return erro(403, 'FORBIDDEN', 'Proibido', 'O agendamento é solicitado pelo comprador.')
  if(p.status != 'AWAITING_MEETUP') return erro(409, 'CONFLICT', 'Conflito', 'A entrega deste pedido já foi confirmada.')
  const inicio = new Date(corpo.scheduledAt)
  if(inicio.getTime() <= Date.now()) return erro(422, 'VALIDATION_ERROR', 'Dados inválidos', 'Escolha um horário no futuro.')
  if(corpo.safePointId){
    const ponto = PONTOS_SEGUROS.find(x => x.id == corpo.safePointId)
    if(!ponto) return erro(404, 'NOT_FOUND', 'Não encontrado', 'Ponto seguro não encontrado(a).')
    nome = ponto.name
    endereco = ponto.address
  }else if(!corpo.acceptUnsafePlace){
    return erro(422, 'UNSAFE_PLACE_NOT_ACCEPTED', 'Local fora dos pontos seguros', 'Local fora dos pontos seguros: confirme que aceita o risco (STY025-RN06).')
  }
  const atual = doPedido(p.id)
  if(atual){
    expirar(atual)
    if(ativo(atual)) return erro(409, 'MEETUP_ALREADY_ACTIVE', 'Encontro já marcado', 'Cancele o agendamento atual antes de criar outro.')
  }

  contador++
  const agora = Date.now()
  const novo = {
    id: 'mt' + contador,
    seq: contador,
    orderId: p.id,
    safePointId: corpo.safePointId || null,
    placeName: nome,
    placeAddress: endereco,
    scheduledAt: inicio.toISOString(),
    status: 'PENDENTE',
    confirmBy: new Date(Math.min(inicio.getTime(), agora + HORAS_CONFIRMAR * HORA)).toISOString(),
    notes: corpo.notes ? String(corpo.notes).trim() : null,
    checkIns: {buyer: null, seller: null},
  }
  encontros.push(novo)
  return responder(201, publico(novo))
}

function pegar(id: string){
  const m = encontros.find(x => x.id == id)
  const p = m ? pedidos.find(x => x.id == m.orderId) : null
  if(!m || !p || (p.buyerId != 'u1' && p.sellerId != 'u1')) return null
  return {m: m, p: p}
}

function confirmar(m: any, p: any, body: any){
  if(p.sellerId != 'u1') return erro(403, 'FORBIDDEN', 'Proibido', 'A confirmação é feita pelo vendedor.')
  expirar(m)
  if(m.status != 'PENDENTE') return erro(409, 'CONFLICT', 'Conflito', 'O agendamento está ' + m.status.toLowerCase() + '.')
  if(!m.safePointId && !(body && body.acceptUnsafePlace)) return erro(422, 'UNSAFE_PLACE_NOT_ACCEPTED', 'Local fora dos pontos seguros', 'Local fora dos pontos seguros: confirme que aceita o risco (STY025-RN06).')
  m.status = 'CONFIRMADO'
  return responder(200, publico(m))
}

function cancelar(m: any){
  expirar(m)
  if(!ativo(m)) return erro(409, 'CONFLICT', 'Conflito', 'O agendamento está ' + m.status.toLowerCase() + '.')
  m.status = 'CANCELADO'
  return responder(200, publico(m))
}

function distancia(a: any, b: any){
  const r = 6371000
  const rad = Math.PI / 180
  const dLat = (b.lat - a.lat) * rad
  const dLng = (b.lng - a.lng) * rad
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2
  return 2 * r * Math.asin(Math.sqrt(h))
}

function rota(m: any, body: any){
  expirar(m)
  if(!ativo(m)) return erro(409, 'MEETUP_NOT_ACTIVE', 'Encontro sem rota', 'A rota só sai para encontro pendente ou confirmado.')
  const lat = Number(body && body.originLat)
  const lng = Number(body && body.originLng)
  const modo = body && body.mode
  if(!VELOCIDADE[modo]) return erro(422, 'VALIDATION_ERROR', 'Modo inválido', 'Use DRIVE, WALK ou TRANSIT.')
  if(isNaN(lat) || isNaN(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) return erro(422, 'VALIDATION_ERROR', 'Origem inválida')
  const origem = {lat: lat, lng: lng}
  const destino = POSICOES[m.safePointId] || CENTRO
  const pontos = []
  for(let i = 0; i <= 6; i++){
    const t = i / 6
    const curva = Math.sin(t * Math.PI) * 0.002
    pontos.push({lat: Number((origem.lat + (destino.lat - origem.lat) * t + curva).toFixed(5)), lng: Number((origem.lng + (destino.lng - origem.lng) * t).toFixed(5))})
  }
  const metros = Math.round(distancia(origem, destino) * 1.3) || 50
  return responder(200, {
    distanceMeters: metros,
    durationSeconds: Math.round(metros / VELOCIDADE[modo]),
    mode: modo,
    polyline: pontos,
    steps: [
      {instruction: 'Siga em direção ao ' + m.placeName, distanceMeters: Math.round(metros * 0.6)},
      {instruction: 'Chegue ao ' + m.placeName, distanceMeters: metros - Math.round(metros * 0.6)},
    ],
  })
}

function checkIn(m: any, p: any, cabecalho: any){
  const chave = cabecalho['Idempotency-Key']
  if(!chave) return erro(400, 'IDEMPOTENCY_KEY_REQUIRED', 'Falta a chave de idempotência')
  if(chaves[chave]) return responder(200, publico(chaves[chave]))
  expirar(m)
  if(m.status != 'CONFIRMADO') return erro(409, 'MEETUP_NOT_CONFIRMED', 'Encontro não confirmado', 'O check-in só vale para encontro confirmado.')
  const horario = new Date(m.scheduledAt).getTime()
  const agora = Date.now()
  if(Math.abs(agora - horario) > TOLERANCIA * MINUTO) return erro(409, 'MEETUP_WINDOW_CLOSED', 'Fora da janela', 'O check-in só vale 60 min antes ou depois do horário.')
  m.checkIns[p.sellerId == 'u1' ? 'seller' : 'buyer'] = new Date(agora).toISOString()
  chaves[chave] = m
  return responder(200, publico(m))
}

export async function rotasEncontro(caminho: string, metodo: string, body: any, cabecalho: any = {}): Promise<any>{
  if(metodo == 'GET' && caminho == '/safe-points') return responder(200, {data: PONTOS_SEGUROS.map(x => ({...x}))})

  if(metodo == 'GET' && caminho.startsWith('/orders?') && lerQuery(caminho).chatId){
    const q = lerQuery(caminho)
    const lista = pedidos.filter(p => (p.buyerId == 'u1' || p.sellerId == 'u1') && (!q.chatId || p.chatId == q.chatId)).map(p =>{
      const m = doPedido(p.id)
      if(m) expirar(m)
      return {...p, meetupId: m && ativo(m) ? m.id : null}
    })
    return responder(200, {data: lista, meta: {nextCursor: null, limit: 20, hasMore: false}})
  }

  if(metodo == 'GET' && (caminho == '/orders' || caminho.startsWith('/orders?'))){
    const res = await rotasPedidos(caminho, metodo, body, cabecalho)
    if(!res || res.status != 200) return res
    const dados = await res.json()
    dados.data = (dados.data || []).map((p: any)=>{
      const m = doPedido(p.id)
      return {...p, meetup: m ? publico(m) : (p.meetup || null)}
    })
    return responder(200, dados)
  }

  const detalhe = caminho.match(/^\/orders\/(\w+)$/)
  if(metodo == 'GET' && detalhe && detalhe[1] != 'checkout'){
    const res = await rotasPedidos(caminho, metodo, body, cabecalho)
    if(!res || res.status != 200) return res
    const dados = await res.json()
    const m = doPedido(detalhe[1])
    dados.meetup = m ? publico(m) : (dados.meetup || null)
    return responder(200, dados)
  }

  const novo = caminho.match(/^\/orders\/(\w+)\/meetups$/)
  if(novo && metodo == 'POST'){
    const p = pedidos.find(x => x.id == novo[1])
    if(!p || (p.buyerId != 'u1' && p.sellerId != 'u1')) return erro(404, 'NOT_FOUND', 'Não encontrado', 'Pedido não encontrado(a).')
    return criar(p, body)
  }

  const encontro = caminho.match(/^\/meetups\/(\w+)(\/(confirm|cancel|route|check-in))?$/)
  if(!encontro) return null
  const achado = pegar(encontro[1])
  if(!achado) return erro(404, 'NOT_FOUND', 'Não encontrado', 'Agendamento não encontrado(a).')
  const { m, p } = achado

  if(metodo == 'GET' && !encontro[3]) return responder(200, publico(m))
  if(metodo != 'POST') return null
  if(encontro[3] == 'confirm') return confirmar(m, p, body)
  if(encontro[3] == 'cancel') return cancelar(m)
  if(encontro[3] == 'route') return rota(m, body)
  if(encontro[3] == 'check-in') return checkIn(m, p, cabecalho)
  return null
}

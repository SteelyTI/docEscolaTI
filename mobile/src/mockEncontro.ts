import { responder, erro, lerQuery } from './mock'

const TOLERANCIA = 60
const DURACAO = 60
const HORAS = [10, 14, 18]
const MINUTO = 60000

const PONTOS = [
  {id: 'sp1', kind: 'PONTO_SEGURO', name: 'Ponto Seguro · Shopping Catuaí Maringá', shortName: 'Shopping Catuaí', details: 'Piso L2 · Bancada monitorada com tomada 110V/220V', address: 'Av. Colombo, s/n · Piso L2, Maringá – PR', latitude: -23.4268, longitude: -51.9606},
  {id: 'sp2', kind: 'ECOPONTO', name: 'Ecoponto Homologado · UniCesumar', shortName: 'UniCesumar', details: 'Av. Guedner, 1610 · Bloco 7 · Vistoria técnica assistida', address: 'Av. Guedner, 1610 · Bloco 7, Maringá – PR', latitude: -23.4431, longitude: -51.9196},
  {id: 'sp3', kind: 'PONTO_SEGURO', name: 'Ponto Seguro · Terminal Urbano', shortName: 'Terminal Urbano', details: 'Sala da guarda municipal · Câmeras 24 h', address: 'Av. Tamandaré, s/n · Terminal Urbano, Maringá – PR', latitude: -23.4237, longitude: -51.9381},
]

const VELOCIDADE: any = {DRIVE: 8.3, WALK: 1.3, TRANSIT: 5}

let pedidos: any[] = []
let encontros: any[] = []
let ocupados: string[] = []
let chaves: any = {}
let contador = 1

function pedidosIniciais(){
  return [
    {id: 'o1', code: 'STY-4829', chatId: 't1', offerId: 'v1', title: 'Placa de vídeo 8GB GDDR6', buyerId: 'u1', sellerId: 's1', sellerName: 'Lucas M.', buyerName: 'Você', neighborhood: 'Zona 7', amountCents: 156200, status: 'AWAITING_MEETUP', proposal: {id: 'p0', status: 'ACEITA', amountCents: 156200}},
  ]
}

export function resetarEncontro(){
  pedidos = pedidosIniciais()
  encontros = []
  ocupados = []
  chaves = {}
  contador = 1
}

export function ocuparHorario(inicio: string){
  ocupados.push(new Date(inicio).toISOString())
}

export function mudarHorarioEncontro(id: string, ms: number){
  const m = encontros.find(x => x.id == id)
  if(m) m.scheduledAt = new Date(Date.now() + ms).toISOString()
}

function ativo(m: any){
  return m.status == 'AGENDADO'
}

function atualizar(m: any){
  const fim = new Date(m.scheduledAt).getTime() + m.toleranceMinutes * MINUTO
  if(m.status == 'AGENDADO' && Date.now() > fim && !m.checkIns.buyer && !m.checkIns.seller){
    m.status = 'NAO_COMPARECEU'
    m.updatedAt = new Date().toISOString()
  }
}

function publico(m: any){
  atualizar(m)
  const p = pedidos.find(x => x.id == m.orderId)
  const endereco = ativo(m)
  return {
    id: m.id,
    orderId: m.orderId,
    orderCode: p.code,
    chatId: p.chatId,
    title: p.title,
    amountCents: p.amountCents,
    role: p.buyerId == 'u1' ? 'BUYER' : 'SELLER',
    counterpart: {id: p.sellerId, displayName: p.sellerName},
    originNeighborhood: p.neighborhood,
    status: m.status,
    scheduledAt: m.scheduledAt,
    durationMinutes: DURACAO,
    toleranceMinutes: m.toleranceMinutes,
    safePoint: {
      id: m.safePoint.id,
      kind: m.safePoint.kind,
      name: m.safePoint.name,
      shortName: m.safePoint.shortName,
      details: m.safePoint.details,
      address: endereco ? m.safePoint.address : null,
      latitude: m.safePoint.latitude,
      longitude: m.safePoint.longitude,
    },
    checkIns: {...m.checkIns},
    cancellation: m.cancellation,
    createdAt: m.createdAt,
    updatedAt: m.updatedAt,
  }
}

function dias(){
  const lista = []
  const d = new Date()
  d.setHours(0, 0, 0, 0)
  while(lista.length < 4){
    d.setDate(d.getDate() + 1)
    if(d.getDay() != 0) lista.push(d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'))
  }
  return lista
}

function lerData(texto: string){
  const m = String(texto || '').match(/^(\d{4})-(\d{2})-(\d{2})$/)
  if(!m) return null
  return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]))
}

function ocupado(inicio: string){
  if(ocupados.includes(inicio)) return true
  return encontros.some(m => ativo(m) && new Date(m.scheduledAt).toISOString() == inicio)
}

function horarios(data: Date){
  return HORAS.map(h =>{
    const ini = new Date(data)
    ini.setHours(h, 0, 0, 0)
    const fim = new Date(ini.getTime() + DURACAO * MINUTO)
    const iso = ini.toISOString()
    return {
      startsAt: iso,
      endsAt: fim.toISOString(),
      label: String(h).padStart(2, '0') + ':00 – ' + String(h + 1).padStart(2, '0') + ':00',
      available: ini.getTime() > Date.now() && !ocupado(iso),
    }
  })
}

function foraDoHorario(inicio: Date){
  const ini = inicio.getHours() * 60 + inicio.getMinutes()
  return ini < 8 * 60 || ini + DURACAO > 20 * 60
}

function criar(p: any, body: any, cabecalho: any){
  const chave = cabecalho['Idempotency-Key']
  if(!chave) return erro(400, 'IDEMPOTENCY_KEY_REQUIRED', 'Falta a chave de idempotência')
  const corpo = JSON.stringify(body || {})
  if(chaves[chave]){
    if(chaves[chave].corpo != corpo) return erro(422, 'IDEMPOTENCY_KEY_REUSED', 'Chave já usada', 'Essa chave já foi usada em outro agendamento.')
    return responder(201, publico(chaves[chave].encontro))
  }

  const ponto = PONTOS.find(x => x.id == (body && body.safePointId))
  const inicio = new Date(body && body.startsAt)
  if(!ponto) return responder(422, {type: 'about:blank', title: 'Dados inválidos', status: 422, detail: 'Escolha um ponto seguro.', code: 'VALIDATION_ERROR', correlationId: 'mock', errors: [{field: 'safePointId', message: 'Escolha um ponto seguro'}]})
  if(isNaN(inicio.getTime())) return responder(422, {type: 'about:blank', title: 'Dados inválidos', status: 422, detail: 'Escolha um horário.', code: 'VALIDATION_ERROR', correlationId: 'mock', errors: [{field: 'startsAt', message: 'Escolha um horário'}]})
  if(inicio.getTime() <= Date.now()) return responder(422, {type: 'about:blank', title: 'Dados inválidos', status: 422, detail: 'Esse horário já passou.', code: 'VALIDATION_ERROR', correlationId: 'mock', errors: [{field: 'startsAt', message: 'Horário no passado'}]})
  if(foraDoHorario(inicio)) return responder(422, {type: 'about:blank', title: 'Dados inválidos', status: 422, detail: 'Os encontros acontecem entre 08h e 20h.', code: 'VALIDATION_ERROR', correlationId: 'mock', errors: [{field: 'startsAt', message: 'Fora do horário dos pontos seguros'}]})

  const atual = encontros.find(m => m.orderId == p.id && ativo(m))
  if(atual) return responder(409, {type: 'about:blank', title: 'Encontro já marcado', status: 409, detail: 'Esse pedido já tem um encontro marcado.', code: 'MEETUP_ALREADY_SCHEDULED', correlationId: 'mock', meetupId: atual.id})
  if(ocupado(inicio.toISOString())) return erro(409, 'SLOT_TAKEN', 'Horário ocupado', 'Esse horário acabou de ser reservado. Escolha outro.')

  contador++
  const agora = new Date().toISOString()
  const novo = {id: 'mt' + contador, orderId: p.id, safePoint: ponto, scheduledAt: inicio.toISOString(), toleranceMinutes: TOLERANCIA, status: 'AGENDADO', checkIns: {buyer: null, seller: null}, cancellation: null, createdAt: agora, updatedAt: agora}
  encontros.push(novo)
  chaves[chave] = {corpo: corpo, encontro: novo}
  return responder(201, publico(novo))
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
  if(!ativo(m)) return erro(409, 'MEETUP_NOT_ACTIVE', 'Encontro sem rota', 'A rota só sai para encontro agendado.')
  const lat = Number(body && body.originLat)
  const lng = Number(body && body.originLng)
  const modo = body && body.mode
  if(!VELOCIDADE[modo]) return erro(422, 'VALIDATION_ERROR', 'Modo inválido', 'Use DRIVE, WALK ou TRANSIT.')
  if(isNaN(lat) || isNaN(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) return erro(422, 'VALIDATION_ERROR', 'Origem inválida')
  const origem = {lat: lat, lng: lng}
  const destino = {lat: m.safePoint.latitude, lng: m.safePoint.longitude}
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
      {instruction: 'Siga em direção ao ' + m.safePoint.shortName, distanceMeters: Math.round(metros * 0.6)},
      {instruction: 'Chegue ao ' + m.safePoint.name, distanceMeters: metros - Math.round(metros * 0.6)},
    ],
  })
}

export async function rotasEncontro(caminho: string, metodo: string, body: any, cabecalho: any = {}): Promise<any>{
  if(metodo == 'GET' && caminho.startsWith('/orders?') && lerQuery(caminho).chatId){
    const q = lerQuery(caminho)
    const lista = pedidos.filter(p => (p.buyerId == 'u1' || p.sellerId == 'u1') && (!q.chatId || p.chatId == q.chatId)).map(p =>{
      const m = encontros.find(x => x.orderId == p.id && ativo(x))
      return {...p, meetupId: m ? m.id : null}
    })
    return responder(200, {data: lista, meta: {nextCursor: null, limit: 20, hasMore: false}})
  }

  const pedido = caminho.match(/^\/orders\/(\w+)\/(meetup-slots|meetups)(\?.*)?$/)
  if(pedido){
    const p = pedidos.find(x => x.id == pedido[1])
    if(!p || (p.buyerId != 'u1' && p.sellerId != 'u1')) return erro(404, 'NOT_FOUND', 'Pedido não encontrado')
    if(metodo == 'GET' && pedido[2] == 'meetup-slots'){
      const q = lerQuery(caminho)
      const lista = dias()
      const escolhido = q.date || lista[0]
      const data = lerData(escolhido)
      if(!data) return erro(422, 'VALIDATION_ERROR', 'Data inválida', 'Use o formato AAAA-MM-DD.')
      const m = encontros.find(x => x.orderId == p.id && ativo(x))
      return responder(200, {
        data: {
          order: {id: p.id, code: p.code, title: p.title, amountCents: p.amountCents, counterpart: {id: p.sellerId, displayName: p.sellerName}},
          date: escolhido,
          days: lista,
          slots: horarios(data),
          safePoints: PONTOS.map(x => ({id: x.id, kind: x.kind, name: x.name, shortName: x.shortName, details: x.details, latitude: x.latitude, longitude: x.longitude})),
          meetupId: m ? m.id : null,
        },
        meta: {toleranceMinutes: TOLERANCIA, durationMinutes: DURACAO, openingHour: '08:00', closingHour: '20:00'},
      })
    }
    if(metodo == 'POST' && pedido[2] == 'meetups') return criar(p, body, cabecalho)
    return null
  }

  const encontro = caminho.match(/^\/meetups\/(\w+)(\/(route|cancel|check-in))?$/)
  if(!encontro) return null
  const m = encontros.find(x => x.id == encontro[1])
  if(!m) return erro(404, 'MEETUP_NOT_FOUND', 'Encontro não encontrado', 'Esse encontro não existe.')

  if(metodo == 'GET' && !encontro[3]) return responder(200, publico(m))

  if(metodo == 'POST' && encontro[3] == 'route'){
    atualizar(m)
    return rota(m, body)
  }

  if(metodo == 'POST' && encontro[3] == 'cancel'){
    atualizar(m)
    if(!ativo(m)) return erro(409, 'MEETUP_INVALID_STATUS', 'Não dá para cancelar', 'Esse encontro já foi encerrado.')
    if(m.checkIns.buyer && m.checkIns.seller) return erro(409, 'MEETUP_STARTED', 'Encontro já começou', 'Os dois já chegaram. Se deu problema, abra uma reclamação.')
    if(!body || !body.reason) return erro(422, 'VALIDATION_ERROR', 'Informe o motivo')
    const tardio = new Date(m.scheduledAt).getTime() - Date.now() < 24 * 3600000
    m.status = 'CANCELADO'
    m.cancellation = {reason: body.reason, late: tardio, cancelledBy: 'u1', cancelledAt: new Date().toISOString()}
    m.updatedAt = new Date().toISOString()
    return responder(200, publico(m))
  }

  if(metodo == 'POST' && encontro[3] == 'check-in'){
    const chave = cabecalho['Idempotency-Key']
    if(!chave) return erro(400, 'IDEMPOTENCY_KEY_REQUIRED', 'Falta a chave de idempotência')
    if(chaves[chave]) return responder(200, publico(chaves[chave].encontro))
    atualizar(m)
    if(!ativo(m)) return erro(409, 'MEETUP_INVALID_STATUS', 'Encontro encerrado', 'Esse encontro não está mais ativo.')
    const horario = new Date(m.scheduledAt).getTime()
    const agora = Date.now()
    if(Math.abs(agora - horario) > m.toleranceMinutes * MINUTO) return erro(409, 'CHECKIN_OUT_OF_WINDOW', 'Fora da janela', 'O check-in só vale 60 min antes ou depois do horário.')
    const dono = pedidos.find(x => x.id == m.orderId)
    m.checkIns[dono && dono.sellerId == 'u1' ? 'seller' : 'buyer'] = new Date(agora).toISOString()
    m.updatedAt = new Date(agora).toISOString()
    chaves[chave] = {corpo: JSON.stringify(body || {}), encontro: m}
    return responder(200, publico(m))
  }

  return null
}

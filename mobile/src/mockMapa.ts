import { responder, erro, lerQuery, pegarVitrine } from './mock'

const TIPOS = ['ECOPONTO', 'PARCEIRO', 'ONG']

const BAIRROS: any = {
  'Centro': {lat: -23.4253, lng: -51.9386},
  'Zona 1': {lat: -23.4218, lng: -51.9312},
  'Zona 2': {lat: -23.4301, lng: -51.9452},
  'Zona 3': {lat: -23.4335, lng: -51.9268},
  'Zona 4': {lat: -23.4390, lng: -51.9391},
  'Zona 5': {lat: -23.4148, lng: -51.9465},
  'Zona 6': {lat: -23.4362, lng: -51.9520},
  'Zona 7': {lat: -23.4087, lng: -51.9305},
  'Jardim Alvorada': {lat: -23.3958, lng: -51.9442},
  'Vila Operária': {lat: -23.4231, lng: -51.9175},
  'Sarandi': {lat: -23.4441, lng: -51.8739},
}

let ecopontos: any[] = []
let pontosSeguros: any[] = []
let descartes: any[] = []
let chaves: any = {}

function ecopontosIniciais(){
  return [
    {id: 'e1', name: 'Ecoponto Zona 7', type: 'ECOPONTO', address: 'Rua das Acácias, Zona 7', lat: -23.4079, lng: -51.9338, openingHours: 'Seg a sáb, 8h às 18h', opensAt: 8, closesAt: 18, mailIn: false, acceptedItems: ['Placas', 'Cabos', 'Baterias', 'Periféricos'], preparation: ['Apague seus dados de HDs e SSDs', 'Retire pilhas e baterias', 'Leve os cabos enrolados e separados']},
    {id: 'e2', name: 'Coleta do fabricante', type: 'PARCEIRO', address: 'Loja parceira, Zona 1', lat: -23.4196, lng: -51.9281, openingHours: 'Seg a sex, 9h às 18h', opensAt: 9, closesAt: 18, mailIn: true, acceptedItems: ['Placas', 'Periféricos', 'Processadores'], preparation: ['Embale a peça em saco antiestático', 'Imprima a etiqueta de envio gratuito']},
    {id: 'e3', name: 'Ecoponto Jardim Alvorada', type: 'ECOPONTO', address: 'Av. dos Ipês, Jardim Alvorada', lat: -23.3951, lng: -51.9468, openingHours: 'Seg a sáb, 7h às 17h', opensAt: 7, closesAt: 17, mailIn: false, acceptedItems: ['Placas', 'Fontes', 'Gabinetes', 'Cabos'], preparation: ['Retire pilhas e baterias', 'Gabinetes sem vidro solto']},
    {id: 'e4', name: 'ONG Reuso Digital', type: 'ONG', address: 'Rua dos Girassóis, Zona 5', lat: -23.4152, lng: -51.9488, openingHours: 'Ter a sáb, 9h às 17h', opensAt: 9, closesAt: 17, mailIn: false, acceptedItems: ['Placas', 'Memórias', 'Processadores', 'HDs e SSDs'], preparation: ['Peças que ainda ligam viram computador para escola', 'Apague seus dados antes de doar']},
    {id: 'e5', name: 'Cooperativa Recicla Norte', type: 'PARCEIRO', address: 'Rua do Trabalho, Vila Operária', lat: -23.4226, lng: -51.9160, openingHours: 'Seg a sex, 8h às 17h', opensAt: 8, closesAt: 17, mailIn: false, acceptedItems: ['Gabinetes', 'Fontes', 'Cabos', 'Baterias'], preparation: ['Separe metal de plástico se der']},
    {id: 'e6', name: 'Ecoponto Sarandi', type: 'ECOPONTO', address: 'Av. das Indústrias, Sarandi', lat: -23.4447, lng: -51.8731, openingHours: 'Seg a sáb, 8h às 17h', opensAt: 8, closesAt: 17, mailIn: false, acceptedItems: ['Placas', 'Cabos', 'Baterias', 'Fontes', 'Gabinetes'], preparation: ['Retire pilhas e baterias']},
  ]
}

function pontosIniciais(){
  return [
    {id: 'p1', name: 'Shopping Catuaí', kind: 'SHOPPING', address: 'Praça de alimentação, Zona 2', lat: -23.4310, lng: -51.9470, openingHours: 'Todo dia, 10h às 22h', opensAt: 10, closesAt: 22, hasCamera: true, verified: true},
    {id: 'p2', name: 'Delegacia Centro', kind: 'DELEGACIA', address: 'Estacionamento da frente, Centro', lat: -23.4262, lng: -51.9368, openingHours: 'Todo dia, 24h', opensAt: 0, closesAt: 24, hasCamera: true, verified: true},
    {id: 'p3', name: 'Praça da Catedral', kind: 'PRACA', address: 'Lado da fonte, Zona 1', lat: -23.4228, lng: -51.9326, openingHours: 'Todo dia, 8h às 20h', opensAt: 8, closesAt: 20, hasCamera: true, verified: true},
    {id: 'p4', name: 'Terminal Urbano', kind: 'ESTACAO', address: 'Plataforma central, Centro', lat: -23.4244, lng: -51.9408, openingHours: 'Todo dia, 5h às 23h', opensAt: 5, closesAt: 23, hasCamera: true, verified: true},
    {id: 'p5', name: 'Posto policial Sarandi', kind: 'DELEGACIA', address: 'Av. Principal, Sarandi', lat: -23.4432, lng: -51.8760, openingHours: 'Todo dia, 24h', opensAt: 0, closesAt: 24, hasCamera: true, verified: true},
  ]
}

export function resetarMapa(){
  ecopontos = ecopontosIniciais()
  pontosSeguros = pontosIniciais()
  descartes = []
  chaves = {}
}

export function pegarDescartes(){
  return descartes
}

export function distancia(lat1: number, lng1: number, lat2: number, lng2: number){
  const r = 6371
  const rad = Math.PI / 180
  const dLat = (lat2 - lat1) * rad
  const dLng = (lng2 - lng1) * rad
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(dLng / 2) ** 2
  return Math.round(r * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)) * 10) / 10
}

function abertoAgora(p: any){
  const agora = new Date()
  if(p.opensAt == 0 && p.closesAt == 24) return true
  if(agora.getDay() == 0) return false
  const h = agora.getHours()
  return h >= p.opensAt && h < p.closesAt
}

function casas(texto: string){
  const partes = String(texto).split('.')
  return partes.length > 1 ? partes[1].length : 0
}

function validar(q: any){
  const lat = Number(q.lat)
  const lng = Number(q.lng)
  const raio = Number(q.radiusKm)
  if(q.lat == undefined || q.lng == undefined || q.lat == '' || q.lng == '' || isNaN(lat) || isNaN(lng)) return erro(422, 'VALIDATION_ERROR', 'Localização obrigatória', 'Mande lat e lng da sua região.')
  if(lat < -90 || lat > 90 || lng < -180 || lng > 180) return erro(422, 'VALIDATION_ERROR', 'Localização inválida', 'lat vai de -90 a 90 e lng de -180 a 180.')
  if(casas(q.lat) > 3 || casas(q.lng) > 3) return erro(422, 'VALIDATION_ERROR', 'Localização precisa demais', 'Mande a localização com no máximo 3 casas decimais.')
  if(q.radiusKm == undefined || isNaN(raio) || raio < 1 || raio > 100) return erro(422, 'VALIDATION_ERROR', 'Raio inválido', 'O raio vai de 1 a 100 km.')
  return null
}

function paginar(lista: any[], q: any, extra: any = {}){
  const limite = Math.min(Math.max(Number(q.limit) || 20, 1), 50)
  const inicio = Number(q.cursor) || 0
  const pagina = lista.slice(inicio, inicio + limite)
  const temMais = inicio + limite < lista.length
  return responder(200, {data: pagina, meta: {nextCursor: temMais ? String(inicio + limite) : null, limit: limite, hasMore: temMais, ...extra}})
}

function publico(p: any, lat: number, lng: number){
  const {opensAt, closesAt, preparation, ...resto} = p
  return {...resto, closesAt: closesAt == 24 ? null : closesAt + 'h', distanceKm: distancia(lat, lng, p.lat, p.lng), isOpenNow: abertoAgora(p)}
}

function tremer(id: string){
  let soma = 0
  for(const c of id) soma = (soma * 31 + c.charCodeAt(0)) % 1000
  return (soma / 1000 - 0.5) * 0.006
}

export async function rotasMapa(caminho: string, metodo: string, body: any, cabecalho: any = {}): Promise<any>{
  const limpo = caminho.split('?')[0]

  if(metodo == 'GET' && limpo == '/ecopoints'){
    const q = lerQuery(caminho)
    const invalido = validar(q)
    if(invalido) return invalido
    if(q.type && !TIPOS.includes(q.type)) return erro(422, 'VALIDATION_ERROR', 'Tipo inválido', 'Use ECOPONTO, PARCEIRO ou ONG.')
    const lat = Number(q.lat)
    const lng = Number(q.lng)
    let lista = ecopontos.map(e => publico(e, lat, lng)).filter(e => e.distanceKm <= Number(q.radiusKm))
    if(q.type) lista = lista.filter(e => e.type == q.type)
    if(q.accepts) lista = lista.filter(e => e.acceptedItems.includes(q.accepts))
    lista.sort((a, b)=> (a.mailIn ? 1 : 0) - (b.mailIn ? 1 : 0) || a.distanceKm - b.distanceKm)
    return paginar(lista, q)
  }

  if(metodo == 'GET' && limpo == '/safe-points'){
    const q = lerQuery(caminho)
    const invalido = validar(q)
    if(invalido) return invalido
    const lat = Number(q.lat)
    const lng = Number(q.lng)
    const lista = pontosSeguros.map(p => publico(p, lat, lng)).filter(p => p.distanceKm <= Number(q.radiusKm))
    lista.sort((a, b)=> a.distanceKm - b.distanceKm)
    return paginar(lista, q)
  }

  if(metodo == 'GET' && limpo == '/offers/map'){
    const q = lerQuery(caminho)
    const invalido = validar(q)
    if(invalido) return invalido
    const lat = Number(q.lat)
    const lng = Number(q.lng)
    let lista = pegarVitrine().filter((v: any) => v.status == 'ATIVA' && BAIRROS[v.neighborhood]).map((v: any) => {
      const b = BAIRROS[v.neighborhood]
      const aproxLat = Math.round((b.lat + tremer(v.id)) * 1000) / 1000
      const aproxLng = Math.round((b.lng + tremer(v.id + 'x')) * 1000) / 1000
      return {id: v.id, title: v.title, priceCents: v.priceCents, category: v.category, neighborhood: v.neighborhood, lat: aproxLat, lng: aproxLng, approximate: true, distanceKm: distancia(lat, lng, b.lat, b.lng)}
    }).filter((v: any) => v.distanceKm <= Number(q.radiusKm))
    if(q.category) lista = lista.filter((v: any) => v.category == q.category)
    lista.sort((a: any, b: any)=> a.distanceKm - b.distanceKm)
    const contagem: any = {}
    lista.forEach((v: any) => { contagem[v.neighborhood] = (contagem[v.neighborhood] || 0) + 1 })
    const porBairro = Object.keys(contagem).map(n => ({neighborhood: n, count: contagem[n], lat: BAIRROS[n].lat, lng: BAIRROS[n].lng})).sort((a, b)=> b.count - a.count)
    return paginar(lista, {...q, limit: q.limit || 50}, {total: lista.length, byNeighborhood: porBairro})
  }

  const descarte = limpo.match(/^\/ecopoints\/(\w+)\/disposals$/)
  if(metodo == 'POST' && descarte){
    const e = ecopontos.find(x => x.id == descarte[1])
    if(!e) return erro(404, 'NOT_FOUND', 'Ecoponto não encontrado')
    const chave = cabecalho['Idempotency-Key']
    if(!chave) return erro(400, 'IDEMPOTENCY_KEY_REQUIRED', 'Falta o Idempotency-Key', 'Mande o cabeçalho Idempotency-Key.')
    if(chaves[chave]){
      if(chaves[chave].corpo != JSON.stringify(body || {})) return erro(422, 'IDEMPOTENCY_KEY_REUSED', 'Chave já usada', 'Essa chave já foi usada com outro pedido.')
      return new Response(JSON.stringify(chaves[chave].resposta), {status: 201, headers: {'Content-Type': 'application/json', 'Idempotent-Replayed': 'true'}})
    }
    const itens = body && Array.isArray(body.items) ? body.items : []
    const kg = body ? Number(body.estimatedKg) : NaN
    if(itens.length == 0) return erro(422, 'VALIDATION_ERROR', 'Escolha o que vai descartar', 'Marque pelo menos um item.')
    const fora = itens.filter((i: string) => !e.acceptedItems.includes(i))
    if(fora.length > 0) return erro(422, 'VALIDATION_ERROR', 'Item não aceito', 'Esse ponto não recebe: ' + fora.join(', ') + '.')
    if(isNaN(kg) || kg <= 0 || kg > 50) return erro(422, 'VALIDATION_ERROR', 'Peso inválido', 'O peso estimado vai de 0,1 a 50 kg.')
    const novo = {id: 'd' + (descartes.length + 1), ecopointId: e.id, items: itens, estimatedKg: kg, coinsEarned: Math.max(5, Math.round(kg * 10)), status: 'CONFIRMADO', createdAt: new Date().toISOString()}
    descartes.push(novo)
    chaves[chave] = {corpo: JSON.stringify(body || {}), resposta: novo}
    return responder(201, novo)
  }

  const um = limpo.match(/^\/ecopoints\/(\w+)$/)
  if(metodo == 'GET' && um){
    const e = ecopontos.find(x => x.id == um[1])
    if(!e) return erro(404, 'NOT_FOUND', 'Ecoponto não encontrado', 'Esse ponto saiu da base ou foi desativado.')
    const q = lerQuery(caminho)
    const lat = q.lat ? Number(q.lat) : e.lat
    const lng = q.lng ? Number(q.lng) : e.lng
    return responder(200, {...publico(e, lat, lng), preparation: e.preparation})
  }

  return null
}

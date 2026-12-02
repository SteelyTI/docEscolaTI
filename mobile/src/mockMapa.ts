import { responder, erro, lerQuery, pegarVitrine } from './mock'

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

function ecoponto(id: string, name: string, responsibleEntity: string, ecopontoType: string, mailIn: boolean, acceptedMaterials: string[], preparation: string[], address: string, city: string, latitude: number, longitude: number, openingHours: string){
  return {id: id, name: name, responsibleEntity: responsibleEntity, acceptedMaterials: acceptedMaterials, address: address, city: city, state: 'PR', latitude: latitude, longitude: longitude, openingHours: openingHours, contactInfo: null, ecopontoType: ecopontoType, mailIn: mailIn, preparation: preparation}
}

function ecopontosIniciais(){
  return [
    ecoponto('e1', 'Ecoponto Zona 7', 'Prefeitura de Maringa — SEMA', 'ECOPONTO', false, ['Placas', 'Cabos', 'Baterias', 'Perifericos'], ['Apague seus dados de HDs e SSDs', 'Retire pilhas e baterias', 'Leve os cabos enrolados e separados'], 'Rua das Acacias, Zona 7', 'Maringa', -23.4079, -51.9338, 'Seg a sab, 8h as 18h'),
    ecoponto('e2', 'Coleta do fabricante', 'Programa Logistica Reversa Parceira', 'PARCEIRO', true, ['Placas', 'Perifericos', 'Processadores'], ['Embale a peca em saco antiestatico', 'Imprima a etiqueta de envio gratuito'], 'Loja parceira, Zona 1', 'Maringa', -23.4196, -51.9281, 'Seg a sex, 9h as 18h'),
    ecoponto('e3', 'Ecoponto Jardim Alvorada', 'Prefeitura de Maringa — SEMA', 'ECOPONTO', false, ['Placas', 'Fontes', 'Gabinetes', 'Cabos'], ['Retire pilhas e baterias', 'Gabinetes sem vidro solto'], 'Av. dos Ipes, Jardim Alvorada', 'Maringa', -23.3951, -51.9468, 'Seg a sab, 7h as 17h'),
    ecoponto('e4', 'ONG Reuso Digital', 'Associacao Reuso Digital Maringa', 'ONG', false, ['Placas', 'Memorias', 'Processadores', 'HDs e SSDs'], ['Pecas que ainda ligam viram computador para escola', 'Apague seus dados antes de doar'], 'Rua dos Girassois, Zona 5', 'Maringa', -23.4152, -51.9488, 'Ter a sab, 9h as 17h'),
    ecoponto('e5', 'Cooperativa Recicla Norte', 'Cooperativa Recicla Norte', 'PARCEIRO', false, ['Gabinetes', 'Fontes', 'Cabos', 'Baterias'], ['Separe metal de plastico se der'], 'Rua do Trabalho, Vila Operaria', 'Maringa', -23.4226, -51.9160, 'Seg a sex, 8h as 17h'),
    ecoponto('e6', 'Ecoponto Sarandi', 'Secretaria de Meio Ambiente de Sarandi', 'ECOPONTO', false, ['Placas', 'Cabos', 'Baterias', 'Fontes', 'Gabinetes'], ['Retire pilhas e baterias'], 'Av. das Industrias, Sarandi', 'Sarandi', -23.4447, -51.8731, 'Seg a sab, 8h as 17h'),
  ]
}

export function resetarMapa(){
  ecopontos = ecopontosIniciais()
}

export function distancia(lat1: number, lng1: number, lat2: number, lng2: number){
  const r = 6371
  const rad = Math.PI / 180
  const dLat = (lat2 - lat1) * rad
  const dLng = (lng2 - lng1) * rad
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(dLng / 2) ** 2
  return Math.round(r * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)) * 10) / 10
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

function tremer(id: string){
  let soma = 0
  for(const c of id) soma = (soma * 31 + c.charCodeAt(0)) % 1000
  return (soma / 1000 - 0.5) * 0.006
}

export async function rotasMapa(caminho: string, metodo: string, body: any, cabecalho: any = {}): Promise<any>{
  const limpo = caminho.split('?')[0]

  if(metodo == 'GET' && limpo == '/ong/ecopontos'){
    const q = lerQuery(caminho)
    const lista = ecopontos.filter(e => (!q.cidade || e.city.toLowerCase() == String(q.cidade).toLowerCase()) && (!q.estado || e.state.toUpperCase() == String(q.estado).toUpperCase()))
    return responder(200, lista.slice().sort((a, b)=> a.city.localeCompare(b.city) || a.name.localeCompare(b.name)))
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

  return null
}

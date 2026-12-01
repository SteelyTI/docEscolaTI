import * as Location from 'expo-location'
import NetInfo from '@react-native-community/netinfo'
import { abrirBanco, escrever, VALIDADE } from './banco'
import { chamar, lerResposta } from './api'

export const CENTRO = {lat: -23.4205, lng: -51.9333}

export const RAIOS = [5, 10, 25, 50]

const CRIAR = `
CREATE TABLE IF NOT EXISTS mapa_cache (
  id TEXT PRIMARY KEY NOT NULL,
  tipo TEXT,
  dados TEXT,
  salvo_em INTEGER,
  expira_em INTEGER
);
CREATE INDEX IF NOT EXISTS idx_mapa_cache_tipo ON mapa_cache (tipo);
`

async function banco(){
  const db = await abrirBanco()
  await db.execAsync(CRIAR)
  return db
}

export function arredondar(n: number){
  return Math.round(n * 1000) / 1000
}

export function comPrazo(promessa: Promise<any>, ms: number){
  let relogio: any = null
  const prazo = new Promise((_, rejeitar)=>{
    relogio = setTimeout(()=> rejeitar(new Error('demorou')), ms)
  })
  return Promise.race([promessa, prazo]).finally(()=> clearTimeout(relogio))
}

let lugarDigitado: any = null

export function lugarDaSessao(){
  return lugarDigitado
}

export function esquecerLugar(){
  lugarDigitado = null
}

export async function procurarLugar(texto: string): Promise<any>{
  const limpo = String(texto || '').trim()
  if(limpo.length < 3) return {erro: 'Digite um CEP, cidade ou endereço.'}
  const busca = /^\d{5}-?\d{3}$/.test(limpo) ? limpo + ', Brasil' : limpo
  let achados: any[] = []
  try{
    achados = await Location.geocodeAsync(busca)
  }catch(e){
    return {erro: 'Não deu para procurar esse lugar agora. Tente de novo.'}
  }
  const primeiro = (achados || []).find(a => a && Number.isFinite(a.latitude) && Number.isFinite(a.longitude))
  if(!primeiro) return {erro: 'Não achamos esse lugar. Confira o CEP ou o nome da cidade.'}
  lugarDigitado = {lat: arredondar(primeiro.latitude), lng: arredondar(primeiro.longitude), aproximada: false, manual: true, nome: limpo}
  return lugarDigitado
}

function semGps(motivo: string){
  if(lugarDigitado) return {...lugarDigitado, motivo: motivo}
  return {lat: arredondar(CENTRO.lat), lng: arredondar(CENTRO.lng), aproximada: true, motivo: motivo}
}

export async function pegarLocalizacao(): Promise<any>{
  try{
    const permissao = await Location.requestForegroundPermissionsAsync()
    if(permissao.status != 'granted') return semGps('negado')
    let pos: any = null
    let motivo = 'erro'
    try{
      pos = await comPrazo(Location.getCurrentPositionAsync({accuracy: Location.Accuracy.Balanced}), 8000)
    }catch(e: any){
      if(e && e.message == 'demorou') motivo = 'tempo'
      pos = await Location.getLastKnownPositionAsync()
    }
    if(!pos || !pos.coords || !Number.isFinite(pos.coords.latitude) || !Number.isFinite(pos.coords.longitude)) return semGps(motivo)
    return {lat: arredondar(pos.coords.latitude), lng: arredondar(pos.coords.longitude), aproximada: false}
  }catch(e){
    return semGps('erro')
  }
}

export async function localSemPedir(): Promise<any>{
  try{
    const permissao = await Location.getForegroundPermissionsAsync()
    if(permissao.status == 'granted'){
      const pos: any = await comPrazo(Location.getCurrentPositionAsync({accuracy: Location.Accuracy.Balanced}), 8000)
      if(pos && pos.coords && Number.isFinite(pos.coords.latitude) && Number.isFinite(pos.coords.longitude)){
        return {lat: arredondar(pos.coords.latitude), lng: arredondar(pos.coords.longitude), aproximada: false}
      }
    }
  }catch(e){
  }
  return lugarDigitado
}

export function nomeDoLocal(l: any){
  if(!l) return 'Centro de Maringá'
  if(l.manual) return l.nome
  if(l.aproximada) return 'Centro de Maringá'
  return 'Você'
}

export const POSICAO_PONTOS: any = {
  'catuai-maringa': {lat: -23.4268, lng: -51.9606},
  'ecoponto-unicesumar': {lat: -23.4431, lng: -51.9196},
}

export function distanciaKm(lat1: number, lng1: number, lat2: number, lng2: number){
  const r = 6371
  const rad = Math.PI / 180
  const dLat = (lat2 - lat1) * rad
  const dLng = (lng2 - lng1) * rad
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(dLng / 2) ** 2
  return Math.round(r * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)) * 10) / 10
}

export async function posicaoDoLugar(id: any, endereco: any): Promise<any>{
  if(id && POSICAO_PONTOS[id]) return POSICAO_PONTOS[id]
  if(!endereco) return null
  try{
    const achados: any[] = await Location.geocodeAsync(endereco)
    const primeiro = (achados || []).find(a => a && Number.isFinite(a.latitude) && Number.isFinite(a.longitude))
    if(primeiro) return {lat: primeiro.latitude, lng: primeiro.longitude}
  }catch(e){
  }
  return null
}

export async function pontosNoMapa(lista: any[], local: any){
  const saida: any[] = []
  for(const p of lista){
    const pos = await posicaoDoLugar(p.id, p.address)
    if(!pos) continue
    saida.push({...p, lat: pos.lat, lng: pos.lng, distanceKm: distanciaKm(local.lat, local.lng, pos.lat, pos.lng)})
  }
  return saida.sort((a, b)=> a.distanceKm - b.distanceKm)
}

export function contextoCache(lat: number, lng: number, raio: number, filtro = ''){
  return Number(lat).toFixed(2) + '|' + Number(lng).toFixed(2) + '|' + raio + '|' + filtro
}

let ultimoSalvo = 0

export async function salvarCache(tipo: string, lista: any[]){
  const agora = Math.max(Date.now(), ultimoSalvo + 1)
  ultimoSalvo = agora
  const validos = lista.filter(p => p && p.id != null)
  await escrever(async (db: any)=>{
    await db.execAsync(CRIAR)
    if(validos.length > 0){
      const valores: any[] = []
      validos.forEach(p => valores.push(tipo + ':' + p.id, tipo, JSON.stringify(p), agora, agora + VALIDADE.meeting_points))
      await db.runAsync('INSERT OR REPLACE INTO mapa_cache (id, tipo, dados, salvo_em, expira_em) VALUES ' + validos.map(()=> '(?, ?, ?, ?, ?)').join(', '), valores)
    }
    await db.runAsync('DELETE FROM mapa_cache WHERE tipo = ? AND salvo_em <> ?', [tipo, agora])
  })
}

export async function lerCache(tipo: string){
  const db = await banco()
  const linhas: any[] = await db.getAllAsync('SELECT * FROM mapa_cache WHERE tipo = ? AND expira_em > ?', [tipo, Date.now()])
  if(linhas.length == 0) return null
  return {lista: linhas.map(l => JSON.parse(l.dados)), salvoEm: linhas[0].salvo_em}
}

export async function limparCacheMapa(){
  await escrever(async (db: any)=>{
    await db.execAsync(CRIAR)
    await db.runAsync('DELETE FROM mapa_cache')
  })
}

export function dataCache(ms: number){
  const d = new Date(ms)
  return String(d.getDate()).padStart(2, '0') + '/' + String(d.getMonth() + 1).padStart(2, '0') + ' às ' + String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0')
}

async function semInternet(){
  try{
    const rede = await NetInfo.fetch()
    return rede.isConnected == false || rede.isInternetReachable == false
  }catch(e){
    return false
  }
}

async function doCache(tipo: string){
  const salvo = await lerCache(tipo).catch(()=> null)
  if(!salvo) return {erro: 'Sem conexão e nada salvo no aparelho. Confira a internet.'}
  return {lista: salvo.lista, offline: true, salvoEm: salvo.salvoEm}
}

const ultimos: any = {}

export async function buscarPontos(caminho: string, tipo: string, contexto = ''): Promise<any>{
  const chave = contexto ? tipo + '|' + contexto : tipo
  const meu = (ultimos[tipo] || 0) + 1
  ultimos[tipo] = meu
  if(await semInternet()) return await doCache(chave)
  let res: any = null
  let dados: any = null
  try{
    res = await chamar(caminho)
    dados = await lerResposta(res)
  }catch(e){
    return await doCache(chave)
  }
  if(!res.ok){
    if(res.status >= 500){
      const salvo = await doCache(chave)
      if(!salvo.erro) return salvo
    }
    return {erro: dados.detail || 'erro ao carregar os pontos', status: res.status}
  }
  if(!Array.isArray(dados.data)){
    const salvo = await doCache(chave)
    if(!salvo.erro) return salvo
    return {erro: 'O servidor mandou uma resposta inesperada. Tente de novo.'}
  }
  if(meu == ultimos[tipo]) await salvarCache(chave, dados.data).catch(()=> null)
  return {lista: dados.data, meta: dados.meta || {}, offline: false}
}

export function km(n: number){
  if(n == null) return ''
  return n.toFixed(1).replace('.', ',') + ' km'
}

export function regiaoMapa(lat: number, lng: number, raio: number){
  const delta = raio / 111 * 2.4
  return {latitude: lat, longitude: lng, latitudeDelta: delta, longitudeDelta: delta}
}

export function linkRota(p: any){
  if(!p) return null
  const lat = Number(p.lat)
  const lng = Number(p.lng)
  if(!Number.isFinite(lat) || !Number.isFinite(lng)) return null
  return 'https://www.google.com/maps/dir/?api=1&destination=' + lat.toFixed(5) + ',' + lng.toFixed(5)
}

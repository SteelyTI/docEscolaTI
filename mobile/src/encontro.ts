import { Platform } from 'react-native'
import { salvar, buscar, apagar, VALIDADE } from './banco'

export const TOLERANCIA_MINUTOS = 60

export const MARGEM_CACHE = 15 * 60000

export const CENTRO_MARINGA = {latitude: -23.4205, longitude: -51.9333, nome: 'Centro de Maringá'}

export const MODOS = [
  {chave: 'DRIVE', texto: 'Carro', icone: 'car-outline'},
  {chave: 'WALK', texto: 'A pé', icone: 'walk-outline'},
  {chave: 'TRANSIT', texto: 'Ônibus', icone: 'bus-outline'},
]

export const NOMES_STATUS: any = {
  AGENDADO: 'Agendado',
  EM_ANDAMENTO: 'Janela aberta',
  CONCLUIDO: 'Concluído',
  CANCELADO: 'Cancelado',
  NAO_COMPARECEU: 'Não compareceu',
}

export function arredondar(n: number){
  return Math.round(n * 1000) / 1000
}

export function statusEncontro(m: any, agora = Date.now()){
  const tolerancia = (m.toleranceMinutes || TOLERANCIA_MINUTOS) * 60000
  const horario = new Date(m.scheduledAt).getTime()
  let chave = m.status
  if(m.status == 'AGENDADO'){
    const alguem = m.checkIns && (m.checkIns.buyer || m.checkIns.seller)
    if(agora > horario + tolerancia && !alguem) chave = 'NAO_COMPARECEU'
    else if(agora >= horario - tolerancia) chave = 'EM_ANDAMENTO'
  }
  const ativo = chave == 'AGENDADO' || chave == 'EM_ANDAMENTO'
  return {
    chave: chave,
    texto: NOMES_STATUS[chave] || chave,
    ativo: ativo,
    podeChegar: chave == 'EM_ANDAMENTO' && agora <= horario + tolerancia,
    abreEm: horario - tolerancia,
  }
}

export function horaCurta(data: any){
  const d = new Date(data)
  return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0')
}

const SEMANA = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb']

export function diaCurto(data: any){
  const d = new Date(data)
  const amanha = new Date()
  amanha.setDate(amanha.getDate() + 1)
  const dm = String(d.getDate()).padStart(2, '0') + '/' + String(d.getMonth() + 1).padStart(2, '0')
  if(d.toDateString() == new Date().toDateString()) return 'Hoje, ' + dm
  if(d.toDateString() == amanha.toDateString()) return 'Amanhã, ' + dm
  return SEMANA[d.getDay()] + ', ' + dm
}

export function linkMaps(lat: any, lng: any){
  const a = Number(lat)
  const b = Number(lng)
  if(lat == null || lng == null || !Number.isFinite(a) || !Number.isFinite(b)) return null
  const destino = a.toFixed(5) + ',' + b.toFixed(5)
  if(Platform.OS == 'ios') return 'https://maps.apple.com/?daddr=' + destino
  return 'https://www.google.com/maps/dir/?api=1&destination=' + destino
}

export function tempoTexto(segundos: number){
  const min = Math.max(1, Math.round(segundos / 60))
  if(min < 60) return min + ' min'
  return Math.floor(min / 60) + ' h ' + (min % 60) + ' min'
}

export function distanciaTexto(metros: number){
  if(metros < 1000) return Math.round(metros) + ' m'
  return (metros / 1000).toFixed(1).replace('.', ',') + ' km'
}

export function validadeEncontro(m: any, agora = Date.now()){
  const horario = new Date(m.scheduledAt).getTime()
  if(!Number.isFinite(horario)) return agora + VALIDADE.appointments
  const tolerancia = (m.toleranceMinutes || TOLERANCIA_MINUTOS) * 60000
  return horario + tolerancia + MARGEM_CACHE
}

export async function salvarEncontro(m: any){
  const agora = Date.now()
  await salvar('appointments', {
    id: m.id,
    order_id: m.orderId,
    meeting_point_id: m.safePoint ? m.safePoint.id : null,
    status: m.status,
    marcado_para: new Date(m.scheduledAt).getTime(),
    expira_em: validadeEncontro(m, agora),
    dados: JSON.stringify(m),
    salvo_em: agora,
  })
}

export async function lerEncontro(id: string){
  const linha: any = await buscar('appointments', id)
  if(!linha || linha.is_deleted || !linha.dados) return null
  if(!linha.expira_em || linha.expira_em < Date.now()){
    await esquecerEncontro(id).catch(()=>{})
    return null
  }
  try{
    return {encontro: JSON.parse(linha.dados), salvoEm: linha.salvo_em}
  }catch(e){
    return null
  }
}

export async function salvarRota(id: string, rota: any, origem: any, modo: string){
  const agora = Date.now()
  await salvar('routes', {
    id: id,
    appointment_id: id,
    polyline: JSON.stringify(rota.polyline || []),
    distancia_metros: rota.distanceMeters,
    duracao_segundos: rota.durationSeconds,
    expira_em: agora + VALIDADE.routes,
    modo: modo,
    origem: JSON.stringify(origem),
    salvo_em: agora,
  })
}

export async function lerRota(id: string){
  const linha: any = await buscar('routes', id)
  if(!linha || linha.is_deleted || !linha.expira_em || linha.expira_em < Date.now()) return null
  try{
    return {
      polyline: JSON.parse(linha.polyline || '[]'),
      distanceMeters: linha.distancia_metros,
      durationSeconds: linha.duracao_segundos,
      modo: linha.modo,
      origem: linha.origem ? JSON.parse(linha.origem) : null,
      salvoEm: linha.salvo_em,
    }
  }catch(e){
    return null
  }
}

export async function esquecerEncontro(id: string){
  await apagar('routes', id)
  await apagar('appointments', id)
}

export async function checkInPendente(id: string){
  const linha: any = await buscar('pending_mutations', 'checkin-' + id)
  if(!linha || linha.is_deleted) return null
  return linha
}

export async function enfileirarCheckIn(id: string, chave: string){
  const antiga: any = await checkInPendente(id)
  if(antiga) return antiga.idempotency_key
  const agora = Date.now()
  await salvar('pending_mutations', {
    id: 'checkin-' + id,
    tipo: 'CHECK_IN',
    caminho: '/meetups/' + id + '/check-in',
    corpo: JSON.stringify({checkedInAt: new Date(agora).toISOString()}),
    idempotency_key: chave,
    jti: null,
    lido_em: agora,
    tentativas: 0,
  })
  return chave
}

export function novaChave(){
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c)=>{
    const r = Math.random() * 16 | 0
    const v = c == 'x' ? r : (r & 0x3 | 0x8)
    return v.toString(16)
  })
}

import { Platform } from 'react-native'
import { router } from 'expo-router'
import * as Notifications from 'expo-notifications'
import Constants from 'expo-constants'
import { URL_API } from './config'
import { lerAccess } from './secureStorage'

export const TAMANHO_ID = 64

const ROTAS = [
  /^\/conversa\/[\w-]{1,64}$/,
  /^\/proposta\/[\w-]{1,64}$/,
  /^\/propostas$/,
  /^\/leilao\/[\w-]{1,64}$/,
  /^\/detalhes\/[\w-]{1,64}$/,
  /^\/anuncios\/[\w-]{1,64}$/,
  /^\/anuncios$/,
  /^\/vendedor\/[\w-]{1,64}$/,
  /^\/notificacoes$/,
  /^\/chat$/,
  /^\/perfil\/seguranca$/,
]

let tokenAtual = ''
let tokenDoAparelho = ''
let abriuUltima = false
let motivoSemPush = ''

export function semPushPorque(){
  return motivoSemPush
}

export function noExpoGo(){
  return Constants.executionEnvironment == 'storeClient'
}

export function idDoProjeto(){
  const extra: any = Constants.expoConfig && Constants.expoConfig.extra
  if(extra && extra.eas && extra.eas.projectId) return extra.eas.projectId
  const eas: any = (Constants as any).easConfig
  return eas && eas.projectId ? eas.projectId : undefined
}

export function idValido(id: any){
  return typeof id == 'string' && id.length <= TAMANHO_ID && /^[\w-]+$/.test(id)
}

export function rotaValida(url: any){
  if(typeof url != 'string' || !url) return null
  let rota = url.trim()
  if(rota.startsWith('steely://')) rota = '/' + rota.slice('steely://'.length)
  rota = rota.split('?')[0].split('#')[0]
  if(rota.includes('..') || rota.startsWith('//')) return null
  for(const r of ROTAS){
    if(r.test(rota)) return rota
  }
  return null
}

export function rotaDoAviso(aviso: any){
  if(!aviso) return null
  const tipo = aviso.referenceType
  const id = aviso.referenceId
  if(tipo == 'PROPOSAL') return '/propostas'
  if(!idValido(id)) return null
  if(tipo == 'ORDER') return '/pedidos/' + id
  if(tipo == 'MEETUP') return '/encontro/' + id
  if(tipo == 'CHAT') return '/conversa/' + id
  if(tipo == 'OFFER') return '/detalhes/' + id
  return null
}

async function pedir(caminho: string, opcoes: any = {}){
  const access = await lerAccess()
  const h: any = {'Content-Type': 'application/json'}
  if(access) h.Authorization = 'Bearer ' + access
  return fetch(URL_API + caminho, {...opcoes, headers: h})
}

export async function pegarToken(){
  motivoSemPush = ''
  if(Platform.OS == 'android' && noExpoGo()){
    motivoSemPush = 'O Expo Go não recebe push no Android. Use o development build (eas build --profile development).'
    return null
  }
  try{
    const atual = await Notifications.getPermissionsAsync()
    let ok = atual.granted
    if(!ok){
      const pedido = await Notifications.requestPermissionsAsync()
      ok = pedido.granted
    }
    if(!ok){
      motivoSemPush = 'Permissão de notificação negada.'
      return null
    }
    if(Platform.OS == 'android'){
      await Notifications.setNotificationChannelAsync('default', {name: 'Avisos do Steely', importance: Notifications.AndroidImportance.HIGH})
    }
    const projectId = idDoProjeto()
    const token = await Notifications.getExpoPushTokenAsync(projectId ? {projectId} : undefined)
    return token && token.data ? token.data : null
  }catch(e: any){
    motivoSemPush = 'Não deu para pegar o token de push: ' + ((e && e.message) || 'erro desconhecido')
    console.warn(motivoSemPush)
    return null
  }
}

export async function registrarAparelho(){
  const token = await pegarToken()
  if(!token) return null
  try{
    const res = await pedir('/notifications/devices', {method: 'POST', body: JSON.stringify({token: token, platform: Platform.OS})})
    if(!res.ok) return null
    tokenAtual = token
    return token
  }catch(e){
    return null
  }
}

export async function esquecerAparelho(){
  if(!tokenAtual) return
  const token = tokenAtual
  tokenAtual = ''
  try{
    const access = await lerAccess()
    const h: any = {}
    if(access) h.Authorization = 'Bearer ' + access
    fetch(URL_API + '/notifications/devices/' + encodeURIComponent(token), {method: 'DELETE', headers: h}).catch(()=>{})
  }catch(e){
  }
}

export function abrirAviso(resposta: any){
  try{
    const dados = resposta && resposta.notification ? resposta.notification.request.content.data || {} : {}
    if(idValido(dados.notificationId)) pedir('/notifications/' + dados.notificationId + '/read', {method: 'POST'}).catch(()=>{})
    const rota = rotaValida(dados.url || dados.route)
    router.push((rota || '/notificacoes') as any)
  }catch(e){
  }
}

export function ligarAvisos(){
  let assinatura: any = null
  let trocaDeToken: any = null
  try{
    Notifications.setNotificationHandler({
      handleNotification: async ()=> ({shouldShowBanner: true, shouldShowList: true, shouldPlaySound: false, shouldSetBadge: false})
    })
    assinatura = Notifications.addNotificationResponseReceivedListener(abrirAviso)
    trocaDeToken = Notifications.addPushTokenListener((novo: any)=>{
      const dado = novo && novo.data ? String(novo.data) : ''
      if(!dado || dado == tokenDoAparelho) return
      tokenDoAparelho = dado
      registrarAparelho()
    })
    if(!abriuUltima){
      abriuUltima = true
      Notifications.getLastNotificationResponseAsync().then(r => { if(r) abrirAviso(r) }).catch(()=>{})
    }
  }catch(e){
  }
  registrarAparelho()
  return ()=>{
    try{
      if(assinatura) assinatura.remove()
      if(trocaDeToken) trocaDeToken.remove()
    }catch(e){
    }
  }
}

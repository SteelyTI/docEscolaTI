import { Platform } from 'react-native'
import { router } from 'expo-router'
import * as Notifications from 'expo-notifications'
import Constants from 'expo-constants'
import { URL_API } from './config'
import { lerAccess } from './secureStorage'

const ROTAS = [
  /^\/conversa\/[\w-]+$/,
  /^\/proposta\/[\w-]+$/,
  /^\/propostas$/,
  /^\/leilao\/[\w-]+$/,
  /^\/detalhes\/[\w-]+$/,
  /^\/anuncios\/[\w-]+$/,
  /^\/anuncios$/,
  /^\/vendedor\/[\w-]+$/,
  /^\/notificacoes$/,
  /^\/chat$/,
  /^\/perfil\/seguranca$/,
]

let tokenAtual = ''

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

async function pedir(caminho: string, opcoes: any = {}){
  const access = await lerAccess()
  const h: any = {'Content-Type': 'application/json'}
  if(access) h.Authorization = 'Bearer ' + access
  return fetch(URL_API + caminho, {...opcoes, headers: h})
}

export async function pegarToken(){
  try{
    const atual = await Notifications.getPermissionsAsync()
    let ok = atual.granted
    if(!ok){
      const pedido = await Notifications.requestPermissionsAsync()
      ok = pedido.granted
    }
    if(!ok) return null
    if(Platform.OS == 'android'){
      await Notifications.setNotificationChannelAsync('default', {name: 'Avisos do Steely', importance: Notifications.AndroidImportance.HIGH})
    }
    const extra: any = Constants.expoConfig && Constants.expoConfig.extra
    const projectId = extra && extra.eas ? extra.eas.projectId : undefined
    const token = await Notifications.getExpoPushTokenAsync(projectId ? {projectId} : undefined)
    return token && token.data ? token.data : null
  }catch(e){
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
    if(dados.notificationId) pedir('/notifications/' + dados.notificationId + '/read', {method: 'POST'}).catch(()=>{})
    const rota = rotaValida(dados.url || dados.route)
    router.push((rota || '/notificacoes') as any)
  }catch(e){
  }
}

export function ligarAvisos(){
  let assinatura: any = null
  try{
    Notifications.setNotificationHandler({
      handleNotification: async ()=> ({shouldShowBanner: true, shouldShowList: true, shouldPlaySound: false, shouldSetBadge: false})
    })
    assinatura = Notifications.addNotificationResponseReceivedListener(abrirAviso)
    Notifications.getLastNotificationResponseAsync().then(r => { if(r) abrirAviso(r) }).catch(()=>{})
  }catch(e){
  }
  registrarAparelho()
  return ()=>{
    try{
      if(assinatura) assinatura.remove()
    }catch(e){
    }
  }
}

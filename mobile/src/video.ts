import * as ImagePicker from 'expo-image-picker'
import { File } from 'expo-file-system'
import { chamar, lerResposta } from './api'

export const MAX_SEGUNDOS = 30
export const MAX_BYTES = 50 * 1024 * 1024
export const FORMATOS = ['video/mp4', 'video/webm', 'video/quicktime']

export type Video = {
  uri: string
  bytes: number
  duracaoMs: number
  tipo?: string
}

export const TENTATIVAS_ENVIO = 2

export function duracaoTexto(ms: number){
  const total = Math.round((ms || 0) / 1000)
  return Math.floor(total / 60) + ':' + String(total % 60).padStart(2, '0')
}

export function tamanhoTexto(bytes: number){
  if(!bytes) return ''
  return Math.max(1, Math.round(bytes / (1024 * 1024))) + ' MB'
}

export function validarVideo(asset: any){
  if(!asset) return 'Não deu para ler o vídeo. Tente outro.'
  const tipo = (asset.mimeType || '').toLowerCase()
  if(asset.type != 'video' && !tipo.startsWith('video/')) return 'Escolha um vídeo, não uma foto.'
  if(tipo && !FORMATOS.includes(tipo)) return 'Use um vídeo MP4, WebM ou MOV.'
  if(!asset.fileSize || !(asset.fileSize > 0)) return 'Não deu para conferir o tamanho do vídeo. Tente outro vídeo.'
  if(asset.fileSize > MAX_BYTES) return 'O vídeo passa de 50 MB. Escolha um menor.'
  if(asset.duration && asset.duration > MAX_SEGUNDOS * 1000 + 500) return 'O vídeo passa de 30 segundos. Grave um trecho menor.'
  return ''
}

function tamanhoDoArquivo(uri: string){
  try{
    return new File(uri).size || 0
  }catch(e: any){
    console.warn('não deu para ler o tamanho do vídeo: ' + e.message)
    return 0
  }
}

function texto(e: any){
  return (e && e.message) || 'erro desconhecido'
}

export async function escolherVideo(): Promise<any>{
  let permissao: any = null
  try{
    permissao = await ImagePicker.requestMediaLibraryPermissionsAsync()
  }catch(e){
    return {erro: 'Não deu para pedir acesso à galeria (' + texto(e) + ').', tipo: 'FALHA'}
  }
  if(!permissao || !permissao.granted) return {erro: 'Libere o acesso à galeria para anexar o vídeo.', tipo: 'PERMISSAO', podePedirDeNovo: !!(permissao && permissao.canAskAgain)}
  let res: any = null
  try{
    res = await ImagePicker.launchImageLibraryAsync({mediaTypes: ['videos'], videoMaxDuration: MAX_SEGUNDOS, allowsMultipleSelection: false})
  }catch(e){
    return {erro: 'Não deu para abrir a galeria (' + texto(e) + ').', tipo: 'FALHA'}
  }
  if(!res || res.canceled || !res.assets || res.assets.length == 0) return {cancelado: true}
  const asset: any = res.assets[0]
  const bytes = asset.fileSize || tamanhoDoArquivo(asset.uri)
  const problema = validarVideo({...asset, fileSize: bytes})
  if(problema) return {erro: problema, tipo: 'VALIDACAO'}
  const video: Video = {uri: asset.uri, bytes: bytes, duracaoMs: asset.duration || 0, tipo: asset.mimeType || 'video/mp4'}
  return {video: video}
}

function nomeDoVideo(video: Video){
  const tipo = (video.tipo || 'video/mp4').toLowerCase()
  const extensao = tipo.includes('quicktime') ? 'mov' : tipo.includes('webm') ? 'webm' : 'mp4'
  return 'evidencia-' + Date.now().toString(36) + '.' + extensao
}

const jaEnviados = new Map<string, any>()

export function esquecerEnvios(){
  jaEnviados.clear()
}

export async function enviarVideo(video: Video){
  if(!video || !video.uri) throw new Error('Escolha o vídeo antes de enviar.')
  if(jaEnviados.has(video.uri)) return jaEnviados.get(video.uri)
  if(video.bytes > MAX_BYTES) throw new Error('O vídeo passa de 50 MB. Escolha um menor.')
  let res: any = null
  for(let tentativa = 1; tentativa <= TENTATIVAS_ENVIO; tentativa++){
    const form = new FormData()
    form.append('purpose', 'DISPUTE_EVIDENCE')
    form.append('file', {uri: video.uri, name: nomeDoVideo(video), type: video.tipo || 'video/mp4'} as any)
    try{
      res = await chamar('/media', {method: 'POST', body: form}, false)
      break
    }catch(e){
      if(!(e instanceof TypeError)) throw e
      if(tentativa == TENTATIVAS_ENVIO) throw new Error('Sem internet para enviar o vídeo. Confira a conexão e tente de novo.')
    }
  }
  const dados = await lerResposta(res)
  if(res.status == 413) throw new Error('O vídeo passa de 50 MB. Escolha um menor.')
  if(res.status == 404 || res.status == 415 || res.status == 422) throw new Error('O servidor ainda não recebe vídeo como evidência. Tente de novo mais tarde.')
  if(!res.ok) throw new Error(dados.detail || 'Não deu para enviar o vídeo.')
  if(!dados.mediaId || !dados.url) throw new Error('O servidor não devolveu o endereço do vídeo. Tente de novo.')
  const enviado = {mediaId: dados.mediaId, url: dados.url}
  jaEnviados.set(video.uri, enviado)
  return enviado
}

export function corpoDoVideo(video: Video, enviado: any){
  return {kind: 'VIDEO', mediaId: enviado.mediaId, url: enviado.url, sizeBytes: video.bytes, durationMs: video.duracaoMs}
}

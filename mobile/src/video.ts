import * as ImagePicker from 'expo-image-picker'
import { File } from 'expo-file-system'

export const MAX_SEGUNDOS = 30
export const MAX_BYTES = 50 * 1024 * 1024

export type Video = {
  uri: string
  bytes: number
  duracaoMs: number
}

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
  const video: Video = {uri: asset.uri, bytes: bytes, duracaoMs: asset.duration || 0}
  return {video: video}
}

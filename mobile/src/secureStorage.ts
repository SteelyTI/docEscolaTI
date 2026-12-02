import * as SecureStore from 'expo-secure-store'

export const CHAVE_ACCESS = 'STEELY_JWT_ACCESS'
export const CHAVE_REFRESH = 'STEELY_JWT_REFRESH'
export const CHAVE_ED25519 = 'STEELY_ED25519_PUB'
export const CHAVE_USUARIO = 'STEELY_USUARIO'

const opcoes = {keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY}

export async function salvarTokens(access: string, refresh?: string | null){
  try{
    await SecureStore.setItemAsync(CHAVE_ACCESS, access, opcoes)
    if(refresh) await SecureStore.setItemAsync(CHAVE_REFRESH, refresh, opcoes)
  }catch(e){
    throw new Error('erro ao salvar o login no aparelho')
  }
}

export async function lerAccess(){
  try{
    return await SecureStore.getItemAsync(CHAVE_ACCESS, opcoes)
  }catch(e){
    return null
  }
}

export async function lerRefresh(){
  try{
    return await SecureStore.getItemAsync(CHAVE_REFRESH, opcoes)
  }catch(e){
    return null
  }
}

export async function salvarUsuario(usuario: any){
  if(!usuario || !usuario.id) return
  const minimo = {id: usuario.id, displayName: usuario.displayName || '', avatarUrl: usuario.avatarUrl || null, role: usuario.role || null}
  await SecureStore.setItemAsync(CHAVE_USUARIO, JSON.stringify(minimo), opcoes)
}

export async function lerUsuario(){
  try{
    const texto = await SecureStore.getItemAsync(CHAVE_USUARIO, opcoes)
    if(!texto) return null
    const usuario = JSON.parse(texto)
    return usuario && usuario.id ? usuario : null
  }catch(e){
    return null
  }
}

function lerMapa(texto: any){
  if(!texto) return {}
  if(texto.length == 44 && texto.charAt(0) != '{') return {k1: texto}
  try{
    const mapa = JSON.parse(texto)
    return mapa && typeof mapa == 'object' ? mapa : {}
  }catch(e: any){
    console.warn('chave do QR guardada com formato errado, ignorando: ' + e.message)
    return {}
  }
}

export async function lerChavesPublicas(){
  try{
    return lerMapa(await SecureStore.getItemAsync(CHAVE_ED25519, opcoes))
  }catch(e){
    return {}
  }
}

export async function salvarChavePublica(chave: string, kid: string){
  if(!chave || chave.length != 44) throw new Error('chave publica invalida')
  if(!kid || !/^[A-Za-z0-9_-]{1,64}$/.test(kid)) throw new Error('kid da chave publica invalido')
  const mapa: any = lerMapa(await SecureStore.getItemAsync(CHAVE_ED25519, opcoes))
  if(mapa[kid] && mapa[kid] != chave){
    const e: any = new Error('A chave do QR ' + kid + ' já está guardada e não pode ser trocada.')
    e.code = 'QR_KEY_CONFLICT'
    throw e
  }
  if(mapa[kid] == chave && Object.keys(mapa).length == 1) return
  await SecureStore.setItemAsync(CHAVE_ED25519, JSON.stringify({[kid]: chave}), opcoes)
}

export async function lerChavePublica(kid: string = 'k1'){
  const mapa: any = await lerChavesPublicas()
  return mapa[kid] || null
}

export async function apagarChaves(){
  for(const chave of [CHAVE_ACCESS, CHAVE_REFRESH, CHAVE_ED25519, CHAVE_USUARIO]){
    try{
      await SecureStore.deleteItemAsync(chave, opcoes)
    }catch(e){
      await SecureStore.deleteItemAsync(chave, opcoes).catch(()=>{})
    }
  }
}

import nacl from 'tweetnacl'
import { lerChavesPublicas, salvarChavePublica, lerAccess } from './secureStorage'
import { URL_API } from './config'
import { foiLido, lerInfo, salvarInfo } from './banco'

export const FOLGA = 120
export const META_MS = 150
export const TIPO_QR = 'steely-delivery+jwt'
export const KID_VALIDO = /^[A-Za-z0-9_-]{1,64}$/
export const VALIDADE_MAXIMA = 24 * 60 * 60
export const INTERVALO_BUSCA = 60 * 1000
export const TEMPO_BUSCA = 5000
export const KID_MOCK_FIXO = '5f1d3c9a7b2e4d60'
export const CHAVE_MOCK_FIXA = 'JMOklPoimWJmRLllqRMtp5z+ZxUf3ELeYAzwkJfbgkc='

export const MENSAGENS: any = {
  QR_FORMATO: 'Esse código não é um QR de entrega do Steely.',
  QR_SIGNATURE_INVALID: 'Assinatura inválida. Esse QR não foi gerado pelo Steely ou foi alterado.',
  QR_EXPIRED: 'QR Code expirado. Peça para o comprador abrir o QR de novo.',
  QR_EXPIRED_SERVIDOR: 'O QR venceu antes de a confirmação chegar ao servidor. Peça ao comprador para gerar um novo QR ou use o token presencial com internet.',
  QR_NOT_YET_VALID: 'Esse QR ainda não vale. Ele só abre na janela do encontro; confira o horário combinado e a hora do celular.',
  QR_REVOKED: 'Esse QR foi trocado por um mais novo. Peça para o comprador abrir o QR de novo.',
  QR_CODE_INVALID: 'Token presencial errado. Confira os 6 números com o comprador. Depois de 5 erros o token deixa de valer.',
  MEETUP_NOT_CONFIRMED: 'O QR de entrega só aparece depois que o encontro for confirmado.',
  MEETUP_WINDOW_CLOSED: 'A janela do encontro terminou. Reagende o encontro para gerar um QR novo.',
  FORBIDDEN: 'Você não tem permissão para fazer isso neste pedido.',
  CONFLICT: 'A entrega deste pedido já foi confirmada.',
  QR_VALIDADE_LONGA: 'Esse QR tem validade maior que a permitida. Peça para o comprador abrir o QR de novo.',
  QR_ORDER_MISMATCH: 'Esse QR é de outro pedido. Confira se é o comprador certo.',
  QR_ALREADY_USED: 'Esse QR já foi usado. Cada QR confirma a entrega uma vez só.',
  NOT_ORDER_SELLER: 'Você não é o vendedor deste pedido. Só o vendedor lê o QR do comprador.',
  QR_KEY_UNKNOWN: 'Não deu para conferir a chave do QR. Conecte-se à internet e tente de novo.',
  QUEUE_EXPIRED: 'A confirmação ficou mais de 72 h sem internet e foi descartada. Confirme a entrega de novo.',
  IDEMPOTENCY_KEY_REUSED: 'A confirmação foi recusada pelo servidor. Leia o QR de novo.',
  PIN_INVALID: 'Token presencial errado. Confira os 6 números com o comprador.',
  PIN_OFFLINE: 'O token digitado só funciona com internet. Sem sinal, leia o QR Code.',
  CHECKLIST: 'Marque os dois itens da vistoria antes de confirmar.',
  ORDER_INVALID_STATUS: 'Esse pedido não está esperando entrega.',
}

export function erroQr(code: string, detalhe?: string){
  const e: any = new Error(MENSAGENS[code] || detalhe || 'Não deu para validar o QR Code.')
  e.code = code
  return e
}

export function paraBase64(bytes: Uint8Array){
  let s = ''
  for(let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i])
  return btoa(s)
}

export function deBase64(texto: string){
  const s = atob(texto)
  const bytes = new Uint8Array(s.length)
  for(let i = 0; i < s.length; i++) bytes[i] = s.charCodeAt(i)
  return bytes
}

export function paraBase64Url(bytes: Uint8Array){
  return paraBase64(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

export function deBase64Url(texto: string){
  if(!/^[A-Za-z0-9_-]+$/.test(texto)) throw erroQr('QR_FORMATO')
  let s = texto.replace(/-/g, '+').replace(/_/g, '/')
  while(s.length % 4) s += '='
  return deBase64(s)
}

export function textoParaBytes(texto: string){
  const s = unescape(encodeURIComponent(texto))
  const bytes = new Uint8Array(s.length)
  for(let i = 0; i < s.length; i++) bytes[i] = s.charCodeAt(i)
  return bytes
}

export function bytesParaTexto(bytes: Uint8Array){
  let s = ''
  for(let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i])
  return decodeURIComponent(escape(s))
}

export function ehErroDeRede(e: any){
  if(!e) return false
  if(e instanceof TypeError) return true
  if(e.name == 'AbortError') return true
  return /Network request failed|Failed to fetch|network/i.test(String(e.message || ''))
}

let chaves: any = {}
let ultimaBusca = 0

export function esquecerChave(){
  chaves = {}
  ultimaBusca = 0
}

export function chaveDoMock(kid: string, chave?: string){
  if(__DEV__) return false
  return kid == KID_MOCK_FIXO || chave == CHAVE_MOCK_FIXA
}

async function carregarGuardadas(){
  const mapa: any = await lerChavesPublicas()
  const novas: any = {}
  for(const kid of Object.keys(mapa)){
    if(chaveDoMock(kid, mapa[kid])) continue
    novas[kid] = chaves[kid] || deBase64(mapa[kid])
  }
  chaves = novas
}

async function buscarChaveNova(){
  const access = await lerAccess()
  const controle = new AbortController()
  const relogio = setTimeout(()=> controle.abort(), TEMPO_BUSCA)
  let res: any = null
  try{
    res = await fetch(URL_API + '/qr/public-key', {headers: access ? {Authorization: 'Bearer ' + access} : {}, signal: controle.signal})
  }catch(e: any){
    if(ehErroDeRede(e) || (e && e.name == 'AbortError')) return false
    throw e
  }finally{
    clearTimeout(relogio)
  }
  const dados = await res.json().catch(()=> ({}))
  if(!res.ok || !dados.publicKey) return true
  const kid = dados.keyId
  if(!kid || !KID_VALIDO.test(kid) || chaveDoMock(kid, dados.publicKey)) return true
  try{
    await salvarChavePublica(dados.publicKey, kid)
  }catch(e: any){
    if(e && e.code == 'QR_KEY_CONFLICT') return true
    throw e
  }
  chaves = {[kid]: deBase64(dados.publicKey)}
  return true
}

export async function pegarChave(kid: string){
  if(chaveDoMock(kid)) throw erroQr('QR_KEY_UNKNOWN')
  if(chaves[kid]) return chaves[kid]
  await carregarGuardadas()
  if(chaves[kid]) return chaves[kid]
  if(!KID_VALIDO.test(kid)) throw erroQr('QR_KEY_UNKNOWN')
  if(ultimaBusca && Date.now() - ultimaBusca < INTERVALO_BUSCA) throw erroQr('QR_KEY_UNKNOWN')
  ultimaBusca = Date.now()
  const chegou = await buscarChaveNova()
  if(!chegou) ultimaBusca = 0
  if(chaves[kid]) return chaves[kid]
  throw erroQr('QR_KEY_UNKNOWN')
}

export function lerPartes(token: string){
  const partes = String(token || '').trim().split('.')
  if(partes.length != 3) throw erroQr('QR_FORMATO')
  let cabeca: any = null
  let dados: any = null
  let assinatura: any = null
  try{
    cabeca = JSON.parse(bytesParaTexto(deBase64Url(partes[0])))
    dados = JSON.parse(bytesParaTexto(deBase64Url(partes[1])))
    assinatura = deBase64Url(partes[2])
  }catch(e){
    throw erroQr('QR_FORMATO')
  }
  if(!cabeca || cabeca.alg != 'EdDSA' || cabeca.typ != TIPO_QR || typeof cabeca.kid != 'string' || !KID_VALIDO.test(cabeca.kid)) throw erroQr('QR_FORMATO')
  if(!dados || dados.v != 1 || !dados.jti || !dados.orderId) throw erroQr('QR_FORMATO')
  return {partes, cabeca, dados, assinatura}
}

export async function atualizarChave(){
  try{
    await buscarChaveNova()
  }catch(e){
    console.warn('chave do QR', e)
  }
}

export async function verificarQr(token: string, pedidoId: string, usuarioId: string){
  const inicio = performance.now()
  const {partes, cabeca, dados, assinatura} = lerPartes(token)
  if(assinatura.length != 64) throw erroQr('QR_SIGNATURE_INVALID')
  const chave = await pegarChave(cabeca.kid)
  const certo = nacl.sign.detached.verify(textoParaBytes(partes[0] + '.' + partes[1]), assinatura, chave)
  if(!certo) throw erroQr('QR_SIGNATURE_INVALID')
  const agora = Math.floor(Date.now() / 1000)
  if(typeof dados.exp != 'number' || dados.exp + FOLGA < agora) throw erroQr('QR_EXPIRED')
  if(typeof dados.nbf != 'number' || dados.nbf - FOLGA > agora) throw erroQr('QR_NOT_YET_VALID')
  if(dados.exp - dados.nbf > VALIDADE_MAXIMA) throw erroQr('QR_VALIDADE_LONGA')
  if(dados.orderId != pedidoId) throw erroQr('QR_ORDER_MISMATCH')
  if(!usuarioId || dados.sellerId != usuarioId) throw erroQr('NOT_ORDER_SELLER')
  if(await foiLido(dados.jti)) throw erroQr('QR_ALREADY_USED')
  return {dados: dados, ms: performance.now() - inicio}
}

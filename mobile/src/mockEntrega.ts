import nacl from 'tweetnacl'
import * as Crypto from 'expo-crypto'
import { erro } from './mock'
import { pegarPedido } from './mockPedidos'
import { paraBase64, paraBase64Url, textoParaBytes, lerPartes } from './qr'

const SEMENTE_MOCK_INSEGURA = Uint8Array.from({length: 32}, (_, i)=> (i * 37 + 11) % 256)
const PAR = nacl.sign.keyPair.fromSeed(SEMENTE_MOCK_INSEGURA)
const KID = 'k1'
const VALIDADE_QR = 10 * 60
const FOLGA = 120
const DIA = 86400000

let usados: any = {}
let chaves: any = {}
let pins: any = {}

export function resetarEntrega(){
  usados = {}
  chaves = {}
  pins = {o1: '849210', o5: '849210'}
}

export function chavePublica(){
  return paraBase64(PAR.publicKey)
}

export function assinarToken(cabeca: any, dados: any, segredo: Uint8Array = PAR.secretKey){
  const entrada = paraBase64Url(textoParaBytes(JSON.stringify(cabeca))) + '.' + paraBase64Url(textoParaBytes(JSON.stringify(dados)))
  const assinatura = nacl.sign.detached(textoParaBytes(entrada), segredo)
  return entrada + '.' + paraBase64Url(assinatura)
}

export function emitirToken(pedidoId: string, extra: any = {}){
  const p = pegarPedido(pedidoId)
  const iat = Math.floor(Date.now() / 1000)
  const dados = {v: 1, jti: Crypto.randomUUID(), oid: pedidoId, mid: p ? p.meetupId : null, sub: p ? p.buyerId : null, sid: p ? p.sellerId : null, iat: iat, exp: iat + VALIDADE_QR, ...extra}
  return {token: assinarToken({alg: 'EdDSA', typ: 'STY-QR', kid: KID}, dados), dados: dados}
}

function json(status: number, corpo: any, extra: any = {}){
  return new Response(JSON.stringify(corpo), {status: status, headers: {'Content-Type': status >= 400 ? 'application/problem+json' : 'application/json', ...extra}})
}

function conferirToken(token: string){
  try{
    const {partes, cabeca, dados, assinatura} = lerPartes(token)
    if(cabeca.kid != KID || assinatura.length != 64) return null
    if(!nacl.sign.detached.verify(textoParaBytes(partes[0] + '.' + partes[1]), assinatura, PAR.publicKey)) return null
    return dados
  }catch(e){
    return null
  }
}

export function conferirHorario(dados: any, agoraServidor: number){
  if(typeof dados.exp != 'number' || dados.exp + FOLGA < agoraServidor) return 'QR_EXPIRED'
  return ''
}

function confirmar(pedido: any){
  const agora = Date.now()
  pedido.status = 'IN_CUSTODY'
  pedido.deliveredAt = new Date(agora).toISOString()
  pedido.custodyReleasesAt = new Date(agora + 7 * DIA).toISOString()
  return {orderId: pedido.id, status: pedido.status, deliveredAt: pedido.deliveredAt, custodyReleasesAt: pedido.custodyReleasesAt}
}

function processar(id: string, body: any){
  const pedido = pegarPedido(id)
  if(!pedido) return {status: 404, corpo: {status: 404, code: 'NOT_FOUND', title: 'Pedido não encontrado', detail: 'Pedido não encontrado.'}}
  if(pedido.sellerId != 'u1') return {status: 403, corpo: {status: 403, code: 'NOT_ORDER_SELLER', title: 'Sem permissão', detail: 'Só o vendedor confirma a entrega.'}}

  if(body && body.pin){
    if(pedido.status != 'AWAITING_MEETUP') return {status: 409, corpo: {status: 409, code: 'ORDER_INVALID_STATUS', title: 'Pedido fora da etapa', detail: 'Esse pedido não está esperando entrega.'}}
    if(String(body.pin) != pins[id]) return {status: 422, corpo: {status: 422, code: 'PIN_INVALID', title: 'Token errado', detail: 'Token presencial errado.'}}
    return {status: 200, corpo: confirmar(pedido)}
  }

  const dados = conferirToken(body ? body.token : '')
  if(!dados || (body.jti && body.jti != dados.jti)) return {status: 422, corpo: {status: 422, code: 'QR_SIGNATURE_INVALID', title: 'Assinatura inválida', detail: 'A assinatura do QR não confere.'}}
  if(conferirHorario(dados, Math.floor(Date.now() / 1000)) == 'QR_EXPIRED') return {status: 422, corpo: {status: 422, code: 'QR_EXPIRED', title: 'QR expirado', detail: 'O QR venceu antes de a confirmação chegar ao servidor.'}}
  if(dados.oid != id) return {status: 422, corpo: {status: 422, code: 'QR_ORDER_MISMATCH', title: 'QR de outro pedido', detail: 'Esse QR é de outro pedido.'}}
  if(dados.sid != 'u1') return {status: 403, corpo: {status: 403, code: 'NOT_ORDER_SELLER', title: 'Sem permissão', detail: 'Esse QR não é para você.'}}
  if(usados[dados.jti]) return {status: 409, corpo: {status: 409, code: 'QR_ALREADY_USED', title: 'QR já usado', detail: 'Esse QR já confirmou uma entrega.'}}
  if(pedido.status != 'AWAITING_MEETUP') return {status: 409, corpo: {status: 409, code: 'ORDER_INVALID_STATUS', title: 'Pedido fora da etapa', detail: 'Esse pedido não está esperando entrega.'}}
  usados[dados.jti] = true
  pedido.scannedAt = body.scannedAt || null
  return {status: 200, corpo: confirmar(pedido)}
}

export async function rotasEntrega(caminho: string, metodo: string, body: any, cabecalho: any = {}): Promise<any>{
  const ehRota = caminho == '/auth/qr-public-key' || /^\/orders\/[A-Za-z0-9-]+\/(qr-token|delivery-confirmation)$/.test(caminho)
  if(!ehRota) return null
  if(!String(cabecalho.Authorization || '').startsWith('Bearer access-mock')) return erro(401, 'TOKEN_EXPIRED', 'Sessão expirada.')

  if(metodo == 'GET' && caminho == '/auth/qr-public-key') return json(200, {kid: KID, publicKey: chavePublica()})

  const qr = caminho.match(/^\/orders\/([A-Za-z0-9-]+)\/qr-token$/)
  if(metodo == 'GET' && qr){
    const pedido = pegarPedido(qr[1])
    if(!pedido) return erro(404, 'NOT_FOUND', 'Pedido não encontrado')
    if(pedido.buyerId != 'u1') return erro(403, 'NOT_ORDER_BUYER', 'Sem permissão', 'Só o comprador gera o QR de entrega.')
    if(pedido.status != 'AWAITING_MEETUP') return erro(409, 'ORDER_INVALID_STATUS', 'Pedido fora da etapa', 'Esse pedido não está esperando entrega.')
    const {token, dados} = emitirToken(pedido.id)
    return json(200, {token: token, jti: dados.jti, expiresAt: new Date(dados.exp * 1000).toISOString(), pin: pins[pedido.id] || null})
  }

  const entrega = caminho.match(/^\/orders\/([A-Za-z0-9-]+)\/delivery-confirmation$/)
  if(metodo == 'POST' && entrega){
    const chave = cabecalho['Idempotency-Key']
    if(!chave) return erro(400, 'IDEMPOTENCY_KEY_REQUIRED', 'Falta o Idempotency-Key')
    const corpo = JSON.stringify(body || {})
    const guardada = chaves[chave]
    if(guardada){
      if(guardada.corpo != corpo || guardada.rota != caminho) return erro(422, 'IDEMPOTENCY_KEY_REUSED', 'Chave reaproveitada', 'Essa chave já foi usada com outro pedido.')
      return json(guardada.status, guardada.resposta, {'Idempotent-Replayed': 'true'})
    }
    const r = processar(entrega[1], body)
    chaves[chave] = {rota: caminho, corpo: corpo, status: r.status, resposta: r.corpo}
    return json(r.status, r.corpo)
  }

  return null
}

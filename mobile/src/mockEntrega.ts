import nacl from 'tweetnacl'
import * as Crypto from 'expo-crypto'
import { erro } from './mock'
import { pegarPedido } from './mockPedidos'
import { paraBase64, paraBase64Url, textoParaBytes, lerPartes, TIPO_QR } from './qr'

const SEMENTE_MOCK_INSEGURA = Uint8Array.from({length: 32}, (_, i)=> (i * 37 + 11) % 256)
const PAR = nacl.sign.keyPair.fromSeed(SEMENTE_MOCK_INSEGURA)
export const KID_MOCK = '5f1d3c9a7b2e4d60'
const TOLERANCIA = 60 * 60
const SINCRONIZAR_ATE = 72 * 3600
const MAX_TENTATIVAS = 5
const DIA = 86400000

let chaves: any = {}
let codigos: any = {}
let manuais: any = {}

export function resetarEntrega(){
  chaves = {}
  codigos = {}
  manuais = {o1: '849210', o5: '849210'}
}

export function chavePublica(){
  return paraBase64(PAR.publicKey)
}

export function assinarToken(cabeca: any, dados: any, segredo: Uint8Array = PAR.secretKey){
  const entrada = paraBase64Url(textoParaBytes(JSON.stringify(cabeca))) + '.' + paraBase64Url(textoParaBytes(JSON.stringify(dados)))
  const assinatura = nacl.sign.detached(textoParaBytes(entrada), segredo)
  return entrada + '.' + paraBase64Url(assinatura)
}

function novoManual(pedidoId: string){
  if(manuais[pedidoId]) return manuais[pedidoId]
  return String(Math.floor(Math.random() * 1000000)).padStart(6, '0')
}

export function emitirToken(pedidoId: string, extra: any = {}){
  const p = pegarPedido(pedidoId)
  const agora = Math.floor(Date.now() / 1000)
  const dados = {v: 1, jti: Crypto.randomUUID(), orderId: pedidoId, meetupId: p ? p.meetupId || null : null, buyerId: p ? p.buyerId : null, sellerId: p ? p.sellerId : null, amountCents: p ? p.amountCents : 0, iat: agora, nbf: agora - TOLERANCIA, exp: agora + TOLERANCIA, ...extra}
  const token = assinarToken({alg: 'EdDSA', kid: KID_MOCK, typ: TIPO_QR}, dados)
  codigos[dados.jti] = {jti: dados.jti, orderId: pedidoId, payload: token, manualCode: novoManual(pedidoId), validFrom: dados.nbf, validUntil: dados.exp, revogado: false, falhas: 0}
  return {token: token, dados: dados}
}

function json(status: number, corpo: any, extra: any = {}){
  return new Response(JSON.stringify(corpo), {status: status, headers: {'Content-Type': status >= 400 ? 'application/problem+json' : 'application/json', ...extra}})
}

function problema(status: number, code: string, detail: string){
  return {status: status, corpo: {status: status, code: code, title: detail, detail: detail}}
}

function conferirToken(token: string){
  try{
    const {partes, cabeca, dados, assinatura} = lerPartes(token)
    if(cabeca.kid != KID_MOCK || assinatura.length != 64) return null
    if(!nacl.sign.detached.verify(textoParaBytes(partes[0] + '.' + partes[1]), assinatura, PAR.publicKey)) return null
    return dados
  }catch(e){
    return null
  }
}

function codigosDoPedido(pedidoId: string){
  return Object.keys(codigos).map(j => codigos[j]).filter((c: any)=> c.orderId == pedidoId)
}

function confirmar(pedido: any, codigo: any, scannedAt: any){
  const agora = Date.now()
  codigo.usadoEm = agora
  pedido.status = 'IN_CUSTODY'
  pedido.deliveredAt = new Date(agora).toISOString()
  pedido.custodyReleasesAt = new Date(agora + 7 * DIA).toISOString()
  pedido.scannedAt = scannedAt || null
  return {orderId: pedido.id, status: pedido.status, deliveredAt: pedido.deliveredAt, custodyReleasesAt: pedido.custodyReleasesAt, cashbackCoins: 0}
}

function pegarCodigo(pedido: any, body: any){
  if(body.qrPayload){
    const dados = conferirToken(body.qrPayload)
    if(!dados) return problema(422, 'QR_SIGNATURE_INVALID', 'Assinatura do QR Code inválida.')
    if(dados.orderId != pedido.id) return problema(422, 'QR_ORDER_MISMATCH', 'O QR Code é de outro pedido.')
    const codigo = codigos[dados.jti]
    if(!codigo) return problema(409, 'QR_REVOKED', 'QR Code desconhecido. Gere um novo.')
    return {codigo: codigo}
  }
  const validos = codigosDoPedido(pedido.id).filter((c: any)=> !c.revogado)
  if(!validos.length) return problema(422, 'QR_CODE_INVALID', 'Não há código válido. Peça um novo ao comprador.')
  const codigo = validos[validos.length - 1]
  if(codigo.manualCode == body.manualCode) return {codigo: codigo}
  codigo.falhas++
  if(codigo.falhas >= MAX_TENTATIVAS) codigo.revogado = true
  return problema(422, 'QR_CODE_INVALID', 'Código incorreto.')
}

function processar(id: string, body: any){
  const pedido = pegarPedido(id)
  if(!pedido) return problema(404, 'NOT_FOUND', 'Pedido não encontrado.')
  const campos = Object.keys(body)
  if(campos.some(c => c != 'qrPayload' && c != 'manualCode' && c != 'scannedAt')) return problema(422, 'VALIDATION_ERROR', 'Campo desconhecido no corpo.')
  if(!body.qrPayload == !body.manualCode) return problema(422, 'VALIDATION_ERROR', 'Envie qrPayload ou manualCode (um dos dois).')
  if(body.manualCode && !/^[0-9]{6}$/.test(String(body.manualCode))) return problema(422, 'VALIDATION_ERROR', 'O código tem 6 números.')
  if(pedido.sellerId != 'u1') return problema(403, 'FORBIDDEN', 'A leitura do QR Code é feita pelo vendedor.')
  if(pedido.status != 'AWAITING_MEETUP') return problema(409, 'QR_ALREADY_USED', 'A entrega deste pedido já foi confirmada.')
  const achado: any = pegarCodigo(pedido, body)
  if(!achado.codigo) return achado
  const codigo = achado.codigo
  if(codigo.revogado) return problema(409, 'QR_REVOKED', 'QR Code revogado. Peça um novo ao comprador.')
  const agora = Math.floor(Date.now() / 1000)
  if(agora < codigo.validFrom) return problema(422, 'QR_NOT_YET_VALID', 'O QR Code ainda não está na janela.')
  if(agora > codigo.validUntil){
    const lido = body.scannedAt ? Math.floor(new Date(body.scannedAt).getTime() / 1000) : NaN
    const offlineOk = lido >= codigo.validFrom && lido <= codigo.validUntil && agora <= codigo.validUntil + SINCRONIZAR_ATE
    if(!offlineOk) return problema(422, 'QR_EXPIRED', 'O QR Code expirou.')
  }
  return {status: 200, corpo: confirmar(pedido, codigo, body.scannedAt)}
}

function gerar(pedido: any){
  const agora = Math.floor(Date.now() / 1000)
  const ativo = codigosDoPedido(pedido.id).filter((c: any)=> !c.revogado && !c.usadoEm && c.validUntil >= agora).pop()
  if(ativo && agora >= ativo.validFrom) return ativo
  codigosDoPedido(pedido.id).forEach((c: any)=> { c.revogado = true })
  const {dados} = emitirToken(pedido.id)
  return codigos[dados.jti]
}

export async function rotasEntrega(caminho: string, metodo: string, body: any, cabecalho: any = {}): Promise<any>{
  const ehRota = caminho == '/qr/public-key' || /^\/orders\/[A-Za-z0-9-]+\/(qr-code|delivery-confirmation)$/.test(caminho)
  if(!ehRota) return null

  if(metodo == 'GET' && caminho == '/qr/public-key') return json(200, {keyId: KID_MOCK, algorithm: 'Ed25519', publicKey: chavePublica()})

  if(!String(cabecalho.Authorization || '').startsWith('Bearer access-mock')) return erro(401, 'TOKEN_EXPIRED', 'Sessão expirada.')

  const qr = caminho.match(/^\/orders\/([A-Za-z0-9-]+)\/qr-code$/)
  if(metodo == 'POST' && qr){
    const pedido = pegarPedido(qr[1])
    if(!pedido) return erro(404, 'NOT_FOUND', 'Pedido não encontrado')
    if(pedido.buyerId != 'u1') return erro(403, 'FORBIDDEN', 'Sem permissão', 'Só o comprador gera o QR Code da entrega.')
    if(pedido.status != 'AWAITING_MEETUP') return erro(409, 'CONFLICT', 'Pedido fora da etapa', 'A entrega deste pedido já foi confirmada.')
    const c = gerar(pedido)
    return json(201, {payload: c.payload, manualCode: c.manualCode, keyId: KID_MOCK, jti: c.jti, validFrom: new Date(c.validFrom * 1000).toISOString(), validUntil: new Date(c.validUntil * 1000).toISOString()})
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
    const r = processar(entrega[1], body || {})
    chaves[chave] = {rota: caminho, corpo: corpo, status: r.status, resposta: r.corpo}
    return json(r.status, r.corpo)
  }

  return null
}

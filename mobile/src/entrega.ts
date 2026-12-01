import * as Crypto from 'expo-crypto'
import { chamar, lerResposta } from './api'
import { buscar, gravarLeitura, lerInfo, listar, salvarInfo, apagarInfo } from './banco'
import { enviarFila } from './sincronizar'
import { verificarQr, erroQr, ehErroDeRede, MENSAGENS } from './qr'

let lidos: any = {}
let chavesPin: any = {}

export function caminhoEntrega(pedidoId: string){
  return '/orders/' + pedidoId + '/delivery-confirmation'
}

export function guardarLido(pedidoId: string, token: string){
  lidos[pedidoId] = token
}

export function pegarLido(pedidoId: string){
  return lidos[pedidoId] || ''
}

export function esquecerLido(pedidoId: string){
  delete lidos[pedidoId]
}

export async function esquecerQr(pedidoId: string){
  await apagarInfo('qr:' + pedidoId)
}

async function qrGuardado(pedidoId: string){
  const guardado = await lerInfo('qr:' + pedidoId)
  if(!guardado) throw new Error('Sem internet e sem QR guardado. Abra esta tela com internet antes do encontro.')
  const dados = JSON.parse(guardado)
  if(!dados.expiresAt || new Date(dados.expiresAt).getTime() < Date.now()){
    await esquecerQr(pedidoId)
    throw new Error('Sem internet e o QR guardado já venceu. Conecte-se para gerar um QR novo ou combine o token presencial.')
  }
  return {token: dados.token, pin: null, jti: dados.jti, validFrom: dados.validFrom || null, expiresAt: dados.expiresAt, offline: true}
}

export async function buscarMeuQr(pedidoId: string){
  let res: any = null
  try{
    res = await chamar('/orders/' + pedidoId + '/qr-code', {method: 'POST'})
  }catch(e){
    if(!ehErroDeRede(e)) throw e
    return await qrGuardado(pedidoId)
  }
  const resposta = await lerResposta(res)
  if(!res.ok){
    if(resposta.code == 'CONFLICT' || resposta.code == 'MEETUP_WINDOW_CLOSED') await esquecerQr(pedidoId)
    const e: any = new Error(resposta.detail || MENSAGENS[resposta.code] || 'Não deu para gerar o QR de entrega.')
    e.code = resposta.code
    e.status = res.status
    throw e
  }
  const dados = {token: resposta.payload, pin: resposta.manualCode || null, jti: resposta.jti, keyId: resposta.keyId, validFrom: resposta.validFrom, expiresAt: resposta.validUntil}
  let aviso = ''
  try{
    await salvarInfo('qr:' + pedidoId, JSON.stringify({token: dados.token, jti: dados.jti, validFrom: dados.validFrom, expiresAt: dados.expiresAt}))
  }catch(e: any){
    aviso = 'Não deu para guardar o QR no aparelho (' + e.message + '). Sem internet ele não vai abrir.'
  }
  return {...dados, offline: false, aviso: aviso}
}

export async function situacaoEntrega(pedidoId: string){
  const caminho = caminhoEntrega(pedidoId)
  const fila: any[] = await listar('pending_mutations')
  const pendente = fila.find(m => m.caminho == caminho) || null
  const erro = await lerInfo('erro:' + caminho)
  const ok = await lerInfo('ok:' + caminho)
  return {
    pendente: pendente,
    erro: erro ? JSON.parse(erro) : null,
    confirmado: ok ? JSON.parse(ok) : null,
  }
}

export function mensagemErro(erro: any){
  if(!erro) return ''
  if(erro.code == 'QR_EXPIRED') return MENSAGENS.QR_EXPIRED_SERVIDOR
  return MENSAGENS[erro.code] || erro.detail || 'O servidor recusou a confirmação.'
}

function ehChaveRepetida(e: any){
  return /UNIQUE constraint failed|PRIMARY KEY/i.test(String((e && e.message) || ''))
}

export async function confirmarEntrega(token: string, pedidoId: string, usuarioId: string, checklist: any){
  if(!checklist || !checklist.serial || !checklist.testado) throw erroQr('CHECKLIST')
  const {dados, ms} = await verificarQr(token, pedidoId, usuarioId)
  const agora = Date.now()
  const caminho = caminhoEntrega(pedidoId)
  const mutacao = {
    id: Crypto.randomUUID(),
    tipo: 'CONFIRMAR_ENTREGA',
    caminho: caminho,
    corpo: JSON.stringify({qrPayload: token, scannedAt: new Date(agora).toISOString()}),
    idempotency_key: Crypto.randomUUID(),
    jti: dados.jti,
    lido_em: agora,
    tentativas: 0,
    proxima_tentativa_em: 0,
  }
  try{
    await gravarLeitura({jti: dados.jti, pedido_id: pedidoId, lido_em: agora, exp: dados.exp}, mutacao)
  }catch(e: any){
    if(ehChaveRepetida(e)) throw erroQr('QR_ALREADY_USED')
    const outro: any = new Error('Não deu para guardar a leitura do QR no aparelho: ' + ((e && e.message) || 'erro desconhecido') + '. Tente de novo.')
    outro.code = 'GRAVAR_LEITURA'
    throw outro
  }
  esquecerLido(pedidoId)
  await salvarInfo('erro:' + caminho, '')
  await salvarInfo('ok:' + caminho, '')
  await enviarFila()
  const ainda = await buscar('pending_mutations', mutacao.id)
  if(ainda) return {estado: 'NA_FILA', ms: ms}
  const situacao = await situacaoEntrega(pedidoId)
  if(situacao.erro){
    const e: any = new Error(mensagemErro(situacao.erro))
    e.code = situacao.erro.code
    throw e
  }
  await esquecerQr(pedidoId)
  return {estado: 'CONFIRMADO', ms: ms, resposta: situacao.confirmado}
}

async function jaConfirmado(pedidoId: string){
  try{
    const res = await chamar('/orders/' + pedidoId)
    const pedido = await lerResposta(res)
    if(!res.ok || pedido.status != 'IN_CUSTODY') return null
    const liberaEm = pedido.escrow && pedido.escrow.custodyReleasesAt ? pedido.escrow.custodyReleasesAt : pedido.custodyReleasesAt
    return {orderId: pedidoId, status: pedido.status, deliveredAt: pedido.deliveredAt, custodyReleasesAt: liberaEm || null}
  }catch(e){
    if(ehErroDeRede(e)) return null
    throw e
  }
}

async function terminarPin(pedidoId: string, chave: string, dados: any){
  delete chavesPin[chave]
  await salvarInfo('ok:' + caminhoEntrega(pedidoId), JSON.stringify(dados))
  await esquecerQr(pedidoId)
  return {estado: 'CONFIRMADO', resposta: dados}
}

export async function confirmarComPin(pedidoId: string, pin: string, checklist: any){
  if(!checklist || !checklist.serial || !checklist.testado) throw erroQr('CHECKLIST')
  const limpo = String(pin || '').replace(/\D/g, '')
  if(limpo.length != 6) throw erroQr('PIN_INVALID')
  const chave = pedidoId + ':' + limpo
  if(!chavesPin[chave]) chavesPin[chave] = Crypto.randomUUID()
  let res: any = null
  try{
    res = await chamar(caminhoEntrega(pedidoId), {method: 'POST', headers: {'Idempotency-Key': chavesPin[chave]}, body: JSON.stringify({manualCode: limpo})})
  }catch(e: any){
    if(ehErroDeRede(e)) throw erroQr('PIN_OFFLINE')
    throw new Error('Não deu para confirmar a entrega: ' + ((e && e.message) || 'erro desconhecido'))
  }
  const dados = await lerResposta(res)
  if(res.ok) return await terminarPin(pedidoId, chave, dados)
  if(dados.code == 'QR_ALREADY_USED'){
    const confirmado = await jaConfirmado(pedidoId)
    if(confirmado) return await terminarPin(pedidoId, chave, confirmado)
  }
  if(res.status >= 400 && res.status < 500 && res.status != 429) delete chavesPin[chave]
  const e: any = new Error(MENSAGENS[dados.code] || dados.detail || 'Não deu para confirmar a entrega.')
  e.code = dados.code
  throw e
}

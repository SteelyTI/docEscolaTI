import nacl from 'tweetnacl'
import * as SecureStore from 'expo-secure-store'
import { verificarQr, esquecerChave, lerPartes, paraBase64Url, textoParaBytes, paraBase64, FOLGA, META_MS, MENSAGENS } from '../src/qr'
import { confirmarEntrega, confirmarComPin, buscarMeuQr, situacaoEntrega, mensagemErro, guardarLido, pegarLido, esquecerLido } from '../src/entrega'
import { enviarFila } from '../src/sincronizar'
import * as banco from '../src/banco'
import { zerarBanco, listar, foiLido, contar, lerInfo, salvarInfo, salvar, podarLidos, abrirBanco } from '../src/banco'
import { salvarTokens, salvarChavePublica, lerChavePublica, lerChavesPublicas, CHAVE_ED25519 } from '../src/secureStorage'
import { resetarMock } from '../src/mock'
import { rotasEntrega, emitirToken, assinarToken, chavePublica, conferirHorario } from '../src/mockEntrega'
import { pegarPedido } from '../src/mockPedidos'
import { URL_API, conferirUrl } from '../src/config'

const original = globalThis.fetch
let semRede = false

function ligarRede(){
  globalThis.fetch = (async (url: any, opcoes: any = {})=>{
    const texto = String(url)
    if(semRede && texto.startsWith(URL_API)) throw new TypeError('Network request failed')
    if(texto.includes('/delivery-confirmation')){
      const body = typeof opcoes.body == 'string' ? JSON.parse(opcoes.body) : opcoes.body
      return rotasEntrega(texto.replace(URL_API, ''), opcoes.method || 'GET', body, opcoes.headers || {})
    }
    return original(url, opcoes)
  }) as any
}

const CHECK = {serial: true, testado: true}

function agoraS(){
  return Math.floor(Date.now() / 1000)
}

async function codigo(promessa: Promise<any>){
  try{
    await promessa
    return 'OK'
  }catch(e: any){
    return e.code
  }
}

beforeEach(async ()=>{
  resetarMock()
  semRede = false
  ligarRede()
  esquecerChave()
  await zerarBanco()
  await salvarTokens('access-mock-1', 'refresh-mock-1')
  await salvarChavePublica(chavePublica())
})

afterEach(()=>{
  globalThis.fetch = original
})

describe('verificacao local do QR (ADR-24)', ()=>{
  it('aceita o QR valido do comprador lido pelo vendedor', async ()=>{
    const {token, dados} = emitirToken('o5')
    const r = await verificarQr(token, 'o5', 'u1')
    expect(r.dados.jti).toBe(dados.jti)
    expect(r.dados.sub).toBe('c1')
    expect(r.dados.sid).toBe('u1')
  })

  it('o token segue o formato JWS compacto EdDSA', ()=>{
    const {token} = emitirToken('o5')
    const {cabeca, dados, assinatura} = lerPartes(token)
    expect(token.split('.')).toHaveLength(3)
    expect(cabeca).toEqual({alg: 'EdDSA', typ: 'STY-QR', kid: 'k1'})
    expect(Object.keys(dados).sort()).toEqual(['exp', 'iat', 'jti', 'mid', 'oid', 'sid', 'sub', 'v'])
    expect(assinatura.length).toBe(64)
  })

  it('a chave publica do login tem 44 caracteres em base64', ()=>{
    expect(chavePublica()).toHaveLength(44)
  })

  it('recusa payload adulterado', async ()=>{
    const {token} = emitirToken('o5')
    const partes = token.split('.')
    const dados = lerPartes(token).dados
    const falso = paraBase64Url(textoParaBytes(JSON.stringify({...dados, oid: 'o5', exp: dados.exp + 99999})))
    expect(await codigo(verificarQr(partes[0] + '.' + falso + '.' + partes[2], 'o5', 'u1'))).toBe('QR_SIGNATURE_INVALID')
  })

  it('recusa assinatura trocada', async ()=>{
    const {token} = emitirToken('o5')
    const fim = token.slice(-2) == 'AA' ? 'BB' : 'AA'
    expect(await codigo(verificarQr(token.slice(0, -2) + fim, 'o5', 'u1'))).toBe('QR_SIGNATURE_INVALID')
  })

  it('recusa QR assinado por outra chave', async ()=>{
    const outro = nacl.sign.keyPair.fromSeed(new Uint8Array(32).fill(9))
    const {dados} = emitirToken('o5')
    const token = assinarToken({alg: 'EdDSA', typ: 'STY-QR', kid: 'k1'}, dados, outro.secretKey)
    expect(await codigo(verificarQr(token, 'o5', 'u1'))).toBe('QR_SIGNATURE_INVALID')
  })

  it('recusa texto que nao e QR do Steely e alg diferente', async ()=>{
    expect(await codigo(verificarQr('qualquer coisa', 'o5', 'u1'))).toBe('QR_FORMATO')
    expect(await codigo(verificarQr('a.b', 'o5', 'u1'))).toBe('QR_FORMATO')
    const {dados} = emitirToken('o5')
    const token = assinarToken({alg: 'none', typ: 'STY-QR', kid: 'k1'}, dados)
    expect(await codigo(verificarQr(token, 'o5', 'u1'))).toBe('QR_FORMATO')
  })

  it('recusa QR expirado depois da folga de 120 s', async ()=>{
    const {token} = emitirToken('o5', {exp: agoraS() - FOLGA - 5})
    expect(await codigo(verificarQr(token, 'o5', 'u1'))).toBe('QR_EXPIRED')
  })

  it('aceita QR vencido ha menos de 120 s por causa do relogio', async ()=>{
    const {token} = emitirToken('o5', {exp: agoraS() - 60})
    expect(await codigo(verificarQr(token, 'o5', 'u1'))).toBe('OK')
  })

  it('recusa QR de outro pedido', async ()=>{
    const {token} = emitirToken('o5')
    expect(await codigo(verificarQr(token, 'o1', 'u1'))).toBe('QR_ORDER_MISMATCH')
  })

  it('recusa quando quem le nao e o vendedor do pedido', async ()=>{
    const {token} = emitirToken('o1')
    expect(await codigo(verificarQr(token, 'o1', 'u1'))).toBe('NOT_ORDER_SELLER')
    const outro = emitirToken('o5')
    expect(await codigo(verificarQr(outro.token, 'o5', 's9'))).toBe('NOT_ORDER_SELLER')
  })

  it('recusa jti que ja foi lido no aparelho', async ()=>{
    const {token} = emitirToken('o5')
    semRede = true
    await confirmarEntrega(token, 'o5', 'u1', CHECK)
    expect(await codigo(verificarQr(token, 'o5', 'u1'))).toBe('QR_ALREADY_USED')
    expect(await codigo(confirmarEntrega(token, 'o5', 'u1', CHECK))).toBe('QR_ALREADY_USED')
    expect(await contar('pending_mutations')).toBe(1)
  })

  it('verifica em menos de 150 ms, frio e quente', async ()=>{
    const {token} = emitirToken('o5')
    const inicio = performance.now()
    const frio = await verificarQr(token, 'o5', 'u1')
    const total = performance.now() - inicio
    expect(frio.ms).toBeLessThan(META_MS)
    expect(total).toBeLessThan(META_MS)
    const tempos: number[] = []
    for(let i = 0; i < 20; i++){
      const r = await verificarQr(emitirToken('o5').token, 'o5', 'u1')
      tempos.push(r.ms)
    }
    tempos.sort((a, b)=> a - b)
    expect(tempos[tempos.length - 1]).toBeLessThan(META_MS)
  })

  it('kid diferente busca a chave nova online', async ()=>{
    await SecureStore.deleteItemAsync(CHAVE_ED25519)
    esquecerChave()
    const {token} = emitirToken('o5')
    expect(await codigo(verificarQr(token, 'o5', 'u1'))).toBe('OK')
    const {dados} = emitirToken('o5')
    const k2 = assinarToken({alg: 'EdDSA', typ: 'STY-QR', kid: 'k2'}, dados)
    expect(await codigo(verificarQr(k2, 'o5', 'u1'))).toBe('QR_KEY_UNKNOWN')
  })

  it('sem chave no aparelho e sem internet avisa para conectar', async ()=>{
    await SecureStore.deleteItemAsync(CHAVE_ED25519)
    esquecerChave()
    semRede = true
    const {token} = emitirToken('o5')
    expect(await codigo(verificarQr(token, 'o5', 'u1'))).toBe('QR_KEY_UNKNOWN')
  })
})

describe('enfileiramento da confirmacao (ADR-23 e ADR-14)', ()=>{
  it('offline grava qr_lidos e pending_mutations na mesma operacao', async ()=>{
    const {token, dados} = emitirToken('o5')
    semRede = true
    const r = await confirmarEntrega(token, 'o5', 'u1', CHECK)
    expect(r.estado).toBe('NA_FILA')
    expect(await foiLido(dados.jti)).toBe(true)
    const fila: any[] = await listar('pending_mutations')
    expect(fila).toHaveLength(1)
    expect(fila[0].caminho).toBe('/orders/o5/delivery-confirmation')
    expect(fila[0].jti).toBe(dados.jti)
    expect(fila[0].idempotency_key).toMatch(/^[0-9a-f-]{36}$/)
    const corpo = JSON.parse(fila[0].corpo)
    expect(corpo.jti).toBe(dados.jti)
    expect(corpo.token).toBe(token)
    expect(corpo.checklist).toEqual(CHECK)
    expect(new Date(corpo.scannedAt).getTime()).toBeLessThanOrEqual(Date.now())
    expect(pegarPedido('o5').status).toBe('AWAITING_MEETUP')
  })

  it('quando a internet volta a fila confirma e o pedido entra em custodia de 7 dias', async ()=>{
    const {token} = emitirToken('o5')
    semRede = true
    await confirmarEntrega(token, 'o5', 'u1', CHECK)
    semRede = false
    await enviarFila()
    expect(await contar('pending_mutations')).toBe(0)
    const p = pegarPedido('o5')
    expect(p.status).toBe('IN_CUSTODY')
    expect(new Date(p.custodyReleasesAt).getTime() - new Date(p.deliveredAt).getTime()).toBe(7 * 86400000)
    const s = await situacaoEntrega('o5')
    expect(s.confirmado.status).toBe('IN_CUSTODY')
  })

  it('online confirma na hora', async ()=>{
    const {token} = emitirToken('o5')
    const r = await confirmarEntrega(token, 'o5', 'u1', CHECK)
    expect(r.estado).toBe('CONFIRMADO')
    expect(r.ms).toBeLessThan(META_MS)
    expect(r.resposta.status).toBe('IN_CUSTODY')
    expect(pegarPedido('o5').status).toBe('IN_CUSTODY')
  })

  it('sem o checklist nao grava nada', async ()=>{
    const {token} = emitirToken('o5')
    expect(await codigo(confirmarEntrega(token, 'o5', 'u1', {serial: true, testado: false}))).toBe('CHECKLIST')
    expect(await contar('pending_mutations')).toBe(0)
    expect(await contar('qr_lidos')).toBe(0)
  })
})

describe('mock do servidor de entrega', ()=>{
  async function post(id: string, body: any, chave?: string){
    const h: any = {Authorization: 'Bearer access-mock-1'}
    if(chave) h['Idempotency-Key'] = chave
    const res = await rotasEntrega('/orders/' + id + '/delivery-confirmation', 'POST', body, h)
    return {status: res.status, dados: await res.json(), replay: res.headers.get('Idempotent-Replayed')}
  }

  it('exige Idempotency-Key', async ()=>{
    const {token, dados} = emitirToken('o5')
    expect((await post('o5', {jti: dados.jti, token})).status).toBe(400)
  })

  it('mesma chave devolve a mesma resposta com Idempotent-Replayed', async ()=>{
    const {token, dados} = emitirToken('o5')
    const corpo = {jti: dados.jti, token, scannedAt: new Date().toISOString()}
    const a = await post('o5', corpo, 'k-1')
    const b = await post('o5', corpo, 'k-1')
    expect(a.status).toBe(200)
    expect(b.status).toBe(200)
    expect(b.replay).toBe('true')
    expect(b.dados).toEqual(a.dados)
  })

  it('chave reaproveitada com outro corpo da 422 IDEMPOTENCY_KEY_REUSED', async ()=>{
    const {token, dados} = emitirToken('o5')
    await post('o5', {jti: dados.jti, token}, 'k-2')
    const r = await post('o5', {jti: dados.jti, token, extra: 1}, 'k-2')
    expect(r.status).toBe(422)
    expect(r.dados.code).toBe('IDEMPOTENCY_KEY_REUSED')
  })

  it('jti usado de novo com outra chave da 409 QR_ALREADY_USED', async ()=>{
    const {token, dados} = emitirToken('o5')
    await post('o5', {jti: dados.jti, token}, 'k-3')
    const r = await post('o5', {jti: dados.jti, token}, 'k-4')
    expect(r.status).toBe(409)
    expect(r.dados.code).toBe('QR_ALREADY_USED')
  })

  it('expirado, assinatura e vendedor errado', async ()=>{
    const velho = emitirToken('o5', {exp: agoraS() - 600})
    expect((await post('o5', {jti: velho.dados.jti, token: velho.token}, 'k-5')).dados.code).toBe('QR_EXPIRED')
    expect((await post('o5', {jti: 'x', token: 'a.b.c'}, 'k-6')).dados.code).toBe('QR_SIGNATURE_INVALID')
    const doO1 = emitirToken('o1')
    const r = await post('o1', {jti: doO1.dados.jti, token: doO1.token}, 'k-7')
    expect(r.status).toBe(403)
  })

  it('validade do QR e conferida pela hora do servidor e scannedAt fica so como informacao', async ()=>{
    const iat = agoraS() - 3700
    const {token, dados} = emitirToken('o5', {iat: iat, exp: iat + 600})
    const scannedAt = new Date((agoraS() - 3600) * 1000).toISOString()
    const r = await post('o5', {jti: dados.jti, token, scannedAt}, 'k-8')
    expect(r.status).toBe(422)
    expect(r.dados.code).toBe('QR_EXPIRED')
    const novo = emitirToken('o5')
    const ok = await post('o5', {jti: novo.dados.jti, token: novo.token, scannedAt: '2001-01-01T00:00:00Z'}, 'k-9')
    expect(ok.status).toBe(200)
    expect(pegarPedido('o5').scannedAt).toBe('2001-01-01T00:00:00Z')
  })

  it('conferirHorario usa so exp e o relogio do servidor', ()=>{
    expect(conferirHorario({exp: 1000}, 1000 + FOLGA)).toBe('')
    expect(conferirHorario({exp: 1000}, 1000 + FOLGA + 1)).toBe('QR_EXPIRED')
    expect(conferirHorario({}, 10)).toBe('QR_EXPIRED')
  })

  it('rotas aceitam id com hifen', async ()=>{
    const h = {Authorization: 'Bearer access-mock-1'}
    const r = await rotasEntrega('/orders/abc-123/qr-token', 'GET', null, h)
    expect(r.status).toBe(404)
    expect(await rotasEntrega('/orders/a_b/qr-token', 'GET', null, h)).toBeNull()
  })

  it('qr-token so para o comprador e com pin presencial', async ()=>{
    const h = {Authorization: 'Bearer access-mock-1'}
    const a = await rotasEntrega('/orders/o1/qr-token', 'GET', null, h)
    const dados = await a.json()
    expect(a.status).toBe(200)
    expect(dados.token.split('.')).toHaveLength(3)
    expect(dados.pin).toBe('849210')
    expect(lerPartes(dados.token).dados.jti).toBe(dados.jti)
    const b = await rotasEntrega('/orders/o5/qr-token', 'GET', null, h)
    expect(b.status).toBe(403)
    const k = await rotasEntrega('/auth/qr-public-key', 'GET', null, h)
    expect(await k.json()).toEqual({kid: 'k1', publicKey: chavePublica()})
  })

  it('pin presencial so funciona online', async ()=>{
    semRede = true
    expect(await codigo(confirmarComPin('o5', '849210', CHECK))).toBe('PIN_OFFLINE')
    semRede = false
    expect(await codigo(confirmarComPin('o5', '111111', CHECK))).toBe('PIN_INVALID')
    const r = await confirmarComPin('o5', '849 210', CHECK)
    expect(r.resposta.status).toBe('IN_CUSTODY')
  })

  it('gerador guarda o ultimo QR para mostrar offline', async ()=>{
    const online = await buscarMeuQr('o1')
    expect(online.offline).toBe(false)
    semRede = true
    const offline = await buscarMeuQr('o1')
    expect(offline.offline).toBe(true)
    expect(offline.token).toBe(online.token)
  })
})

async function mensagem(promessa: Promise<any>){
  try{
    await promessa
    return 'OK'
  }catch(e: any){
    return e.message
  }
}

function trocarFetch(rota: (url: string, opcoes: any)=> any){
  globalThis.fetch = (async (url: any, opcoes: any = {})=>{
    const r = await rota(String(url), opcoes)
    if(r) return r
    return original(url, opcoes)
  }) as any
}

describe('chave publica por kid (revisao EDTS-445)', ()=>{
  it('config recusa URL sem https fora do modo de desenvolvimento', ()=>{
    expect(()=> conferirUrl('http://api.steely.com.br', false)).toThrow(/https/)
    expect(conferirUrl('https://api.steely.com.br', false)).toBe('https://api.steely.com.br')
    expect(conferirUrl('http://10.0.2.2:8000', true)).toBe('http://10.0.2.2:8000')
  })

  it('le a chave antiga guardada sem JSON como k1', async ()=>{
    await SecureStore.setItemAsync(CHAVE_ED25519, chavePublica())
    esquecerChave()
    expect(await lerChavesPublicas()).toEqual({k1: chavePublica()})
    expect(await codigo(verificarQr(emitirToken('o5').token, 'o5', 'u1'))).toBe('OK')
  })

  it('rotacao adiciona a chave nova sem apagar a anterior', async ()=>{
    const novo = nacl.sign.keyPair.fromSeed(new Uint8Array(32).fill(5))
    trocarFetch((url)=> url.includes('/auth/qr-public-key') ? new Response(JSON.stringify({kid: 'k2', publicKey: paraBase64(novo.publicKey)}), {status: 200}) : null)
    const k2 = assinarToken({alg: 'EdDSA', typ: 'STY-QR', kid: 'k2'}, emitirToken('o5').dados, novo.secretKey)
    expect(await codigo(verificarQr(k2, 'o5', 'u1'))).toBe('OK')
    const mapa = await lerChavesPublicas()
    expect(mapa.k1).toBe(chavePublica())
    expect(mapa.k2).toBe(paraBase64(novo.publicKey))
    expect(await codigo(verificarQr(emitirToken('o5').token, 'o5', 'u1'))).toBe('OK')
  })

  it('nunca troca a chave de um kid ja conhecido', async ()=>{
    const outra = paraBase64(nacl.sign.keyPair.fromSeed(new Uint8Array(32).fill(7)).publicKey)
    await expect(salvarChavePublica(outra, 'k1')).rejects.toThrow(/não pode ser trocada/)
    trocarFetch((url)=> url.includes('/auth/qr-public-key') ? new Response(JSON.stringify({kid: 'k1', publicKey: outra}), {status: 200}) : null)
    const k3 = assinarToken({alg: 'EdDSA', typ: 'STY-QR', kid: 'k3'}, emitirToken('o5').dados)
    expect(await codigo(verificarQr(k3, 'o5', 'u1'))).toBe('QR_KEY_UNKNOWN')
    expect(await lerChavePublica('k1')).toBe(chavePublica())
  })

  it('so busca kid no formato k + numero e no maximo uma vez por minuto', async ()=>{
    let buscas = 0
    trocarFetch((url)=>{
      if(!url.includes('/auth/qr-public-key')) return null
      buscas++
      return new Response(JSON.stringify({kid: 'k1', publicKey: chavePublica()}), {status: 200})
    })
    const {dados} = emitirToken('o5')
    const ruim = assinarToken({alg: 'EdDSA', typ: 'STY-QR', kid: '../x'}, dados)
    expect(await codigo(verificarQr(ruim, 'o5', 'u1'))).toBe('QR_KEY_UNKNOWN')
    expect(buscas).toBe(0)
    const k7 = assinarToken({alg: 'EdDSA', typ: 'STY-QR', kid: 'k7'}, dados)
    expect(await codigo(verificarQr(k7, 'o5', 'u1'))).toBe('QR_KEY_UNKNOWN')
    expect(await codigo(verificarQr(k7, 'o5', 'u1'))).toBe('QR_KEY_UNKNOWN')
    expect(buscas).toBe(1)
    const agora = Date.now()
    const relogio = jest.spyOn(Date, 'now').mockReturnValue(agora + 61000)
    expect(await codigo(verificarQr(k7, 'o5', 'u1'))).toBe('QR_KEY_UNKNOWN')
    relogio.mockRestore()
    expect(buscas).toBe(2)
  })

  it('falha ao gravar a chave nova nao e tratada como sem internet', async ()=>{
    await SecureStore.deleteItemAsync(CHAVE_ED25519)
    esquecerChave()
    ;(SecureStore.setItemAsync as jest.Mock).mockRejectedValueOnce(new Error('keychain travado'))
    expect(await mensagem(verificarQr(emitirToken('o5').token, 'o5', 'u1'))).toBe('keychain travado')
  })

  it('erro que nao e de rede na busca da chave aparece', async ()=>{
    await SecureStore.deleteItemAsync(CHAVE_ED25519)
    esquecerChave()
    trocarFetch((url)=>{
      if(url.includes('/auth/qr-public-key')) throw new Error('resposta corrompida')
      return null
    })
    expect(await mensagem(verificarQr(emitirToken('o5').token, 'o5', 'u1'))).toBe('resposta corrompida')
  })
})

describe('horario do QR (revisao EDTS-445)', ()=>{
  it('recusa iat no futuro alem da folga de 120 s', async ()=>{
    const longe = agoraS() + FOLGA + 30
    expect(await codigo(verificarQr(emitirToken('o5', {iat: longe, exp: longe + 600}).token, 'o5', 'u1'))).toBe('QR_IAT_FUTURO')
    const perto = agoraS() + 60
    expect(await codigo(verificarQr(emitirToken('o5', {iat: perto, exp: perto + 600}).token, 'o5', 'u1'))).toBe('OK')
  })

  it('recusa validade maior que 600 s', async ()=>{
    const iat = agoraS()
    expect(await codigo(verificarQr(emitirToken('o5', {iat: iat, exp: iat + 601}).token, 'o5', 'u1'))).toBe('QR_VALIDADE_LONGA')
    expect(await codigo(verificarQr(emitirToken('o5', {iat: iat, exp: iat + 600}).token, 'o5', 'u1'))).toBe('OK')
  })

  it('QR que venceu antes de chegar ao servidor sai da fila com a mensagem certa', async ()=>{
    const iat = agoraS() - 500
    const {token, dados} = emitirToken('o5', {iat: iat, exp: iat + 600})
    semRede = true
    await confirmarEntrega(token, 'o5', 'u1', CHECK)
    semRede = false
    const relogio = jest.spyOn(Date, 'now').mockReturnValue((iat + 600 + FOLGA + 10) * 1000)
    await enviarFila()
    relogio.mockRestore()
    expect(await contar('pending_mutations')).toBe(0)
    expect(await foiLido(dados.jti)).toBe(false)
    const s = await situacaoEntrega('o5')
    expect(s.erro.code).toBe('QR_EXPIRED')
    expect(mensagemErro(s.erro)).toBe('O QR venceu antes de a confirmação chegar ao servidor. Peça ao comprador para gerar um novo QR ou use o token presencial com internet.')
    expect(pegarPedido('o5').status).toBe('AWAITING_MEETUP')
  })
})

describe('QR guardado, pin e qr_lidos (revisao EDTS-445)', ()=>{
  it('o QR guardado para offline nao tem o pin', async ()=>{
    const online = await buscarMeuQr('o1')
    expect(online.pin).toBe('849210')
    const guardado = JSON.parse(await lerInfo('qr:o1'))
    expect(Object.keys(guardado).sort()).toEqual(['expiresAt', 'jti', 'token'])
    semRede = true
    const offline = await buscarMeuQr('o1')
    expect(offline.pin).toBeUndefined()
  })

  it('QR guardado vencido e apagado', async ()=>{
    await salvarInfo('qr:o1', JSON.stringify({token: 'a.b.c', jti: 'j', expiresAt: new Date(Date.now() - 1000).toISOString()}))
    semRede = true
    expect(await mensagem(buscarMeuQr('o1'))).toMatch(/já venceu/)
    expect(await lerInfo('qr:o1')).toBeNull()
  })

  it('pedido que saiu da etapa de entrega apaga o QR guardado', async ()=>{
    await buscarMeuQr('o1')
    pegarPedido('o1').status = 'IN_CUSTODY'
    expect(await codigo(buscarMeuQr('o1'))).toBe('ORDER_INVALID_STATUS')
    expect(await lerInfo('qr:o1')).toBeNull()
  })

  it('confirmar a entrega apaga o QR guardado do pedido', async ()=>{
    await salvarInfo('qr:o5', JSON.stringify({token: 'a.b.c', jti: 'j', expiresAt: new Date(Date.now() + 60000).toISOString()}))
    await confirmarComPin('o5', '849210', CHECK)
    expect(await lerInfo('qr:o5')).toBeNull()
  })

  it('buscarMeuQr so usa o QR guardado quando o erro e de rede', async ()=>{
    await buscarMeuQr('o1')
    trocarFetch((url)=>{
      if(url.includes('/qr-token')) throw new Error('certificado inválido')
      return null
    })
    expect(await mensagem(buscarMeuQr('o1'))).toBe('certificado inválido')
  })

  it('erro final que nao e QR_ALREADY_USED libera o jti para ler de novo', async ()=>{
    const {token, dados} = emitirToken('o5')
    semRede = true
    await confirmarEntrega(token, 'o5', 'u1', CHECK)
    expect(await foiLido(dados.jti)).toBe(true)
    semRede = false
    trocarFetch((url)=> url.includes('/delivery-confirmation') ? new Response(JSON.stringify({code: 'QR_SIGNATURE_INVALID'}), {status: 422}) : null)
    await enviarFila()
    expect(await foiLido(dados.jti)).toBe(false)
  })

  it('QR_ALREADY_USED mantem o jti em qr_lidos', async ()=>{
    const {token, dados} = emitirToken('o5')
    semRede = true
    await confirmarEntrega(token, 'o5', 'u1', CHECK)
    semRede = false
    trocarFetch((url)=> url.includes('/delivery-confirmation') ? new Response(JSON.stringify({code: 'QR_ALREADY_USED'}), {status: 409}) : null)
    await enviarFila()
    expect(await foiLido(dados.jti)).toBe(true)
  })

  it('poda qr_lidos vencidos ou com mais de 72 h e mantem os que tem mutacao na fila', async ()=>{
    const db = await abrirBanco()
    const agora = Date.now()
    const s = agoraS()
    await db.runAsync('INSERT INTO qr_lidos (jti, pedido_id, lido_em, exp) VALUES (?, ?, ?, ?)', ['vencido', 'o5', agora, s - FOLGA - 10])
    await db.runAsync('INSERT INTO qr_lidos (jti, pedido_id, lido_em, exp) VALUES (?, ?, ?, ?)', ['antigo', 'o5', agora - 73 * 3600000, null])
    await db.runAsync('INSERT INTO qr_lidos (jti, pedido_id, lido_em, exp) VALUES (?, ?, ?, ?)', ['valendo', 'o5', agora, s + 300])
    await db.runAsync('INSERT INTO qr_lidos (jti, pedido_id, lido_em, exp) VALUES (?, ?, ?, ?)', ['na-fila', 'o5', agora, s - FOLGA - 10])
    await salvar('pending_mutations', {id: 'm1', caminho: '/orders/o5/delivery-confirmation', jti: 'na-fila', lido_em: agora, tentativas: 0})
    await podarLidos(agora)
    expect(await foiLido('vencido')).toBe(false)
    expect(await foiLido('antigo')).toBe(false)
    expect(await foiLido('valendo')).toBe(true)
    expect(await foiLido('na-fila')).toBe(true)
  })

  it('erro do banco que nao e chave repetida nao vira QR_ALREADY_USED', async ()=>{
    const espiao = jest.spyOn(banco, 'gravarLeitura').mockRejectedValueOnce(new Error('disk I/O error'))
    const r = confirmarEntrega(emitirToken('o5').token, 'o5', 'u1', CHECK)
    expect(await codigo(r)).toBe('GRAVAR_LEITURA')
    espiao.mockRestore()
    expect(await mensagem(confirmarEntrega(emitirToken('o5').token, 'o5', 'u1', {serial: true, testado: false}))).toBe(MENSAGENS.CHECKLIST)
  })

  it('guarda o token lido num store de modulo', ()=>{
    guardarLido('o5', 'abc.def.ghi')
    expect(pegarLido('o5')).toBe('abc.def.ghi')
    esquecerLido('o5')
    expect(pegarLido('o5')).toBe('')
  })

  it('pin reaproveita a Idempotency-Key no retry depois de erro de rede', async ()=>{
    const chaves: string[] = []
    let vez = 0
    trocarFetch((url, opcoes)=>{
      if(!url.includes('/delivery-confirmation')) return null
      chaves.push(opcoes.headers['Idempotency-Key'])
      vez++
      if(vez == 1) throw new TypeError('Network request failed')
      return rotasEntrega(url.replace(URL_API, ''), 'POST', JSON.parse(opcoes.body), opcoes.headers)
    })
    expect(await codigo(confirmarComPin('o5', '849210', CHECK))).toBe('PIN_OFFLINE')
    const r = await confirmarComPin('o5', '849210', CHECK)
    expect(r.estado).toBe('CONFIRMADO')
    expect(chaves).toHaveLength(2)
    expect(chaves[1]).toBe(chaves[0])
  })

  it('pin com erro que nao e de rede mostra a mensagem real', async ()=>{
    trocarFetch((url)=>{
      if(url.includes('/delivery-confirmation')) throw new Error('certificado inválido')
      return null
    })
    const m = await mensagem(confirmarComPin('o5', '849210', CHECK))
    expect(m).toContain('certificado inválido')
    expect(m).not.toBe(MENSAGENS.PIN_OFFLINE)
  })

  it('ORDER_INVALID_STATUS com o pedido ja em custodia conta como confirmado', async ()=>{
    await confirmarComPin('o5', '849210', CHECK)
    const r = await confirmarComPin('o5', '849210', CHECK)
    expect(r.estado).toBe('CONFIRMADO')
    expect(r.resposta.status).toBe('IN_CUSTODY')
  })
})

describe('serial nas evidencias do mock de disputa', ()=>{
  const { rotasDisputas } = require('../src/mockDisputas')

  async function evidencia(texto: string){
    const res = await rotasDisputas('/orders/o4/evidences', 'POST', {kind: 'TEXT', tag: 'SERIAL', text: texto}, {Authorization: 'Bearer access-mock-1'})
    return res.status
  }

  it('serial no formato certo passa mesmo com numeros', async ()=>{
    expect(await evidencia('SN-2023-4471-889')).toBe(201)
  })

  it('texto com tag SERIAL fora do formato passa pela checagem de dados pessoais', async ()=>{
    expect(await evidencia('liga 44 99999-1234')).toBe(422)
    expect(await evidencia('fulano@email.com')).toBe(422)
  })
})

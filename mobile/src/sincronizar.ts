import { AppState } from 'react-native'
import NetInfo from '@react-native-community/netinfo'
import { listar, salvar, mesclar, apagar, lerInfo, salvarInfo, tirarVencidos, podarLidos, esquecerLeitura, VALIDADE } from './banco'
import { chamar, lerResposta } from './api'

let sincronizando = false
let ligado = false
let timer: any = null
let filaRodando: any = Promise.resolve()
let sessao = 0
let falhasRede = 0

export function encerrarSessao(){
  sessao++
  falhasRede = 0
  if(timer) clearTimeout(timer)
  timer = null
}

export const LIMITE_FILA = 72 * 60 * 60 * 1000
export const ESPERA_MAXIMA = 5 * 60 * 1000
const FINAIS = ['QR_EXPIRED', 'QR_SIGNATURE_INVALID', 'QR_ALREADY_USED', 'QR_ORDER_MISMATCH', 'QR_REVOKED', 'QR_NOT_YET_VALID', 'FORBIDDEN', 'IDEMPOTENCY_KEY_REUSED']

export function espera(tentativas: number){
  const base = Math.min(Math.pow(2, tentativas) * 2000, ESPERA_MAXIMA)
  const comJitter = Math.round(base * (0.8 + Math.random() * 0.4))
  return Math.min(comJitter, ESPERA_MAXIMA)
}

function segundosRetry(res: Response, dados: any){
  const cabecalho = Number(res.headers.get('Retry-After'))
  if(cabecalho > 0) return cabecalho
  if(Number(dados.retryAfter) > 0) return Number(dados.retryAfter)
  return 0
}

async function desistir(m: any, dados: any, agora: number){
  await salvarInfo('erro:' + m.caminho, JSON.stringify({code: dados.code || 'ERRO', detail: dados.detail || '', jti: m.jti, em: agora}))
  if(dados.code != 'QR_ALREADY_USED') await esquecerLeitura(m.jti)
  await apagar('pending_mutations', m.id)
}

async function enviarItens(agora: number, forcar: boolean){
  const resultado: any = {enviados: 0, semRede: false, sessao: false}
  const minha = sessao
  const fila: any[] = await listar('pending_mutations')
  for(const m of fila){
    if(sessao != minha) return resultado
    if(!forcar && m.proxima_tentativa_em && m.proxima_tentativa_em > agora) continue
    if(m.lido_em && agora - m.lido_em > LIMITE_FILA){
      await desistir(m, {code: 'QUEUE_EXPIRED', detail: 'Ficou mais de 72 h sem internet. Confirme a entrega de novo com o comprador.'}, agora)
      continue
    }
    let res: any = null
    try{
      res = await chamar(m.caminho, {method: 'POST', headers: {'Idempotency-Key': m.idempotency_key}, body: m.corpo})
    }catch(e){
      resultado.semRede = true
      return resultado
    }
    if(sessao != minha) return resultado
    if(res.status == 401){
      resultado.sessao = true
      return resultado
    }
    const dados = await lerResposta(res)
    if(sessao != minha) return resultado
    if(res.ok){
      await salvarInfo('ok:' + m.caminho, JSON.stringify({...dados, replayed: res.headers.get('Idempotent-Replayed') == 'true'}))
      await salvarInfo('erro:' + m.caminho, '')
      await apagar('pending_mutations', m.id)
      resultado.enviados++
    }else if(dados.code == 'IDEMPOTENCY_IN_PROGRESS'){
      const segundos = segundosRetry(res, dados) || 2
      await salvar('pending_mutations', {...m, proxima_tentativa_em: agora + Math.min(segundos * 1000, ESPERA_MAXIMA), ultimo_erro: dados.code, updated_at: agora})
    }else if(res.status == 429 || res.status == 503){
      const tentativas = m.tentativas + 1
      const segundos = segundosRetry(res, dados)
      const proxima = segundos > 0 ? Math.min(segundos * 1000, ESPERA_MAXIMA) : espera(tentativas)
      await salvar('pending_mutations', {...m, tentativas: tentativas, proxima_tentativa_em: agora + proxima, ultimo_erro: dados.code || String(res.status), updated_at: agora})
    }else if(FINAIS.includes(dados.code) || (res.status >= 400 && res.status < 500 && res.status != 408)){
      await desistir(m, dados, agora)
    }else{
      const tentativas = m.tentativas + 1
      await salvar('pending_mutations', {...m, tentativas: tentativas, proxima_tentativa_em: agora + espera(tentativas), ultimo_erro: dados.code || String(res.status), updated_at: agora})
    }
  }
  return resultado
}

async function proximaTentativa(agora: number){
  const fila: any[] = await listar('pending_mutations')
  let menor = 0
  for(const m of fila){
    if(m.proxima_tentativa_em && m.proxima_tentativa_em > agora && (!menor || m.proxima_tentativa_em < menor)) menor = m.proxima_tentativa_em
  }
  return {menor: menor, pendentes: fila.length}
}

function agendar(menor: number, agora: number){
  if(timer) clearTimeout(timer)
  timer = null
  if(!ligado || !menor) return
  timer = setTimeout(()=>{
    timer = null
    enviarFila().catch((e: any)=> console.warn('Não deu para reenviar a fila: ' + (e && e.message)))
  }, Math.max(1000, menor - agora))
}

export function enviarFila(opcoes: any = {}){
  const agora = typeof opcoes == 'number' ? opcoes : (opcoes.agora || Date.now())
  const forcar = typeof opcoes == 'object' && !!opcoes.forcar
  const rodar = filaRodando.then(async ()=>{
    const resultado = await enviarItens(agora, forcar)
    const proxima = await proximaTentativa(agora)
    if(resultado.semRede && proxima.pendentes > 0){
      falhasRede++
      agendar(agora + espera(falhasRede), agora)
    }else{
      falhasRede = 0
      agendar(proxima.menor, agora)
    }
    return {...resultado, pendentes: proxima.pendentes, proximaTentativaEm: proxima.menor}
  })
  filaRodando = rodar.catch(()=> null)
  return rodar
}

export async function baixarMudancas(){
  const minha = sessao
  const ultima = await lerInfo('ultimo_pull')
  const res = await chamar('/sync/pull?lastPulledAt=' + (ultima || 0))
  const dados = await lerResposta(res)
  if(sessao != minha) return
  if(!res.ok) throw new Error(dados.detail || 'erro ao baixar os dados')

  const mudancas = dados.changes || {}
  for(const tabela of ['routes', 'appointments', 'meeting_points']){
    const m = mudancas[tabela]
    if(!m) continue
    const novos = [...(m.created || []), ...(m.updated || [])]
    for(const r of novos){
      if(sessao != minha) return
      await mesclar(tabela, {...r, expira_em: r.expira_em || Date.now() + VALIDADE[tabela]})
    }
    for(const id of m.deleted || []){
      await apagar(tabela, id)
    }
  }
  if(sessao != minha) return
  await salvarInfo('ultimo_pull', String(dados.timestamp || Date.now()))
}

export async function sincronizar(){
  if(sincronizando) return
  sincronizando = true
  try{
    await enviarFila()
    await baixarMudancas()
    await tirarVencidos()
    await podarLidos()
  }finally{
    sincronizando = false
  }
}

function sincronizarSemQuebrar(){
  sincronizar().catch((e: any)=> console.warn('Não deu para sincronizar: ' + (e && e.message)))
}

export function ligarSincronizacao(){
  let estavaOnline = true
  ligado = true
  sincronizarSemQuebrar()
  const desligarRede = NetInfo.addEventListener((estado)=>{
    const online = !!estado.isConnected
    if(online && !estavaOnline) sincronizarSemQuebrar()
    estavaOnline = online
  })
  const ouvinteApp: any = AppState.addEventListener('change', (estado)=>{
    if(estado == 'active') sincronizarSemQuebrar()
  })
  return ()=>{
    desligarRede()
    if(ouvinteApp && ouvinteApp.remove) ouvinteApp.remove()
    ligado = false
    if(timer) clearTimeout(timer)
    timer = null
  }
}

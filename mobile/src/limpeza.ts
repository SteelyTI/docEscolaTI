import { zerarBanco, contar, lerInfo, salvarInfo, apagarInfo } from './banco'
import { apagarChaves, lerUsuario } from './secureStorage'
import { esquecerAparelho } from './notificacoes'
import { esquecerChave } from './qr'
import { enviarFila, encerrarSessao } from './sincronizar'

export const TEMPO_ENVIO_SAIDA = 3000

function comTempo(promessa: Promise<any>, ms: number){
  let t: any = null
  const limite = new Promise((_, rejeitar)=>{
    t = setTimeout(()=> rejeitar(new Error('a fila demorou mais de ' + Math.round(ms / 1000) + ' s para enviar')), ms)
  })
  return Promise.race([promessa, limite]).finally(()=> clearTimeout(t))
}

async function passo(nome: string, funcao: any, erros: any[]){
  try{
    await funcao()
  }catch(e: any){
    erros.push({passo: nome, mensagem: (e && e.message) || String(e)})
  }
}

export async function limparAparelho(opcoes: any = {}){
  esquecerChave()
  const erros: any[] = []
  let descartadas = 0
  if(opcoes.enviarAntes){
    await passo('enviar a fila', async ()=>{
      if(await contar('pending_mutations') == 0) return
      try{
        await comTempo(enviarFila(), opcoes.tempo || TEMPO_ENVIO_SAIDA)
      }finally{
        descartadas = await contar('pending_mutations')
      }
    }, erros)
  }
  let dono = ''
  let guardadas = 0
  if(!opcoes.enviarAntes){
    await passo('contar a fila', async ()=>{
      const total = await contar('pending_mutations')
      if(total == 0) return
      const usuario = opcoes.guardarFila ? await lerUsuario() : null
      if(usuario && usuario.id){
        dono = String(usuario.id)
        guardadas = total
      }else{
        descartadas = total
      }
    }, erros)
  }
  encerrarSessao()
  await passo('esquecer o aparelho das notificações', esquecerAparelho, erros)
  await passo('apagar as chaves', apagarChaves, erros)
  await passo('apagar o banco', async ()=>{
    await zerarBanco(!!dono)
    if(dono) await salvarInfo('dono_fila', dono)
  }, erros)
  if(erros.length > 0){
    const e: any = new Error('Não deu para limpar tudo do aparelho: ' + erros.map(x => x.passo + ' (' + x.mensagem + ')').join('; '))
    e.erros = erros
    e.descartadas = descartadas
    e.guardadas = guardadas
    throw e
  }
  return {descartadas: descartadas, guardadas: guardadas}
}

export async function conferirFila(usuarioId: string){
  const dono = await lerInfo('dono_fila')
  if(!dono) return {guardadas: 0, apagadas: 0}
  const total = await contar('pending_mutations')
  if(usuarioId && dono == usuarioId){
    await apagarInfo('dono_fila')
    return {guardadas: total, apagadas: 0}
  }
  await zerarBanco()
  return {guardadas: 0, apagadas: total}
}

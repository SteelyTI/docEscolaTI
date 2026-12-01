import { zerarBanco, contar } from './banco'
import { apagarChaves } from './secureStorage'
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
  encerrarSessao()
  await passo('esquecer o aparelho das notificações', esquecerAparelho, erros)
  await passo('apagar as chaves', apagarChaves, erros)
  await passo('apagar o banco', zerarBanco, erros)
  if(erros.length > 0){
    const e: any = new Error('Não deu para limpar tudo do aparelho: ' + erros.map(x => x.passo + ' (' + x.mensagem + ')').join('; '))
    e.erros = erros
    e.descartadas = descartadas
    throw e
  }
  return {descartadas: descartadas}
}

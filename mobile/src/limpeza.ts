import { zerarBanco } from './banco'
import { apagarChaves } from './secureStorage'
import { esquecerAparelho } from './notificacoes'

export async function limparAparelho(){
  const passos: any[] = [['aparelho', esquecerAparelho], ['chaves', apagarChaves], ['banco', zerarBanco]]
  const falhas: string[] = []
  for(const [nome, passo] of passos){
    try{
      await passo()
    }catch(e){
      falhas.push(nome)
      console.warn('erro ao limpar ' + nome, e)
    }
  }
  return falhas
}

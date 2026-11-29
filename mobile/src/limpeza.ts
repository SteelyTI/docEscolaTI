import { zerarBanco } from './banco'
import { apagarChaves } from './secureStorage'
import { esquecerAparelho } from './notificacoes'

export async function limparAparelho(){
  await esquecerAparelho()
  await apagarChaves()
  try{
    await zerarBanco()
  }catch(e){
  }
}

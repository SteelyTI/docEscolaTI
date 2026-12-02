import { createContext, useContext, useEffect, useState } from 'react'
import { URL_API, chamar, lerResposta, renovarToken, quandoExpirar } from './api'
import { lerAccess, lerRefresh, salvarTokens, salvarChavePublica } from './secureStorage'
import { limparAparelho } from './limpeza'
import { ligarSincronizacao, sincronizar } from './sincronizar'
import { atualizarChave } from './qr'
import { esquecerEnvios } from './video'
import { esquecerTempoReal } from './tempoReal'

const SessaoContext = createContext<any>(null)

export function comNome(usuario: any){
  if(!usuario || usuario.displayName) return usuario
  const email = usuario.email || ''
  return {...usuario, displayName: email.split('@')[0]}
}

export function SessaoProvider({children}: any){
  const [usuario, setUsuario] = useState<any>(null)
  const [carregando, setCarregando] = useState(true)

  async function limpar(enviarAntes: boolean){
    esquecerEnvios()
    esquecerTempoReal()
    try{
      const r = await limparAparelho({enviarAntes: enviarAntes})
      if(r.descartadas > 0) alert(r.descartadas + ' confirmação(ões) de entrega não chegaram ao servidor antes de sair e foram apagadas do aparelho. Confirme a entrega de novo.')
    }catch(e: any){
      alert(e.message || 'Não deu para limpar o aparelho.')
    }
  }

  useEffect(()=>{
    quandoExpirar(async ()=>{
      await limpar(false)
      setUsuario(null)
    })
    iniciar()
  }, [])

  useEffect(()=>{
    if(!usuario) return
    sincronizar().catch(()=>{})
    const desligar = ligarSincronizacao()
    return desligar
  }, [usuario])

  async function iniciar(){
    try{
      const access = await lerAccess()
      const refresh = await lerRefresh()
      if(!access && !refresh){
        setCarregando(false)
        return
      }
      if(!access){
        const resultado = await renovarToken()
        if(resultado != 'ok'){
          if(resultado == 'invalido') await limpar(false)
          setCarregando(false)
          return
        }
      }
      const res = await chamar('/me')
      if(res.ok) setUsuario(comNome(await lerResposta(res)))
    }catch(e){
      alert('erro ao abrir sua sessão, entre de novo')
    }
    setCarregando(false)
  }

  async function entrar(dados: any){
    await salvarTokens(dados.accessToken, dados.refreshToken)
    if(dados.qrPublicKey && dados.qrKeyId){
      try{
        await salvarChavePublica(dados.qrPublicKey, dados.qrKeyId)
      }catch(e: any){
        alert('Não deu para guardar a chave do QR de entrega (' + e.message + '). Para ler o QR sem internet, entre de novo com internet.')
      }
    }
    atualizarChave()
    setUsuario(comNome(dados.user))
  }

  async function sair(){
    const access = await lerAccess()
    const refresh = await lerRefresh()
    await limpar(true)
    setUsuario(null)
    const h: any = {'Content-Type': 'application/json'}
    if(access) h.Authorization = 'Bearer ' + access
    fetch(URL_API + '/auth/logout', {method: 'POST', headers: h, body: JSON.stringify({refreshToken: refresh})}).catch(()=>{})
  }

  return (
    <SessaoContext.Provider value={{usuario, carregando, entrar, sair, setUsuario}}>
      {children}
    </SessaoContext.Provider>
  )
}

export function useSessao(){
  return useContext(SessaoContext)
}

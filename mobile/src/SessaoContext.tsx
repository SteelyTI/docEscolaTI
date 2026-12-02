import { createContext, useContext, useEffect, useState } from 'react'
import NetInfo from '@react-native-community/netinfo'
import { URL_API, chamar, lerResposta, renovarToken, quandoExpirar } from './api'
import { lerAccess, lerRefresh, salvarTokens, salvarChavePublica, salvarUsuario, lerUsuario } from './secureStorage'
import { limparAparelho, conferirFila } from './limpeza'
import { ligarSincronizacao, sincronizar } from './sincronizar'
import { atualizarChave } from './qr'
import { esquecerEnvios } from './video'
import { esquecerTempoReal } from './tempoReal'

const SessaoContext = createContext<any>(null)

export const TEMPO_REVER_SESSAO = 30000

export function comNome(usuario: any){
  if(!usuario || usuario.displayName) return usuario
  const email = usuario.email || ''
  return {...usuario, displayName: email.split('@')[0]}
}

export function SessaoProvider({children}: any){
  const [usuario, setUsuario] = useState<any>(null)
  const [carregando, setCarregando] = useState(true)
  const [semRede, setSemRede] = useState(false)

  async function limpar(enviarAntes: boolean){
    esquecerEnvios()
    esquecerTempoReal()
    try{
      const r = await limparAparelho({enviarAntes: enviarAntes, guardarFila: !enviarAntes})
      if(r.guardadas > 0) alert('Sua sessão expirou. ' + r.guardadas + ' confirmação(ões) de entrega ainda não chegaram ao servidor e ficaram guardadas no aparelho. Entre de novo com a mesma conta para enviar.')
      if(r.descartadas > 0) alert(r.descartadas + ' confirmação(ões) de entrega não chegaram ao servidor antes de sair e foram apagadas do aparelho. Confirme a entrega de novo.')
    }catch(e: any){
      alert(e.message || 'Não deu para limpar o aparelho.')
    }
  }

  useEffect(()=>{
    quandoExpirar(async ()=>{
      await limpar(false)
      setSemRede(false)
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

  useEffect(()=>{
    if(usuario) salvarUsuario(usuario).catch(()=>{})
  }, [usuario])

  useEffect(()=>{
    if(!semRede) return
    let parado = false
    async function tentarDeNovo(){
      try{
        const res = await chamar('/me')
        if(parado || !res.ok) return
        const dados = await lerResposta(res)
        if(parado) return
        setUsuario(comNome(dados))
        setSemRede(false)
      }catch(e){
        return
      }
    }
    const relogio = setInterval(tentarDeNovo, TEMPO_REVER_SESSAO)
    const desligar = NetInfo.addEventListener((estado)=>{
      if(estado.isConnected) tentarDeNovo()
    })
    return ()=>{
      parado = true
      clearInterval(relogio)
      if(desligar) desligar()
    }
  }, [semRede])

  async function abrirSemRede(){
    const guardado = await lerUsuario()
    if(!guardado) return false
    setUsuario(guardado)
    setSemRede(true)
    return true
  }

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
          else await abrirSemRede()
          setCarregando(false)
          return
        }
      }
      const res = await chamar('/me')
      if(res.ok){
        setUsuario(comNome(await lerResposta(res)))
        atualizarChave()
      }else if(res.status == 401 || res.status >= 500) await abrirSemRede()
    }catch(e){
      const abriu = await abrirSemRede()
      if(!abriu) alert('erro ao abrir sua sessão, entre de novo')
    }
    setCarregando(false)
  }

  function atualizarUsuario(novo: any){
    setUsuario((atual: any)=> atual ? {...atual, ...novo} : atual)
  }

  async function entrar(dados: any){
    const fila = await conferirFila(dados.user && dados.user.id)
    if(fila.apagadas > 0) alert(fila.apagadas + ' confirmação(ões) de entrega guardadas eram de outra conta e foram apagadas do aparelho. Quem leu o QR precisa confirmar a entrega de novo.')
    await salvarTokens(dados.accessToken, dados.refreshToken)
    if(dados.qrPublicKey && dados.qrKeyId){
      try{
        await salvarChavePublica(dados.qrPublicKey, dados.qrKeyId)
      }catch(e: any){
        alert('Não deu para guardar a chave do QR de entrega (' + e.message + '). Para ler o QR sem internet, entre de novo com internet.')
      }
    }
    atualizarChave()
    setSemRede(false)
    setUsuario(comNome(dados.user))
  }

  async function sair(){
    const access = await lerAccess()
    const refresh = await lerRefresh()
    await limpar(true)
    setSemRede(false)
    setUsuario(null)
    const h: any = {'Content-Type': 'application/json'}
    if(access) h.Authorization = 'Bearer ' + access
    fetch(URL_API + '/auth/logout', {method: 'POST', headers: h, credentials: 'include', body: JSON.stringify(refresh ? {refreshToken: refresh} : {})}).catch(()=>{})
  }

  return (
    <SessaoContext.Provider value={{usuario, carregando, semRede, entrar, sair, setUsuario, atualizarUsuario}}>
      {children}
    </SessaoContext.Provider>
  )
}

export function useSessao(){
  return useContext(SessaoContext)
}

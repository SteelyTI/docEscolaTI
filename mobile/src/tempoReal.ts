import { RealtimeClient } from '@supabase/realtime-js'
import { SUPABASE_URL, SUPABASE_ANON_KEY, USAR_MOCK } from './config'
import { lerAccess } from './secureStorage'

export const SEM_CONFIG = 'SEM_CONFIG'
export const CONSULTA_SEM_REALTIME = 5000
export const CONSULTA_AO_VIVO = 30000

let cliente: any = null

export function enderecoRealtime(url: string){
  return url.replace(/\/+$/, '').replace(/^http/, 'ws') + '/realtime/v1'
}

export function temRealtime(){
  return !USAR_MOCK && !!SUPABASE_URL && !!SUPABASE_ANON_KEY
}

async function tokenAtual(){
  try{
    return (await lerAccess()) || null
  }catch(e){
    return null
  }
}

function pegarCliente(){
  if(!temRealtime()) return null
  if(!cliente) cliente = new RealtimeClient(enderecoRealtime(SUPABASE_URL), {params: {apikey: SUPABASE_ANON_KEY}, accessToken: tokenAtual})
  return cliente
}

export function ouvirLeilao(id: string, aoMudar: any, aoTrocarEstado: any){
  const c = pegarCliente()
  if(!c){
    aoTrocarEstado(SEM_CONFIG)
    return ()=>{}
  }
  let canal: any = null
  let parado = false

  async function ligar(){
    try{
      await c.setAuth()
    }catch(e: any){
      console.warn('não deu para mandar o token ao Realtime: ' + ((e && e.message) || 'erro'))
    }
    if(parado || cliente !== c) return
    canal = c.channel('leilao:' + id)
      .on('postgres_changes', {event: 'UPDATE', schema: 'public', table: 'auctions', filter: 'id=eq.' + id}, ()=> aoMudar('leilao'))
      .on('postgres_changes', {event: 'INSERT', schema: 'public', table: 'bids', filter: 'auction_id=eq.' + id}, ()=> aoMudar('lance'))
      .subscribe((estado: string)=>{
        if(!parado) aoTrocarEstado(estado)
      })
  }

  ligar().catch((e: any)=>{
    console.warn('não deu para ouvir o leilão: ' + ((e && e.message) || 'erro'))
    if(!parado) aoTrocarEstado('CHANNEL_ERROR')
  })

  return ()=>{
    parado = true
    if(canal) c.removeChannel(canal).catch(()=>{})
  }
}

export function esquecerTempoReal(){
  if(!cliente) return
  const antigo = cliente
  cliente = null
  antigo.removeAllChannels().catch(()=>{}).then(()=> antigo.disconnect()).catch(()=>{})
}

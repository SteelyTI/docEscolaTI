const mockCanais: any[] = []
const mockClientes: any[] = []

jest.mock('@supabase/realtime-js', ()=> ({
  RealtimeClient: jest.fn().mockImplementation((endereco: string, opcoes: any)=>{
    const cliente: any = {
      endereco: endereco,
      opcoes: opcoes,
      setAuth: jest.fn(async ()=> undefined),
      removeChannel: jest.fn(async ()=> 'ok'),
      removeAllChannels: jest.fn(async ()=> []),
      disconnect: jest.fn(async ()=> 'ok'),
      channel: jest.fn((nome: string)=>{
        const canal: any = {nome: nome, ouvintes: [], aoEstado: null}
        canal.on = jest.fn((tipo: string, filtro: any, funcao: any)=>{
          canal.ouvintes.push({tipo, filtro, funcao})
          return canal
        })
        canal.subscribe = jest.fn((funcao: any)=>{
          canal.aoEstado = funcao
          return canal
        })
        mockCanais.push(canal)
        return canal
      }),
    }
    mockClientes.push(cliente)
    return cliente
  }),
}))

jest.mock('../src/secureStorage', ()=> ({
  lerAccess: jest.fn(async ()=> 'token-de-teste'),
}))

let mockConfig: any = {}
jest.mock('../src/config', ()=> ({
  get SUPABASE_URL(){ return mockConfig.url },
  get SUPABASE_ANON_KEY(){ return mockConfig.chave },
  get USAR_MOCK(){ return mockConfig.mock },
}))

import { ouvirLeilao, enderecoRealtime, esquecerTempoReal, SEM_CONFIG } from '../src/tempoReal'

async function esperar(){
  for(let i = 0; i < 5; i++) await Promise.resolve()
}

beforeEach(()=>{
  mockCanais.length = 0
  mockClientes.length = 0
  mockConfig = {url: 'https://projeto.supabase.co', chave: 'anon-de-teste', mock: false}
  esquecerTempoReal()
})

it('monta o endereco do websocket do Supabase', ()=>{
  expect(enderecoRealtime('https://projeto.supabase.co')).toBe('wss://projeto.supabase.co/realtime/v1')
  expect(enderecoRealtime('http://10.0.2.2:54321/')).toBe('ws://10.0.2.2:54321/realtime/v1')
})

it('sem configuracao ou com o mock ligado nao abre conexao', ()=>{
  const estados: string[] = []
  mockConfig = {url: '', chave: '', mock: false}
  ouvirLeilao('a1', jest.fn(), (e: string)=> estados.push(e))
  mockConfig = {url: 'https://projeto.supabase.co', chave: 'anon-de-teste', mock: true}
  ouvirLeilao('a1', jest.fn(), (e: string)=> estados.push(e))
  expect(estados).toEqual([SEM_CONFIG, SEM_CONFIG])
  expect(mockClientes.length).toBe(0)
})

it('assina a linha do leilao e os lances novos com o token do usuario', async ()=>{
  const mudou = jest.fn()
  const estados: string[] = []
  ouvirLeilao('a1', mudou, (e: string)=> estados.push(e))
  await esperar()
  const cliente = mockClientes[0]
  expect(cliente.endereco).toBe('wss://projeto.supabase.co/realtime/v1')
  expect(cliente.opcoes.params).toEqual({apikey: 'anon-de-teste'})
  expect(await cliente.opcoes.accessToken()).toBe('token-de-teste')
  expect(cliente.setAuth).toHaveBeenCalled()
  const canal = mockCanais[0]
  expect(canal.nome).toBe('leilao:a1')
  expect(canal.ouvintes.map((o: any)=> o.filtro)).toEqual([
    {event: 'UPDATE', schema: 'public', table: 'auctions', filter: 'id=eq.a1'},
    {event: 'INSERT', schema: 'public', table: 'bids', filter: 'auction_id=eq.a1'},
  ])
  canal.aoEstado('SUBSCRIBED')
  canal.ouvintes[0].funcao({new: {id: 'a1'}})
  canal.ouvintes[1].funcao({new: {auction_id: 'a1'}})
  expect(estados).toEqual(['SUBSCRIBED'])
  expect(mudou.mock.calls).toEqual([['leilao'], ['lance']])
})

it('ao sair da tela fecha o canal e ignora o aviso de fechado', async ()=>{
  const estados: string[] = []
  const desligar = ouvirLeilao('a1', jest.fn(), (e: string)=> estados.push(e))
  await esperar()
  desligar()
  mockCanais[0].aoEstado('CLOSED')
  expect(mockClientes[0].removeChannel).toHaveBeenCalledWith(mockCanais[0])
  expect(estados).toEqual([])
})

it('sair antes de conectar nao abre o canal', async ()=>{
  const desligar = ouvirLeilao('a1', jest.fn(), jest.fn())
  desligar()
  await esperar()
  expect(mockCanais.length).toBe(0)
})

it('no logout desconecta e o proximo leilao abre um cliente novo', async ()=>{
  ouvirLeilao('a1', jest.fn(), jest.fn())
  await esperar()
  const antigo = mockClientes[0]
  esquecerTempoReal()
  await esperar()
  expect(antigo.removeAllChannels).toHaveBeenCalled()
  expect(antigo.disconnect).toHaveBeenCalled()
  ouvirLeilao('a2', jest.fn(), jest.fn())
  expect(mockClientes.length).toBe(2)
})

it('se o canal nao abre avisa erro e a tela segue consultando', async ()=>{
  const estados: string[] = []
  ouvirLeilao('a1', jest.fn(), (e: string)=> estados.push(e))
  mockClientes[0].channel.mockImplementationOnce(()=>{ throw new Error('topico repetido') })
  const aviso = jest.spyOn(console, 'warn').mockImplementation(()=>{})
  await esperar()
  expect(estados).toEqual(['CHANNEL_ERROR'])
  aviso.mockRestore()
})

it('logout no meio da conexao nao abre canal no cliente antigo', async ()=>{
  ouvirLeilao('a1', jest.fn(), jest.fn())
  esquecerTempoReal()
  await esperar()
  expect(mockCanais.length).toBe(0)
})

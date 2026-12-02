import { render, screen, waitFor, act } from '@testing-library/react-native'
import { Text } from 'react-native'
import { SessaoProvider, useSessao, comNome } from '../src/SessaoContext'
import { chamar, TEMPO_LIMITE } from '../src/api'
import { ligarPerfilCompleto, resetarMock } from '../src/mock'
import { salvarTokens, lerAccess, apagarChaves, salvarUsuario, lerUsuario } from '../src/secureStorage'
import NetInfo from '@react-native-community/netinfo'

const mockReplace = jest.fn()
jest.mock('expo-router', ()=> ({
  router: {replace: (r: any)=> mockReplace(r)},
}))

beforeEach(async ()=>{
  resetarMock()
  ligarPerfilCompleto()
  jest.clearAllMocks()
  await apagarChaves()
})

function Mostra(){
  const {usuario, carregando} = useSessao()
  if(carregando) return <Text>carregando</Text>
  return <Text>{usuario ? 'logado ' + usuario.id : 'deslogado'}</Text>
}

it('sem token fica deslogado', async ()=>{
  await render(<SessaoProvider><Mostra/></SessaoProvider>)
  expect(await screen.findByText('deslogado')).toBeTruthy()
})

it('com token abre a sessao', async ()=>{
  await salvarTokens('access-mock-1', 'refresh-mock-1')
  await render(<SessaoProvider><Mostra/></SessaoProvider>)
  expect(await screen.findByText('logado u1')).toBeTruthy()
})

it('so com refresh renova e abre', async ()=>{
  await salvarTokens('access-velho', 'refresh-mock-1')
  await apagarChaves()
  await salvarTokens('', 'refresh-mock-1')
  await render(<SessaoProvider><Mostra/></SessaoProvider>)
  expect(await screen.findByText('logado u1')).toBeTruthy()
  expect(await lerAccess()).toMatch(/^access-mock/)
})

it('chamar renova o token quando da 401', async ()=>{
  await salvarTokens('access-velho', 'refresh-mock-1')
  const res = await chamar('/me/profile')
  expect(res.status).toBe(200)
  expect(await lerAccess()).toMatch(/^access-mock/)
})

it('chamar limpa e manda pro login se o refresh falhar', async ()=>{
  await salvarTokens('access-velho', 'refresh-velho')
  const res = await chamar('/me/profile')
  expect(res.status).toBe(401)
  expect(await lerAccess()).toBeNull()
  expect(mockReplace).toHaveBeenCalledWith('/login')
})

it('refresh que nao existe no backend (404) encerra a sessao', async ()=>{
  await salvarTokens('access-velho', 'refresh-mock-1')
  const original = globalThis.fetch
  globalThis.fetch = (async (url: any, opcoes: any)=>{
    if(String(url).includes('/auth/refresh')) return new Response(JSON.stringify({code: 'NOT_FOUND', detail: 'Not Found'}), {status: 404})
    return original(url, opcoes)
  }) as any
  const res = await chamar('/me/profile')
  globalThis.fetch = original
  expect(res.status).toBe(401)
  expect(await lerAccess()).toBeNull()
  expect(mockReplace).toHaveBeenCalledWith('/login')
})

it('refresh que da 500 nao apaga nada', async ()=>{
  await salvarTokens('access-velho', 'refresh-mock-1')
  const original = globalThis.fetch
  globalThis.fetch = (async (url: any, opcoes: any)=>{
    if(String(url).includes('/auth/refresh')) return new Response('{}', {status: 500})
    return original(url, opcoes)
  }) as any
  const res = await chamar('/me/profile')
  globalThis.fetch = original
  expect(res.status).toBe(401)
  expect(await lerAccess()).toBe('access-velho')
  expect(mockReplace).not.toHaveBeenCalled()
})

it('/me do backend sem displayName usa o comeco do e-mail', async ()=>{
  await salvarTokens('access-mock-1', 'refresh-mock-1')
  const original = globalThis.fetch
  globalThis.fetch = (async (url: any, opcoes: any)=>{
    if(String(url).endsWith('/me')) return new Response(JSON.stringify({id: 'u1', email: 'joana.silva@exemplo.com', role: 'USER'}), {status: 200})
    return original(url, opcoes)
  }) as any
  function MostraNome(){
    const {usuario, carregando} = useSessao()
    if(carregando || !usuario) return <Text>carregando</Text>
    return <Text>{'ola ' + usuario.displayName}</Text>
  }
  await render(<SessaoProvider><MostraNome/></SessaoProvider>)
  expect(await screen.findByText('ola joana.silva')).toBeTruthy()
  globalThis.fetch = original
})

it('comNome mantem o displayName quando vem', ()=>{
  expect(comNome({id: 'u1', displayName: 'Ana P.', email: 'ana@exemplo.com'}).displayName).toBe('Ana P.')
  expect(comNome({id: 'u1', email: 'ana@exemplo.com'}).displayName).toBe('ana')
  expect(comNome({id: 'u1'}).displayName).toBe('')
  expect(comNome(null)).toBeNull()
})

it('refresh sem internet nao apaga nada', async ()=>{
  await salvarTokens('access-velho', 'refresh-mock-1')
  const original = globalThis.fetch
  globalThis.fetch = (async (url: any, opcoes: any)=>{
    if(String(url).includes('/auth/refresh')) throw new Error('sem rede')
    return original(url, opcoes)
  }) as any
  const res = await chamar('/me/profile')
  globalThis.fetch = original
  expect(res.status).toBe(401)
  expect(await lerAccess()).toBe('access-velho')
  expect(mockReplace).not.toHaveBeenCalled()
})

it('duas 401 juntas fazem um refresh so', async ()=>{
  await salvarTokens('access-velho', 'refresh-mock-1')
  const original = globalThis.fetch
  let refreshs = 0
  globalThis.fetch = (async (url: any, opcoes: any)=>{
    if(String(url).includes('/auth/refresh')) refreshs++
    return original(url, opcoes)
  }) as any
  const [a, b] = await Promise.all([chamar('/me/profile'), chamar('/me/security')])
  globalThis.fetch = original
  expect(a.status).toBe(200)
  expect(b.status).toBe(200)
  expect(refreshs).toBe(1)
})

it('sair apaga o aparelho na hora', async ()=>{
  await salvarTokens('access-mock-1', 'refresh-mock-1')
  let sairFn: any = null
  function Pega(){
    const s = useSessao()
    sairFn = s.sair
    return <Text>{s.usuario ? 'logado' : 'fora'}</Text>
  }
  await render(<SessaoProvider><Pega/></SessaoProvider>)
  await screen.findByText('logado')
  await sairFn()
  await waitFor(()=> expect(screen.getByText('fora')).toBeTruthy())
  expect(await lerAccess()).toBeNull()
})

it('chamada que nao responde desiste depois do tempo limite', async ()=>{
  jest.useFakeTimers()
  const original = globalThis.fetch
  globalThis.fetch = jest.fn((url: any, opcoes: any)=> new Promise((_, rejeitar)=>{
    if(!opcoes.signal) return
    opcoes.signal.addEventListener('abort', ()=> rejeitar(new Error('AbortError')))
  })) as any
  const pedido = chamar('/me')
  const resultado = pedido.then(()=> 'respondeu', ()=> 'desistiu')
  await jest.advanceTimersByTimeAsync(TEMPO_LIMITE + 10)
  expect(await resultado).toBe('desistiu')
  globalThis.fetch = original
  jest.useRealTimers()
})

it('envio de arquivo nao desiste no tempo limite', async ()=>{
  jest.useFakeTimers()
  const original = globalThis.fetch
  let responder: any = null
  globalThis.fetch = jest.fn((url: any, opcoes: any)=> new Promise((resolver, rejeitar)=>{
    responder = resolver
    if(opcoes.signal) opcoes.signal.addEventListener('abort', ()=> rejeitar(new Error('AbortError')))
  })) as any
  const form = new FormData()
  form.append('purpose', 'DISPUTE_EVIDENCE')
  const pedido = chamar('/media', {method: 'POST', body: form}, false)
  const resultado = pedido.then(()=> 'respondeu', ()=> 'desistiu')
  await jest.advanceTimersByTimeAsync(TEMPO_LIMITE * 4)
  responder(new Response('{}', {status: 201}))
  expect(await resultado).toBe('respondeu')
  globalThis.fetch = original
  jest.useRealTimers()
})

function MostraOffline(){
  const {usuario, carregando, semRede} = useSessao()
  if(carregando) return <Text>carregando</Text>
  return <Text>{usuario ? usuario.displayName + (semRede ? ' sem rede' : '') : 'deslogado'}</Text>
}

it('guarda so o usuario minimo no cofre depois de abrir a sessao', async ()=>{
  await salvarTokens('access-mock-1', 'refresh-mock-1')
  await render(<SessaoProvider><MostraOffline/></SessaoProvider>)
  await screen.findByText('Usuário Teste')
  await waitFor(async ()=> expect(await lerUsuario()).toEqual({id: 'u1', displayName: 'Usuário Teste', avatarUrl: null, role: 'authenticated'}))
})

it('sem internet abre com o usuario guardado e tenta o /me de novo quando a rede volta', async ()=>{
  await salvarTokens('access-mock-1', 'refresh-mock-1')
  await salvarUsuario({id: 'u1', displayName: 'Nome Antigo', email: 'teste@steely.dev'})
  expect(await lerUsuario()).toEqual({id: 'u1', displayName: 'Nome Antigo', avatarUrl: null, role: null})
  const original = globalThis.fetch
  globalThis.fetch = (async ()=>{ throw new Error('sem rede') }) as any
  await render(<SessaoProvider><MostraOffline/></SessaoProvider>)
  expect(await screen.findByText('Nome Antigo sem rede')).toBeTruthy()
  expect(await lerAccess()).toBe('access-mock-1')
  expect(mockReplace).not.toHaveBeenCalled()
  globalThis.fetch = original
  const ouvintes = (NetInfo.addEventListener as any).mock.calls.map((c: any)=> c[0])
  await act(async ()=>{ for(const o of ouvintes) o({isConnected: true}) })
  expect(await screen.findByText('Usuário Teste')).toBeTruthy()
})

it('/me com 503 e usuario guardado tambem abre sem rede', async ()=>{
  await salvarTokens('access-mock-1', 'refresh-mock-1')
  await salvarUsuario({id: 'u1', displayName: 'Nome Antigo'})
  const original = globalThis.fetch
  globalThis.fetch = (async (url: any, opcoes: any)=>{
    if(String(url).endsWith('/me')) return new Response('{}', {status: 503})
    return original(url, opcoes)
  }) as any
  await render(<SessaoProvider><MostraOffline/></SessaoProvider>)
  expect(await screen.findByText('Nome Antigo sem rede')).toBeTruthy()
  globalThis.fetch = original
})

it('so com refresh e sem internet abre com o usuario guardado', async ()=>{
  await salvarTokens('', 'refresh-mock-1')
  await salvarUsuario({id: 'u1', displayName: 'Nome Antigo'})
  const original = globalThis.fetch
  globalThis.fetch = (async ()=>{ throw new Error('sem rede') }) as any
  await render(<SessaoProvider><MostraOffline/></SessaoProvider>)
  expect(await screen.findByText('Nome Antigo sem rede')).toBeTruthy()
  globalThis.fetch = original
})

it('refresh recusado na abertura nao usa o usuario guardado', async ()=>{
  await salvarTokens('access-velho', 'refresh-velho')
  await salvarUsuario({id: 'u1', displayName: 'Nome Antigo'})
  await render(<SessaoProvider><MostraOffline/></SessaoProvider>)
  expect(await screen.findByText('deslogado')).toBeTruthy()
  expect(await lerUsuario()).toBeNull()
})

it('sair apaga o usuario guardado', async ()=>{
  await salvarTokens('access-mock-1', 'refresh-mock-1')
  let sairFn: any = null
  function Pega(){
    const s = useSessao()
    sairFn = s.sair
    return <Text>{s.usuario ? 'logado' : 'fora'}</Text>
  }
  await render(<SessaoProvider><Pega/></SessaoProvider>)
  await screen.findByText('logado')
  await waitFor(async ()=> expect(await lerUsuario()).not.toBeNull())
  await sairFn()
  await waitFor(()=> expect(screen.getByText('fora')).toBeTruthy())
  expect(await lerUsuario()).toBeNull()
})

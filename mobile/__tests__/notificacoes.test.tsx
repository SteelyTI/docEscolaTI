import { render, screen, fireEvent, waitFor } from '@testing-library/react-native'
import * as Notifications from 'expo-notifications'
import Notificacoes from '../app/notificacoes'
import Inicio from '../app/(abas)/inicio'
import { resetarMock } from '../src/mock'
import { pegarAparelhos, pegarAvisos } from '../src/mockAvisos'
import { Platform } from 'react-native'
import Constants from 'expo-constants'
import { rotaValida, rotaDoAviso, abrirAviso, registrarAparelho, esquecerAparelho, ligarAvisos, semPushPorque } from '../src/notificacoes'
import { URL_API } from '../src/config'

const mockPush = jest.fn()
const mockReplace = jest.fn()
const mockRouterPush = jest.fn()
jest.mock('expo-router', ()=> {
  const React = require('react')
  return {
    router: {replace: jest.fn(), push: (r: any)=> mockRouterPush(r)},
    useRouter: ()=> ({push: mockPush, replace: mockReplace, back: jest.fn()}),
    useFocusEffect: (f: any)=> React.useEffect(()=>{ f() }, []),
  }
})

jest.mock('expo-notifications', ()=> ({
  AndroidImportance: {HIGH: 4},
  getPermissionsAsync: jest.fn(),
  requestPermissionsAsync: jest.fn(),
  getExpoPushTokenAsync: jest.fn(),
  setNotificationChannelAsync: jest.fn(async ()=> null),
  setNotificationHandler: jest.fn(),
  addNotificationResponseReceivedListener: jest.fn(()=> ({remove: jest.fn()})),
  addPushTokenListener: jest.fn(()=> ({remove: jest.fn()})),
  getLastNotificationResponseAsync: jest.fn(async ()=> null),
}))

jest.mock('../src/SessaoContext', ()=> ({
  useSessao: ()=> ({usuario: {id: 'u1', displayName: 'Usuário Teste'}}),
}))

const avisos: any = Notifications

beforeEach(()=>{
  resetarMock()
  jest.clearAllMocks()
  avisos.getPermissionsAsync.mockResolvedValue({granted: true})
  avisos.requestPermissionsAsync.mockResolvedValue({granted: true})
  avisos.getExpoPushTokenAsync.mockResolvedValue({data: 'ExponentPushToken[teste123]'})
})

async function contar(){
  const res = await fetch(URL_API + '/notifications?limit=1')
  const dados = await res.json()
  return dados.unreadCount
}

it('lista as notificacoes agrupadas e destaca as nao lidas', async ()=>{
  const meioDia = new Date()
  meioDia.setHours(12, 0, 0, 0)
  const relogio = jest.spyOn(Date, 'now').mockReturnValue(meioDia.getTime())
  resetarMock()
  relogio.mockRestore()
  await render(<Notificacoes/>)
  expect(await screen.findByText('Nova proposta recebida')).toBeTruthy()
  expect(screen.getByText('Hoje')).toBeTruthy()
  expect(screen.getByText('Ontem')).toBeTruthy()
  expect(screen.getByText('Esta semana')).toBeTruthy()
  expect(screen.getByText('3')).toBeTruthy()
  expect(screen.getByRole('button', {name: /^Não lida\. Nova mensagem/})).toBeTruthy()
  expect(screen.getByRole('button', {name: /^Anúncio publicado/})).toBeTruthy()
})

it('tocar marca como lida e abre a proposta', async ()=>{
  await render(<Notificacoes/>)
  await fireEvent.press(await screen.findByRole('button', {name: /^Não lida\. Nova proposta recebida/}))
  expect(mockPush).toHaveBeenCalledWith('/propostas')
  expect(screen.getByRole('button', {name: /^Nova proposta recebida/})).toBeTruthy()
  await waitFor(async ()=> expect(await contar()).toBe(2))
})

it('abre o encontro e a conversa pela referencia da notificacao', async ()=>{
  await render(<Notificacoes/>)
  await fireEvent.press(await screen.findByRole('button', {name: /Confirme o encontro/}))
  expect(mockPush).toHaveBeenCalledWith('/encontro/mt1')
  await fireEvent.press(screen.getByRole('button', {name: /Nova mensagem/}))
  expect(mockPush).toHaveBeenCalledWith('/conversa/t1')
})

it('abre o pedido e o anuncio pela referencia da notificacao', async ()=>{
  await render(<Notificacoes/>)
  await fireEvent.press(await screen.findByRole('button', {name: /^Entrega confirmada/}))
  expect(mockPush).toHaveBeenCalledWith('/pedidos/o2')
  await fireEvent.press(screen.getByRole('button', {name: /^Anúncio publicado/}))
  expect(mockPush).toHaveBeenCalledWith('/detalhes/a1')
})

it('notificacao sem referencia marca como lida e nao sai da tela', async ()=>{
  pegarAvisos().find((n: any)=> n.id == 'n6').readAt = null
  const espiao = jest.spyOn(globalThis, 'fetch')
  await render(<Notificacoes/>)
  await screen.findByText('Nova proposta recebida')
  await fireEvent.press(screen.getByRole('tab', {name: 'Conta'}))
  await fireEvent.press(await screen.findByRole('button', {name: /^Não lida\. Novo acesso à sua conta/}))
  expect(screen.getByRole('button', {name: /^Novo acesso à sua conta/})).toBeTruthy()
  expect(mockPush).not.toHaveBeenCalled()
  await waitFor(()=> expect(espiao.mock.calls.some((c: any)=> String(c[0]).endsWith('/notifications/n6/read') && c[1] && c[1].method == 'POST')).toBe(true))
  await waitFor(()=> expect(pegarAvisos().find((n: any)=> n.id == 'n6').readAt).toBeTruthy())
  espiao.mockRestore()
})

it('calcula a tela pelo referenceType e pelo referenceId do backend', ()=>{
  expect(rotaDoAviso({referenceType: 'PROPOSAL', referenceId: 'p1'})).toBe('/propostas')
  expect(rotaDoAviso({referenceType: 'ORDER', referenceId: 'o1'})).toBe('/pedidos/o1')
  expect(rotaDoAviso({referenceType: 'MEETUP', referenceId: 'mt1'})).toBe('/encontro/mt1')
  expect(rotaDoAviso({referenceType: 'CHAT', referenceId: 't1'})).toBe('/conversa/t1')
  expect(rotaDoAviso({referenceType: 'OFFER', referenceId: 'v1'})).toBe('/detalhes/v1')
  expect(rotaDoAviso({referenceType: 'AUCTION', referenceId: 'lv4'})).toBeNull()
  expect(rotaDoAviso({referenceType: null, referenceId: null})).toBeNull()
  expect(rotaDoAviso({referenceType: 'ORDER', referenceId: null})).toBeNull()
  expect(rotaDoAviso({referenceType: 'ORDER', referenceId: '../perfil'})).toBeNull()
  expect(rotaDoAviso({route: '/conversa/t1'})).toBeNull()
  expect(rotaDoAviso(null)).toBeNull()
})

it('o mock devolve os campos do NotificationOut e as categorias do backend', async ()=>{
  const res = await fetch(URL_API + '/notifications?limit=50')
  const dados = await res.json()
  expect(Object.keys(dados.data[0]).sort()).toEqual(['body', 'category', 'createdAt', 'id', 'readAt', 'referenceId', 'referenceType', 'title', 'type'])
  dados.data.forEach((n: any)=> expect(['NEGOCIACOES', 'ANUNCIOS', 'CONTA']).toContain(n.category))
  const anuncios = await (await fetch(URL_API + '/notifications?category=ANUNCIOS')).json()
  expect(anuncios.data.map((n: any)=> n.id)).toEqual(['n4', 'n7'])
  const velha = await fetch(URL_API + '/notifications?category=ACCOUNT')
  expect(velha.status).toBe(422)
})

it('marca todas como lidas', async ()=>{
  await render(<Notificacoes/>)
  await screen.findByText('Nova proposta recebida')
  await fireEvent.press(screen.getByRole('button', {name: 'Marcar todas como lidas'}))
  expect(await screen.findByText('Todas as notificações foram marcadas como lidas.')).toBeTruthy()
  expect(screen.queryByRole('button', {name: 'Marcar todas como lidas'})).toBeNull()
  expect(screen.queryByRole('button', {name: /^Não lida/})).toBeNull()
  expect(await contar()).toBe(0)
})

it('filtra por conta', async ()=>{
  const espiao = jest.spyOn(globalThis, 'fetch')
  await render(<Notificacoes/>)
  await screen.findByText('Nova proposta recebida')
  await fireEvent.press(screen.getByRole('tab', {name: 'Conta'}))
  expect(await screen.findByText('Novo acesso à sua conta')).toBeTruthy()
  expect(screen.queryByText('Nova proposta recebida')).toBeNull()
  expect(espiao.mock.calls.some((c: any)=> String(c[0]).includes('category=CONTA'))).toBe(true)
  espiao.mockRestore()
})

it('mostra erro sem internet e tenta de novo', async ()=>{
  const original = globalThis.fetch
  globalThis.fetch = jest.fn(async ()=>{ throw new Error('offline') }) as any
  await render(<Notificacoes/>)
  expect(await screen.findByText('Sem conexão. Confira a internet.')).toBeTruthy()
  globalThis.fetch = original
  await fireEvent.press(screen.getByRole('button', {name: 'Tentar de novo'}))
  expect(await screen.findByText('Nova proposta recebida')).toBeTruthy()
})

it('pagina a lista com cursor e manda unreadCount fora do meta, como a NotificationPage', async ()=>{
  const res = await fetch(URL_API + '/notifications?limit=3')
  const dados = await res.json()
  expect(dados.data.length).toBe(3)
  expect(dados.meta.hasMore).toBe(true)
  expect(Object.keys(dados.meta).sort()).toEqual(['hasMore', 'limit', 'nextCursor'])
  expect(dados.unreadCount).toBe(3)
  const res2 = await fetch(URL_API + '/notifications?limit=3&cursor=' + dados.meta.nextCursor)
  const dados2 = await res2.json()
  expect(dados2.data[0].id).not.toBe(dados.data[0].id)
  const velha = await fetch(URL_API + '/notifications/unread-count')
  expect(velha.status).not.toBe(200)
  const todas = await fetch(URL_API + '/notifications/read-all', {method: 'POST'})
  expect(await todas.json()).toEqual({updated: 3})
})

it('sino do feed mostra quantas nao lidas tem pelo unreadCount da lista', async ()=>{
  const espiao = jest.spyOn(globalThis, 'fetch')
  await render(<Inicio/>)
  expect(await screen.findByRole('button', {name: 'Notificações, 3 não lidas'})).toBeTruthy()
  expect(espiao.mock.calls.some((c: any)=> String(c[0]).endsWith('/notifications?limit=1'))).toBe(true)
  expect(espiao.mock.calls.some((c: any)=> String(c[0]).includes('unread-count'))).toBe(false)
  espiao.mockRestore()
})

it('so aceita rotas internas conhecidas no push', ()=>{
  expect(rotaValida('/conversa/t1')).toBe('/conversa/t1')
  expect(rotaValida('steely://leilao/lv4')).toBe('/leilao/lv4')
  expect(rotaValida('/detalhes/v1?de=push')).toBe('/detalhes/v1')
  expect(rotaValida('https://site-falso.com/login')).toBeNull()
  expect(rotaValida('/admin')).toBeNull()
  expect(rotaValida('/conversa/../perfil')).toBeNull()
  expect(rotaValida(undefined)).toBeNull()
})

it('toque no push abre a rota ou cai na central', ()=>{
  abrirAviso({notification: {request: {content: {data: {url: '/leilao/lv4'}}}}})
  expect(mockRouterPush).toHaveBeenCalledWith('/leilao/lv4')
  abrirAviso({notification: {request: {content: {data: {url: 'https://site-falso.com'}}}}})
  expect(mockRouterPush).toHaveBeenLastCalledWith('/notificacoes')
})

it('push com notificationId fora do formato nao chama a API e id comprido nao vira rota', async ()=>{
  const original = globalThis.fetch
  const chamadas: string[] = []
  globalThis.fetch = jest.fn(async (url: any)=>{
    chamadas.push(String(url))
    return new Response('{}', {status: 200})
  }) as any
  try{
    for(const id of ['../../me/2fa/recovery-codes?', '%2e%2e%2fme', 'n1/../x', 'a'.repeat(65), 123, {}]){
      abrirAviso({notification: {request: {content: {data: {notificationId: id, url: '/notificacoes'}}}}})
    }
    await new Promise(r => setTimeout(r, 0))
    expect(chamadas).toEqual([])
    abrirAviso({notification: {request: {content: {data: {notificationId: 'n1'}}}}})
    await waitFor(()=> expect(chamadas).toEqual([URL_API + '/notifications/n1/read']))
  }finally{
    globalThis.fetch = original
  }
  expect(rotaValida('/conversa/' + 'a'.repeat(64))).toBe('/conversa/' + 'a'.repeat(64))
  expect(rotaValida('/conversa/' + 'a'.repeat(65))).toBeNull()
  expect(rotaDoAviso({referenceType: 'ORDER', referenceId: 'a'.repeat(65)})).toBeNull()
})

it('registra o token do aparelho e tira no logout', async ()=>{
  expect(await registrarAparelho()).toBe('ExponentPushToken[teste123]')
  expect(pegarAparelhos().length).toBe(1)
  expect(pegarAparelhos()[0].token).toBe('ExponentPushToken[teste123]')
  await esquecerAparelho()
  await waitFor(()=> expect(pegarAparelhos().length).toBe(0))
})

it('sem permissao nao registra e nao quebra', async ()=>{
  avisos.getPermissionsAsync.mockResolvedValue({granted: false})
  avisos.requestPermissionsAsync.mockResolvedValue({granted: false})
  expect(await registrarAparelho()).toBeNull()
  expect(avisos.getExpoPushTokenAsync).not.toHaveBeenCalled()
  expect(pegarAparelhos().length).toBe(0)
})

it('no Expo Go o token falha e o app segue', async ()=>{
  avisos.getExpoPushTokenAsync.mockRejectedValue(new Error('sem projectId'))
  const aviso = jest.spyOn(console, 'warn').mockImplementation(()=>{})
  expect(await registrarAparelho()).toBeNull()
  expect(pegarAparelhos().length).toBe(0)
  expect(semPushPorque()).toBe('Não deu para pegar o token de push: sem projectId')
  aviso.mockRestore()
})

describe('push no development build', ()=>{
  const constantes: any = Constants
  const sistema = Platform.OS
  const ambiente = constantes.executionEnvironment
  const extraOriginal = constantes.expoConfig.extra

  afterEach(()=>{
    Platform.OS = sistema
    constantes.executionEnvironment = ambiente
    constantes.expoConfig.extra = extraOriginal
  })

  it('no Expo Go do Android nem pede o token e explica o motivo', async ()=>{
    Platform.OS = 'android'
    constantes.executionEnvironment = 'storeClient'
    expect(await registrarAparelho()).toBeNull()
    expect(avisos.getPermissionsAsync).not.toHaveBeenCalled()
    expect(avisos.getExpoPushTokenAsync).not.toHaveBeenCalled()
    expect(semPushPorque()).toMatch(/development build/)
  })

  it('no development build do Android cria o canal e manda o projectId do EAS', async ()=>{
    Platform.OS = 'android'
    constantes.executionEnvironment = 'standalone'
    constantes.expoConfig.extra = {eas: {projectId: 'projeto-teste'}}
    expect(await registrarAparelho()).toBe('ExponentPushToken[teste123]')
    expect(avisos.setNotificationChannelAsync).toHaveBeenCalledWith('default', expect.objectContaining({importance: 4}))
    expect(avisos.getExpoPushTokenAsync).toHaveBeenCalledWith({projectId: 'projeto-teste'})
    expect(semPushPorque()).toBe('')
  })

  it('quando o FCM troca o token o aparelho e registrado de novo', async ()=>{
    const desligar = ligarAvisos()
    await waitFor(()=> expect(pegarAparelhos().length).toBe(1))
    const ouvinte = avisos.addPushTokenListener.mock.calls[0][0]
    avisos.getExpoPushTokenAsync.mockResolvedValue({data: 'ExponentPushToken[novo456]'})
    ouvinte({type: 'android', data: 'token-fcm-novo'})
    await waitFor(()=> expect(pegarAparelhos().map((a: any)=> a.token)).toContain('ExponentPushToken[novo456]'))
    desligar()
    expect(avisos.addPushTokenListener.mock.results[0].value.remove).toHaveBeenCalled()
  })

  it('o evento do token que o proprio pedido de token dispara nao vira loop', async ()=>{
    let vezes = 0
    avisos.getExpoPushTokenAsync.mockImplementation(async ()=>{
      vezes++
      const ouvinte = avisos.addPushTokenListener.mock.calls[0][0]
      if(vezes < 50) ouvinte({type: 'ios', data: 'token-apns-fixo'})
      throw new Error('No "projectId" found')
    })
    const aviso = jest.spyOn(console, 'warn').mockImplementation(()=>{})
    const desligar = ligarAvisos()
    await new Promise(r => setTimeout(r, 50))
    expect(vezes).toBeLessThanOrEqual(2)
    desligar()
    aviso.mockRestore()
  })
})

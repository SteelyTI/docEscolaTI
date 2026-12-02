import { render, screen, fireEvent } from '@testing-library/react-native'
import Detalhes from '../app/detalhes/[id]'
import Vendedor from '../app/vendedor/[id]'
import { resetarMock } from '../src/mock'

const mockPush = jest.fn()
const mockBack = jest.fn()
let mockParams: any = {}
jest.mock('expo-router', ()=> ({
  router: {replace: jest.fn(), push: jest.fn()},
  useRouter: ()=> ({push: mockPush, replace: jest.fn(), back: mockBack}),
  useLocalSearchParams: ()=> mockParams,
}))

let mockUsuario: any = {id: 'u1', displayName: 'Usuário Teste'}
jest.mock('../src/SessaoContext', ()=> ({
  useSessao: ()=> ({usuario: mockUsuario}),
}))

beforeEach(()=>{
  resetarMock()
  jest.clearAllMocks()
  mockUsuario = {id: 'u1', displayName: 'Usuário Teste'}
})

it('mostra titulo, preco, estado e bairro aproximado (RB-06)', async ()=>{
  mockParams = {id: 'v1'}
  await render(<Detalhes/>)
  expect(await screen.findByText('Placa de vídeo 8GB GDDR6')).toBeTruthy()
  expect(screen.getByText('R$ 1.650')).toBeTruthy()
  expect(screen.getByText('Zona 7 · 3,4 km')).toBeTruthy()
  expect(screen.getByText('O endereço exato só aparece depois que vocês combinarem o encontro.')).toBeTruthy()
  expect(screen.getAllByText('Funciona').length).toBeGreaterThan(0)
})

it('mostra o vendedor e abre o perfil dele', async ()=>{
  mockParams = {id: 'v1'}
  await render(<Detalhes/>)
  await fireEvent.press(await screen.findByRole('button', {name: 'Ver perfil de Lucas M., Trust Score 98% · 4,9 (41 avaliações)'}))
  expect(mockPush).toHaveBeenCalledWith('/vendedor/s1')
})

it('botoes de chat e proposta levam pras telas certas', async ()=>{
  mockParams = {id: 'v2'}
  await render(<Detalhes/>)
  await fireEvent.press(await screen.findByRole('button', {name: 'Conversar com o vendedor'}))
  expect(mockPush).toHaveBeenCalledWith('/conversa/nova?anuncio=v2')
  await fireEvent.press(screen.getByRole('button', {name: 'Fazer proposta'}))
  expect(mockPush).toHaveBeenCalledWith('/proposta/v2')
})

it('anuncio em leilao mostra so o botao do leilao', async ()=>{
  mockParams = {id: 'v4'}
  await render(<Detalhes/>)
  await fireEvent.press(await screen.findByRole('button', {name: 'Ver leilão'}))
  expect(mockPush).toHaveBeenCalledWith('/leilao/lv4')
  expect(screen.queryByRole('button', {name: 'Fazer proposta'})).toBeNull()
})

it('anuncio pausado avisa e desliga a negociacao', async ()=>{
  mockParams = {id: 'v13'}
  await render(<Detalhes/>)
  expect(await screen.findByText('Esse anúncio está pausado pelo vendedor. Dá para ver, mas não dá para negociar agora.')).toBeTruthy()
  await fireEvent.press(screen.getByRole('button', {name: 'Fazer proposta'}))
  expect(mockPush).not.toHaveBeenCalled()
})

it('anuncio do proprio usuario mostra editar', async ()=>{
  mockUsuario = {id: 's1', displayName: 'Lucas M.'}
  mockParams = {id: 'v1'}
  await render(<Detalhes/>)
  await fireEvent.press(await screen.findByRole('button', {name: 'Editar meu anúncio'}))
  expect(mockPush).toHaveBeenCalledWith('/anuncios/v1')
})

it('anuncio que nao existe mostra mensagem', async ()=>{
  mockParams = {id: 'v999'}
  await render(<Detalhes/>)
  expect(await screen.findByText('Esse anúncio não está mais disponível.')).toBeTruthy()
  const botoes = screen.getAllByRole('button', {name: 'Voltar'})
  await fireEvent.press(botoes[botoes.length - 1])
  expect(mockBack).toHaveBeenCalled()
})

it('id com caractere estranho nem chama a api', async ()=>{
  mockParams = {id: '../me'}
  const espiao = jest.spyOn(globalThis, 'fetch')
  await render(<Detalhes/>)
  expect(await screen.findByText('Esse anúncio não está mais disponível.')).toBeTruthy()
  expect(espiao).not.toHaveBeenCalled()
  espiao.mockRestore()
})

it('perfil do vendedor mostra trust score, avaliacoes e anuncios', async ()=>{
  mockParams = {id: 's1'}
  await render(<Vendedor/>)
  expect(await screen.findByText('Lucas M.')).toBeTruthy()
  expect(screen.getByText('98%')).toBeTruthy()
  expect(screen.getByText('Vendedor verificado')).toBeTruthy()
  expect(screen.getByText('41 avaliações')).toBeTruthy()
  expect(screen.getByText('Anúncios ativos (3)')).toBeTruthy()
  await fireEvent.press(screen.getByRole('button', {name: 'Placa de vídeo 6GB, R$ 890'}))
  expect(mockPush).toHaveBeenCalledWith('/detalhes/v4')
})

it('vendedor sem verificacao e score baixo', async ()=>{
  mockParams = {id: 's5'}
  await render(<Vendedor/>)
  expect(await screen.findByText('Ainda não verificado')).toBeTruthy()
  expect(screen.getByText('64%')).toBeTruthy()
})

it('vendedor que nao existe', async ()=>{
  mockParams = {id: 's99'}
  await render(<Vendedor/>)
  expect(await screen.findByText('Vendedor não encontrado.')).toBeTruthy()
})

it('vendedor sem trust score nem avaliacoes nao mostra null', async ()=>{
  mockParams = {id: 'a1'}
  await render(<Detalhes/>)
  expect(await screen.findByText('Sem avaliações ainda')).toBeTruthy()
  expect(screen.queryByText(/null/)).toBeNull()
})

it('mostra as fotos que vem do backend', async ()=>{
  const { URL_API } = require('../src/api')
  const original = globalThis.fetch
  globalThis.fetch = jest.fn(async (url: any, opcoes: any)=>{
    if(String(url).endsWith('/offers/v1')){
      const res = await original(url, opcoes)
      const dados = await res.json()
      return new Response(JSON.stringify({...dados, photos: ['https://exemplo.invalid/1.webp', 'https://exemplo.invalid/2.webp']}), {status: 200})
    }
    return original(url, opcoes)
  }) as any
  mockParams = {id: 'v1'}
  await render(<Detalhes/>)
  expect(await screen.findByLabelText('Foto 1 de 2')).toBeTruthy()
  expect(screen.getByLabelText('Foto 2 de 2')).toBeTruthy()
  globalThis.fetch = original
  expect(URL_API).toBeTruthy()
})

it('sem a rota de perfil ainda mostra os anuncios do vendedor', async ()=>{
  const original = globalThis.fetch
  globalThis.fetch = jest.fn(async (url: any, opcoes: any)=>{
    if(String(url).endsWith('/profile')) return new Response(JSON.stringify({status: 404, code: 'NOT_FOUND', detail: 'Not Found'}), {status: 404})
    return original(url, opcoes)
  }) as any
  mockParams = {id: 's1'}
  await render(<Vendedor/>)
  expect(await screen.findByText('Anúncios ativos (3)')).toBeTruthy()
  expect(screen.getByText('Vendedor')).toBeTruthy()
  expect(screen.queryByText(/null/)).toBeNull()
  globalThis.fetch = original
})

import { render, screen, fireEvent, waitFor } from '@testing-library/react-native'
import Inicio from '../app/(abas)/inicio'
import { resetarMock } from '../src/mock'

const mockPush = jest.fn()
jest.mock('expo-router', ()=>{
  const React = require('react')
  return {
    router: {replace: jest.fn(), push: jest.fn()},
    useRouter: ()=> ({push: mockPush, replace: jest.fn(), back: jest.fn()}),
    useFocusEffect: (cb: any)=> React.useEffect(()=>{ cb() }, []),
  }
})

jest.mock('../src/SessaoContext', ()=> ({
  useSessao: ()=> ({usuario: {id: 'u1', displayName: 'Usuário Teste'}}),
}))

beforeEach(()=>{
  resetarMock()
  jest.clearAllMocks()
})

async function abrir(){
  await render(<Inicio/>)
  await screen.findByText('Perto de você')
  await screen.findByText('Placa de vídeo 6GB')
}

it('mostra o nome e os impulsionados em destaque', async ()=>{
  await abrir()
  expect(screen.getByText('Olá, Usuário')).toBeTruthy()
  expect(screen.getByRole('button', {name: 'Impulsionado: Placa de vídeo 8GB GDDR6, R$ 1.650'})).toBeTruthy()
  expect(screen.getAllByText('Impulsionado').length).toBe(3)
})

it('perto de voce mostra o bairro aproximado (o feed do backend nao traz distancia)', async ()=>{
  await abrir()
  expect(screen.getByText('Zona 1')).toBeTruthy()
  expect(screen.getByText('Leilão')).toBeTruthy()
})

it('nao mostra anuncio pausado no feed', async ()=>{
  await abrir()
  expect(screen.queryByText('Processador pausado')).toBeNull()
})

it('filtra por categoria', async ()=>{
  await abrir()
  await fireEvent.press(screen.getByRole('button', {name: 'Categoria: Placa-mãe'}))
  await screen.findByText('Placa-mãe B450 micro ATX')
  expect(screen.queryByText('Placa de vídeo 6GB')).toBeNull()
})

it('categoria sem anuncio mostra mensagem', async ()=>{
  await abrir()
  await fireEvent.press(screen.getByRole('button', {name: 'Categoria: Fonte'}))
  expect(await screen.findByText('Nenhum anúncio de Fonte perto de você.')).toBeTruthy()
})

it('carrega mais quando chega no fim da lista', async ()=>{
  await abrir()
  expect(screen.queryByText('Placa-mãe para sucata')).toBeNull()
  await fireEvent(screen.getByTestId('feed'), 'onEndReached')
  expect(await screen.findByText('Placa-mãe para sucata')).toBeTruthy()
})

it('tocar no anuncio abre os detalhes', async ()=>{
  await abrir()
  await fireEvent.press(screen.getByRole('button', {name: 'Placa de vídeo 6GB, R$ 890'}))
  expect(mockPush).toHaveBeenCalledWith('/detalhes/v4')
})

it('scanner e busca levam pras telas certas', async ()=>{
  await abrir()
  await fireEvent.press(screen.getByRole('button', {name: 'Scanner IA. Anuncie em segundos com IA.'}))
  expect(mockPush).toHaveBeenCalledWith('/anunciar/fotos')
  await fireEvent.press(screen.getByLabelText('Buscar peças e componentes'))
  expect(mockPush).toHaveBeenCalledWith('/buscar')
})

it('sem internet mostra erro e tenta de novo', async ()=>{
  const original = globalThis.fetch
  globalThis.fetch = jest.fn(async ()=>{ throw new Error('offline') }) as any
  await render(<Inicio/>)
  expect(await screen.findByText('Sem conexão. Confira a internet.')).toBeTruthy()
  globalThis.fetch = original
  await fireEvent.press(screen.getByRole('button', {name: 'Tentar de novo'}))
  await waitFor(()=> expect(screen.getByText('Placa de vídeo 6GB')).toBeTruthy())
})

import { render, screen, fireEvent, waitFor } from '@testing-library/react-native'
import MeusAnuncios from '../app/anuncios/index'
import { RascunhoProvider } from '../src/RascunhoContext'
import { resetarMock } from '../src/mock'

const mockPush = jest.fn()
const mockReplace = jest.fn()
const mockBack = jest.fn()
let mockTemHistorico = true
jest.mock('expo-router', ()=>{
  const React = require('react')
  return {
    useRouter: ()=> ({push: mockPush, replace: mockReplace, back: mockBack, canGoBack: ()=> mockTemHistorico}),
    useFocusEffect: (cb: any)=> React.useEffect(()=>{ cb() }, []),
  }
})

beforeEach(()=>{
  resetarMock()
  jest.clearAllMocks()
  mockTemHistorico = true
})

async function abrir(){
  await render(<RascunhoProvider><MeusAnuncios/></RascunhoProvider>)
  await screen.findByText('Placa de vídeo genérica 8GB')
}

it('lista os anuncios com o status', async ()=>{
  await abrir()
  expect(screen.getByText('Kit memória 16GB DDR4')).toBeTruthy()
  expect(screen.getAllByText('Ativo').length).toBeGreaterThan(0)
  expect(screen.getAllByText('Pausado').length).toBeGreaterThan(0)
})

it('filtro mostra so os pausados', async ()=>{
  await abrir()
  await fireEvent.press(screen.getByRole('button', {name: 'Filtrar: Pausado'}))
  expect(screen.getByText('Kit memória 16GB DDR4')).toBeTruthy()
  expect(screen.queryByText('Placa de vídeo genérica 8GB')).toBeNull()
})

it('pausar pede o motivo e muda o status', async ()=>{
  await abrir()
  await fireEvent.press(screen.getByRole('button', {name: 'Pausar Placa de vídeo genérica 8GB'}))
  expect(screen.getByText('2 propostas em aberto · 5 conversas')).toBeTruthy()
  await fireEvent.press(screen.getByRole('button', {name: 'Confirmar pausa'}))
  expect(screen.getByText('Informe o motivo')).toBeTruthy()
  await fireEvent.changeText(screen.getByLabelText('Motivo da pausa'), 'Vou viajar')
  await fireEvent.press(screen.getByRole('button', {name: 'Confirmar pausa'}))
  await waitFor(()=> expect(screen.getByRole('button', {name: 'Reabrir Placa de vídeo genérica 8GB'})).toBeTruthy())
})

it('nao pausa com encontro agendado (STY019 RN01)', async ()=>{
  await abrir()
  await fireEvent.press(screen.getByRole('button', {name: 'Pausar Processador 6 núcleos + cooler'}))
  await fireEvent.changeText(screen.getByLabelText('Motivo da pausa'), 'Vou viajar')
  await fireEvent.press(screen.getByRole('button', {name: 'Confirmar pausa'}))
  expect(await screen.findByText(/pedido em andamento/)).toBeTruthy()
})

it('reabrir pausado volta para ativo, como no backend', async ()=>{
  await abrir()
  await fireEvent.press(screen.getByRole('button', {name: 'Reabrir Kit memória 16GB DDR4'}))
  await fireEvent.press(screen.getByRole('button', {name: 'Confirmar reabertura'}))
  await waitFor(()=> expect(screen.getByRole('button', {name: 'Pausar Kit memória 16GB DDR4'})).toBeTruthy())
})

it('reabrir sem corpo e com preco novo manda um PATCH depois', async ()=>{
  const original = globalThis.fetch
  const chamadas: any[] = []
  globalThis.fetch = jest.fn(async (url: any, opcoes: any = {})=>{
    chamadas.push({url: String(url), metodo: opcoes.method, body: opcoes.body})
    return original(url, opcoes)
  }) as any
  await abrir()
  await fireEvent.press(screen.getByRole('button', {name: 'Reabrir Kit memória 16GB DDR4'}))
  await fireEvent.changeText(screen.getByLabelText('Preço'), '240')
  await fireEvent.press(screen.getByRole('button', {name: 'Confirmar reabertura'}))
  await waitFor(()=> expect(screen.getByText('R$ 240')).toBeTruthy())
  const reabrir = chamadas.find(c => c.url.endsWith('/offers/a3/reactivate'))
  expect(reabrir.body).toBeUndefined()
  const patch = chamadas.find(c => c.url.endsWith('/offers/a3') && c.metodo == 'PATCH')
  expect(JSON.parse(patch.body).priceCents).toBe(24000)
  globalThis.fetch = original
})

it('removido pela moderacao nao tem botao de reabrir (STY019 RN04)', async ()=>{
  await abrir()
  expect(screen.getByText('Removido pela moderação.')).toBeTruthy()
  expect(screen.queryByRole('button', {name: 'Reabrir Fonte 500W'})).toBeNull()
})

it('expirado ha mais de 30 dias so deixa criar um novo com os dados (STY019 RN06)', async ()=>{
  await abrir()
  expect(screen.queryByRole('button', {name: 'Reabrir Gabinete mid tower'})).toBeNull()
  await fireEvent.press(screen.getByRole('button', {name: 'Criar novo com os dados de Gabinete mid tower'}))
  expect(mockPush).toHaveBeenCalledWith('/anunciar/fotos')
})

it('excluir tira o anuncio da lista', async ()=>{
  await abrir()
  await fireEvent.press(screen.getByRole('button', {name: 'Excluir Kit memória 16GB DDR4'}))
  await fireEvent.press(screen.getByRole('button', {name: 'Sim, excluir'}))
  await waitFor(()=> expect(screen.queryByText('Kit memória 16GB DDR4')).toBeNull())
})

it('sem pausedAt conta os dias pelo updatedAt', async ()=>{
  await abrir()
  expect(screen.getByText('Pausado há 3 dias · encerra sozinho com 30 dias')).toBeTruthy()
})

it('voltar volta para a tela anterior', async ()=>{
  await abrir()
  await fireEvent.press(screen.getByRole('button', {name: 'Voltar'}))
  expect(mockBack).toHaveBeenCalled()
})

it('voltar sem tela anterior vai para o perfil', async ()=>{
  mockTemHistorico = false
  await abrir()
  await fireEvent.press(screen.getByRole('button', {name: 'Voltar'}))
  expect(mockBack).not.toHaveBeenCalled()
  expect(mockReplace).toHaveBeenCalledWith('/perfil')
})

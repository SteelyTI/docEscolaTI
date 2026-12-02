import { render, screen, fireEvent, waitFor } from '@testing-library/react-native'
import EditarAnuncio from '../app/anuncios/[id]'
import { resetarMock } from '../src/mock'

let mockId = 'a1'
const mockBack = jest.fn()
jest.mock('expo-router', ()=> ({
  useRouter: ()=> ({push: jest.fn(), back: mockBack}),
  useLocalSearchParams: ()=> ({id: mockId}),
}))

beforeEach(()=>{
  resetarMock()
  mockId = 'a1'
  jest.clearAllMocks()
})

it('carrega os dados e salva', async ()=>{
  await render(<EditarAnuncio/>)
  expect(await screen.findByDisplayValue('Placa de vídeo genérica 8GB')).toBeTruthy()
  expect(screen.getByText(/checagem automática de dados pessoais/)).toBeTruthy()
  await fireEvent.changeText(screen.getByLabelText('Preço'), '1.500')
  await fireEvent.press(screen.getByRole('button', {name: 'Salvar alterações'}))
  await waitFor(()=> expect(mockBack).toHaveBeenCalled())
})

it('titulo vazio nao salva (STYG RN02)', async ()=>{
  await render(<EditarAnuncio/>)
  await screen.findByDisplayValue('Placa de vídeo genérica 8GB')
  await fireEvent.changeText(screen.getByLabelText('Título'), '')
  await fireEvent.press(screen.getByRole('button', {name: 'Salvar alterações'}))
  expect(screen.getByText('Campo obrigatório')).toBeTruthy()
  expect(mockBack).not.toHaveBeenCalled()
})

it('conflito de versao mostra o botao de ver a versao atual (STYG RN07)', async ()=>{
  await render(<EditarAnuncio/>)
  await screen.findByDisplayValue('Placa de vídeo genérica 8GB')
  await fetch(require('../src/api').URL_API + '/offers/a1', {method: 'PATCH', body: JSON.stringify({title: 'Mudado por outro'})})
  await fireEvent.press(screen.getByRole('button', {name: 'Salvar alterações'}))
  expect(await screen.findByText('Alguém alterou esse anúncio enquanto você editava.')).toBeTruthy()
  await fireEvent.press(screen.getByRole('button', {name: 'Ver versão atual'}))
  expect(await screen.findByDisplayValue('Mudado por outro')).toBeTruthy()
})

it('id estranho vindo de link nao chama a api', async ()=>{
  mockId = '../../admin'
  await render(<EditarAnuncio/>)
  expect(await screen.findByText('Anúncio não encontrado')).toBeTruthy()
})

it('le a version do /offers/me e manda no PATCH', async ()=>{
  const original = globalThis.fetch
  const corpos: any[] = []
  globalThis.fetch = jest.fn(async (url: any, opcoes: any = {})=>{
    if(opcoes.method == 'PATCH') corpos.push(JSON.parse(opcoes.body))
    return original(url, opcoes)
  }) as any
  const lista = await (await original(require('../src/api').URL_API + '/offers/me')).json()
  const versao = lista.data.find((a: any)=> a.id == 'a1').version
  await render(<EditarAnuncio/>)
  await screen.findByDisplayValue('Placa de vídeo genérica 8GB')
  await fireEvent.press(screen.getByRole('button', {name: 'Salvar alterações'}))
  await waitFor(()=> expect(mockBack).toHaveBeenCalled())
  expect(corpos[0].version).toBe(versao)
  expect(Object.keys(corpos[0]).sort()).toEqual(['description', 'operationalState', 'priceCents', 'title', 'version'])
  globalThis.fetch = original
})

it('anuncio que nao e meu nao abre a edicao', async ()=>{
  mockId = 'v1'
  await render(<EditarAnuncio/>)
  expect(await screen.findByText('Anúncio não encontrado')).toBeTruthy()
})

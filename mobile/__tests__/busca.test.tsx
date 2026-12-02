import { render, screen, fireEvent, waitFor } from '@testing-library/react-native'
import Buscar from '../app/(abas)/buscar'
import { resetarMock } from '../src/mock'

const mockPush = jest.fn()
jest.mock('expo-router', ()=> ({
  router: {replace: jest.fn(), push: jest.fn()},
  useRouter: ()=> ({push: mockPush, replace: jest.fn(), back: jest.fn()}),
}))

beforeEach(()=>{
  resetarMock()
  jest.clearAllMocks()
})

async function buscar(texto: string){
  await fireEvent.changeText(screen.getByLabelText('Buscar peças e componentes'), texto)
  await fireEvent(screen.getByLabelText('Buscar peças e componentes'), 'submitEditing', {nativeEvent: {text: texto}})
}

it('comeca mostrando as categorias', async ()=>{
  await render(<Buscar/>)
  expect(screen.getByText('Categorias')).toBeTruthy()
  expect(screen.getByRole('button', {name: 'Ver Placa de vídeo'})).toBeTruthy()
})

it('tocar na categoria busca so ela', async ()=>{
  await render(<Buscar/>)
  await fireEvent.press(screen.getByRole('button', {name: 'Ver Placa-mãe'}))
  await screen.findByText('Placa-mãe B450 micro ATX')
  expect(screen.queryByText('Placa de vídeo 6GB')).toBeNull()
  expect(screen.getByRole('button', {name: 'Tirar filtro: Placa-mãe'})).toBeTruthy()
})

it('busca por termo sem ligar pra acento', async ()=>{
  await render(<Buscar/>)
  await buscar('placa de video')
  await screen.findByText('Placa de vídeo 6GB')
  expect(screen.getByText('3 resultados em até 25 km')).toBeTruthy()
  expect(screen.queryByText('Processador 8 núcleos AM4')).toBeNull()
})

it('nao mostra anuncio pausado nem fora do raio', async ()=>{
  await render(<Buscar/>)
  await buscar('placa de video 12GB')
  expect(await screen.findByText('Nenhum resultado em até 25 km.')).toBeTruthy()
})

it('sem resultado sugere aumentar o raio (STY020)', async ()=>{
  await render(<Buscar/>)
  await buscar('12GB')
  await fireEvent.press(await screen.findByRole('button', {name: 'Aumentar o raio para 50 km'}))
  expect(await screen.findByText('Placa de vídeo 12GB')).toBeTruthy()
  expect(screen.getByRole('button', {name: 'Tirar filtro: Raio 50 km'})).toBeTruthy()
})

it('preco minimo maior que o maximo troca os dois com aviso (STY020-RN02)', async ()=>{
  await render(<Buscar/>)
  await fireEvent.press(screen.getByRole('button', {name: 'Filtros'}))
  await fireEvent.changeText(screen.getByLabelText('Preço mínimo'), '1000')
  await fireEvent.changeText(screen.getByLabelText('Preço máximo'), '200')
  await fireEvent.press(screen.getByRole('button', {name: 'Aplicar filtros'}))
  expect(await screen.findByText('O preço mínimo estava maior que o máximo, então trocamos os dois.')).toBeTruthy()
  expect(screen.getByRole('button', {name: 'Tirar filtro: R$ 200 a 1.000'})).toBeTruthy()
  await screen.findByText('Placa-mãe B450 micro ATX')
  expect(screen.queryByText('Placa de vídeo 8GB GDDR6')).toBeNull()
  expect(screen.queryByText('Memória 8GB DDR4 notebook')).toBeNull()
})

it('filtro de estado e contador de filtros', async ()=>{
  await render(<Buscar/>)
  await fireEvent.press(screen.getByRole('button', {name: 'Filtros'}))
  await fireEvent.press(screen.getByRole('button', {name: 'Estado Funciona com defeito'}))
  await fireEvent.press(screen.getByRole('button', {name: 'Aplicar filtros'}))
  await screen.findByText('Processador 4 núcleos com defeito no cooler')
  expect(screen.getByText('1 resultado em até 25 km')).toBeTruthy()
  expect(screen.getByRole('button', {name: 'Filtros, 1 ativos'})).toBeTruthy()
})

it('tirar o filtro volta a buscar sem ele', async ()=>{
  await render(<Buscar/>)
  await fireEvent.press(screen.getByRole('button', {name: 'Ver Fonte'}))
  expect(await screen.findByText('Nenhum resultado em até 25 km.')).toBeTruthy()
  await fireEvent.press(screen.getByRole('button', {name: 'Tirar filtro: Fonte'}))
  expect(await screen.findByText('SSD NVMe 1TB')).toBeTruthy()
})

it('troca a ordem pra menor preco', async ()=>{
  await render(<Buscar/>)
  await buscar('placa')
  await screen.findByText('Placa de vídeo 6GB')
  await fireEvent.press(screen.getByRole('button', {name: 'Ordenar: Mais próximos'}))
  await screen.findByRole('button', {name: 'Ordenar: Menor preço'})
  const titulos = screen.getAllByText(/^Placa/).map(t => t.props.children)
  expect(titulos[0]).toBe('Placa-mãe para sucata')
})

it('tocar no resultado abre os detalhes', async ()=>{
  await render(<Buscar/>)
  await buscar('ssd')
  await fireEvent.press(await screen.findByRole('button', {name: 'SSD NVMe 1TB, R$ 310, a 3,9 km'}))
  expect(mockPush).toHaveBeenCalledWith('/detalhes/v6')
})

it('limpar busca tira o texto', async ()=>{
  await render(<Buscar/>)
  await buscar('ssd')
  await screen.findByText('SSD NVMe 1TB')
  await fireEvent.press(screen.getByRole('button', {name: 'Limpar busca'}))
  expect(screen.getByLabelText('Buscar peças e componentes').props.value).toBe('')
  await waitFor(()=> expect(screen.getByText('Placa de vídeo 6GB')).toBeTruthy())
})

it('sem internet mostra erro', async ()=>{
  const original = globalThis.fetch
  globalThis.fetch = jest.fn(async ()=>{ throw new Error('offline') }) as any
  await render(<Buscar/>)
  await buscar('ssd')
  expect(await screen.findByText('Sem conexão. Confira a internet.')).toBeTruthy()
  globalThis.fetch = original
})

it('manda a posicao como lat e lon, que e o nome do backend', async ()=>{
  const original = globalThis.fetch
  const urls: string[] = []
  globalThis.fetch = jest.fn(async (url: any, opcoes: any)=>{
    urls.push(String(url))
    return original(url, opcoes)
  }) as any
  await render(<Buscar/>)
  await waitFor(()=> expect(require('expo-location').getCurrentPositionAsync).toHaveBeenCalled())
  await new Promise(r => setTimeout(r, 0))
  await buscar('placa')
  await screen.findByText('Placa de vídeo 6GB')
  const busca = urls.find(u => u.includes('/offers/search')) || ''
  expect(busca).toContain('&lat=-23.42&')
  expect(busca).toContain('&lon=-51.933')
  globalThis.fetch = original
})

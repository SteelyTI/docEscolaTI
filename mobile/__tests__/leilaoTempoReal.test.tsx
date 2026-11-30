import { render, screen, waitFor } from '@testing-library/react-native'
import Leilao from '../app/leilao/[id]'
import { resetarMock } from '../src/mock'
import { ouvirLeilao } from '../src/tempoReal'

let mockParams: any = {}
jest.mock('expo-router', ()=> {
  const React = require('react')
  return {
    router: {replace: jest.fn(), push: jest.fn()},
    useRouter: ()=> ({push: jest.fn(), replace: jest.fn(), back: jest.fn()}),
    useLocalSearchParams: ()=> mockParams,
    useFocusEffect: (f: any)=> React.useEffect(f, []),
  }
})

const mockDesligar = jest.fn()
jest.mock('../src/tempoReal', ()=> ({
  ...jest.requireActual('../src/tempoReal'),
  ouvirLeilao: jest.fn(()=> mockDesligar),
}))

const ouvir = ouvirLeilao as jest.Mock

beforeEach(()=>{
  resetarMock()
  jest.clearAllMocks()
  mockParams = {id: 'lv4'}
})

function intervalos(espiao: jest.SpyInstance){
  return espiao.mock.calls.map((c: any)=> c[1]).filter((ms: number)=> ms == 5000 || ms == 30000)
}

it('sem Realtime o leilao busca de novo a cada 5 s', async ()=>{
  const relogio = jest.spyOn(globalThis, 'setInterval')
  await render(<Leilao/>)
  expect(await screen.findByText('Placa de vídeo 6GB')).toBeTruthy()
  expect(ouvir).toHaveBeenCalledWith('lv4', expect.any(Function), expect.any(Function))
  expect(intervalos(relogio)).toEqual([5000])
  relogio.mockRestore()
})

it('com o canal conectado espaca a consulta e busca quando chega evento', async ()=>{
  const relogio = jest.spyOn(globalThis, 'setInterval')
  const tela = await render(<Leilao/>)
  await screen.findByText('Placa de vídeo 6GB')
  const [, aoMudar, aoTrocarEstado] = ouvir.mock.calls[0]
  const rede = jest.spyOn(globalThis, 'fetch')
  await waitFor(()=> aoTrocarEstado('SUBSCRIBED'))
  await waitFor(()=> expect(intervalos(relogio)).toEqual([5000, 30000]))
  await waitFor(()=> aoMudar('lance'))
  await waitFor(()=> expect(rede.mock.calls.some((c: any)=> String(c[0]).includes('/auctions/lv4'))).toBe(true))
  await waitFor(()=> aoTrocarEstado('CHANNEL_ERROR'))
  await waitFor(()=> expect(intervalos(relogio)).toEqual([5000, 30000, 5000]))
  await tela.unmount()
  expect(mockDesligar).toHaveBeenCalled()
  rede.mockRestore()
  relogio.mockRestore()
})

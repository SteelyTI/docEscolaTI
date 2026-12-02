import { render, screen, fireEvent, waitFor } from '@testing-library/react-native'
import { Text } from 'react-native'
import Preco from '../app/anunciar/preco'
import { RascunhoProvider, rascunhoVazio, useRascunho } from '../src/RascunhoContext'
import { resetarMock, mudarEndereco } from '../src/mock'
import { URL_API } from '../src/api'
import { salvarTokens } from '../src/secureStorage'

const mockPush = jest.fn()
jest.mock('expo-router', ()=> ({ useRouter: ()=> ({push: mockPush, back: jest.fn()}) }))

beforeEach(async ()=>{
  await salvarTokens('access-mock-1', 'refresh-mock-1')
  resetarMock()
  jest.clearAllMocks()
})

function Espiao(){
  const {anuncio} = useRascunho()
  return <Text testID="espiao">{JSON.stringify(anuncio)}</Text>
}

function lerRascunho(){
  return JSON.parse(screen.getByTestId('espiao').props.children)
}

async function abrir(esperarEndereco = true){
  await render(<RascunhoProvider inicial={{...rascunhoVazio, categoria: 'Placa de vídeo', titulo: 'Placa de vídeo genérica 8GB'}}><Preco/><Espiao/></RascunhoProvider>)
  if(esperarEndereco) await screen.findByDisplayValue('Maringá')
}

async function preencher(preco: string){
  await fireEvent.changeText(screen.getByLabelText('Preço'), preco)
  await fireEvent.press(screen.getByRole('radio', {name: /Encontro em ponto seguro/}))
  await fireEvent.changeText(screen.getByLabelText('Localização aproximada'), 'Bairro Centro')
}

it('guarda o preco em centavos e vai pra revisao', async ()=>{
  await abrir()
  await screen.findByText('R$ 1.550 – 1.800')
  await preencher('1.650')
  await fireEvent.press(screen.getByRole('button', {name: 'Continuar'}))
  await waitFor(()=> expect(mockPush).toHaveBeenCalledWith('/anunciar/revisao'))
  expect(lerRascunho().precoCents).toBe(165000)
  expect(lerRascunho().entrega).toBe('ENCONTRO')
})

it('campos vazios ficam marcados', async ()=>{
  mudarEndereco(null)
  await abrir(false)
  await fireEvent.press(screen.getByRole('button', {name: 'Continuar'}))
  expect(screen.getAllByText('Campo obrigatório')).toHaveLength(4)
  expect(mockPush).not.toHaveBeenCalled()
})

it('avisa quando o preco esta dentro da referencia', async ()=>{
  await abrir()
  await screen.findByText('R$ 1.550 – 1.800')
  await fireEvent.changeText(screen.getByLabelText('Preço'), '1.650')
  expect(screen.getByText('Seu preço está dentro da faixa das últimas negociações.')).toBeTruthy()
})

it('preco muito longe da referencia pede confirmacao (STY016 RN04)', async ()=>{
  await abrir()
  await screen.findByText('R$ 1.550 – 1.800')
  await preencher('400')
  await fireEvent.press(screen.getByRole('button', {name: 'Continuar'}))
  expect(await screen.findByText(/risco de anúncio fraudulento/)).toBeTruthy()
  expect(mockPush).not.toHaveBeenCalled()
  await fireEvent.press(screen.getByRole('button', {name: 'Manter preço'}))
  expect(mockPush).toHaveBeenCalledWith('/anunciar/revisao')
})

it('minimo maior que o preco da erro', async ()=>{
  await abrir()
  await preencher('100')
  await fireEvent.changeText(screen.getByLabelText('Mínimo aceito'), '200')
  await fireEvent.press(screen.getByRole('button', {name: 'Continuar'}))
  expect(screen.getByText('O mínimo não pode ser maior que o preço')).toBeTruthy()
})

it('desligar propostas esconde o minimo', async ()=>{
  await abrir()
  await fireEvent(screen.getByRole('switch', {name: 'Aceitar propostas'}), 'valueChange', false)
  expect(screen.queryByLabelText('Mínimo aceito')).toBeNull()
  expect(lerRascunho().aceitaPropostas).toBe(false)
})

it('avisa que o comprador so ve o bairro (RB-06)', async ()=>{
  await abrir()
  expect(screen.getByText('Os compradores veem só o bairro, nunca o seu endereço. Ele vale para todos os seus anúncios.')).toBeTruthy()
})

it('minimo digitado errado nao some sem avisar', async ()=>{
  await abrir()
  await preencher('100')
  await fireEvent.changeText(screen.getByLabelText('Mínimo aceito'), '1,5,5')
  await fireEvent.press(screen.getByRole('button', {name: 'Continuar'}))
  expect(screen.getByText('Mínimo inválido')).toBeTruthy()
  expect(mockPush).not.toHaveBeenCalled()
})

it('preenche bairro, cidade e UF com o endereco cadastrado (GET /me/address)', async ()=>{
  await abrir()
  expect(screen.getByDisplayValue('Zona 7')).toBeTruthy()
  expect(screen.getByDisplayValue('PR')).toBeTruthy()
})

it('sem endereco cadastrado manda o PUT /me/address antes da revisao', async ()=>{
  mudarEndereco(null)
  await abrir(false)
  await fireEvent.changeText(screen.getByLabelText('Preço'), '1.650')
  await fireEvent.press(screen.getByRole('radio', {name: /Encontro em ponto seguro/}))
  await fireEvent.changeText(screen.getByLabelText('Localização aproximada'), 'Zona 5')
  await fireEvent.changeText(screen.getByLabelText('Cidade'), 'Maringá')
  await fireEvent.changeText(screen.getByLabelText('UF'), 'pr')
  await fireEvent.press(screen.getByRole('button', {name: 'Continuar'}))
  await waitFor(()=> expect(mockPush).toHaveBeenCalledWith('/anunciar/revisao'))
  const res = await fetch(URL_API + '/me/address', {headers: {Authorization: 'Bearer access-mock-1'}})
  const dados = await res.json()
  expect(dados).toEqual({neighborhood: 'Zona 5', city: 'Maringá', state: 'PR', latitude: -23.43, longitude: -51.94})
})

it('bairro que nao existe nao avanca', async ()=>{
  mudarEndereco(null)
  await abrir(false)
  await preencher('1.650')
  await fireEvent.changeText(screen.getByLabelText('Cidade'), 'Lugar nenhum')
  await fireEvent.changeText(screen.getByLabelText('UF'), 'XX')
  await fireEvent.press(screen.getByRole('button', {name: 'Continuar'}))
  expect(await screen.findByText('Não achamos esse bairro. Confira a cidade e a UF.')).toBeTruthy()
  expect(mockPush).not.toHaveBeenCalled()
})

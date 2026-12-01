import { render, screen, fireEvent, waitFor } from '@testing-library/react-native'
import Chat from '../app/(abas)/chat'
import Conversa from '../app/conversa/[id]'
import Proposta from '../app/proposta/[id]'
import Propostas from '../app/propostas'
import { resetarMock } from '../src/mock'

const mockPush = jest.fn()
const mockReplace = jest.fn()
let mockParams: any = {}
jest.mock('expo-router', ()=> {
  const React = require('react')
  return {
    router: {replace: jest.fn(), push: jest.fn()},
    useRouter: ()=> ({push: mockPush, replace: mockReplace, back: jest.fn()}),
    useLocalSearchParams: ()=> mockParams,
    useFocusEffect: (f: any)=> React.useEffect(f, []),
  }
})

beforeEach(()=>{
  resetarMock()
  jest.clearAllMocks()
})

it('lista as conversas com nao lidas e o atalho de propostas', async ()=>{
  await render(<Chat/>)
  expect(await screen.findByRole('button', {name: 'Conversa com Lucas M. sobre Placa de vídeo 8GB GDDR6, 1 não lidas'})).toBeTruthy()
  expect(screen.getAllByText('Mandou uma proposta').length).toBe(2)
  expect(await screen.findByText('2 esperando sua resposta')).toBeTruthy()
  await fireEvent.press(screen.getByRole('button', {name: 'Conversa com Lucas M. sobre Placa de vídeo 8GB GDDR6, 1 não lidas'}))
  expect(mockPush).toHaveBeenCalledWith('/conversa/t1')
  await fireEvent.press(screen.getByRole('button', {name: 'Propostas recebidas, 2 pendentes'}))
  expect(mockPush).toHaveBeenCalledWith('/propostas')
})

it('mostra as mensagens e manda uma nova', async ()=>{
  mockParams = {id: 't1'}
  await render(<Conversa/>)
  expect(await screen.findByText('Nunca abri, lacre intacto e laudo IA aprovado.')).toBeTruthy()
  expect(screen.getByText('Trust Score 98%')).toBeTruthy()
  await fireEvent.changeText(screen.getByLabelText('Mensagem'), 'Fechado, posso buscar sábado?')
  await fireEvent.press(screen.getByRole('button', {name: 'Enviar mensagem'}))
  expect(await screen.findByText('Fechado, posso buscar sábado?')).toBeTruthy()
})

it('bloqueia telefone no chat e mantem o texto (RB-15)', async ()=>{
  mockParams = {id: 't1'}
  await render(<Conversa/>)
  await screen.findByText('Nunca abri, lacre intacto e laudo IA aprovado.')
  await fireEvent.changeText(screen.getByLabelText('Mensagem'), 'me chama no 44 99999-1234')
  await fireEvent.press(screen.getByRole('button', {name: 'Enviar mensagem'}))
  expect(await screen.findByText('Por segurança, não mande telefone, e-mail ou chave PIX pelo chat.')).toBeTruthy()
  expect(screen.getByDisplayValue('me chama no 44 99999-1234')).toBeTruthy()
})

it('abre conversa nova a partir do anuncio', async ()=>{
  mockParams = {id: 'nova', anuncio: 'v6'}
  await render(<Conversa/>)
  expect(await screen.findByText('Mande a primeira mensagem para Ana P..')).toBeTruthy()
  expect(screen.getByRole('button', {name: 'Fazer proposta'})).toBeTruthy()
})

it('vendedor aceita a proposta direto no chat', async ()=>{
  mockParams = {id: 't2'}
  await render(<Conversa/>)
  expect(await screen.findByText('Proposta recebida')).toBeTruthy()
  expect(screen.getByText('R$ 1.550')).toBeTruthy()
  expect(screen.queryByRole('button', {name: 'Fazer proposta'})).toBeNull()
  await fireEvent.press(screen.getByRole('button', {name: 'Aceitar proposta'}))
  expect(await screen.findByText('Aceita')).toBeTruthy()
})

it('conversa que nao existe mostra erro', async ()=>{
  mockParams = {id: 't999'}
  await render(<Conversa/>)
  expect(await screen.findByText('Conversa não encontrada')).toBeTruthy()
})

it('nao deixa a proposta passar do preco', async ()=>{
  mockParams = {id: 'v6'}
  await render(<Proposta/>)
  expect(await screen.findByText('Anunciado por R$ 310 · Ana P.')).toBeTruthy()
  await fireEvent.changeText(screen.getByLabelText('Valor da sua oferta'), '350')
  expect(screen.getByText('+13% do pedido')).toBeTruthy()
  await fireEvent.press(screen.getByRole('button', {name: 'Enviar proposta'}))
  expect(await screen.findByText('A proposta não pode passar do preço anunciado.')).toBeTruthy()
  expect(mockReplace).not.toHaveBeenCalled()
})

it('atalho nao passa do preco em anuncio barato', async ()=>{
  mockParams = {id: 'v8'}
  await render(<Proposta/>)
  await screen.findByText('Anunciado por R$ 120 · Bruno K.')
  expect(screen.getByRole('button', {name: 'Oferecer R$ 110'})).toBeTruthy()
  expect(screen.queryByRole('button', {name: 'Oferecer R$ 120'})).toBeNull()
})

it('envia a proposta pelo atalho e abre o chat', async ()=>{
  mockParams = {id: 'v6'}
  await render(<Proposta/>)
  await fireEvent.press(await screen.findByRole('button', {name: 'Oferecer R$ 290'}))
  expect(screen.getByText('-6% do pedido')).toBeTruthy()
  await fireEvent.press(screen.getByRole('button', {name: 'Enviar proposta'}))
  await waitFor(()=> expect(mockReplace).toHaveBeenCalledWith(expect.stringMatching(/^\/conversa\/t/)))
})

it('nao deixa mandar duas propostas abertas pro mesmo anuncio', async ()=>{
  mockParams = {id: 'v6'}
  const tela = await render(<Proposta/>)
  await fireEvent.changeText(await tela.findByLabelText('Valor da sua oferta'), '280')
  await fireEvent.press(tela.getByRole('button', {name: 'Enviar proposta'}))
  await waitFor(()=> expect(mockReplace).toHaveBeenCalled())
  await tela.unmount()
  const tela2 = await render(<Proposta/>)
  await fireEvent.changeText(await tela2.findByLabelText('Valor da sua oferta'), '270')
  await fireEvent.press(tela2.getByRole('button', {name: 'Enviar proposta'}))
  expect(await tela2.findByText('Espere o vendedor responder a proposta anterior.')).toBeTruthy()
})

it('anuncio em leilao nao aceita proposta', async ()=>{
  mockParams = {id: 'v4'}
  await render(<Proposta/>)
  expect(await screen.findByText('Esse anúncio não está aceitando propostas agora.')).toBeTruthy()
  expect(screen.getByRole('button', {name: 'Enviar proposta'})).toBeDisabled()
})

it('lista propostas pendentes e aceita uma', async ()=>{
  await render(<Propostas/>)
  expect(await screen.findByText('Pendentes 2')).toBeTruthy()
  expect(screen.getByText('R$ 1.550')).toBeTruthy()
  expect(screen.getByText('Expira em 18 h')).toBeTruthy()
  await fireEvent.press(screen.getByRole('button', {name: 'Aceitar proposta de Marina C.'}))
  expect(await screen.findByText('Proposta aceita. Combine o encontro pelo chat.')).toBeTruthy()
  expect(screen.getByText('Pendentes 1')).toBeTruthy()
  await fireEvent.press(screen.getByRole('tab', {name: 'Aceitas'}))
  expect(screen.getAllByText(/Seu preço/).length).toBe(2)
})

it('contraproposta precisa ficar entre a oferta e o preco', async ()=>{
  await render(<Propostas/>)
  await fireEvent.press(await screen.findByRole('button', {name: 'Contraproposta para Pedro A.'}))
  await fireEvent.changeText(screen.getByLabelText('Valor da contraproposta'), '1300')
  await fireEvent.press(screen.getByRole('button', {name: 'Mandar contraproposta'}))
  expect(screen.getByText('A contraproposta precisa ser maior que a oferta.')).toBeTruthy()
  await fireEvent.changeText(screen.getByLabelText('Valor da contraproposta'), '1500')
  await fireEvent.press(screen.getByRole('button', {name: 'Mandar contraproposta'}))
  expect(await screen.findByText('Contraproposta enviada para Pedro A..')).toBeTruthy()
  expect(screen.getByText('Você mandou R$ 1.500. Esperando o comprador.')).toBeTruthy()
})

it('recusar manda a proposta pra aba de recusadas', async ()=>{
  await render(<Propostas/>)
  await fireEvent.press(await screen.findByRole('button', {name: 'Recusar proposta de Pedro A.'}))
  expect(await screen.findByText('Proposta recusada.')).toBeTruthy()
  await fireEvent.press(screen.getByRole('tab', {name: 'Recusadas'}))
  expect(screen.getAllByText(/Seu preço/).length).toBe(2)
})

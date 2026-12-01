import { render, screen, fireEvent, waitFor } from '@testing-library/react-native'
import Chat from '../app/(abas)/chat'
import Conversa from '../app/conversa/[id]'
import Proposta from '../app/proposta/[id]'
import Propostas from '../app/propostas'
import { resetarMock, respostaMock } from '../src/mock'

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

const CAMPOS_PROPOSTA = ['amountCents', 'awaiting', 'buyerId', 'cashAmountCents', 'counterRounds', 'createdAt', 'deliveryMode', 'expiresAt', 'id', 'message', 'offerId', 'safePointId', 'sellerId', 'status', 'tradeDescription', 'tradeValueCents', 'updatedAt']

async function pedir(caminho: string, metodo = 'GET', corpo: any = null){
  const res = await respostaMock(caminho, metodo, corpo)
  return {status: res.status, dados: await res.json()}
}

describe('mock de /proposals (contrato da EDTS-411)', ()=>{
  it('lista as recebidas com role=VENDEDOR e os campos do ProposalOut', async ()=>{
    const r = await pedir('/proposals?role=VENDEDOR&status=PENDENTE')
    expect(r.status).toBe(200)
    expect(r.dados.data.map((p: any)=> p.id)).toEqual(['p1', 'p2'])
    expect(Object.keys(r.dados.data[0]).sort()).toEqual(CAMPOS_PROPOSTA)
    expect(r.dados.data[0].awaiting).toBe('VENDEDOR')
    expect(r.dados.meta).toEqual({nextCursor: null, limit: 20, hasMore: false})
    expect((await pedir('/proposals')).dados.data.length).toBe(4)
    expect((await pedir('/proposals?role=COMPRADOR')).dados.data.length).toBe(0)
    expect((await pedir('/proposals?role=SELLER')).status).toBe(422)
    expect((await pedir('/proposals?status=CONTRAPROPOSTA')).status).toBe(422)
    expect((await pedir('/proposals/p1')).dados.offerId).toBe('a1')
  })

  it('contraproposta mantem PENDENTE, troca a vez e conta a rodada', async ()=>{
    const r = await pedir('/proposals/p2/counter', 'POST', {amountCents: 150000})
    expect(r.status).toBe(200)
    expect(r.dados.status).toBe('PENDENTE')
    expect(r.dados.amountCents).toBe(150000)
    expect(r.dados.awaiting).toBe('COMPRADOR')
    expect(r.dados.counterRounds).toBe(1)
    const deNovo = await pedir('/proposals/p2/counter', 'POST', {amountCents: 152000})
    expect(deNovo.status).toBe(409)
    expect(deNovo.dados.code).toBe('PROPOSAL_NOT_YOUR_TURN')
    expect((await pedir('/proposals/p2/accept', 'POST')).dados.code).toBe('PROPOSAL_NOT_YOUR_TURN')
    const cancelar = await pedir('/proposals/p2/reject', 'POST')
    expect(cancelar.dados.status).toBe('CANCELADA')
    const fora = await pedir('/proposals/p1/counter', 'POST', {amountCents: 150000, offerPriceCents: 1})
    expect(fora.status).toBe(422)
    expect(fora.dados.code).toBe('VALIDATION_ERROR')
  })

  it('aceitar cancela as outras pendentes do anuncio e nao deixa responder de novo', async ()=>{
    expect((await pedir('/proposals/p1/accept', 'POST')).dados.status).toBe('ACEITA')
    expect((await pedir('/proposals/p2')).dados.status).toBe('CANCELADA')
    const r = await pedir('/proposals/p1/reject', 'POST')
    expect(r.status).toBe(409)
    expect(r.dados.code).toBe('PROPOSAL_NOT_PENDING')
    expect((await pedir('/proposals/p404/accept', 'POST')).status).toBe(404)
  })

  it('criar proposta segue o ProposalIn e os codigos do backend', async ()=>{
    const antigo = await pedir('/offers/v6/proposals', 'POST', {amountCents: 29000, delivery: 'PONTO_SEGURO', message: ''})
    expect(antigo.status).toBe(422)
    expect(antigo.dados.code).toBe('VALIDATION_ERROR')
    const ok = await pedir('/offers/v6/proposals', 'POST', {amountCents: 29000, deliveryMode: 'PONTO_SEGURO'})
    expect(ok.status).toBe(201)
    expect(Object.keys(ok.dados).sort()).toEqual(CAMPOS_PROPOSTA)
    expect(ok.dados.buyerId).toBe('u1')
    expect(ok.dados.message).toBeNull()
    expect((await pedir('/offers/v6/proposals', 'POST', {amountCents: 28000})).dados.code).toBe('PROPOSAL_ALREADY_PENDING')
    expect((await pedir('/offers/v13/proposals', 'POST', {amountCents: 28000})).dados.code).toBe('OFFER_NOT_AVAILABLE')
    expect((await pedir('/offers/v4/proposals', 'POST', {amountCents: 28000})).dados.code).toBe('PROPOSALS_NOT_ALLOWED')
    expect((await pedir('/proposals?role=COMPRADOR')).dados.data.length).toBe(1)
  })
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
  const espiao = jest.spyOn(globalThis, 'fetch')
  await fireEvent.press(screen.getByRole('button', {name: 'Enviar proposta'}))
  await waitFor(()=> expect(mockReplace).toHaveBeenCalledWith('/conversa/nova?anuncio=v6'))
  const post: any = espiao.mock.calls.find((c: any)=> c[1] && c[1].method == 'POST')
  expect(JSON.parse(post[1].body)).toEqual({amountCents: 29000, deliveryMode: 'PONTO_SEGURO'})
  espiao.mockRestore()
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
  expect(await tela2.findByText('Você já tem uma proposta pendente neste anúncio.')).toBeTruthy()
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
  expect(await screen.findByText('R$ 1.550')).toBeTruthy()
  expect(screen.getByText('Expira em 18 h')).toBeTruthy()
  expect((await screen.findAllByText('Placa de vídeo genérica 8GB')).length).toBe(2)
  await fireEvent.press(screen.getByRole('button', {name: 'Aceitar proposta de R$ 1.550'}))
  expect(await screen.findByText('Proposta aceita. O anúncio fica reservado para o comprador pagar.')).toBeTruthy()
  expect(screen.getByText('Pendentes')).toBeTruthy()
  await fireEvent.press(screen.getByRole('tab', {name: 'Aceitas'}))
  expect(screen.getAllByText(/Seu preço/).length).toBe(2)
  await fireEvent.press(screen.getByRole('tab', {name: 'Encerradas'}))
  expect(screen.getByText('Cancelada')).toBeTruthy()
})

it('contraproposta precisa ficar entre a oferta e o preco e passa a vez', async ()=>{
  await render(<Propostas/>)
  await fireEvent.press(await screen.findByRole('button', {name: 'Contraproposta para a oferta de R$ 1.400'}))
  await fireEvent.changeText(screen.getByLabelText('Valor da contraproposta'), '1300')
  await fireEvent.press(screen.getByRole('button', {name: 'Mandar contraproposta'}))
  expect(screen.getByText('A contraproposta precisa ser maior que a oferta.')).toBeTruthy()
  await fireEvent.changeText(screen.getByLabelText('Valor da contraproposta'), '1700')
  await fireEvent.press(screen.getByRole('button', {name: 'Mandar contraproposta'}))
  expect(screen.getByText('Não pode passar do seu preço anunciado.')).toBeTruthy()
  const espiao = jest.spyOn(globalThis, 'fetch')
  await fireEvent.changeText(screen.getByLabelText('Valor da contraproposta'), '1500')
  await fireEvent.press(screen.getByRole('button', {name: 'Mandar contraproposta'}))
  expect(await screen.findByText('Contraproposta enviada. Agora é a vez do comprador.')).toBeTruthy()
  expect(String(espiao.mock.calls[0][0])).toContain('/proposals/p2/counter')
  expect(JSON.parse(String((espiao.mock.calls[0][1] as any).body))).toEqual({amountCents: 150000})
  espiao.mockRestore()
  expect(screen.getByText('Você mandou R$ 1.500. Esperando o comprador.')).toBeTruthy()
  expect(screen.getByText('1 contraproposta')).toBeTruthy()
  expect(screen.getByText('Pendentes 1')).toBeTruthy()
})

it('recusar manda a proposta pra aba de encerradas', async ()=>{
  await render(<Propostas/>)
  await fireEvent.press(await screen.findByRole('button', {name: 'Recusar proposta de R$ 1.400'}))
  expect(await screen.findByText('Proposta recusada.')).toBeTruthy()
  await fireEvent.press(screen.getByRole('tab', {name: 'Encerradas'}))
  expect(screen.getAllByText(/Seu preço/).length).toBe(2)
  expect(screen.getAllByText('Recusada').length).toBe(2)
})

it('sem o anuncio a proposta aparece mesmo assim', async ()=>{
  const original = globalThis.fetch
  const espiao = jest.spyOn(globalThis, 'fetch').mockImplementation(async (url: any, opcoes: any)=>{
    if(String(url).includes('/offers/')) throw new Error('rede')
    return original(url, opcoes)
  })
  await render(<Propostas/>)
  expect((await screen.findAllByText('Anúncio')).length).toBe(2)
  expect(screen.getByText('Pendentes 2')).toBeTruthy()
  expect(screen.queryByText(/Seu preço/)).toBeNull()
  espiao.mockRestore()
})

it('chat mostra as pendentes pela rota /proposals do backend', async ()=>{
  const espiao = jest.spyOn(globalThis, 'fetch')
  await render(<Chat/>)
  expect(await screen.findByText('2 esperando sua resposta')).toBeTruthy()
  expect(espiao.mock.calls.some((c: any)=> String(c[0]).includes('/proposals?role=VENDEDOR&status=PENDENTE'))).toBe(true)
  espiao.mockRestore()
})

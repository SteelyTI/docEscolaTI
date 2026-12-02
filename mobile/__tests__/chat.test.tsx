import { render, screen, fireEvent, waitFor } from '@testing-library/react-native'
import Chat from '../app/(abas)/chat'
import Conversa from '../app/conversa/[id]'
import Proposta from '../app/proposta/[id]'
import Propostas from '../app/propostas'
import { resetarMock, respostaMock, pegarVitrine } from '../src/mock'
import { listarPedidos } from '../src/mockPedidos'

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

let mockUsuario: any = null
jest.mock('../src/SessaoContext', ()=> ({
  useSessao: ()=> ({usuario: mockUsuario}),
}))

beforeEach(()=>{
  resetarMock()
  jest.clearAllMocks()
  mockUsuario = {id: 'u1', displayName: 'Usuário Teste'}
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
  expect(await screen.findByRole('button', {name: 'Conversa com o vendedor Lucas M. sobre Placa de vídeo 8GB GDDR6, 1 não lidas'})).toBeTruthy()
  expect(screen.getByRole('button', {name: 'Conversa com o comprador Marina C. sobre Placa de vídeo genérica 8GB, 1 não lidas'})).toBeTruthy()
  expect(screen.getAllByText('Proposta esperando sua resposta').length).toBe(2)
  expect(screen.getByText('Nunca abri, lacre intacto e laudo IA aprovado.')).toBeTruthy()
  expect(await screen.findByText('2 esperando sua resposta')).toBeTruthy()
  await fireEvent.press(screen.getByRole('button', {name: 'Conversa com o vendedor Lucas M. sobre Placa de vídeo 8GB GDDR6, 1 não lidas'}))
  expect(mockPush).toHaveBeenCalledWith('/conversa/t1')
  await fireEvent.press(screen.getByRole('button', {name: 'Propostas recebidas, 2 pendentes'}))
  expect(mockPush).toHaveBeenCalledWith('/propostas')
})

it('mostra as mensagens e manda uma nova', async ()=>{
  mockParams = {id: 't1'}
  await render(<Conversa/>)
  expect(await screen.findByText('Nunca abri, lacre intacto e laudo IA aprovado.')).toBeTruthy()
  expect(screen.getByText('Lucas M.')).toBeTruthy()
  expect(screen.getByText('Contatos liberados pela reserva')).toBeTruthy()
  await fireEvent.changeText(screen.getByLabelText('Mensagem'), 'Fechado, posso buscar sábado?')
  await fireEvent.press(screen.getByRole('button', {name: 'Enviar mensagem'}))
  expect(await screen.findByText('Fechado, posso buscar sábado?')).toBeTruthy()
})

it('bloqueia telefone no chat e mantem o texto (RB-15)', async ()=>{
  mockParams = {id: 't3'}
  await render(<Conversa/>)
  await fireEvent.changeText(await screen.findByLabelText('Mensagem'), 'me chama no 44 99999-1234')
  expect(screen.getByText('Contatos bloqueados até a reserva')).toBeTruthy()
  await fireEvent.press(screen.getByRole('button', {name: 'Enviar mensagem'}))
  expect(await screen.findByText('Por segurança, não mande telefone, e-mail ou chave PIX pelo chat.')).toBeTruthy()
  expect(screen.getByDisplayValue('me chama no 44 99999-1234')).toBeTruthy()
})

it('abre conversa nova a partir do anuncio', async ()=>{
  mockParams = {id: 'nova', anuncio: 'v6'}
  await render(<Conversa/>)
  expect(await screen.findByText('Mande a primeira mensagem para o vendedor.')).toBeTruthy()
  expect(screen.getByRole('button', {name: 'Fazer proposta'})).toBeTruthy()
})

it('vendedor aceita a proposta direto no chat', async ()=>{
  mockParams = {id: 't2'}
  await render(<Conversa/>)
  expect(await screen.findByText('Proposta recebida')).toBeTruthy()
  expect(screen.getByText('Marina C.')).toBeTruthy()
  expect(screen.getByText('R$ 1.550')).toBeTruthy()
  expect(screen.getByText('Consigo buscar amanhã às 18h no ponto seguro.')).toBeTruthy()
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

const CAMPOS_CHAT = ['buyerId', 'contactsReleased', 'createdAt', 'id', 'lastMessage', 'offer', 'other', 'proposal', 'readOnly', 'sellerId', 'unreadCount', 'updatedAt']
const CAMPOS_MENSAGEM = ['chatId', 'content', 'createdAt', 'id', 'readAt', 'senderId']

describe('mock de /chats (ChatOut e MessageOut do backend)', ()=>{
  it('lista as conversas com os campos do ChatOut', async ()=>{
    const r = await pedir('/chats')
    expect(r.status).toBe(200)
    expect(r.dados.meta).toEqual({nextCursor: null, limit: 20, hasMore: false})
    const t1 = r.dados.data.find((c: any)=> c.id == 't1')
    expect(Object.keys(t1).sort()).toEqual(CAMPOS_CHAT)
    expect(Object.keys(t1.offer).sort()).toEqual(['id', 'priceCents', 'status', 'title'])
    expect(Object.keys(t1.lastMessage).sort()).toEqual(CAMPOS_MENSAGEM)
    expect(t1.buyerId).toBe('u1')
    expect(t1.sellerId).toBe('s1')
    expect(t1.other).toEqual({id: 's1', displayName: 'Lucas M.', avatarUrl: null})
    expect(r.dados.data.find((c: any)=> c.id == 't2').other.displayName).toBe('Marina C.')
    expect(t1.unreadCount).toBe(1)
    expect(t1.contactsReleased).toBe(true)
    expect(t1.readOnly).toBe(false)
    expect(r.dados.data.map((c: any)=> c.id)).toEqual(['t1', 't2', 't3'])
    expect(r.dados.data.find((c: any)=> c.id == 't3').contactsReleased).toBe(false)
    expect(t1.proposal).toBeNull()
    const t3 = r.dados.data.find((c: any)=> c.id == 't3')
    expect(t3.lastMessage).toBeNull()
    expect(t3.proposal.id).toBe('p2')
    expect(Object.keys(t3.proposal).sort()).toEqual(CAMPOS_PROPOSTA)
  })

  it('mensagens vem das mais novas para as mais antigas e marcam como lidas', async ()=>{
    const r = await pedir('/chats/t1/messages')
    expect(r.dados.data.map((m: any)=> m.id)).toEqual(['m2', 'm1'])
    expect(Object.keys(r.dados.data[0]).sort()).toEqual(CAMPOS_MENSAGEM)
    expect(r.dados.data[0].chatId).toBe('t1')
    expect((await pedir('/chats/t1')).dados.unreadCount).toBe(0)
    const pagina = await pedir('/chats/t1/messages?limit=1')
    expect(pagina.dados.data.map((m: any)=> m.id)).toEqual(['m2'])
    expect(pagina.dados.meta.hasMore).toBe(true)
  })

  it('enviar mensagem devolve o MessageOut e segue os limites do backend', async ()=>{
    const ok = await pedir('/chats/t1/messages', 'POST', {content: 'Posso buscar sábado?'})
    expect(ok.status).toBe(201)
    expect(Object.keys(ok.dados).sort()).toEqual(CAMPOS_MENSAGEM)
    expect(ok.dados.senderId).toBe('u1')
    expect((await pedir('/chats/t1/messages', 'POST', {content: 'a'.repeat(2001)})).status).toBe(422)
    expect((await pedir('/chats/t1/messages', 'POST', {content: 'a'.repeat(2000)})).status).toBe(201)
    expect((await pedir('/chats/t1/messages', 'POST', {content: 'oi', kind: 'TEXT'})).status).toBe(422)
  })

  it('abrir conversa devolve 201 na primeira vez e 200 depois', async ()=>{
    const nova = await pedir('/chats', 'POST', {offerId: 'v6'})
    expect(nova.status).toBe(201)
    expect(nova.dados.offer.title).toBe('SSD NVMe 1TB')
    expect((await pedir('/chats', 'POST', {offerId: 'v6'})).status).toBe(200)
    const indisponivel = await pedir('/chats', 'POST', {offerId: 'v13'})
    expect(indisponivel.status).toBe(409)
    expect(indisponivel.dados.code).toBe('OFFER_NOT_AVAILABLE')
  })

  it('anuncio vendido deixa a conversa aberta so para quem tem pedido', async ()=>{
    pegarVitrine().find((v: any)=> v.id == 'v1').status = 'VENDIDA'
    const comPedido = await pedir('/chats/t1')
    expect(comPedido.dados.readOnly).toBe(false)
    expect(comPedido.dados.contactsReleased).toBe(true)
    const lista = listarPedidos()
    lista.splice(lista.findIndex((p: any)=> p.id == 'o1'), 1)
    const semPedido = await pedir('/chats/t1')
    expect(semPedido.dados.readOnly).toBe(true)
    expect(semPedido.dados.contactsReleased).toBe(false)
    expect((await pedir('/chats/t1/messages', 'POST', {content: 'oi'})).dados.code).toBe('CHAT_READ_ONLY')
  })

  it('proposta nao vira mensagem: aparece no campo proposal da conversa', async ()=>{
    await pedir('/offers/v6/proposals', 'POST', {amountCents: 29000})
    const t = await pedir('/chats', 'POST', {offerId: 'v6'})
    expect(t.dados.lastMessage).toBeNull()
    expect(t.dados.proposal.amountCents).toBe(29000)
  })
})

it('conversa de anuncio encerrado fica so para leitura', async ()=>{
  const original = globalThis.fetch
  const espiao = jest.spyOn(globalThis, 'fetch').mockImplementation(async (url: any, opcoes: any)=>{
    const res = await original(url, opcoes)
    if(!String(url).endsWith('/chats/t1')) return res
    const dados = await res.json()
    return new Response(JSON.stringify({...dados, readOnly: true}), {status: 200, headers: {'Content-Type': 'application/json'}})
  })
  mockParams = {id: 't1'}
  await render(<Conversa/>)
  expect(await screen.findByText('Anúncio encerrado: a conversa é só para leitura.')).toBeTruthy()
  expect(screen.queryByLabelText('Mensagem')).toBeNull()
  expect(screen.queryByRole('button', {name: 'Fazer proposta'})).toBeNull()
  espiao.mockRestore()
})

it('lista as conversas da mais recente para a mais antiga', async ()=>{
  expect((await pedir('/chats/t3/messages', 'POST', {content: 'Ainda tenho, pode vir.'})).status).toBe(201)
  expect((await pedir('/chats')).dados.data.map((c: any)=> c.id)).toEqual(['t1', 't2', 't3'])
  await render(<Chat/>)
  const botoes = await screen.findAllByRole('button', {name: /^Conversa com/})
  expect(botoes.map((b: any)=> b.props.accessibilityLabel)).toEqual([
    'Conversa com o comprador Pedro A. sobre Placa de vídeo genérica 8GB',
    'Conversa com o vendedor Lucas M. sobre Placa de vídeo 8GB GDDR6, 1 não lidas',
    'Conversa com o comprador Marina C. sobre Placa de vídeo genérica 8GB, 1 não lidas',
  ])
})

it('conversa espera a sessao para saber o papel', async ()=>{
  mockUsuario = null
  mockParams = {id: 't1'}
  const espiao = jest.spyOn(globalThis, 'fetch')
  const tela = await render(<Conversa/>)
  await waitFor(()=> expect(espiao.mock.calls.some((c: any)=> String(c[0]).endsWith('/chats/t1/messages'))).toBe(true))
  expect(screen.queryByText('Lucas M.')).toBeNull()
  expect(screen.queryByText('Vendedor')).toBeNull()
  expect(espiao.mock.calls.some((c: any)=> String(c[0]).includes('/orders?'))).toBe(false)
  mockUsuario = {id: 'u1', displayName: 'Usuário Teste'}
  await tela.rerender(<Conversa/>)
  expect(await screen.findByText('Lucas M.')).toBeTruthy()
  expect(await screen.findByRole('button', {name: 'Agendar encontro'})).toBeTruthy()
  expect(screen.getByRole('button', {name: 'Fazer proposta'})).toBeTruthy()
  const pedidos = espiao.mock.calls.map((c: any)=> String(c[0])).filter((u: string)=> u.includes('/orders?'))
  expect(pedidos.some((u: string)=> u.includes('role=COMPRADOR'))).toBe(true)
  expect(pedidos.some((u: string)=> u.includes('role=VENDEDOR'))).toBe(false)
  espiao.mockRestore()
})

it('conversa com encontro marcado abre o encontro com o pedido', async ()=>{
  mockParams = {id: 't2'}
  await render(<Conversa/>)
  await fireEvent.press(await screen.findByRole('button', {name: 'Ver encontro'}))
  expect(mockPush).toHaveBeenCalledWith('/encontro/mt1?pedido=o5')
})

it('sem o nome da outra pessoa mostra Comprador ou Vendedor', async ()=>{
  const original = globalThis.fetch
  const espiao = jest.spyOn(globalThis, 'fetch').mockImplementation(async (url: any, opcoes: any)=>{
    const res = await original(url, opcoes)
    if(!/\/chats(\?.*)?$/.test(String(url))) return res
    const dados = await res.json()
    dados.data.forEach((c: any)=>{ delete c.other })
    return new Response(JSON.stringify(dados), {status: 200, headers: {'Content-Type': 'application/json'}})
  })
  await render(<Chat/>)
  expect(await screen.findByRole('button', {name: 'Conversa com o vendedor sobre Placa de vídeo 8GB GDDR6, 1 não lidas'})).toBeTruthy()
  expect(screen.getByText('Vendedor')).toBeTruthy()
  expect(screen.getAllByText('Comprador').length).toBe(2)
  espiao.mockRestore()
})

it('erro nas mensagens mostra aviso e nao convida a mandar a primeira', async ()=>{
  const original = globalThis.fetch
  const espiao = jest.spyOn(globalThis, 'fetch').mockImplementation(async (url: any, opcoes: any)=>{
    if(String(url).endsWith('/chats/t1/messages')) return new Response(JSON.stringify({detail: 'erro'}), {status: 500, headers: {'Content-Type': 'application/json'}})
    return original(url, opcoes)
  })
  mockParams = {id: 't1'}
  await render(<Conversa/>)
  expect(await screen.findByText('Não deu para carregar as mensagens.')).toBeTruthy()
  expect(screen.queryByText(/Mande a primeira mensagem/)).toBeNull()
  espiao.mockRestore()
})

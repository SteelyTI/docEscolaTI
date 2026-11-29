import { render, screen, fireEvent, waitFor, act } from '@testing-library/react-native'
import Checkout from '../app/checkout/[id]'
import PedidoConfirmado from '../app/checkout/confirmado/[id]'
import Pedidos from '../app/pedidos/index'
import DetalhePedido from '../app/pedidos/[id]'
import Detalhes from '../app/detalhes/[id]'
import { resetarMock, respostaMock, pegarVitrine, mudarConta } from '../src/mock'
import { listarPedidos, pegarPedido } from '../src/mockPedidos'

const mockPush = jest.fn()
const mockReplace = jest.fn()
let mockParams: any = {}
let mockFoco: any = null
jest.mock('expo-router', ()=> {
  const React = require('react')
  return {
    router: {replace: jest.fn(), push: jest.fn()},
    useRouter: ()=> ({push: mockPush, replace: mockReplace, back: jest.fn()}),
    useLocalSearchParams: ()=> mockParams,
    useFocusEffect: (f: any)=> {
      mockFoco = f
      React.useEffect(f, [])
    },
  }
})

async function focar(){
  await act(async ()=>{ mockFoco() })
}

function postsDe(espiao: any){
  return espiao.mock.calls.filter((c: any)=> c[1] && c[1].method == 'POST' && String(c[0]).endsWith('/orders')).map((c: any)=> c[1].headers['Idempotency-Key'])
}

jest.mock('../src/SessaoContext', ()=> ({
  useSessao: ()=> ({usuario: {id: 'u1', displayName: 'Usuário Teste'}}),
}))

jest.setTimeout(30000)

const longo = {timeout: 6000}
const DIA = 86400000

beforeEach(()=>{
  resetarMock()
  jest.clearAllMocks()
})

async function comprar(corpo: any, chave?: string){
  const res = await respostaMock('/orders', 'POST', corpo, chave ? {'Idempotency-Key': chave} : {})
  return {status: res.status, dados: await res.json(), repetido: res.headers.get('Idempotent-Replayed')}
}

async function pegar(caminho: string){
  const res = await respostaMock(caminho, 'GET', null)
  return {status: res.status, dados: await res.json()}
}

function dois(n: number){
  return String(n).padStart(2, '0')
}

describe('mock de /orders', ()=>{
  it('cria o pedido em custodia e entra na lista', async ()=>{
    const r = await comprar({offerId: 'v3', paymentMethod: 'PIX', installments: 1, coinsToUse: 0}, 'k1')
    expect(r.status).toBe(201)
    expect(r.dados.status).toBe('AWAITING_MEETUP')
    expect(r.dados.escrow.status).toBe('HELD')
    expect(r.dados.amountCents).toBe(26000)
    expect(listarPedidos().length).toBe(6)
    expect(listarPedidos()[0].id).toBe(r.dados.id)
    expect(pegarVitrine().find((v: any)=> v.id == 'v3').status).toBe('RESERVADA')
  })

  it('mesma chave e mesmo corpo devolve o mesmo pedido sem criar outro', async ()=>{
    const corpo = {offerId: 'v3', paymentMethod: 'PIX', installments: 1, coinsToUse: 0}
    const a = await comprar(corpo, 'k1')
    const b = await comprar(corpo, 'k1')
    expect(b.status).toBe(201)
    expect(b.dados.id).toBe(a.dados.id)
    expect(b.repetido).toBe('true')
    expect(listarPedidos().length).toBe(6)
  })

  it('reusar a chave com outro corpo da 422 e sem chave da 400', async ()=>{
    await comprar({offerId: 'v3', paymentMethod: 'PIX', installments: 1, coinsToUse: 0}, 'k1')
    const r = await comprar({offerId: 'v6', paymentMethod: 'PIX', installments: 1, coinsToUse: 0}, 'k1')
    expect(r.status).toBe(422)
    expect(r.dados.code).toBe('IDEMPOTENCY_KEY_REUSED')
    const s = await comprar({offerId: 'v6', paymentMethod: 'PIX'})
    expect(s.status).toBe(400)
    expect(s.dados.code).toBe('IDEMPOTENCY_KEY_REQUIRED')
  })

  it('recusa anuncio indisponivel, proprio, saldo e moedas insuficientes', async ()=>{
    expect((await comprar({offerId: 'v13', paymentMethod: 'PIX'}, 'a')).dados.code).toBe('OFFER_NOT_AVAILABLE')
    expect((await comprar({offerId: 'v4', paymentMethod: 'PIX'}, 'b')).status).toBe(409)
    const proprio = await comprar({offerId: 'a1', paymentMethod: 'PIX'}, 'c')
    expect(proprio.status).toBe(422)
    expect(proprio.dados.code).toBe('OWN_OFFER')
    const saldo = await comprar({offerId: 'v1', paymentMethod: 'SALDO'}, 'd')
    expect(saldo.status).toBe(422)
    expect(saldo.dados.code).toBe('INSUFFICIENT_BALANCE')
    const moedas = await comprar({offerId: 'v1', paymentMethod: 'PIX', coinsToUse: 400}, 'e')
    expect(moedas.status).toBe(422)
    expect(moedas.dados.code).toBe('INSUFFICIENT_COINS')
    mudarConta({coins: 2000})
    const teto = await comprar({offerId: 'v1', paymentMethod: 'PIX', coinsToUse: 600}, 'f')
    expect(teto.dados.code).toBe('COINS_LIMIT_EXCEEDED')
    expect(listarPedidos().length).toBe(5)
  })

  it('o mesmo anuncio nao pode ser comprado duas vezes com chaves diferentes', async ()=>{
    expect((await comprar({offerId: 'v6', paymentMethod: 'PIX'}, 'x1')).status).toBe(201)
    const r = await comprar({offerId: 'v6', paymentMethod: 'PIX'}, 'x2')
    expect(r.status).toBe(409)
    expect(r.dados.code).toBe('OFFER_NOT_AVAILABLE')
  })

  it('lista com filtro de status, papel e paginacao por cursor', async ()=>{
    const andamento = await pegar('/orders?status=AWAITING_MEETUP,IN_CUSTODY')
    expect(andamento.dados.data.map((p: any)=> p.id).sort()).toEqual(['o1', 'o2', 'o5'])
    const vendas = await pegar('/orders?role=SELLER')
    expect(vendas.dados.data.map((p: any)=> p.id)).toEqual(['o5'])
    const p1 = await pegar('/orders?limit=2')
    expect(p1.dados.data.length).toBe(2)
    expect(p1.dados.meta).toEqual({nextCursor: '2', limit: 2, hasMore: true, total: 5})
    const p3 = await pegar('/orders?limit=2&cursor=4')
    expect(p3.dados.data.length).toBe(1)
    expect(p3.dados.meta.hasMore).toBe(false)
    expect(p3.dados.meta.nextCursor).toBeNull()
  })

  it('detalhe calcula garantia e liberacao a partir da entrega e esconde pedido dos outros', async ()=>{
    const entrega = new Date(Date.now() - 3 * DIA).toISOString()
    pegarPedido('o2').deliveredAt = entrega
    const r = await pegar('/orders/o2')
    const esperado = new Date(new Date(entrega).getTime() + 7 * DIA).toISOString()
    expect(r.dados.warrantyUntil).toBe(esperado)
    expect(r.dados.escrow.releasesAt).toBe(esperado)
    expect(r.dados.timeline.map((t: any)=> t.kind)).toEqual(['CONFIRMED', 'MEETUP', 'DELIVERED', 'WARRANTY'])
    listarPedidos().push({...pegarPedido('o3'), id: 'o99', buyerId: 'c2', sellerId: 's4'})
    expect((await pegar('/orders/o99')).status).toBe(404)
  })
})

describe('checkout (028)', ()=>{
  it('paga com PIX e vai para a confirmacao', async ()=>{
    mockParams = {id: 'v3'}
    await render(<Checkout/>)
    expect(await screen.findByText('Kit 16GB DDR4 3200', {}, longo)).toBeTruthy()
    expect(screen.getByRole('radio', {name: 'PIX com Custódia Steely. Aprovação imediata · Sem taxa de serviço'})).toBeChecked()
    await fireEvent.press(screen.getByRole('button', {name: 'Finalizar pagamento de R$ 260'}))
    await waitFor(()=> expect(mockReplace).toHaveBeenCalledWith('/checkout/confirmado/n1'), longo)
    expect(pegarPedido('n1').paymentMethod).toBe('PIX')
    await screen.unmount()
  })

  it('abate as moedas ESG pela regra de 1 moeda = R$ 0,01', async ()=>{
    mockParams = {id: 'v3'}
    await render(<Checkout/>)
    await fireEvent.press(await screen.findByRole('switch', {name: 'Usar 340 moedas ESG'}, longo))
    expect(screen.getByText('Abatimento Moedas ESG')).toBeTruthy()
    expect(screen.getByText('R$ 256,60')).toBeTruthy()
    await fireEvent.press(screen.getByRole('button', {name: 'Finalizar pagamento de R$ 256,60'}))
    await waitFor(()=> expect(mockReplace).toHaveBeenCalledWith('/checkout/confirmado/n1'), longo)
    expect(pegarPedido('n1').coinsUsed).toBe(340)
    expect(pegarPedido('n1').amountCents).toBe(25660)
    const perfil = await respostaMock('/me/profile', 'GET', null, {Authorization: 'Bearer access-mock-1'})
    expect((await perfil.json()).coins).toBe(0)
    await screen.unmount()
  })

  it('paga com saldo da carteira quando cobre o total', async ()=>{
    mockParams = {id: 'v3'}
    await render(<Checkout/>)
    await fireEvent.press(await screen.findByRole('radio', {name: /Saldo Carteira Steely/}, longo))
    await fireEvent.press(screen.getByRole('button', {name: 'Finalizar pagamento de R$ 260'}))
    await waitFor(()=> expect(mockReplace).toHaveBeenCalledWith('/checkout/confirmado/n1'), longo)
    expect(pegarPedido('n1').paymentMethod).toBe('SALDO')
    await screen.unmount()
  })

  it('saldo insuficiente desabilita o botao e nao cria pedido', async ()=>{
    mockParams = {id: 'v1'}
    const tela = await render(<Checkout/>)
    const opcao = await screen.findByRole('radio', {name: /Saldo Carteira Steely/}, longo)
    expect(screen.getByText('Disponível: R$ 420,00 · não cobre o total')).toBeTruthy()
    expect(screen.getByRole('button', {name: 'Finalizar pagamento de R$ 1.650'})).toBeEnabled()
    await fireEvent.press(opcao)
    const botao = screen.getByRole('button', {name: 'Finalizar pagamento de R$ 1.650'})
    expect(botao).toBeDisabled()
    await fireEvent.press(botao)
    expect(listarPedidos().length).toBe(5)
    expect(mockReplace).not.toHaveBeenCalled()
    await fireEvent.press(screen.getByRole('radio', {name: /PIX com Custódia Steely/}))
    expect(screen.getByRole('button', {name: 'Finalizar pagamento de R$ 1.650'})).toBeEnabled()
    await tela.unmount()
  })

  it('reabrir a tela com o mesmo corpo reusa a chave guardada depois de cair a rede', async ()=>{
    mockParams = {id: 'v3'}
    const original = globalThis.fetch
    let cair = true
    const espiao = jest.spyOn(globalThis, 'fetch').mockImplementation(async (url: any, opcoes: any)=>{
      if(opcoes && opcoes.method == 'POST' && cair) throw new Error('rede caiu')
      return original(url, opcoes)
    })
    let tela = await render(<Checkout/>)
    await fireEvent.press(await screen.findByRole('button', {name: 'Finalizar pagamento de R$ 260'}, longo))
    await screen.findByText('Sem conexão. Toque de novo para tentar: a cobrança não vai ser duplicada.', {}, longo)
    await tela.unmount()
    cair = false
    tela = await render(<Checkout/>)
    await fireEvent.press(await screen.findByRole('button', {name: 'Finalizar pagamento de R$ 260'}, longo))
    await waitFor(()=> expect(mockReplace).toHaveBeenCalledWith('/checkout/confirmado/n1'), longo)
    const chaves = postsDe(espiao)
    expect(chaves.length).toBe(2)
    expect(chaves[1]).toBe(chaves[0])
    expect(listarPedidos().length).toBe(6)
    espiao.mockRestore()
    await tela.unmount()
  })

  it('erro 5xx guarda a chave e 4xx definitivo troca', async ()=>{
    mockParams = {id: 'v3'}
    const original = globalThis.fetch
    let falha: any = 500
    const espiao = jest.spyOn(globalThis, 'fetch').mockImplementation(async (url: any, opcoes: any)=>{
      if(opcoes && opcoes.method == 'POST' && falha) return {ok: false, status: falha, json: async ()=> ({code: falha == 409 ? 'IDEMPOTENCY_IN_PROGRESS' : 'X', detail: 'falhou ' + falha})} as any
      return original(url, opcoes)
    })
    let tela = await render(<Checkout/>)
    await fireEvent.press(await screen.findByRole('button', {name: 'Finalizar pagamento de R$ 260'}, longo))
    await screen.findByText('falhou 500', {}, longo)
    falha = 429
    await fireEvent.press(screen.getByRole('button', {name: 'Finalizar pagamento de R$ 260'}))
    await screen.findByText('falhou 429', {}, longo)
    falha = 409
    await fireEvent.press(screen.getByRole('button', {name: 'Finalizar pagamento de R$ 260'}))
    await screen.findByText('falhou 409', {}, longo)
    expect(screen.getByRole('button', {name: 'Finalizar pagamento de R$ 260'})).toBeEnabled()
    falha = 422
    await fireEvent.press(screen.getByRole('button', {name: 'Finalizar pagamento de R$ 260'}))
    await screen.findByText('falhou 422', {}, longo)
    await tela.unmount()
    falha = 0
    tela = await render(<Checkout/>)
    await fireEvent.press(await screen.findByRole('button', {name: 'Finalizar pagamento de R$ 260'}, longo))
    await waitFor(()=> expect(mockReplace).toHaveBeenCalledWith('/checkout/confirmado/n1'), longo)
    const chaves = postsDe(espiao)
    expect(chaves.length).toBe(5)
    expect(new Set(chaves.slice(0, 4)).size).toBe(1)
    expect(chaves[4]).not.toBe(chaves[0])
    espiao.mockRestore()
    await tela.unmount()
  })

  it('mudar a forma de pagamento troca a chave', async ()=>{
    mockParams = {id: 'v1'}
    const original = globalThis.fetch
    const espiao = jest.spyOn(globalThis, 'fetch').mockImplementation(async (url: any, opcoes: any)=>{
      if(opcoes && opcoes.method == 'POST') throw new Error('rede caiu')
      return original(url, opcoes)
    })
    const tela = await render(<Checkout/>)
    await fireEvent.press(await screen.findByRole('button', {name: 'Finalizar pagamento de R$ 1.650'}, longo))
    await screen.findByText('Sem conexão. Toque de novo para tentar: a cobrança não vai ser duplicada.', {}, longo)
    await fireEvent.press(screen.getByRole('radio', {name: /Final 4242 \(simulado\)/}))
    await fireEvent.press(screen.getByRole('button', {name: 'Finalizar pagamento de R$ 1.650'}))
    await waitFor(()=> expect(postsDe(espiao).length).toBe(2), longo)
    const chaves = postsDe(espiao)
    expect(chaves[1]).not.toBe(chaves[0])
    espiao.mockRestore()
    await tela.unmount()
  })

  it('cartao simulado parcela em 3x', async ()=>{
    mockParams = {id: 'v1'}
    await render(<Checkout/>)
    await fireEvent.press(await screen.findByRole('radio', {name: /Final 4242 \(simulado\)/}, longo))
    await fireEvent.press(screen.getByRole('radio', {name: '3 vezes de R$ 550,00'}))
    expect(screen.getByText('3x de R$ 550,00')).toBeTruthy()
    await fireEvent.press(screen.getByRole('button', {name: 'Finalizar pagamento de R$ 1.650'}))
    await waitFor(()=> expect(mockReplace).toHaveBeenCalledWith('/checkout/confirmado/n1'), longo)
    expect(pegarPedido('n1').installments).toBe(3)
    expect(pegarPedido('n1').paymentMethod).toBe('CARTAO')
    await screen.unmount()
  })

  it('duplo toque nao cria dois pedidos', async ()=>{
    mockParams = {id: 'v3'}
    await render(<Checkout/>)
    const botao = await screen.findByRole('button', {name: 'Finalizar pagamento de R$ 260'}, longo)
    await fireEvent.press(botao)
    await fireEvent.press(botao)
    await waitFor(()=> expect(mockReplace).toHaveBeenCalledTimes(1), longo)
    expect(listarPedidos().length).toBe(6)
    await screen.unmount()
  })

  it('retentativa depois de cair a rede reusa a mesma chave e nao duplica', async ()=>{
    mockParams = {id: 'v3'}
    const original = globalThis.fetch
    const chaves: string[] = []
    const espiao = jest.spyOn(globalThis, 'fetch').mockImplementation(async (url: any, opcoes: any)=>{
      if(opcoes && opcoes.method == 'POST') chaves.push(opcoes.headers['Idempotency-Key'])
      const res = await original(url, opcoes)
      if(opcoes && opcoes.method == 'POST' && chaves.length == 1) throw new Error('rede caiu')
      return res
    })
    await render(<Checkout/>)
    await fireEvent.press(await screen.findByRole('button', {name: 'Finalizar pagamento de R$ 260'}, longo))
    expect(await screen.findByText('Sem conexão. Toque de novo para tentar: a cobrança não vai ser duplicada.', {}, longo)).toBeTruthy()
    expect(listarPedidos().length).toBe(6)
    await fireEvent.press(screen.getByRole('button', {name: 'Finalizar pagamento de R$ 260'}))
    await waitFor(()=> expect(mockReplace).toHaveBeenCalledWith('/checkout/confirmado/n1'), longo)
    expect(chaves.length).toBe(2)
    expect(chaves[0]).toBe(chaves[1])
    expect(listarPedidos().length).toBe(6)
    espiao.mockRestore()
    await screen.unmount()
  })

  it('anuncio que saiu do ar no meio do checkout mostra o 409', async ()=>{
    mockParams = {id: 'v3'}
    await render(<Checkout/>)
    const botao = await screen.findByRole('button', {name: 'Finalizar pagamento de R$ 260'}, longo)
    pegarVitrine().find((v: any)=> v.id == 'v3').status = 'PAUSADA'
    await fireEvent.press(botao)
    await waitFor(()=> expect(screen.getAllByText('Esse anúncio não está mais disponível para compra.').length).toBe(2), longo)
    expect(screen.getByRole('button', {name: 'Finalizar pagamento de R$ 260'})).toBeDisabled()
    await screen.unmount()
  })

  it('anuncio proprio nao abre o checkout', async ()=>{
    mockParams = {id: 'a1'}
    await render(<Checkout/>)
    expect(await screen.findByText('Você não pode comprar o seu próprio anúncio.', {}, longo)).toBeTruthy()
    await screen.unmount()
  })

  it('o botao Comprar do anuncio leva ao checkout', async ()=>{
    mockParams = {id: 'v2'}
    await render(<Detalhes/>)
    await fireEvent.press(await screen.findByRole('button', {name: 'Comprar por R$ 980'}, longo))
    expect(mockPush).toHaveBeenCalledWith('/checkout/v2')
    await screen.unmount()
  })
})

describe('pedido confirmado (029)', ()=>{
  it('mostra custodia, metodo, ESG e leva para a conversa do pedido', async ()=>{
    mockParams = {id: 'o1'}
    await render(<PedidoConfirmado/>)
    expect(await screen.findByText('Pagamento confirmado!', {}, longo)).toBeTruthy()
    expect(screen.queryByText('Pagamento em custódia!')).toBeNull()
    expect(screen.getByText('Pedido #STY-4829 · O valor fica reservado e só entra em custódia quando o vendedor ler o QR na entrega; depois disso são 7 dias de garantia.')).toBeTruthy()
    expect(screen.getByText('Valor reservado')).toBeTruthy()
    expect(screen.getByText('R$ 1.562,00')).toBeTruthy()
    expect(screen.getByText('PIX Custódia Steely')).toBeTruthy()
    expect(screen.getByText('-1,4 kg de e-lixo · -38 kg CO2 · +35 moedas')).toBeTruthy()
    await fireEvent.press(screen.getByRole('button', {name: 'Agendar retirada'}))
    expect(mockPush).toHaveBeenCalledWith('/conversa/t1')
    await fireEvent.press(screen.getByRole('button', {name: 'Meus pedidos'}))
    expect(mockReplace).toHaveBeenCalledWith('/pedidos')
    await screen.unmount()
  })

  it('pedido novo leva para a conversa criada na compra', async ()=>{
    const r = await comprar({offerId: 'v6', paymentMethod: 'PIX'}, 'z1')
    mockParams = {id: r.dados.id}
    await render(<PedidoConfirmado/>)
    expect(await screen.findByText('A combinar no chat', {}, longo)).toBeTruthy()
    await fireEvent.press(screen.getByRole('button', {name: 'Agendar retirada'}))
    expect(mockPush).toHaveBeenCalledWith('/conversa/' + r.dados.threadId)
    await screen.unmount()
  })

  it('sem conversa vai para a aba de chat', async ()=>{
    mockParams = {id: 'o2'}
    await render(<PedidoConfirmado/>)
    await fireEvent.press(await screen.findByRole('button', {name: 'Agendar retirada'}, longo))
    expect(mockPush).toHaveBeenCalledWith('/chat')
    await screen.unmount()
  })
})

describe('meus pedidos (030)', ()=>{
  it('lista todos e filtra por status', async ()=>{
    mockParams = {}
    await render(<Pedidos/>)
    expect(await screen.findByText('Placa de vídeo 8GB GDDR6', {}, longo)).toBeTruthy()
    expect(screen.getByText('5')).toBeTruthy()
    await fireEvent.press(screen.getByRole('tab', {name: 'Em disputa'}))
    expect(await screen.findByText('Fonte 650W 80 Plus', {}, longo)).toBeTruthy()
    expect(screen.queryByText('SSD NVMe 1TB')).toBeNull()
    await fireEvent.press(screen.getByRole('tab', {name: 'Entregues'}))
    expect(await screen.findByText('Memória RAM 16GB DDR4', {}, longo)).toBeTruthy()
    expect(screen.queryByText('Fonte 650W 80 Plus')).toBeNull()
    await fireEvent.press(screen.getByRole('tab', {name: 'Em andamento'}))
    expect(await screen.findByText('SSD NVMe 1TB', {}, longo)).toBeTruthy()
    expect(screen.getByText('3')).toBeTruthy()
    expect(screen.queryByText('Memória RAM 16GB DDR4')).toBeNull()
    await screen.unmount()
  })

  it('acoes de cada status levam para as rotas certas', async ()=>{
    mockParams = {}
    await render(<Pedidos/>)
    await fireEvent.press(await screen.findByRole('button', {name: 'Meu QR de entrega'}, longo))
    expect(mockPush).toHaveBeenCalledWith('/entrega/o1')
    await fireEvent.press(screen.getByRole('button', {name: 'Validar entrega'}))
    expect(mockPush).toHaveBeenCalledWith('/entrega/o5')
    await fireEvent.press(screen.getByRole('button', {name: 'Solicitar garantia'}))
    expect(mockPush).toHaveBeenCalledWith('/garantia/o2')
    await fireEvent.press(screen.getByRole('button', {name: 'Ver disputa'}))
    expect(mockPush).toHaveBeenCalledWith('/disputa/d142')
    expect(screen.getByRole('button', {name: 'Avaliar compra, em breve'})).toBeDisabled()
    await fireEvent.press(screen.getByRole('button', {name: /Pedido STY-4711/}))
    expect(mockPush).toHaveBeenCalledWith('/pedidos/o2')
    await screen.unmount()
  })

  it('busca por numero do pedido', async ()=>{
    mockParams = {}
    await render(<Pedidos/>)
    await screen.findByText('Placa de vídeo 8GB GDDR6', {}, longo)
    await fireEvent.changeText(screen.getByLabelText('Buscar por peça ou número do pedido'), '#STY-4711')
    await fireEvent(screen.getByLabelText('Buscar por peça ou número do pedido'), 'submitEditing')
    expect(await screen.findByText('SSD NVMe 1TB', {}, longo)).toBeTruthy()
    expect(screen.queryByText('Placa de vídeo 8GB GDDR6')).toBeNull()
    await screen.unmount()
  })

  it('carrega a proxima pagina pelo cursor', async ()=>{
    const base = pegarPedido('o3')
    for(let i = 0; i < 12; i++){
      listarPedidos().push({...base, id: 'x' + i, code: 'STY-1' + dois(i), createdAt: new Date(Date.now() - (30 + i) * DIA).toISOString()})
    }
    mockParams = {}
    await render(<Pedidos/>)
    await screen.findByText('Placa de vídeo 8GB GDDR6', {}, longo)
    expect(screen.getByTestId('pedidos').props.data.length).toBe(10)
    expect(screen.getByText('17')).toBeTruthy()
    await fireEvent(screen.getByTestId('pedidos'), 'onEndReached')
    await waitFor(()=> expect(screen.getByTestId('pedidos').props.data.length).toBe(17), longo)
    await screen.unmount()
  })

  it('cartao aguardando encontro fala em valor reservado e em custodia mostra o prazo', async ()=>{
    pegarPedido('o2').deliveredAt = new Date(Date.now() - 3 * DIA).toISOString()
    mockParams = {}
    const tela = await render(<Pedidos/>)
    expect((await screen.findAllByText('Valor reservado · entra em custódia na entrega', {}, longo)).length).toBe(2)
    expect(screen.getByText('Valor em custódia · liberado em 4 dias')).toBeTruthy()
    await tela.unmount()
  })

  it('voltar para a tela recarrega com o filtro e a busca atuais', async ()=>{
    mockParams = {}
    const tela = await render(<Pedidos/>)
    await screen.findByText('Placa de vídeo 8GB GDDR6', {}, longo)
    await fireEvent.press(screen.getByRole('tab', {name: 'Em disputa'}))
    await screen.findByText('Fonte 650W 80 Plus', {}, longo)
    await fireEvent.changeText(screen.getByLabelText('Buscar por peça ou número do pedido'), 'Fonte')
    const espiao = jest.spyOn(globalThis, 'fetch')
    await focar()
    await waitFor(()=> expect(espiao).toHaveBeenCalled(), longo)
    const url = String(espiao.mock.calls[espiao.mock.calls.length - 1][0])
    expect(url).toContain('status=DISPUTED')
    expect(url).toContain('q=Fonte')
    expect(await screen.findByText('Fonte 650W 80 Plus', {}, longo)).toBeTruthy()
    expect(screen.queryByText('Placa de vídeo 8GB GDDR6')).toBeNull()
    espiao.mockRestore()
    await tela.unmount()
  })

  it('pagina antiga que chega depois de trocar o filtro e descartada e nao trava a proxima', async ()=>{
    const base = pegarPedido('o3')
    for(let i = 0; i < 12; i++){
      listarPedidos().push({...base, id: 'x' + i, code: 'STY-1' + dois(i), createdAt: new Date(Date.now() - (30 + i) * DIA).toISOString()})
    }
    const original = globalThis.fetch
    let soltar: any = null
    const portao = new Promise(r => { soltar = r })
    let presa = true
    const espiao = jest.spyOn(globalThis, 'fetch').mockImplementation(async (url: any, opcoes: any)=>{
      if(String(url).includes('cursor=') && presa){
        presa = false
        await portao
      }
      return original(url, opcoes)
    })
    mockParams = {}
    const tela = await render(<Pedidos/>)
    await screen.findByText('Placa de vídeo 8GB GDDR6', {}, longo)
    const mais = fireEvent(screen.getByTestId('pedidos'), 'onEndReached')
    await waitFor(()=> expect(presa).toBe(false), longo)
    await fireEvent.press(screen.getByRole('tab', {name: 'Em disputa'}))
    await screen.findByText('Fonte 650W 80 Plus', {}, longo)
    soltar()
    await mais
    await act(async ()=>{ await new Promise(r => setTimeout(r, 200)) })
    expect(screen.getByTestId('pedidos').props.data.map((p: any)=> p.id)).toEqual(['o4'])
    await fireEvent.press(screen.getByRole('tab', {name: 'Todos'}))
    await waitFor(()=> expect(screen.getByTestId('pedidos').props.data.length).toBe(10), longo)
    await fireEvent(screen.getByTestId('pedidos'), 'onEndReached')
    await waitFor(()=> expect(screen.getByTestId('pedidos').props.data.length).toBe(17), longo)
    espiao.mockRestore()
    await tela.unmount()
  })

  it('lista vazia e erro com tentar de novo', async ()=>{
    listarPedidos().splice(0)
    mockParams = {}
    await render(<Pedidos/>)
    expect(await screen.findByText('Você ainda não tem pedidos.', {}, longo)).toBeTruthy()
    await screen.unmount()

    const espiao = jest.spyOn(globalThis, 'fetch').mockRejectedValueOnce(new Error('rede'))
    await render(<Pedidos/>)
    expect(await screen.findByText('Sem conexão. Confira a internet.', {}, longo)).toBeTruthy()
    espiao.mockRestore()
    await screen.unmount()
  })
})

describe('detalhes do pedido (031)', ()=>{
  it('pedido em custodia mostra prazos calculados da entrega e acoes', async ()=>{
    const entrega = new Date(Date.now() - 3 * DIA)
    pegarPedido('o2').deliveredAt = entrega.toISOString()
    const ate = new Date(entrega.getTime() + 7 * DIA)
    mockParams = {id: 'o2'}
    await render(<DetalhePedido/>)
    expect(await screen.findByText('Pedido #STY-4711', {}, longo)).toBeTruthy()
    expect(screen.getByText('Liberado ao vendedor em 4 dias, se você não abrir uma disputa.')).toBeTruthy()
    expect(screen.getByText('Válida até ' + dois(ate.getDate()) + '/' + dois(ate.getMonth() + 1) + ' · ' + dois(ate.getHours()) + ':' + dois(ate.getMinutes()))).toBeTruthy()
    expect(screen.getByText('Entrega confirmada por QR Code')).toBeTruthy()
    await fireEvent.press(screen.getByRole('button', {name: 'Abrir disputa'}))
    expect(mockPush).toHaveBeenCalledWith('/disputa/abrir/o2')
    await fireEvent.press(screen.getByRole('button', {name: 'Solicitar garantia'}))
    expect(mockPush).toHaveBeenCalledWith('/garantia/o2')
    await fireEvent.press(screen.getByRole('button', {name: 'Comprovante da transação em PDF'}))
    expect(screen.getByText('Comprovante disponível quando o backend gerar.')).toBeTruthy()
    await screen.unmount()
  })

  it('aguardando encontro: comprador ve o QR e vendedor valida', async ()=>{
    mockParams = {id: 'o1'}
    await render(<DetalhePedido/>)
    await fireEvent.press(await screen.findByRole('button', {name: 'Meu QR de entrega'}, longo))
    expect(mockPush).toHaveBeenCalledWith('/entrega/o1')
    expect(screen.getByText('Encontro combinado')).toBeTruthy()
    expect(screen.getByText('Valor reservado')).toBeTruthy()
    expect(screen.getByText('Entra em custódia na entrega, quando o vendedor ler o seu QR Code. Depois disso são 7 dias de garantia.')).toBeTruthy()
    expect(screen.queryByText('Valor em custódia')).toBeNull()
    await screen.unmount()

    mockParams = {id: 'o5'}
    await render(<DetalhePedido/>)
    expect(await screen.findByText('Comprador: Marina C. · Bairro Centro', {}, longo)).toBeTruthy()
    await fireEvent.press(screen.getByRole('button', {name: 'Validar entrega'}))
    expect(mockPush).toHaveBeenCalledWith('/entrega/o5')
    await screen.unmount()
  })

  it('em disputa bloqueia a custodia e leva para a disputa', async ()=>{
    mockParams = {id: 'o4'}
    await render(<DetalhePedido/>)
    expect(await screen.findByText('Bloqueado', {}, longo)).toBeTruthy()
    await fireEvent.press(screen.getByRole('button', {name: 'Ver disputa'}))
    expect(mockPush).toHaveBeenCalledWith('/disputa/d142')
    await screen.unmount()
  })

  it('concluido mostra valor liberado e avaliacao em breve', async ()=>{
    mockParams = {id: 'o3'}
    await render(<DetalhePedido/>)
    expect(await screen.findByText('Valor liberado', {}, longo)).toBeTruthy()
    expect(screen.getByRole('button', {name: 'Avaliar compra, em breve'})).toBeDisabled()
    await screen.unmount()
  })

  it('em custodia continua mostrando valor em custodia', async ()=>{
    pegarPedido('o2').deliveredAt = new Date(Date.now() - 3 * DIA).toISOString()
    mockParams = {id: 'o2'}
    const tela = await render(<DetalhePedido/>)
    expect(await screen.findByText('Valor em custódia', {}, longo)).toBeTruthy()
    expect(screen.queryByText('Valor reservado')).toBeNull()
    await tela.unmount()
  })

  it('erro ao atualizar mantem o pedido na tela com aviso pequeno', async ()=>{
    mockParams = {id: 'o1'}
    const tela = await render(<DetalhePedido/>)
    expect(await screen.findByText('Pedido #STY-4829', {}, longo)).toBeTruthy()
    const espiao = jest.spyOn(globalThis, 'fetch').mockRejectedValueOnce(new Error('rede'))
    await focar()
    expect(await screen.findByText('Não deu para atualizar. Puxe para tentar de novo.', {}, longo)).toBeTruthy()
    expect(screen.getByText('Pedido #STY-4829')).toBeTruthy()
    expect(screen.queryByText('Sem conexão. Confira a internet.')).toBeNull()
    espiao.mockRestore()
    await act(async ()=>{ screen.getByTestId('pedido').props.refreshControl.props.onRefresh() })
    await waitFor(()=> expect(screen.queryByText('Não deu para atualizar. Puxe para tentar de novo.')).toBeNull(), longo)
    await tela.unmount()
  })

  it('sem dados e sem conexao mostra a tela de erro', async ()=>{
    const espiao = jest.spyOn(globalThis, 'fetch').mockRejectedValueOnce(new Error('rede'))
    mockParams = {id: 'o1'}
    const tela = await render(<DetalhePedido/>)
    expect(await screen.findByText('Sem conexão. Confira a internet.', {}, longo)).toBeTruthy()
    espiao.mockRestore()
    await fireEvent.press(screen.getByRole('button', {name: 'Tentar de novo'}))
    expect(await screen.findByText('Pedido #STY-4829', {}, longo)).toBeTruthy()
    await tela.unmount()
  })

  it('pedido de outra pessoa da nao encontrado', async ()=>{
    listarPedidos().push({...pegarPedido('o3'), id: 'o99', buyerId: 'c2', sellerId: 's4'})
    mockParams = {id: 'o99'}
    await render(<DetalhePedido/>)
    expect(await screen.findByText('Pedido não encontrado.', {}, longo)).toBeTruthy()
    await screen.unmount()
  })
})

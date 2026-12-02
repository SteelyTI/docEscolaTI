import { render, screen, fireEvent, waitFor, act } from '@testing-library/react-native'
import Checkout from '../app/checkout/[id]'
import PedidoConfirmado from '../app/checkout/confirmado/[id]'
import Pedidos from '../app/pedidos/index'
import DetalhePedido from '../app/pedidos/[id]'
import Detalhes from '../app/detalhes/[id]'
import { resetarMock, respostaMock, pegarVitrine, mudarConta, ligarPerfilCompleto } from '../src/mock'
import { listarPedidos, pegarPedido } from '../src/mockPedidos'
import { mudarStatusEncontro } from '../src/mockEncontro'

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
  return espiao.mock.calls.filter((c: any)=> c[1] && c[1].method == 'POST' && String(c[0]).endsWith('/checkout')).map((c: any)=> c[1].headers['Idempotency-Key'])
}

function corposDe(espiao: any){
  return espiao.mock.calls.filter((c: any)=> c[1] && c[1].method == 'POST' && String(c[0]).endsWith('/checkout')).map((c: any)=> JSON.parse(c[1].body))
}

jest.mock('../src/SessaoContext', ()=> ({
  useSessao: ()=> ({usuario: {id: 'u1', displayName: 'Usuário Teste'}}),
}))

jest.setTimeout(30000)

const longo = {timeout: 6000}
const DIA = 86400000

const CAMPOS_PEDIDO = ['amountCents', 'buyerId', 'cashbackCoins', 'coinsDiscountUsed', 'completedAt', 'createdAt', 'deliveredAt', 'discountCents', 'escrow', 'id', 'meetup', 'number', 'offerId', 'offerTitle', 'paidCents', 'paymentMethod', 'platformFeeCents', 'proposalId', 'sellerId', 'status', 'timeline']
const CAMPOS_CUSTODIA = ['amountCents', 'custodyReleaseStatus', 'custodyReleasesAt', 'finalType', 'finalizedAt', 'gatewayProvider', 'gatewayTransactionId', 'heldAt', 'status']
const CAMPOS_PREVIA = ['amountCents', 'coinValueCents', 'coinsAvailable', 'custodyDays', 'gatewayProvider', 'maxCoinsDiscount', 'offerId', 'offerTitle', 'paymentMethods', 'platformFeeCents', 'proposalId', 'sandbox']

beforeEach(()=>{
  resetarMock()
  jest.clearAllMocks()
})

async function comprar(corpo: any, chave?: string){
  const res = await respostaMock('/checkout', 'POST', corpo, chave ? {'Idempotency-Key': chave} : {})
  return {status: res.status, dados: await res.json(), repetido: res.headers.get('Idempotent-Replayed')}
}

function pix(offerId: string, total: number, extra: any = {}){
  return {offerId: offerId, paymentMethod: 'PIX_SANDBOX', expectedAmountCents: total, coinsDiscount: 0, ...extra}
}

async function pegar(caminho: string){
  const res = await respostaMock(caminho, 'GET', null)
  return {status: res.status, dados: await res.json()}
}

function ultimaLista(espiao: any){
  return espiao.mock.calls.map((c: any)=> String(c[0])).filter((u: string)=> u.includes('/orders?')).pop()
}

function disputasComErro(){
  const original = globalThis.fetch
  return jest.spyOn(globalThis, 'fetch').mockImplementation(async (url: any, opcoes: any)=>{
    if(String(url).includes('/disputes')) return new Response(JSON.stringify({detail: 'erro'}), {status: 500, headers: {'Content-Type': 'application/json'}})
    return original(url, opcoes)
  })
}

function dois(n: number){
  return String(n).padStart(2, '0')
}

function copiarO2(){
  const base = pegarPedido('o2')
  for(let i = 0; i < 12; i++){
    listarPedidos().push({...base, id: 'x' + i, number: 'STY-1' + dois(i), createdAt: new Date(Date.now() - (30 + i) * DIA).toISOString()})
  }
}

describe('mock de /checkout e /orders (contrato da EDTS-411)', ()=>{
  it('previa do checkout tem os campos do CheckoutPreview', async ()=>{
    const r = await pegar('/checkout/preview?offerId=v1')
    expect(r.status).toBe(200)
    expect(Object.keys(r.dados).sort()).toEqual(CAMPOS_PREVIA)
    expect(r.dados.amountCents).toBe(165000)
    expect(r.dados.coinsAvailable).toBe(340)
    expect(r.dados.maxCoinsDiscount).toBe(340)
    expect(r.dados.paymentMethods).toEqual(['PIX_SANDBOX', 'CARTAO_SANDBOX'])
    mudarConta({coins: 2000})
    expect((await pegar('/checkout/preview?offerId=v1')).dados.maxCoinsDiscount).toBe(500)
    const proprio = await pegar('/checkout/preview?offerId=a1')
    expect(proprio.status).toBe(422)
    expect(proprio.dados.code).toBe('OWN_OFFER')
    expect((await pegar('/checkout/preview?offerId=v13')).dados.code).toBe('OFFER_NOT_AVAILABLE')
    expect((await pegar('/checkout/preview?offerId=zz')).status).toBe(404)
  })

  it('previa do checkout aceita offerId (PR 76) ou offer_id (main)', async ()=>{
    expect((await pegar('/checkout/preview?offer_id=v1')).status).toBe(200)
    expect((await pegar('/checkout/preview?offerId=v1&offer_id=v1')).status).toBe(200)
    expect((await pegar('/checkout/preview?offerId=v1&proposalId=p9')).dados.code).toBe('PROPOSAL_NOT_ACCEPTED')
    const r = await pegar('/checkout/preview')
    expect(r.status).toBe(422)
    expect(r.dados.code).toBe('VALIDATION_ERROR')
  })

  it('cria o pedido com os campos do OrderOut e entra na lista', async ()=>{
    const r = await comprar(pix('v3', 26000), 'k1')
    expect(r.status).toBe(201)
    expect(Object.keys(r.dados).sort()).toEqual(CAMPOS_PEDIDO)
    expect(Object.keys(r.dados.escrow).sort()).toEqual(CAMPOS_CUSTODIA)
    expect(r.dados.status).toBe('AWAITING_MEETUP')
    expect(r.dados.escrow.status).toBe('RETIDO')
    expect(r.dados.escrow.custodyReleaseStatus).toBe('AGUARDANDO_QR')
    expect(r.dados.escrow.custodyReleasesAt).toBeNull()
    expect(r.dados.number).toBe('STY-4901')
    expect(r.dados.amountCents).toBe(26000)
    expect(r.dados.paidCents).toBe(26000)
    expect(r.dados.paymentMethod).toBe('PIX_SANDBOX')
    expect(r.dados.timeline.map((t: any)=> t.code)).toEqual(['PAYMENT_HELD'])
    expect(listarPedidos().length).toBe(6)
    expect(listarPedidos()[0].id).toBe(r.dados.id)
    expect(pegarVitrine().find((v: any)=> v.id == 'v3').status).toBe('RESERVADA')
  })

  it('moedas abatem o valor cobrado e o vendedor recebe o valor cheio', async ()=>{
    const r = await comprar(pix('v3', 25660, {coinsDiscount: 340}), 'k1')
    expect(r.status).toBe(201)
    expect(r.dados.amountCents).toBe(26000)
    expect(r.dados.paidCents).toBe(25660)
    expect(r.dados.discountCents).toBe(340)
    expect(r.dados.coinsDiscountUsed).toBe(340)
  })

  it('mesma chave e mesmo corpo devolve o mesmo pedido sem criar outro', async ()=>{
    const a = await comprar(pix('v3', 26000), 'k1')
    const b = await comprar(pix('v3', 26000), 'k1')
    expect(b.status).toBe(201)
    expect(b.dados.id).toBe(a.dados.id)
    expect(b.repetido).toBe('true')
    expect(listarPedidos().length).toBe(6)
  })

  it('reusar a chave com outro corpo da 422 e sem chave da 400', async ()=>{
    await comprar(pix('v3', 26000), 'k1')
    const r = await comprar(pix('v6', 31000), 'k1')
    expect(r.status).toBe(422)
    expect(r.dados.code).toBe('IDEMPOTENCY_KEY_REUSED')
    const s = await comprar(pix('v6', 31000))
    expect(s.status).toBe(400)
    expect(s.dados.code).toBe('IDEMPOTENCY_KEY_REQUIRED')
  })

  it('recusa corpo fora do contrato, anuncio indisponivel, proprio, moedas e preco mudado', async ()=>{
    expect((await comprar(pix('v13', 50000), 'a')).dados.code).toBe('OFFER_NOT_AVAILABLE')
    expect((await comprar(pix('v4', 89000), 'b')).status).toBe(409)
    const proprio = await comprar(pix('a1', 165000), 'c')
    expect(proprio.status).toBe(422)
    expect(proprio.dados.code).toBe('OWN_OFFER')
    const antigo = await comprar({offerId: 'v1', paymentMethod: 'PIX', installments: 1, coinsToUse: 0}, 'd')
    expect(antigo.status).toBe(422)
    expect(antigo.dados.code).toBe('VALIDATION_ERROR')
    const semTotal = await comprar({offerId: 'v1', paymentMethod: 'PIX_SANDBOX'}, 'd2')
    expect(semTotal.dados.code).toBe('VALIDATION_ERROR')
    const moedas = await comprar(pix('v1', 164600, {coinsDiscount: 400}), 'e')
    expect(moedas.status).toBe(409)
    expect(moedas.dados.code).toBe('INSUFFICIENT_BALANCE')
    mudarConta({coins: 2000})
    const teto = await comprar(pix('v1', 164400, {coinsDiscount: 600}), 'f')
    expect(teto.status).toBe(422)
    expect(teto.dados.code).toBe('COIN_DISCOUNT_LIMIT_EXCEEDED')
    const preco = await comprar(pix('v1', 160000), 'g')
    expect(preco.status).toBe(409)
    expect(preco.dados.code).toBe('PRICE_CHANGED')
    const proposta = await comprar(pix('v1', 165000, {proposalId: 'p1'}), 'h')
    expect(proposta.status).toBe(409)
    expect(proposta.dados.code).toBe('PROPOSAL_NOT_ACCEPTED')
    expect(listarPedidos().length).toBe(5)
  })

  it('o mesmo anuncio nao pode ser comprado duas vezes com chaves diferentes', async ()=>{
    expect((await comprar(pix('v6', 31000), 'x1')).status).toBe(201)
    const r = await comprar(pix('v6', 31000), 'x2')
    expect(r.status).toBe(409)
    expect(r.dados.code).toBe('OFFER_NOT_AVAILABLE')
  })

  it('lista por papel e status com paginacao por cursor', async ()=>{
    const compras = await pegar('/orders')
    expect(compras.dados.data.map((p: any)=> p.id)).toEqual(['o1', 'o2', 'o4', 'o3'])
    const aguardando = await pegar('/orders?role=COMPRADOR&status=AWAITING_MEETUP')
    expect(aguardando.dados.data.map((p: any)=> p.id)).toEqual(['o1'])
    const vendas = await pegar('/orders?role=VENDEDOR')
    expect(vendas.dados.data.map((p: any)=> p.id)).toEqual(['o5'])
    expect((await pegar('/orders?role=SELLER')).status).toBe(422)
    expect((await pegar('/orders?status=AWAITING_MEETUP,IN_CUSTODY')).status).toBe(422)
    const p1 = await pegar('/orders?limit=2')
    expect(p1.dados.data.length).toBe(2)
    expect(p1.dados.meta).toEqual({nextCursor: '2', limit: 2, hasMore: true})
    const p2 = await pegar('/orders?limit=2&cursor=2')
    expect(p2.dados.data.length).toBe(2)
    expect(p2.dados.meta.hasMore).toBe(false)
    expect(p2.dados.meta.nextCursor).toBeNull()
  })

  it('pedido segue o OrderOut do backend sem role, disputeId e code', async ()=>{
    for(const id of ['o1', 'o2', 'o3', 'o4', 'o5']){
      const r = await pegar('/orders/' + id)
      expect(Object.keys(r.dados).sort()).toEqual(CAMPOS_PEDIDO)
      expect(['AWAITING_MEETUP', 'IN_CUSTODY', 'COMPLETED']).toContain(r.dados.status)
    }
    const lista = await pegar('/orders?role=VENDEDOR')
    expect(Object.keys(lista.dados.data[0]).sort()).toEqual(CAMPOS_PEDIDO)
    expect(lista.dados.data[0].sellerId).toBe('u1')
  })

  it('detalhe calcula a custodia a partir da entrega e esconde pedido dos outros', async ()=>{
    const entrega = new Date(Date.now() - 3 * DIA).toISOString()
    pegarPedido('o2').deliveredAt = entrega
    const r = await pegar('/orders/o2')
    const esperado = new Date(new Date(entrega).getTime() + 7 * DIA).toISOString()
    expect(r.dados.escrow.custodyReleasesAt).toBe(esperado)
    expect(r.dados.escrow.custodyReleaseStatus).toBe('EM_GARANTIA_7D')
    expect(r.dados.cashbackCoins).toBe(50)
    expect(r.dados.timeline.map((t: any)=> t.code)).toEqual(['PAYMENT_HELD', 'MEETUP_CONFIRMED', 'DELIVERED'])
    const concluido = await pegar('/orders/o3')
    expect(concluido.dados.escrow.status).toBe('LIBERADO')
    expect(concluido.dados.escrow.finalType).toBe('LIBERACAO_AUTOMATICA')
    expect(concluido.dados.completedAt).toBe(concluido.dados.escrow.finalizedAt)
    listarPedidos().push({...pegarPedido('o3'), id: 'o99', buyerId: 'c2', sellerId: 's4'})
    const outro = await pegar('/orders/o99')
    expect(outro.status).toBe(404)
    expect(outro.dados.code).toBe('NOT_FOUND')
  })
})

describe('checkout (028)', ()=>{
  it('paga com PIX mandando o corpo do CheckoutIn e vai para a confirmacao', async ()=>{
    mockParams = {id: 'v3'}
    const espiao = jest.spyOn(globalThis, 'fetch')
    await render(<Checkout/>)
    expect(await screen.findByText('Kit 16GB DDR4 3200', {}, longo)).toBeTruthy()
    expect(screen.getByRole('radio', {name: 'PIX com Custódia Steely. Aprovação imediata · Sem taxa de serviço'})).toBeChecked()
    await fireEvent.press(screen.getByRole('button', {name: 'Finalizar pagamento de R$ 260'}))
    await waitFor(()=> expect(mockReplace).toHaveBeenCalledWith('/checkout/confirmado/n1'), longo)
    expect(String(espiao.mock.calls[0][0])).toContain('/checkout/preview?offerId=v3&offer_id=v3')
    expect(corposDe(espiao)).toEqual([{offerId: 'v3', paymentMethod: 'PIX_SANDBOX', expectedAmountCents: 26000, coinsDiscount: 0}])
    expect(pegarPedido('n1').paymentMethod).toBe('PIX_SANDBOX')
    espiao.mockRestore()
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
    ligarPerfilCompleto()
    const perfil = await respostaMock('/me/profile', 'GET', null, {Authorization: 'Bearer access-mock-1'})
    expect((await perfil.json()).coins).toBe(0)
    await screen.unmount()
  })

  it('paga com o cartao simulado', async ()=>{
    mockParams = {id: 'v1'}
    await render(<Checkout/>)
    await fireEvent.press(await screen.findByRole('radio', {name: /Final 4242 \(simulado\)/}, longo))
    expect(screen.queryByRole('radio', {name: /Saldo Carteira/})).toBeNull()
    await fireEvent.press(screen.getByRole('button', {name: 'Finalizar pagamento de R$ 1.650'}))
    await waitFor(()=> expect(mockReplace).toHaveBeenCalledWith('/checkout/confirmado/n1'), longo)
    expect(pegarPedido('n1').paymentMethod).toBe('CARTAO_SANDBOX')
    await screen.unmount()
  })

  it('preco que mudou da 409 PRICE_CHANGED, atualiza o total e paga no segundo toque', async ()=>{
    mockParams = {id: 'v3'}
    const espiao = jest.spyOn(globalThis, 'fetch')
    const tela = await render(<Checkout/>)
    const botao = await screen.findByRole('button', {name: 'Finalizar pagamento de R$ 260'}, longo)
    pegarVitrine().find((v: any)=> v.id == 'v3').priceCents = 27000
    await fireEvent.press(botao)
    expect(await screen.findByText('O valor mudou. Confira o novo total e toque de novo para pagar.', {}, longo)).toBeTruthy()
    await fireEvent.press(await screen.findByRole('button', {name: 'Finalizar pagamento de R$ 270'}, longo))
    await waitFor(()=> expect(mockReplace).toHaveBeenCalledWith('/checkout/confirmado/n1'), longo)
    const chaves = postsDe(espiao)
    expect(chaves.length).toBe(2)
    expect(chaves[1]).not.toBe(chaves[0])
    expect(corposDe(espiao)[1].expectedAmountCents).toBe(27000)
    espiao.mockRestore()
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
    expect(await screen.findByText('Esse anúncio não está mais disponível para compra.', {}, longo)).toBeTruthy()
    expect(screen.getByText('O anúncio não está disponível.')).toBeTruthy()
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
  it('mostra o valor reservado, o metodo e leva para a conversa do anuncio', async ()=>{
    mockParams = {id: 'o1'}
    await render(<PedidoConfirmado/>)
    expect(await screen.findByText('Pagamento confirmado!', {}, longo)).toBeTruthy()
    expect(screen.getByText('Pedido #STY-4829 · O valor fica reservado e só entra em custódia quando o vendedor ler o QR na entrega; depois disso são 7 dias de garantia.')).toBeTruthy()
    expect(screen.getByText('Valor reservado')).toBeTruthy()
    expect(screen.getByText('R$ 1.562,00')).toBeTruthy()
    expect(screen.getByText('PIX Custódia Steely')).toBeTruthy()
    expect(screen.getByText('A combinar no chat')).toBeTruthy()
    await fireEvent.press(screen.getByRole('button', {name: 'Agendar retirada'}))
    expect(mockPush).toHaveBeenCalledWith('/conversa/nova?anuncio=v1')
    await fireEvent.press(screen.getByRole('button', {name: 'Meus pedidos'}))
    expect(mockReplace).toHaveBeenCalledWith('/pedidos')
    await screen.unmount()
  })

  it('pedido novo com moedas mostra o desconto e abre a conversa do anuncio', async ()=>{
    const r = await comprar(pix('v6', 30660, {coinsDiscount: 340}), 'z1')
    mockParams = {id: r.dados.id}
    await render(<PedidoConfirmado/>)
    expect(await screen.findByText('340 · - R$ 3,40', {}, longo)).toBeTruthy()
    expect(screen.getByText('R$ 306,60')).toBeTruthy()
    await fireEvent.press(screen.getByRole('button', {name: 'Agendar retirada'}))
    expect(mockPush).toHaveBeenCalledWith('/conversa/nova?anuncio=v6')
    await screen.unmount()
  })
})

describe('meus pedidos (030)', ()=>{
  it('lista as compras, filtra por status e troca para as vendas', async ()=>{
    mockParams = {}
    const espiao = jest.spyOn(globalThis, 'fetch')
    await render(<Pedidos/>)
    expect(await screen.findByText('Placa de vídeo 8GB GDDR6', {}, longo)).toBeTruthy()
    expect(String(espiao.mock.calls[0][0])).toContain('/orders?limit=10&role=COMPRADOR')
    expect(screen.queryByText('Placa de vídeo genérica 8GB')).toBeNull()
    await fireEvent.press(screen.getByRole('tab', {name: 'Em custódia'}))
    expect(await screen.findByText('SSD NVMe 1TB', {}, longo)).toBeTruthy()
    expect(screen.queryByText('Placa de vídeo 8GB GDDR6')).toBeNull()
    await fireEvent.press(screen.getByRole('tab', {name: 'Concluídos'}))
    expect(await screen.findByText('Memória RAM 16GB DDR4', {}, longo)).toBeTruthy()
    expect(screen.queryByText('SSD NVMe 1TB')).toBeNull()
    await fireEvent.press(screen.getByRole('tab', {name: 'Todos'}))
    await fireEvent.press(screen.getByRole('tab', {name: 'Vendas'}))
    expect(await screen.findByText('Placa de vídeo genérica 8GB', {}, longo)).toBeTruthy()
    expect(screen.queryByText('SSD NVMe 1TB')).toBeNull()
    expect(ultimaLista(espiao)).toContain('role=VENDEDOR')
    espiao.mockRestore()
    await screen.unmount()
  })

  it('acoes de cada status levam para as rotas certas', async ()=>{
    mockParams = {}
    await render(<Pedidos/>)
    await fireEvent.press(await screen.findByRole('button', {name: 'Meu QR de entrega'}, longo))
    expect(mockPush).toHaveBeenCalledWith('/entrega/o1')
    await fireEvent.press(screen.getByRole('button', {name: 'Solicitar garantia'}))
    expect(mockPush).toHaveBeenCalledWith('/garantia/o2')
    await fireEvent.press(screen.getByRole('button', {name: 'Ver disputa'}))
    expect(mockPush).toHaveBeenCalledWith('/disputa/d142')
    expect(screen.getByRole('button', {name: 'Avaliar compra, em breve'})).toBeDisabled()
    await fireEvent.press(screen.getByRole('button', {name: /Pedido STY-4711/}))
    expect(mockPush).toHaveBeenCalledWith('/pedidos/o2')
    await fireEvent.press(screen.getByRole('tab', {name: 'Vendas'}))
    await fireEvent.press(await screen.findByRole('button', {name: 'Validar entrega'}, longo))
    expect(mockPush).toHaveBeenCalledWith('/entrega/o5')
    await screen.unmount()
  })

  it('pedido com disputa aberta aparece em disputa pela lista de disputas', async ()=>{
    mockParams = {}
    const espiao = jest.spyOn(globalThis, 'fetch')
    await render(<Pedidos/>)
    expect(await screen.findByRole('button', {name: /Pedido STY-4502, Fonte 650W 80 Plus, Em disputa/}, longo)).toBeTruthy()
    expect(screen.getByRole('button', {name: /Pedido STY-4711, SSD NVMe 1TB, Em custódia/})).toBeTruthy()
    expect(espiao.mock.calls.some((c: any)=> String(c[0]).endsWith('/disputes'))).toBe(true)
    espiao.mockRestore()
    await screen.unmount()
  })

  it('erro ao buscar as disputas nao vira sem disputa na lista', async ()=>{
    pegarPedido('o2').deliveredAt = new Date(Date.now() - 3 * DIA).toISOString()
    const espiao = disputasComErro()
    mockParams = {}
    await render(<Pedidos/>)
    expect(await screen.findByText('Não deu para conferir se há disputa.', {}, longo)).toBeTruthy()
    expect(screen.getByRole('button', {name: /Pedido STY-4711, SSD NVMe 1TB, Em custódia/})).toBeTruthy()
    expect(screen.queryByText(/liberado em/)).toBeNull()
    expect(screen.queryByRole('button', {name: 'Solicitar garantia'})).toBeNull()
    espiao.mockRestore()
    await screen.unmount()
  })

  it('busca por numero do pedido nos pedidos carregados', async ()=>{
    mockParams = {}
    await render(<Pedidos/>)
    await screen.findByText('Placa de vídeo 8GB GDDR6', {}, longo)
    await fireEvent.changeText(screen.getByLabelText('Buscar por peça ou número do pedido'), '#STY-4711')
    expect(await screen.findByText('SSD NVMe 1TB', {}, longo)).toBeTruthy()
    expect(screen.queryByText('Placa de vídeo 8GB GDDR6')).toBeNull()
    await fireEvent.changeText(screen.getByLabelText('Buscar por peça ou número do pedido'), 'nada disso')
    expect(await screen.findByText('Nenhum pedido encontrado para essa busca.', {}, longo)).toBeTruthy()
    await screen.unmount()
  })

  it('carrega a proxima pagina pelo cursor', async ()=>{
    copiarO2()
    mockParams = {}
    await render(<Pedidos/>)
    await screen.findByText('Placa de vídeo 8GB GDDR6', {}, longo)
    expect(screen.getByTestId('pedidos').props.data.length).toBe(10)
    await fireEvent(screen.getByTestId('pedidos'), 'onEndReached')
    await waitFor(()=> expect(screen.getByTestId('pedidos').props.data.length).toBe(16), longo)
    await screen.unmount()
  })

  it('cartao aguardando encontro fala em valor reservado e em custodia mostra o prazo', async ()=>{
    pegarPedido('o2').deliveredAt = new Date(Date.now() - 3 * DIA).toISOString()
    mockParams = {}
    const tela = await render(<Pedidos/>)
    expect((await screen.findAllByText('Valor reservado · entra em custódia na entrega', {}, longo)).length).toBe(1)
    expect(screen.getByText('Valor em custódia · liberado em 4 dias')).toBeTruthy()
    expect(screen.getByText(/Praça da Catedral/)).toBeTruthy()
    expect(screen.getByText(/Encontro a combinar/)).toBeTruthy()
    await tela.unmount()
  })

  it('voltar para a tela recarrega com o papel e o filtro atuais', async ()=>{
    mockParams = {}
    const tela = await render(<Pedidos/>)
    await screen.findByText('Placa de vídeo 8GB GDDR6', {}, longo)
    await fireEvent.press(screen.getByRole('tab', {name: 'Vendas'}))
    await fireEvent.press(screen.getByRole('tab', {name: 'Aguardando encontro'}))
    await screen.findByText('Placa de vídeo genérica 8GB', {}, longo)
    const espiao = jest.spyOn(globalThis, 'fetch')
    await focar()
    await waitFor(()=> expect(espiao).toHaveBeenCalled(), longo)
    const url = ultimaLista(espiao)
    expect(url).toContain('role=VENDEDOR')
    expect(url).toContain('status=AWAITING_MEETUP')
    expect(await screen.findByText('Placa de vídeo genérica 8GB', {}, longo)).toBeTruthy()
    expect(screen.queryByText('Placa de vídeo 8GB GDDR6')).toBeNull()
    espiao.mockRestore()
    await tela.unmount()
  })

  it('pagina antiga que chega depois de trocar o filtro e descartada e nao trava a proxima', async ()=>{
    copiarO2()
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
    await fireEvent.press(screen.getByRole('tab', {name: 'Concluídos'}))
    await screen.findByText('Memória RAM 16GB DDR4', {}, longo)
    soltar()
    await mais
    await act(async ()=>{ await new Promise(r => setTimeout(r, 200)) })
    expect(screen.getByTestId('pedidos').props.data.map((p: any)=> p.id)).toEqual(['o3'])
    await fireEvent.press(screen.getByRole('tab', {name: 'Todos'}))
    await waitFor(()=> expect(screen.getByTestId('pedidos').props.data.length).toBe(10), longo)
    await fireEvent(screen.getByTestId('pedidos'), 'onEndReached')
    await waitFor(()=> expect(screen.getByTestId('pedidos').props.data.length).toBe(16), longo)
    espiao.mockRestore()
    await tela.unmount()
  })

  it('lista vazia e erro com tentar de novo', async ()=>{
    listarPedidos().splice(0)
    mockParams = {}
    await render(<Pedidos/>)
    expect(await screen.findByText('Você ainda não tem compras.', {}, longo)).toBeTruthy()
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
    expect(screen.getByText('Encontro combinado')).toBeTruthy()
    expect(screen.getByText('Sua compra')).toBeTruthy()
    await fireEvent.press(screen.getByRole('button', {name: 'Abrir disputa'}))
    expect(mockPush).toHaveBeenCalledWith('/disputa/abrir/o2')
    await fireEvent.press(screen.getByRole('button', {name: 'Solicitar garantia'}))
    expect(mockPush).toHaveBeenCalledWith('/garantia/o2')
    await fireEvent.press(screen.getByRole('button', {name: 'Abrir conversa com o vendedor'}))
    expect(mockPush).toHaveBeenCalledWith('/conversa/nova?anuncio=v6')
    await fireEvent.press(screen.getByRole('button', {name: 'Comprovante da transação em PDF'}))
    expect(screen.getByText('Comprovante disponível quando o backend gerar.')).toBeTruthy()
    await screen.unmount()
  })

  it('aguardando encontro: comprador ve o QR e vendedor valida', async ()=>{
    mockParams = {id: 'o1'}
    await render(<DetalhePedido/>)
    await fireEvent.press(await screen.findByRole('button', {name: 'Meu QR de entrega'}, longo))
    expect(mockPush).toHaveBeenCalledWith('/entrega/o1')
    expect(screen.getByText('Encontro a combinar')).toBeTruthy()
    expect(screen.getByText('Valor reservado')).toBeTruthy()
    expect(screen.getByText('Entra em custódia na entrega, quando o vendedor ler o seu QR Code. Depois disso são 7 dias de garantia.')).toBeTruthy()
    expect(screen.queryByText('Valor em custódia')).toBeNull()
    await screen.unmount()

    mockParams = {id: 'o5'}
    await render(<DetalhePedido/>)
    expect(await screen.findByText('Sua venda', {}, longo)).toBeTruthy()
    expect(screen.queryByRole('button', {name: 'Abrir conversa com o vendedor'})).toBeNull()
    await fireEvent.press(screen.getByRole('button', {name: 'Validar entrega'}))
    expect(mockPush).toHaveBeenCalledWith('/entrega/o5')
    await screen.unmount()
  })

  it('moedas usadas aparecem no resumo com o total pago', async ()=>{
    const r = await comprar(pix('v6', 30660, {coinsDiscount: 340}), 'z2')
    mockParams = {id: r.dados.id}
    await render(<DetalhePedido/>)
    expect(await screen.findByText('Moedas ESG (340)', {}, longo)).toBeTruthy()
    expect(screen.getByText('- R$ 3,40')).toBeTruthy()
    expect(screen.getByText('R$ 306,60')).toBeTruthy()
    await screen.unmount()
  })

  it('em disputa bloqueia a custodia e leva para a disputa', async ()=>{
    mockParams = {id: 'o4'}
    await render(<DetalhePedido/>)
    expect(await screen.findByText('Bloqueado', {}, longo)).toBeTruthy()
    expect(screen.queryByRole('button', {name: 'Abrir disputa'})).toBeNull()
    expect(screen.queryByRole('button', {name: 'Solicitar garantia'})).toBeNull()
    await fireEvent.press(screen.getByRole('button', {name: 'Ver disputa'}))
    expect(mockPush).toHaveBeenCalledWith('/disputa/d142')
    await screen.unmount()
  })

  it('erro 500 em /disputes esconde abrir disputa, garantia e prazo e avisa', async ()=>{
    pegarPedido('o2').deliveredAt = new Date(Date.now() - 3 * DIA).toISOString()
    const espiao = disputasComErro()
    mockParams = {id: 'o2'}
    await render(<DetalhePedido/>)
    expect(await screen.findByText('Não deu para conferir se há disputa.', {}, longo)).toBeTruthy()
    expect(screen.queryByRole('button', {name: 'Abrir disputa'})).toBeNull()
    expect(screen.queryByRole('button', {name: 'Solicitar garantia'})).toBeNull()
    expect(screen.queryByText(/Liberado ao vendedor em/)).toBeNull()
    espiao.mockRestore()
    await screen.unmount()
  })

  it('encontro concluido depois do QR conta como etapa feita', async ()=>{
    mudarStatusEncontro('mt1', 'CONCLUIDO')
    mockParams = {id: 'o5'}
    await render(<DetalhePedido/>)
    expect(await screen.findByText('Encontro combinado', {}, longo)).toBeTruthy()
    expect(screen.queryByText('Encontro a combinar')).toBeNull()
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

import { render, screen, fireEvent, waitFor } from '@testing-library/react-native'
import ExcluirConta from '../app/perfil/excluir'
import { SessaoProvider } from '../src/SessaoContext'
import { resetarMock, mudarBloqueioExclusao, respostaMock } from '../src/mock'
import { salvarTokens, lerAccess } from '../src/secureStorage'

const mockReplace = jest.fn()
jest.mock('expo-router', ()=> ({
  useRouter: ()=> ({push: jest.fn(), replace: mockReplace, back: jest.fn()}),
  router: {replace: jest.fn()},
}))

const fetchOriginal = globalThis.fetch

beforeEach(async ()=>{
  globalThis.fetch = fetchOriginal
  resetarMock()
  jest.clearAllMocks()
  await salvarTokens('access-mock-1', 'refresh-mock-1')
})

afterEach(()=>{
  globalThis.fetch = fetchOriginal
})

async function preencher(confirmacao: string){
  await render(<SessaoProvider><ExcluirConta/></SessaoProvider>)
  await fireEvent.changeText(screen.getByLabelText('Confirmação'), confirmacao)
  await fireEvent.press(screen.getByRole('button', {name: 'Solicitar exclusão'}))
}

it('pede EXCLUIR em maiusculas', async ()=>{
  await preencher('excluir')
  expect(screen.getByText('Digite EXCLUIR em letras maiúsculas.')).toBeTruthy()
})

it('exclui pela rota da LGPD e vai pro login', async ()=>{
  await preencher('EXCLUIR')
  await waitFor(()=> expect(mockReplace).toHaveBeenCalledWith('/login'))
  expect(await lerAccess()).toBeNull()
  expect(global.alert).toHaveBeenCalledWith(expect.stringMatching(/^Pedido de exclusão feito\. Sua conta será apagada em \d{2}\/\d{2}\/\d{4}\./))
})

it('os tres bloqueios do backend viram mensagem clara', async ()=>{
  const casos: any = {
    ACTIVE_ORDER_OR_ESCROW_BLOCKS_DELETION: /Conclua o pedido/,
    ACTIVE_AUCTION_BLOCKS_DELETION: /Espere o fim do leilão/,
    NON_ZERO_COIN_BALANCE_BLOCKS_DELETION: /Use ou doe as moedas/,
  }
  for(const codigo of Object.keys(casos)){
    mudarBloqueioExclusao(codigo)
    await preencher('EXCLUIR')
    expect(await screen.findByText('Ainda não dá pra excluir')).toBeTruthy()
    expect(screen.getByText(casos[codigo])).toBeTruthy()
    expect(mockReplace).not.toHaveBeenCalled()
    await screen.unmount()
  }
  expect(await lerAccess()).toBe('access-mock-1')
})

it('repete a mesma chave depois de cair a rede e troca depois de um 409', async ()=>{
  const chaves: string[] = []
  let vez = 0
  globalThis.fetch = jest.fn(async (url: any, op: any)=>{
    if(String(url).endsWith('/lgpd/solicitar-exclusao')){
      chaves.push(op.headers['Idempotency-Key'])
      vez++
      if(vez == 1) throw new Error('sem rede')
      if(vez == 2) return new Response(JSON.stringify({code: 'ACTIVE_AUCTION_BLOCKS_DELETION', detail: 'x'}), {status: 409})
    }
    return fetchOriginal(url, op)
  }) as any
  await preencher('EXCLUIR')
  expect(await screen.findByText('Sem conexão. Confira a internet.')).toBeTruthy()
  await fireEvent.press(screen.getByRole('button', {name: 'Solicitar exclusão'}))
  expect(await screen.findByText('Ainda não dá pra excluir')).toBeTruthy()
  await fireEvent.press(screen.getByRole('button', {name: 'Solicitar exclusão'}))
  await waitFor(()=> expect(mockReplace).toHaveBeenCalledWith('/login'))
  expect(chaves[0]).toBe(chaves[1])
  expect(chaves[2]).not.toBe(chaves[1])
})

it('backend sem a rota mostra que ainda nao esta disponivel', async ()=>{
  globalThis.fetch = jest.fn(async (url: any, op: any)=>{
    if(String(url).endsWith('/lgpd/solicitar-exclusao')) return new Response(JSON.stringify({code: 'NOT_FOUND', detail: 'Not Found'}), {status: 404})
    return fetchOriginal(url, op)
  }) as any
  await preencher('EXCLUIR')
  expect(await screen.findByText(/^Ainda não disponível/)).toBeTruthy()
  expect(mockReplace).not.toHaveBeenCalled()
})

it('o mock pede Idempotency-Key e devolve o mesmo pedido na carencia', async ()=>{
  const sem = await respostaMock('/lgpd/solicitar-exclusao', 'POST', undefined, {Authorization: 'Bearer access-mock-1'})
  expect(sem.status).toBe(400)
  expect((await sem.json()).code).toBe('IDEMPOTENCY_KEY_REQUIRED')
  const um = await (await respostaMock('/lgpd/solicitar-exclusao', 'POST', undefined, {Authorization: 'Bearer access-mock-1', 'Idempotency-Key': 'a'})).json()
  const dois = await (await respostaMock('/lgpd/solicitar-exclusao', 'POST', undefined, {Authorization: 'Bearer access-mock-1', 'Idempotency-Key': 'b'})).json()
  expect(um.status).toBe('EM_CARENCIA')
  expect(um.graceDays).toBe(30)
  expect(dois).toEqual(um)
  const situacao = await respostaMock('/lgpd/exclusao', 'GET', null, {Authorization: 'Bearer access-mock-1'})
  expect((await situacao.json()).id).toBe(um.id)
})

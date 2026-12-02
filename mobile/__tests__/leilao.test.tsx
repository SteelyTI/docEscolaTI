import { render, screen, fireEvent } from '@testing-library/react-native'
import Leilao from '../app/leilao/[id]'
import CriarLeilao from '../app/leilao/criar'
import MeusAnuncios from '../app/anuncios/index'
import { RascunhoProvider } from '../src/RascunhoContext'
import { resetarMock, respostaMock } from '../src/mock'
import { lanceDeOutro, mudarFim, mudarProrrogacoes } from '../src/mockLeilao'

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

async function lance(id: string, valor: number, chave: string, extra: any = {}){
  const res = await respostaMock('/auctions/' + id + '/bids', 'POST', {amountCents: valor}, {'Idempotency-Key': chave, ...extra})
  return {status: res.status, dados: await res.json()}
}

it('mostra o leilao com lance atual, minimo e historico mascarado', async ()=>{
  mockParams = {id: 'lv4'}
  await render(<Leilao/>)
  expect(await screen.findByText('Placa de vídeo 6GB')).toBeTruthy()
  expect(screen.getAllByText('R$ 890').length).toBe(2)
  expect(screen.getByText('3 lances')).toBeTruthy()
  expect(screen.getByText(/Termina em 02:1/)).toBeTruthy()
  expect(screen.getByText('A*** P.')).toBeTruthy()
  expect(screen.getByText('Você')).toBeTruthy()
  expect(screen.getByText('Lance nos últimos 3 min prorroga o fim em +3 min, até 10 vezes.')).toBeTruthy()
})

it('da lance pelo atalho e fica na frente', async ()=>{
  mockParams = {id: 'lv4'}
  await render(<Leilao/>)
  await fireEvent.press(await screen.findByRole('button', {name: 'Lance mínimo de R$ 910'}))
  await fireEvent.press(screen.getByRole('button', {name: 'Somar R$ 20'}))
  expect(screen.getByDisplayValue('930')).toBeTruthy()
  await fireEvent.press(screen.getByRole('button', {name: 'Dar lance'}))
  expect(await screen.findByText('Lance aceito! Você está na frente.')).toBeTruthy()
  expect(screen.getByText('Você está na frente. Espere alguém cobrir para dar outro lance.')).toBeTruthy()
  expect(screen.getByRole('button', {name: 'Dar lance'})).toBeDisabled()
})

it('lance abaixo do minimo mostra o erro do servidor', async ()=>{
  mockParams = {id: 'lv4'}
  await render(<Leilao/>)
  await fireEvent.changeText(await screen.findByLabelText('Valor do seu lance'), '900')
  await fireEvent.press(screen.getByRole('button', {name: 'Dar lance'}))
  expect(await screen.findByText('O lance mínimo agora é R$ 910.')).toBeTruthy()
})

it('depois de um erro do servidor o proximo lance usa outra chave', async ()=>{
  mockParams = {id: 'lv4'}
  await render(<Leilao/>)
  await fireEvent.changeText(await screen.findByLabelText('Valor do seu lance'), '900')
  await fireEvent.press(screen.getByRole('button', {name: 'Dar lance'}))
  await screen.findByText('O lance mínimo agora é R$ 910.')
  lanceDeOutro('lv4', 95000)
  await fireEvent.press(screen.getByRole('button', {name: 'Dar lance'}))
  expect(await screen.findByText('Alguém deu um lance antes. O lance atual é R$ 950. Confira e tente de novo.')).toBeTruthy()
})

it('pede captcha no terceiro lance seguido e reenvia com o token', async ()=>{
  mockParams = {id: 'lv4'}
  await render(<Leilao/>)
  await fireEvent.changeText(await screen.findByLabelText('Valor do seu lance'), '900')
  await fireEvent.press(screen.getByRole('button', {name: 'Dar lance'}))
  await screen.findByText('O lance mínimo agora é R$ 910.')
  await fireEvent.press(screen.getByRole('button', {name: 'Dar lance'}))
  await screen.findByText('O lance mínimo agora é R$ 910.')
  await fireEvent.changeText(screen.getByLabelText('Valor do seu lance'), '950')
  await fireEvent.press(screen.getByRole('button', {name: 'Dar lance'}))
  expect(await screen.findByText('Confirme que você é uma pessoa')).toBeTruthy()
  expect(screen.getByText('DESAFIO · TENTATIVA 1 DE 3')).toBeTruthy()
  await fireEvent.press(screen.getByRole('checkbox', {name: 'Imagem 1'}))
  await fireEvent.press(screen.getByRole('checkbox', {name: 'Imagem 5'}))
  await fireEvent.press(screen.getByRole('checkbox', {name: 'Imagem 9'}))
  await fireEvent.press(screen.getByRole('button', {name: 'Confirmar respostas'}))
  expect(await screen.findByText('Lance aceito! Você está na frente.')).toBeTruthy()
})

it('captcha errado conta tentativa e tem verificacao convencional', async ()=>{
  mockParams = {id: 'lv4'}
  await render(<Leilao/>)
  await fireEvent.changeText(await screen.findByLabelText('Valor do seu lance'), '900')
  for(let i = 0; i < 2; i++){
    await fireEvent.press(screen.getByRole('button', {name: 'Dar lance'}))
    await screen.findByText('O lance mínimo agora é R$ 910.')
  }
  await fireEvent.changeText(screen.getByLabelText('Valor do seu lance'), '1000')
  await fireEvent.press(screen.getByRole('button', {name: 'Dar lance'}))
  await fireEvent.press(await screen.findByRole('checkbox', {name: 'Imagem 2'}))
  await fireEvent.press(screen.getByRole('button', {name: 'Confirmar respostas'}))
  expect(screen.getByText('Resposta errada. Tente de novo.')).toBeTruthy()
  expect(screen.getByText('DESAFIO · TENTATIVA 2 DE 3')).toBeTruthy()
  await fireEvent.press(screen.getByRole('button', {name: 'Não consigo ver as imagens'}))
  await fireEvent.changeText(screen.getByLabelText('Números da verificação'), '4815')
  await fireEvent.press(screen.getByRole('button', {name: 'Confirmar respostas'}))
  expect(await screen.findByText('Lance aceito! Você está na frente.')).toBeTruthy()
})

it('fora do modo de desenvolvimento manda dar o lance pelo site em vez do captcha', async ()=>{
  const g: any = global
  g.__DEV__ = false
  try{
    mockParams = {id: 'lv4'}
    await render(<Leilao/>)
    await fireEvent.changeText(await screen.findByLabelText('Valor do seu lance'), '900')
    for(let i = 0; i < 2; i++){
      await fireEvent.press(screen.getByRole('button', {name: 'Dar lance'}))
      await screen.findByText('O lance mínimo agora é R$ 910.')
    }
    await fireEvent.changeText(screen.getByLabelText('Valor do seu lance'), '950')
    await fireEvent.press(screen.getByRole('button', {name: 'Dar lance'}))
    expect(await screen.findByText('Depois de 3 lances seguidos precisamos confirmar que você é humano. Dê esse lance pelo site por enquanto.')).toBeTruthy()
    expect(screen.queryByText('Confirme que você é uma pessoa')).toBeNull()
  }finally{
    g.__DEV__ = true
  }
})

it('lance aceito nao vira erro de conexao se a atualizacao depois falhar', async ()=>{
  const original = globalThis.fetch
  let depoisDoLance = false
  globalThis.fetch = (async (url: any, opcoes: any = {})=>{
    if(depoisDoLance && (opcoes.method || 'GET') == 'GET') throw new TypeError('Network request failed')
    const r = await original(url, opcoes)
    if(String(url).includes('/bids') && opcoes.method == 'POST') depoisDoLance = true
    return r
  }) as any
  try{
    mockParams = {id: 'lv4'}
    await render(<Leilao/>)
    await fireEvent.changeText(await screen.findByLabelText('Valor do seu lance'), '950')
    await fireEvent.press(screen.getByRole('button', {name: 'Dar lance'}))
    expect(await screen.findByText('Lance aceito! Você está na frente.')).toBeTruthy()
    expect(screen.queryByText('Sem conexão. Seu lance não foi enviado, tente de novo.')).toBeNull()
  }finally{
    globalThis.fetch = original
  }
})

it('avisa quando alguem deu lance antes e atualiza o valor', async ()=>{
  mockParams = {id: 'lv4'}
  await render(<Leilao/>)
  await fireEvent.changeText(await screen.findByLabelText('Valor do seu lance'), '910')
  lanceDeOutro('lv4', 95000)
  await fireEvent.press(screen.getByRole('button', {name: 'Dar lance'}))
  expect(await screen.findByText('Alguém deu um lance antes. O lance atual é R$ 950. Confira e tente de novo.')).toBeTruthy()
  expect((await screen.findAllByText('R$ 950')).length).toBe(2)
})

it('leilao encerrado mostra o vencedor e nao deixa dar lance', async ()=>{
  mockParams = {id: 'lv7'}
  await render(<Leilao/>)
  expect(await screen.findByText('Você venceu o leilão!')).toBeTruthy()
  expect(screen.getByText('Encerrado')).toBeTruthy()
  expect(screen.getByText('Confirme a retirada em até 48 h para não perder o item.')).toBeTruthy()
  expect(screen.queryByLabelText('Valor do seu lance')).toBeNull()
  expect(screen.getByRole('button', {name: 'Dar lance'})).toBeDisabled()
})

it('leilao que nao existe mostra erro', async ()=>{
  mockParams = {id: 'l999'}
  await render(<Leilao/>)
  expect(await screen.findByText('Esse leilão não existe ou foi cancelado.')).toBeTruthy()
})

it('mock: lance nos ultimos 3 min prorroga o fim em 3 min e, como no backend, ainda sem teto', async ()=>{
  const antes = await (await respostaMock('/auctions/lv12', 'GET', null)).json()
  expect(antes.antiSniping).toEqual({enabled: true, windowSeconds: 180, extensionSeconds: 180, maxExtensions: 10})
  const r = await lance('lv12', 5000, 'k1')
  expect(r.status).toBe(201)
  expect(r.dados.extended).toBe(true)
  expect(new Date(r.dados.auction.endsAt).getTime() - new Date(antes.endsAt).getTime()).toBe(180000)
  expect(r.dados.auction.extensions).toBe(1)
  resetarMock()
  mudarProrrogacoes('lv12', 10)
  const ultimo = await lance('lv12', 5000, 'k-p11')
  expect(ultimo.status).toBe(201)
  expect(ultimo.dados.extended).toBe(true)
  expect(ultimo.dados.auction.extensions).toBe(11)
})

it('leilao prorrogado mais de 10 vezes nao promete o teto', async ()=>{
  mudarProrrogacoes('lv4', 12)
  mockParams = {id: 'lv4'}
  await render(<Leilao/>)
  expect(await screen.findByText('Lance nos últimos 3 min prorroga o fim em +3 min. Já foi prorrogado 12 vezes.')).toBeTruthy()
})

it('mock: encerrado 409, chave repetida devolve o mesmo lance e sem chave 400', async ()=>{
  mudarFim('lv12', -1000)
  expect((await lance('lv12', 9000, 'k2')).dados.code).toBe('AUCTION_ENDED')
  const sem = await respostaMock('/auctions/lv4/bids', 'POST', {amountCents: 91000}, {})
  expect(sem.status).toBe(400)
  resetarMock()
  const a = await lance('lv4', 91000, 'k3')
  const b = await lance('lv4', 91000, 'k3')
  expect(b.status).toBe(201)
  expect(b.dados.bid.id).toBe(a.dados.bid.id)
  expect((await lance('lv4', 99000, 'k3')).dados.code).toBe('IDEMPOTENCY_KEY_REUSED')
})

it('cria leilao a partir do meu anuncio e nao deixa dar lance nele', async ()=>{
  await render(<RascunhoProvider><MeusAnuncios/></RascunhoProvider>)
  await fireEvent.press(await screen.findByRole('button', {name: 'Leiloar Placa de vídeo genérica 8GB'}))
  expect(mockPush).toHaveBeenCalledWith('/leilao/criar?anuncio=a1')

  mockParams = {anuncio: 'a1'}
  await render(<CriarLeilao/>)
  expect(await screen.findByDisplayValue('Placa de vídeo genérica 8GB')).toBeTruthy()
  await fireEvent.press(screen.getByRole('button', {name: 'Publicar leilão'}))
  expect(screen.getByText('Campo obrigatório')).toBeTruthy()
  await fireEvent.changeText(screen.getByLabelText('Lance inicial'), '1200')
  await fireEvent.changeText(screen.getByLabelText('Incremento mínimo'), '2')
  await fireEvent.press(screen.getByRole('button', {name: 'Publicar leilão'}))
  expect(screen.getByText('O incremento mínimo é R$ 5,00.')).toBeTruthy()
  await fireEvent.changeText(screen.getByLabelText('Incremento mínimo'), '20')
  await fireEvent.press(screen.getByRole('radio', {name: 'Duração: 7 dias'}))
  await fireEvent.press(screen.getByRole('button', {name: 'Publicar leilão'}))
  await screen.findByRole('button', {name: 'Publicar leilão'})
  expect(mockReplace).toHaveBeenCalledWith('/leilao/la1')

  const r = await lance('la1', 120000, 'k9')
  expect(r.status).toBe(422)
  expect(r.dados.code).toBe('OWN_AUCTION')
  const outro = {offerId: 'a1', title: 'Placa de vídeo de novo', startingPriceCents: 100, minIncrementCents: 500, startsAt: new Date().toISOString(), endsAt: new Date(Date.now() + 86400000).toISOString()}
  expect((await respostaMock('/auctions', 'POST', outro)).status).toBe(400)
  expect((await (await respostaMock('/auctions', 'POST', outro, {'Idempotency-Key': 'k10'})).json()).code).toBe('AUCTION_ALREADY_EXISTS')
  const criado = await (await respostaMock('/auctions/la1', 'GET', null)).json()
  expect(criado.title).toBe('Placa de vídeo genérica 8GB')
  expect(criado.antiSniping.enabled).toBe(true)
})

it('anuncio com encontro agendado nao pode virar leilao', async ()=>{
  mockParams = {anuncio: 'a2'}
  await render(<CriarLeilao/>)
  expect(await screen.findByText('Tem encontro agendado ou já está em leilão')).toBeTruthy()
  expect(screen.getByRole('button', {name: 'Publicar leilão'})).toBeDisabled()
  const detalhe = await (await respostaMock('/offers/a2', 'GET', null)).json()
  expect(detalhe.hasSchedule).toBeUndefined()
  const corpo = {offerId: 'a2', title: 'Processador com agenda', startingPriceCents: 50000, minIncrementCents: 500, startsAt: new Date().toISOString(), endsAt: new Date(Date.now() + 86400000).toISOString()}
  expect((await (await respostaMock('/auctions', 'POST', corpo, {'Idempotency-Key': 'k11'})).json()).code).toBe('OFFER_NOT_AVAILABLE')
})

it('anuncio que nao esta em meus anuncios nao abre o criar leilao', async ()=>{
  mockParams = {anuncio: 'zz9'}
  await render(<CriarLeilao/>)
  expect(await screen.findByText('Anúncio não encontrado.')).toBeTruthy()
})

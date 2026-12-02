import { render, screen, fireEvent, waitFor, act } from '@testing-library/react-native'
import { Share } from 'react-native'
import DashboardEsg from '../app/esg/index'
import MuralOngs from '../app/esg/ongs'
import DoarParaOng from '../app/esg/doar/[id]'
import { resetarMock, respostaMock } from '../src/mock'
import { esgSemImpacto, encherPedido, pegarDoacoes } from '../src/mockEsg'
import { zerarBanco } from '../src/banco'

const mockPush = jest.fn()
const mockReplace = jest.fn()
const mockBack = jest.fn()
let mockParams: any = {}
let mockFoco: any = null
jest.mock('expo-router', ()=> {
  const React = require('react')
  return {
    router: {replace: jest.fn(), push: jest.fn(), back: jest.fn()},
    useRouter: ()=> ({push: mockPush, replace: mockReplace, back: mockBack}),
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

const fetchOriginal = globalThis.fetch
const ESPERA = {timeout: 4000}

beforeEach(async ()=>{
  resetarMock()
  jest.clearAllMocks()
  globalThis.fetch = fetchOriginal
  await zerarBanco()
})

afterEach(()=>{
  globalThis.fetch = fetchOriginal
  jest.restoreAllMocks()
})

async function doar(pedido: string, offerId: string, chave: string, message = ''){
  const cabecalho: any = chave ? {'Idempotency-Key': chave} : {}
  const res = await respostaMock('/ong/requests/' + pedido + '/donations', 'POST', {offerId: offerId, message: message}, cabecalho)
  return {status: res.status, dados: await res.json()}
}

describe('dashboard ESG (050)', ()=>{
  it('mostra o impacto de 12 meses igual ao prototipo', async ()=>{
    await render(<DashboardEsg/>)
    expect(await screen.findAllByText('7,4 kg')).toBeTruthy()
    expect(screen.getByText('+0,3 kg em nov')).toBeTruthy()
    expect(screen.queryByText(/da comunidade Steely na sua região/)).toBeNull()
    expect(screen.getByText('38 kg')).toBeTruthy()
    expect(screen.getByText('212 g')).toBeTruthy()
    expect(screen.getByText('11')).toBeTruthy()
    expect(screen.getByText('fev – nov 2026')).toBeTruthy()
    expect(screen.getByText('11 transações')).toBeTruthy()
    expect(screen.getByText('Doação a ONGs (0)')).toBeTruthy()
    expect(screen.getByText('Descarte em ecoponto (0)')).toBeTruthy()
    expect(screen.getByText('0,0 kg*')).toBeTruthy()
    expect(screen.getByRole('button', {name: '12 meses'}).props.accessibilityState.selected).toBe(true)
  })

  it('grafico tem descricao acessivel com os valores de cada mes', async ()=>{
    await render(<DashboardEsg/>)
    const grafico = await screen.findByLabelText(/^Evolução mensal em quilos/)
    expect(grafico.props.accessibilityLabel).toContain('fev 0,4 kg')
    expect(grafico.props.accessibilityLabel).toContain('set 1,1 kg')
    expect(grafico.props.accessibilityLabel).toContain('nov 1,2 kg')
    expect(screen.getByLabelText('38 quilos de CO₂ evitado')).toBeTruthy()
  })

  it('troca de periodo busca de novo e atualiza valores e grafico', async ()=>{
    await render(<DashboardEsg/>)
    await screen.findAllByText('7,4 kg')
    await fireEvent.press(screen.getByRole('button', {name: '3 meses'}))
    expect(await screen.findAllByText('3,2 kg')).toBeTruthy()
    expect(screen.getByText('5 transações')).toBeTruthy()
    expect(screen.getByText('set – nov 2026')).toBeTruthy()
    const grafico = screen.getByLabelText(/^Evolução mensal em quilos/)
    expect(grafico.props.accessibilityLabel).not.toContain('fev')
    expect(screen.getByRole('button', {name: '3 meses'}).props.accessibilityState.selected).toBe(true)

    await fireEvent.press(screen.getByRole('button', {name: 'Este mês'}))
    expect(await screen.findByText('2 transações')).toBeTruthy()
    expect(screen.queryByText(/da comunidade Steely na sua região/)).toBeNull()
  })

  it('compartilha o certificado em texto e nao duplica com toque duplo', async ()=>{
    const compartilhar = jest.spyOn(Share, 'share').mockImplementation(()=> new Promise(r => setTimeout(()=> r({action: 'sharedAction'} as any), 50)))
    await render(<DashboardEsg/>)
    await screen.findAllByText('7,4 kg')
    const botao = screen.getByRole('button', {name: 'Compartilhar certificado'})
    await fireEvent.press(botao)
    await fireEvent.press(botao)
    await waitFor(()=> expect(compartilhar).toHaveBeenCalledTimes(1))
    await waitFor(()=> expect(screen.getByRole('button', {name: 'Compartilhar certificado'})).not.toBeDisabled())
    const mensagem = (compartilhar.mock.calls[0][0] as any).message
    expect(mensagem).toContain('7,4 kg de resíduo eletrônico')
    expect(mensagem).toContain('38 kg de CO₂')
    expect(mensagem).toContain('11 itens')
    expect(mensagem).toContain('Metodologia v1.0-2026.')
  })

  it('erro ao compartilhar avisa o usuario', async ()=>{
    jest.spyOn(Share, 'share').mockImplementation(async ()=>{ throw new Error('x') })
    await render(<DashboardEsg/>)
    await screen.findAllByText('7,4 kg')
    await fireEvent.press(screen.getByRole('button', {name: 'Compartilhar certificado'}))
    await waitFor(()=> expect(global.alert).toHaveBeenCalledWith('Não deu pra compartilhar agora. Tente de novo.'))
  })

  it('ver calculo abre a metodologia do banco', async ()=>{
    await render(<DashboardEsg/>)
    await screen.findAllByText('7,4 kg')
    await fireEvent.press(screen.getByRole('button', {name: 'Como calculamos'}))
    expect(await screen.findByText('FATORES POR PEÇA · V1.0-2026')).toBeTruthy()
    expect(screen.getByText('Placa de vídeo')).toBeTruthy()
    expect(screen.getByText('1,25 kg · 42,5 kg CO₂')).toBeTruthy()
  })

  it('sem internet mostra o ultimo valor salvo', async ()=>{
    const tela = await render(<DashboardEsg/>)
    await screen.findAllByText('7,4 kg')
    await waitFor(async ()=> expect(await require('../src/banco').lerInfo('esg_me_YEAR')).toBeTruthy())
    await tela.unmount()
    globalThis.fetch = jest.fn(async ()=>{ throw new Error('offline') }) as any
    await render(<DashboardEsg/>)
    expect(await screen.findByText('Sem internet. Mostrando o último valor salvo.')).toBeTruthy()
    expect(screen.getAllByText('7,4 kg')[0]).toBeTruthy()
  })

  it('sem internet e sem cache mostra erro e tentar de novo', async ()=>{
    globalThis.fetch = jest.fn(async ()=>{ throw new Error('offline') }) as any
    await render(<DashboardEsg/>)
    expect(await screen.findByText('Sem conexão. Confira a internet.')).toBeTruthy()
    globalThis.fetch = fetchOriginal
    await fireEvent.press(screen.getByRole('button', {name: 'Tentar de novo'}))
    expect(await screen.findAllByText('7,4 kg')).toBeTruthy()
  })

  it('sem transacao mostra estado vazio sem certificado', async ()=>{
    esgSemImpacto()
    await render(<DashboardEsg/>)
    expect(await screen.findByText('Você ainda não tem impacto neste período')).toBeTruthy()
    expect(screen.queryByRole('button', {name: 'Compartilhar certificado'})).toBeNull()
    await fireEvent.press(screen.getByRole('button', {name: 'Ver pedidos de ONGs'}))
    expect(mockPush).toHaveBeenCalledWith('/esg/ongs')
  })

  it('atalho leva ao mural de ONGs', async ()=>{
    await render(<DashboardEsg/>)
    await screen.findAllByText('7,4 kg')
    await fireEvent.press(screen.getByRole('button', {name: 'Doar para uma ONG'}))
    expect(mockPush).toHaveBeenCalledWith('/esg/ongs')
  })
})

describe('mural de ONGs', ()=>{
  it('lista os pedidos abertos com paginacao por cursor', async ()=>{
    await render(<MuralOngs/>)
    expect(await screen.findByText('Instituto Bits do Bem')).toBeTruthy()
    expect(screen.getByText('Escola Comunitária Nova Era')).toBeTruthy()
    expect(screen.queryByText('Associação Recomeço Digital')).toBeNull()
    await fireEvent.press(screen.getByRole('button', {name: 'Carregar mais pedidos'}))
    expect(await screen.findByText('Associação Recomeço Digital')).toBeTruthy()
    expect(screen.queryByRole('button', {name: 'Carregar mais pedidos'})).toBeNull()
  })

  it('tocar no pedido abre a tela de doacao', async ()=>{
    await render(<MuralOngs/>)
    await fireEvent.press(await screen.findByRole('button', {name: /^Instituto Bits do Bem/}))
    expect(mockPush).toHaveBeenCalledWith('/esg/doar/r1')
  })

  it('voltar para o mural nao troca a lista pelo spinner nem repete pedido', async ()=>{
    const tela = await render(<MuralOngs/>)
    expect(await screen.findByText('Instituto Bits do Bem')).toBeTruthy()
    const lista = screen.getByTestId('ongs')
    let soltar: any = null
    const portao = new Promise(r => { soltar = r })
    const espiao = jest.spyOn(globalThis, 'fetch').mockImplementation(async (url: any, opcoes: any)=>{
      await portao
      return fetchOriginal(url, opcoes)
    })
    await focar()
    expect(screen.getByTestId('ongs')).toBe(lista)
    expect(screen.queryByLabelText('Carregando')).toBeNull()
    expect(screen.getByText('Instituto Bits do Bem')).toBeTruthy()
    soltar()
    await waitFor(()=> expect(espiao).toHaveBeenCalled())
    await act(async ()=>{ await new Promise(r => setTimeout(r, 100)) })
    espiao.mockRestore()
    expect(screen.getAllByText('Instituto Bits do Bem').length).toBe(1)
    const ids = screen.getByTestId('ongs').props.data.map((p: any)=> p.id)
    expect(new Set(ids).size).toBe(ids.length)
    await tela.unmount()
  })

  it('carregar mais nao repete pedido que ja esta na lista', async ()=>{
    const tela = await render(<MuralOngs/>)
    await screen.findByText('Instituto Bits do Bem')
    const primeiros = screen.getByTestId('ongs').props.data
    const espiao = jest.spyOn(globalThis, 'fetch').mockImplementation(async (url: any, opcoes: any)=>{
      if(String(url).includes('cursor=')) return {ok: true, status: 200, json: async ()=> ({data: [primeiros[0], {...primeiros[0], id: 'r9', ong: {...primeiros[0].ong, name: 'ONG Nova'}}], meta: {nextCursor: null}})} as any
      return fetchOriginal(url, opcoes)
    })
    await fireEvent.press(screen.getByRole('button', {name: 'Carregar mais pedidos'}))
    expect(await screen.findByText('ONG Nova')).toBeTruthy()
    expect(screen.getAllByText('Instituto Bits do Bem').length).toBe(1)
    expect(screen.getByTestId('ongs').props.data.length).toBe(primeiros.length + 1)
    espiao.mockRestore()
    await tela.unmount()
  })

  it('erro ao atualizar com lista na tela mostra aviso e mantem os pedidos', async ()=>{
    const tela = await render(<MuralOngs/>)
    await screen.findByText('Instituto Bits do Bem')
    const espiao = jest.spyOn(globalThis, 'fetch').mockRejectedValueOnce(new Error('rede'))
    await focar()
    expect(await screen.findByText('Não deu para atualizar. Volte à tela para tentar de novo.')).toBeTruthy()
    expect(screen.getByText('Instituto Bits do Bem')).toBeTruthy()
    expect(screen.queryByText('Sem conexão. Confira a internet.')).toBeNull()
    espiao.mockRestore()
    await tela.unmount()
  })

  it('pedido atendido sai do mural', async ()=>{
    encherPedido('r1')
    await render(<MuralOngs/>)
    expect(await screen.findByText('Escola Comunitária Nova Era')).toBeTruthy()
    expect(screen.queryByText('Instituto Bits do Bem')).toBeNull()
  })
})

describe('doar para ONG (051)', ()=>{
  beforeEach(()=>{
    mockParams = {id: 'r1'}
  })

  it('mostra o pedido da ONG e so os meus itens compativeis', async ()=>{
    await render(<DoarParaOng/>)
    expect(await screen.findByText('Instituto Bits do Bem', {}, ESPERA)).toBeTruthy()
    expect(screen.getByText('Computadores para o laboratório de robótica')).toBeTruthy()
    expect(screen.getByText('3 de 8')).toBeTruthy()
    expect(screen.getByText('Mín. 2 GB')).toBeTruthy()
    expect(screen.getByText('Pedido aberto até 15/01/2027 · 60 dias no mural')).toBeTruthy()
    expect(screen.getByRole('radio', {name: 'Placa de vídeo genérica 8GB, Compatível com o pedido'}).props.accessibilityState.checked).toBe(true)
    expect(screen.getByRole('radio', {name: 'Kit memória 16GB DDR4, Compatível · anúncio pausado'})).toBeTruthy()
    expect(screen.queryByText('Processador 6 núcleos + cooler')).toBeNull()
    expect(screen.getByText('Levar até a ONG')).toBeTruthy()
  })

  it('oferece a doacao e mostra o sucesso', async ()=>{
    await render(<DoarParaOng/>)
    await fireEvent.press(await screen.findByRole('radio', {name: /^Kit memória/}, ESPERA))
    await fireEvent.press(screen.getByRole('button', {name: 'Oferecer doação'}))
    expect(await screen.findByText('Doação oferecida!', {}, ESPERA)).toBeTruthy()
    expect(screen.getByText('Você ganha 15 moedas quando a entrega for confirmada.')).toBeTruthy()
    expect(screen.getByText(/^Protocolo DON-\d{8}-[0-9A-F]{6}$/)).toBeTruthy()
    expect(pegarDoacoes()[0].coinsEarned).toBe(0)
    expect(pegarDoacoes()[0].coinsOnDelivery).toBe(15)
    expect(pegarDoacoes()).toHaveLength(1)
    expect(pegarDoacoes()[0].offerId).toBe('a3')
    expect(pegarDoacoes()[0].status).toBe('AGUARDANDO_ENTREGA')
    await fireEvent.press(screen.getByRole('button', {name: 'Voltar ao mural'}))
    expect(mockBack).toHaveBeenCalled()
  })

  it('toque duplo manda uma doacao so', async ()=>{
    await render(<DoarParaOng/>)
    const botao = await screen.findByRole('button', {name: 'Oferecer doação'}, ESPERA)
    await fireEvent.press(botao)
    await fireEvent.press(botao)
    expect(await screen.findByText('Doação oferecida!', {}, ESPERA)).toBeTruthy()
    expect(pegarDoacoes()).toHaveLength(1)
  })

  it('pedido atendido enquanto a tela estava aberta mostra 409', async ()=>{
    await render(<DoarParaOng/>)
    await screen.findByText('3 de 8', {}, ESPERA)
    encherPedido('r1')
    await fireEvent.press(screen.getByRole('button', {name: 'Oferecer doação'}))
    expect(await screen.findByText('Essa ONG já recebeu tudo o que pediu. Veja outros pedidos no mural.', {}, ESPERA)).toBeTruthy()
    expect(screen.getByText('Esse pedido já foi atendido. Obrigado! Veja outros pedidos no mural.')).toBeTruthy()
    expect(screen.getByRole('button', {name: 'Oferecer doação'})).toBeDisabled()
    expect(pegarDoacoes()).toHaveLength(0)
  })

  it('mensagem com telefone e bloqueada (PII)', async ()=>{
    await render(<DoarParaOng/>)
    await fireEvent.changeText(await screen.findByLabelText('Mensagem para a ONG', {}, ESPERA), 'me liga no 44 99999-1234')
    await fireEvent.press(screen.getByRole('button', {name: 'Oferecer doação'}))
    expect(await screen.findByText('Tire telefone ou e-mail da mensagem. A entrega é confirmada pelo QR Code.', {}, ESPERA)).toBeTruthy()
    expect(pegarDoacoes()).toHaveLength(0)
    await fireEvent.changeText(screen.getByLabelText('Mensagem para a ONG'), 'Funciona, só precisa de limpeza')
    await fireEvent.press(screen.getByRole('button', {name: 'Oferecer doação'}))
    expect(await screen.findByText('Doação oferecida!', {}, ESPERA)).toBeTruthy()
  })

  it('sem item compativel avisa e bloqueia o envio', async ()=>{
    mockParams = {id: 'r3'}
    await render(<DoarParaOng/>)
    expect(await screen.findByText(/Você não tem anúncios que combinam com esse pedido/, {}, ESPERA)).toBeTruthy()
    expect(screen.getByRole('button', {name: 'Oferecer doação'})).toBeDisabled()
    await fireEvent.press(screen.getByRole('button', {name: 'Ver meus anúncios'}))
    expect(mockPush).toHaveBeenCalledWith('/anuncios')
  })

  it('pedido inexistente mostra erro', async ()=>{
    mockParams = {id: 'zzz'}
    await render(<DoarParaOng/>)
    expect(await screen.findByText('Esse pedido saiu do mural.', {}, ESPERA)).toBeTruthy()
  })

  it('voltar para a tela nao desfaz o item escolhido', async ()=>{
    const tela = await render(<DoarParaOng/>)
    await fireEvent.press(await screen.findByRole('radio', {name: /^Kit memória/}, ESPERA))
    await focar()
    await screen.findByText('3 de 8', {}, ESPERA)
    await act(async ()=>{ await new Promise(r => setTimeout(r, 100)) })
    expect(screen.getByRole('radio', {name: /^Kit memória/}).props.accessibilityState.checked).toBe(true)
    expect(screen.getByRole('radio', {name: /^Placa de vídeo genérica/}).props.accessibilityState.checked).toBe(false)
    await tela.unmount()
  })

  it('chave da doacao so muda quando o corpo muda ou em 4xx definitivo', async ()=>{
    const chaves: string[] = []
    let falha: any = 'rede'
    globalThis.fetch = jest.fn(async (url: any, opcoes: any)=>{
      if(opcoes && opcoes.method == 'POST'){
        chaves.push(opcoes.headers['Idempotency-Key'])
        if(falha == 'rede') throw new Error('offline')
        if(falha) return {ok: false, status: falha, json: async ()=> ({code: falha == 409 ? 'IDEMPOTENCY_IN_PROGRESS' : 'X', detail: 'falhou ' + falha})}
      }
      return fetchOriginal(url, opcoes)
    }) as any
    const tela = await render(<DoarParaOng/>)
    const campo = await screen.findByLabelText('Mensagem para a ONG', {}, ESPERA)
    await fireEvent.press(screen.getByRole('button', {name: 'Oferecer doação'}))
    await screen.findByText('Sem conexão. Confira a internet e tente de novo.', {}, ESPERA)
    await fireEvent.changeText(campo, 'oi')
    await fireEvent.changeText(campo, '')
    falha = 500
    await fireEvent.press(screen.getByRole('button', {name: 'Oferecer doação'}))
    await screen.findByText('falhou 500', {}, ESPERA)
    falha = 429
    await fireEvent.press(screen.getByRole('button', {name: 'Oferecer doação'}))
    await screen.findByText('falhou 429', {}, ESPERA)
    falha = 409
    await fireEvent.press(screen.getByRole('button', {name: 'Oferecer doação'}))
    await screen.findByText('falhou 409', {}, ESPERA)
    falha = 422
    await fireEvent.press(screen.getByRole('button', {name: 'Oferecer doação'}))
    await screen.findByText('falhou 422', {}, ESPERA)
    falha = 0
    await fireEvent.press(screen.getByRole('button', {name: 'Oferecer doação'}))
    expect(await screen.findByText('Doação oferecida!', {}, ESPERA)).toBeTruthy()
    expect(chaves.length).toBe(6)
    expect(new Set(chaves.slice(0, 5)).size).toBe(1)
    expect(chaves[5]).not.toBe(chaves[0])
    await tela.unmount()
  })

  it('mudar a mensagem depois de falhar troca a chave', async ()=>{
    const chaves: string[] = []
    globalThis.fetch = jest.fn(async (url: any, opcoes: any)=>{
      if(opcoes && opcoes.method == 'POST'){
        chaves.push(opcoes.headers['Idempotency-Key'])
        if(chaves.length == 1) throw new Error('offline')
      }
      return fetchOriginal(url, opcoes)
    }) as any
    const tela = await render(<DoarParaOng/>)
    const campo = await screen.findByLabelText('Mensagem para a ONG', {}, ESPERA)
    await fireEvent.press(screen.getByRole('button', {name: 'Oferecer doação'}))
    await screen.findByText('Sem conexão. Confira a internet e tente de novo.', {}, ESPERA)
    await fireEvent.changeText(campo, 'Funciona, só precisa de limpeza')
    await fireEvent.press(screen.getByRole('button', {name: 'Oferecer doação'}))
    expect(await screen.findByText('Doação oferecida!', {}, ESPERA)).toBeTruthy()
    expect(chaves.length).toBe(2)
    expect(chaves[1]).not.toBe(chaves[0])
    await tela.unmount()
  })

  it('sem internet mantem a tela e deixa tentar de novo', async ()=>{
    await render(<DoarParaOng/>)
    await screen.findByText('3 de 8', {}, ESPERA)
    globalThis.fetch = jest.fn(async ()=>{ throw new Error('offline') }) as any
    await fireEvent.press(screen.getByRole('button', {name: 'Oferecer doação'}))
    expect(await screen.findByText('Sem conexão. Confira a internet e tente de novo.', {}, ESPERA)).toBeTruthy()
    globalThis.fetch = fetchOriginal
    await fireEvent.press(screen.getByRole('button', {name: 'Oferecer doação'}))
    expect(await screen.findByText('Doação oferecida!', {}, ESPERA)).toBeTruthy()
    expect(pegarDoacoes()).toHaveLength(1)
  })
})

describe('contrato do mock de doacao', ()=>{
  it('mesma Idempotency-Key devolve a mesma doacao sem contar duas vezes', async ()=>{
    const primeira = await doar('r1', 'a1', 'chave-1')
    const segunda = await doar('r1', 'a1', 'chave-1')
    expect(primeira.status).toBe(201)
    expect(segunda.status).toBe(201)
    expect(segunda.dados.id).toBe(primeira.dados.id)
    expect(pegarDoacoes()).toHaveLength(1)
    const pedido = await (await respostaMock('/ong/requests/r1', 'GET', null)).json()
    expect(pedido.received).toBe(3)
  })

  it('mesma chave com outro corpo e recusada', async ()=>{
    await doar('r1', 'a1', 'chave-2')
    const outra = await doar('r1', 'a3', 'chave-2')
    expect(outra.status).toBe(422)
    expect(outra.dados.code).toBe('IDEMPOTENCY_KEY_REUSED')
  })

  it('sem Idempotency-Key da 400', async ()=>{
    const r = await doar('r1', 'a1', '')
    expect(r.status).toBe(400)
    expect(r.dados.code).toBe('IDEMPOTENCY_KEY_REQUIRED')
  })

  it('item que nao combina da 422 ITEM_NOT_COMPATIBLE', async ()=>{
    const r = await doar('r1', 'a2', 'chave-3')
    expect(r.status).toBe(422)
    expect(r.dados.code).toBe('ITEM_NOT_COMPATIBLE')
  })

  it('item ja doado ou removido da 409 ITEM_NOT_AVAILABLE', async ()=>{
    await doar('r1', 'a1', 'chave-4')
    const repetido = await doar('r1', 'a1', 'chave-5')
    expect(repetido.status).toBe(409)
    expect(repetido.dados.code).toBe('ITEM_NOT_AVAILABLE')
    const removido = await doar('r2', 'a4', 'chave-6')
    expect(removido.status).toBe(409)
    expect(removido.dados.code).toBe('ITEM_NOT_AVAILABLE')
  })

  it('pedido cheio da 409 REQUEST_FULFILLED', async ()=>{
    encherPedido('r2')
    const r = await doar('r2', 'a2', 'chave-7')
    expect(r.status).toBe(409)
    expect(r.dados.code).toBe('REQUEST_FULFILLED')
  })

  it('mensagem com e-mail da 422 PII_OR_CONTACT_DETECTED', async ()=>{
    const r = await doar('r1', 'a1', 'chave-8', 'fala comigo em fulano@exemplo.com')
    expect(r.status).toBe(422)
    expect(r.dados.code).toBe('PII_OR_CONTACT_DETECTED')
  })

  it('periodo invalido da 400 e metodologia responde', async ()=>{
    const r = await respostaMock('/esg/me?period=SEMANA', 'GET', null)
    expect(r.status).toBe(400)
    const m = await (await respostaMock('/esg/methodology', 'GET', null)).json()
    expect(m.version).toBe('v1.0-2026')
  })
})

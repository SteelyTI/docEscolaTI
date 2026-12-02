import { render, screen, fireEvent, waitFor, act } from '@testing-library/react-native'
import { Linking } from 'react-native'
import Entrega, { TEMPO_PEDIDO } from '../app/entrega/[id]'
import MeuQr from '../app/entrega/qr/[id]'
import Scanner from '../app/entrega/scanner/[id]'
import ConfirmarEntrega from '../app/entrega/confirmar/[id]'
import { resetarMock } from '../src/mock'
import { rotasEntrega, emitirToken, chavePublica, KID_MOCK } from '../src/mockEntrega'
import { pegarPedido } from '../src/mockPedidos'
import { esquecerChave } from '../src/qr'
import { enviarFila } from '../src/sincronizar'
import { zerarBanco, contar, salvarInfo } from '../src/banco'
import { usePreventScreenCapture } from 'expo-screen-capture'
import { useKeepAwake } from 'expo-keep-awake'
import { salvarTokens, salvarChavePublica } from '../src/secureStorage'
import { caminhoEntrega, guardarLido, pegarLido, esquecerLido, confirmarComPin } from '../src/entrega'
import { MENSAGENS } from '../src/qr'
import { URL_API } from '../src/config'

const mockPush = jest.fn()
const mockBack = jest.fn()
const mockReplace = jest.fn()
let mockParams: any = {}
let mockFocado = true
let mockFocos: any[] = []
jest.mock('expo-router', ()=> ({
  router: {replace: jest.fn(), push: jest.fn()},
  useRouter: ()=> ({push: mockPush, replace: mockReplace, back: mockBack}),
  useLocalSearchParams: ()=> mockParams,
  useIsFocused: ()=> mockFocado,
  useFocusEffect: (f: any)=>{
    const React = require('react')
    React.useEffect(()=>{
      mockFocos.push(f)
      return f()
    }, [f])
  },
}))

let mockPermissao: any = {granted: true}
jest.mock('expo-camera', ()=>{
  const React = require('react')
  const { View, Text, TouchableOpacity } = require('react-native')
  return {
    CameraView: (props: any)=> React.createElement(View, {testID: 'camera', accessibilityState: {disabled: !props.onBarcodeScanned}}, props.onBarcodeScanned ? React.createElement(TouchableOpacity, {accessibilityRole: 'button', accessibilityLabel: 'simular leitura', onPress: ()=> props.onBarcodeScanned({data: mockLeitura})}, React.createElement(Text, null, 'ler')) : null),
    useCameraPermissions: ()=> [mockPermissao, jest.fn(async ()=> mockPermissao)],
  }
})
let mockLeitura = ''

let mockDesenhosQr = 0
jest.mock('react-native-qrcode-svg', ()=>{
  const React = require('react')
  const { View } = require('react-native')
  return (props: any)=>{
    mockDesenhosQr++
    return React.createElement(View, {testID: 'qrcode'})
  }
})

jest.mock('../src/SessaoContext', ()=> ({
  useSessao: ()=> ({usuario: {id: 'u1', displayName: 'Usuário Teste'}}),
}))

const original = globalThis.fetch
let semRede = false
let respostaFalsa: any = null
let mockPendurar = ''

beforeEach(async ()=>{
  resetarMock()
  jest.clearAllMocks()
  semRede = false
  respostaFalsa = null
  mockPendurar = ''
  mockFocado = true
  mockFocos = []
  mockPermissao = {granted: true}
  mockLeitura = ''
  mockDesenhosQr = 0
  esquecerLido('o1')
  esquecerLido('o5')
  globalThis.fetch = (async (url: any, opcoes: any = {})=>{
    const texto = String(url)
    if(semRede && texto.startsWith(URL_API)) throw new TypeError('Network request failed')
    if(mockPendurar && texto.endsWith(mockPendurar)) return new Promise(()=>{})
    if(texto.includes('/delivery-confirmation')){
      if(respostaFalsa) return respostaFalsa()
      const body = typeof opcoes.body == 'string' ? JSON.parse(opcoes.body) : opcoes.body
      return rotasEntrega(texto.replace(URL_API, ''), opcoes.method || 'GET', body, opcoes.headers || {})
    }
    return original(url, opcoes)
  }) as any
  esquecerChave()
  await zerarBanco()
  await salvarTokens('access-mock-1', 'refresh-mock-1')
  await salvarChavePublica(chavePublica(), KID_MOCK)
})

afterEach(()=>{
  globalThis.fetch = original
})

async function marcarChecklist(){
  await fireEvent.press(screen.getByRole('checkbox', {name: 'Número de série (S/N) igual ao laudo IA'}))
  await fireEvent.press(screen.getByRole('checkbox', {name: 'Hardware testado e funcionando sem artefatos'}))
}

describe('Entrada /entrega/[id]', ()=>{
  it('comprador vai para o gerador e vendedor para o scanner', async ()=>{
    mockParams = {id: 'o1'}
    const a = await render(<Entrega/>)
    await waitFor(()=> expect(mockReplace).toHaveBeenCalledWith('/entrega/qr/o1'))
    await a.unmount()
    mockParams = {id: 'o5'}
    const b = await render(<Entrega/>)
    await waitFor(()=> expect(mockReplace).toHaveBeenCalledWith('/entrega/scanner/o5'))
    await b.unmount()
  })

  it('pedido que ja foi entregue nao abre a entrega', async ()=>{
    mockParams = {id: 'o3'}
    const tela = await render(<Entrega/>)
    expect(await screen.findByText('Esse pedido não está esperando entrega.')).toBeTruthy()
    await tela.unmount()
  })

  it('sem internet deixa escolher o papel', async ()=>{
    mockParams = {id: 'o5'}
    semRede = true
    const tela = await render(<Entrega/>)
    await fireEvent.press(await screen.findByRole('button', {name: 'Sou o vendedor: ler o QR'}))
    expect(mockReplace).toHaveBeenCalledWith('/entrega/scanner/o5')
    await tela.unmount()
  })
})

describe('Meu QR de entrega (comprador)', ()=>{
  it('mostra o QR, a contagem, o pin e os avisos', async ()=>{
    mockParams = {id: 'o1'}
    const tela = await render(<MeuQr/>)
    expect(await screen.findByTestId('qrcode')).toBeTruthy()
    expect(screen.getByText(/Vale por (59:|1 h)/)).toBeTruthy()
    expect(screen.getByText('849 · 210')).toBeTruthy()
    expect(screen.getByText(/Não mande print/)).toBeTruthy()
    expect(screen.getByText(/brilho da tela/)).toBeTruthy()
    await tela.unmount()
  })

  it('tela do QR bloqueia print e nao deixa a tela apagar', async ()=>{
    mockParams = {id: 'o1'}
    const tela = await render(<MeuQr/>)
    expect(await screen.findByTestId('qrcode')).toBeTruthy()
    expect(usePreventScreenCapture).toHaveBeenCalled()
    expect(useKeepAwake).toHaveBeenCalled()
    await tela.unmount()
  })

  it('vendedor nao gera QR do proprio pedido', async ()=>{
    mockParams = {id: 'o5'}
    const tela = await render(<MeuQr/>)
    expect(await screen.findByText('Só o comprador gera o QR Code da entrega.')).toBeTruthy()
    expect(screen.getByRole('button', {name: 'Tentar de novo'})).toBeTruthy()
    await tela.unmount()
  })

  it('sem internet mostra o ultimo QR guardado', async ()=>{
    mockParams = {id: 'o1'}
    const primeira = await render(<MeuQr/>)
    await screen.findByTestId('qrcode')
    await primeira.unmount()
    semRede = true
    const tela = await render(<MeuQr/>)
    expect(await screen.findByText('Sem internet. Mostrando o último QR guardado no aparelho.')).toBeTruthy()
    expect(screen.getByTestId('qrcode')).toBeTruthy()
    await tela.unmount()
  })

  it('sem internet e sem QR guardado explica o que fazer', async ()=>{
    mockParams = {id: 'o1'}
    semRede = true
    const tela = await render(<MeuQr/>)
    expect(await screen.findByText(/Abra esta tela com internet antes do encontro/)).toBeTruthy()
    await tela.unmount()
  })
})

describe('Scanner 020 (vendedor)', ()=>{
  it('abre na aba de QR com a camera e a aba de etiqueta vai para o anuncio', async ()=>{
    mockParams = {id: 'o5'}
    const tela = await render(<Scanner/>)
    expect(screen.getByTestId('camera')).toBeTruthy()
    expect(screen.getByRole('tab', {name: 'QR Code de entrega'}).props.accessibilityState.selected).toBe(true)
    await fireEvent.press(screen.getByRole('tab', {name: 'Etiqueta / Serial IA'}))
    expect(mockPush).toHaveBeenCalledWith('/anunciar/camera')
    await tela.unmount()
  })

  it('codigo colado valido vai para a confirmacao com o token', async ()=>{
    mockParams = {id: 'o5'}
    const {token} = emitirToken('o5')
    const tela = await render(<Scanner/>)
    await fireEvent.changeText(screen.getByLabelText('Código do QR de entrega'), token)
    await fireEvent.press(screen.getByRole('button', {name: 'Validar código'}))
    expect(await screen.findByText(/QR válido, conferido em \d+ ms/)).toBeTruthy()
    expect(mockPush).toHaveBeenCalledWith('/entrega/confirmar/o5')
    expect(pegarLido('o5')).toBe(token)
    await tela.unmount()
  })

  it('codigo de outro pedido mostra erro claro', async ()=>{
    mockParams = {id: 'o5'}
    const {token} = emitirToken('o1')
    const tela = await render(<Scanner/>)
    await fireEvent.changeText(screen.getByLabelText('Código do QR de entrega'), token)
    await fireEvent.press(screen.getByRole('button', {name: 'Validar código'}))
    expect(await screen.findByText('Esse QR é de outro pedido. Confira se é o comprador certo.')).toBeTruthy()
    expect(mockPush).not.toHaveBeenCalled()
    await tela.unmount()
  })

  it('codigo adulterado e vazio', async ()=>{
    mockParams = {id: 'o5'}
    const tela = await render(<Scanner/>)
    await fireEvent.press(screen.getByRole('button', {name: 'Validar código'}))
    expect(await screen.findByText('Cole o código do QR do comprador.')).toBeTruthy()
    const {token} = emitirToken('o5')
    await fireEvent.changeText(screen.getByLabelText('Código do QR de entrega'), token.slice(0, -3) + 'abc')
    await fireEvent.press(screen.getByRole('button', {name: 'Validar código'}))
    expect(await screen.findByText(/Assinatura inválida/)).toBeTruthy()
    await tela.unmount()
  })
})

describe('Confirmar entrega 026', ()=>{
  it('checklist e obrigatorio antes de confirmar', async ()=>{
    mockParams = {id: 'o5'}
    guardarLido('o5', emitirToken('o5').token)
    const tela = await render(<ConfirmarEntrega/>)
    expect(await screen.findByText('QR DO COMPRADOR VÁLIDO')).toBeTruthy()
    await fireEvent.press(screen.getByRole('button', {name: 'Confirmar entrega'}))
    expect(await screen.findByText('Marque os dois itens da vistoria antes de confirmar.')).toBeTruthy()
    expect(await contar('pending_mutations')).toBe(0)
    expect(pegarPedido('o5').status).toBe('AWAITING_MEETUP')
    await tela.unmount()
  })

  it('texto fala de custodia de 7 dias e nao de liberar na hora', async ()=>{
    mockParams = {id: 'o5'}
    guardarLido('o5', emitirToken('o5').token)
    const tela = await render(<ConfirmarEntrega/>)
    expect(await screen.findByText(/o valor fica em custódia por 7 dias/)).toBeTruthy()
    expect(screen.queryByText(/liberado na hora/)).toBeNull()
    await tela.unmount()
  })

  it('confirma online e o pedido entra em custodia', async ()=>{
    mockParams = {id: 'o5'}
    guardarLido('o5', emitirToken('o5').token)
    const tela = await render(<ConfirmarEntrega/>)
    await screen.findByText('QR DO COMPRADOR VÁLIDO')
    await marcarChecklist()
    await fireEvent.press(screen.getByRole('button', {name: 'Confirmar entrega'}))
    expect(await screen.findByText('Entrega confirmada')).toBeTruthy()
    expect(pegarPedido('o5').status).toBe('IN_CUSTODY')
    expect(await contar('pending_mutations')).toBe(0)
    expect(screen.getByRole('button', {name: 'Voltar ao pedido'})).toBeTruthy()
    await tela.unmount()
  })

  it('offline enfileira e depois sincroniza', async ()=>{
    mockParams = {id: 'o5'}
    guardarLido('o5', emitirToken('o5').token)
    const tela = await render(<ConfirmarEntrega/>)
    await screen.findByText('QR DO COMPRADOR VÁLIDO')
    semRede = true
    await marcarChecklist()
    await fireEvent.press(screen.getByRole('button', {name: 'Confirmar entrega'}))
    expect(await screen.findByText('Confirmação guardada no aparelho')).toBeTruthy()
    expect(await contar('pending_mutations')).toBe(1)
    expect(pegarPedido('o5').status).toBe('AWAITING_MEETUP')
    semRede = false
    await fireEvent.press(screen.getByRole('button', {name: 'Enviar agora'}))
    expect(await screen.findByText('Entrega confirmada')).toBeTruthy()
    expect(pegarPedido('o5').status).toBe('IN_CUSTODY')
    expect(await contar('pending_mutations')).toBe(0)
    await tela.unmount()
  })

  it('erro final do servidor aparece na tela', async ()=>{
    mockParams = {id: 'o5'}
    guardarLido('o5', emitirToken('o5').token)
    respostaFalsa = ()=> new Response(JSON.stringify({code: 'QR_EXPIRED', detail: 'expirou'}), {status: 422})
    const tela = await render(<ConfirmarEntrega/>)
    await screen.findByText('QR DO COMPRADOR VÁLIDO')
    await marcarChecklist()
    await fireEvent.press(screen.getByRole('button', {name: 'Confirmar entrega'}))
    expect(await screen.findByText('O servidor recusou a confirmação')).toBeTruthy()
    expect(screen.getAllByText(MENSAGENS.QR_EXPIRED_SERVIDOR).length).toBeGreaterThan(0)
    expect(await contar('pending_mutations')).toBe(0)
    await tela.unmount()
  })

  it('erro guardado pela fila aparece quando abre a tela', async ()=>{
    await salvarInfo('erro:' + caminhoEntrega('o5'), JSON.stringify({code: 'QR_SIGNATURE_INVALID'}))
    mockParams = {id: 'o5'}
    const tela = await render(<ConfirmarEntrega/>)
    expect(await screen.findByText('O servidor recusou a confirmação')).toBeTruthy()
    expect(screen.getByText(/Assinatura inválida/)).toBeTruthy()
    await tela.unmount()
  })

  it('500 deixa na fila para tentar de novo com backoff', async ()=>{
    mockParams = {id: 'o5'}
    guardarLido('o5', emitirToken('o5').token)
    respostaFalsa = ()=> new Response(JSON.stringify({code: 'ERRO'}), {status: 500})
    const tela = await render(<ConfirmarEntrega/>)
    await screen.findByText('QR DO COMPRADOR VÁLIDO')
    await marcarChecklist()
    await fireEvent.press(screen.getByRole('button', {name: 'Confirmar entrega'}))
    expect(await screen.findByText(/Tentativas: 1/)).toBeTruthy()
    await tela.unmount()
  })

  it('QR que nao e do vendedor logado mostra erro e pede para escanear', async ()=>{
    mockParams = {id: 'o1'}
    guardarLido('o1', emitirToken('o1').token)
    const tela = await render(<ConfirmarEntrega/>)
    expect(await screen.findByText('Você não é o vendedor deste pedido. Só o vendedor lê o QR do comprador.')).toBeTruthy()
    await fireEvent.press(screen.getByRole('button', {name: 'Escanear QR Code do comprador'}))
    expect(mockPush).toHaveBeenCalledWith('/entrega/scanner/o1')
    await tela.unmount()
  })

  it('token presencial digitado confirma online', async ()=>{
    emitirToken('o5')
    mockParams = {id: 'o5'}
    const tela = await render(<ConfirmarEntrega/>)
    await fireEvent.changeText(await screen.findByLabelText('Token presencial'), '849210')
    await marcarChecklist()
    await fireEvent.press(screen.getByRole('button', {name: 'Confirmar entrega'}))
    expect(await screen.findByText('Entrega confirmada')).toBeTruthy()
    expect(pegarPedido('o5').status).toBe('IN_CUSTODY')
    await tela.unmount()
  })

  it('token presencial sem internet avisa que precisa de sinal', async ()=>{
    mockParams = {id: 'o5'}
    const tela = await render(<ConfirmarEntrega/>)
    await fireEvent.changeText(await screen.findByLabelText('Token presencial'), '849210')
    await marcarChecklist()
    semRede = true
    await fireEvent.press(screen.getByRole('button', {name: 'Confirmar entrega'}))
    expect(await screen.findByText('O token digitado só funciona com internet. Sem sinal, leia o QR Code.')).toBeTruthy()
    await tela.unmount()
  })

  it('abrir disputa leva para a tela de disputa do pedido', async ()=>{
    mockParams = {id: 'o5'}
    const tela = await render(<ConfirmarEntrega/>)
    await fireEvent.press(await screen.findByRole('button', {name: 'Abrir disputa'}))
    expect(mockPush).toHaveBeenCalledWith('/disputa/abrir/o5')
    await tela.unmount()
  })

  it('fila confirma depois mesmo com a tela fechada', async ()=>{
    mockParams = {id: 'o5'}
    guardarLido('o5', emitirToken('o5').token)
    const tela = await render(<ConfirmarEntrega/>)
    await screen.findByText('QR DO COMPRADOR VÁLIDO')
    semRede = true
    await marcarChecklist()
    await fireEvent.press(screen.getByRole('button', {name: 'Confirmar entrega'}))
    await screen.findByText('Confirmação guardada no aparelho')
    await tela.unmount()
    semRede = false
    await enviarFila()
    expect(pegarPedido('o5').status).toBe('IN_CUSTODY')
  })
})

describe('revisao EDTS-445 nas telas de entrega', ()=>{
  it('pedido que nao responde em 5 s cai no modo sem internet', async ()=>{
    jest.useFakeTimers()
    try{
      mockParams = {id: 'o5'}
      mockPendurar = '/orders/o5'
      const tela = await render(<Entrega/>)
      await act(async ()=>{ await jest.advanceTimersByTimeAsync(TEMPO_PEDIDO + 10) })
      expect(await screen.findByRole('button', {name: 'Sou o vendedor: ler o QR'})).toBeTruthy()
      await tela.unmount()
    }finally{
      jest.useRealTimers()
    }
  })

  it('sair da entrada antes da resposta nao navega', async ()=>{
    mockParams = {id: 'o5'}
    const tela = await render(<Entrega/>)
    await tela.unmount()
    await new Promise(r => setTimeout(r, 500))
    expect(mockReplace).not.toHaveBeenCalled()
  })

  it('camera so le com a tela focada e para depois do QR aceito', async ()=>{
    mockParams = {id: 'o5'}
    mockFocado = false
    const fora = await render(<Scanner/>)
    expect(screen.queryByRole('button', {name: 'simular leitura'})).toBeNull()
    await fora.unmount()
    mockFocado = true
    const {token} = emitirToken('o5')
    mockLeitura = token
    const tela = await render(<Scanner/>)
    await fireEvent.press(screen.getByRole('button', {name: 'simular leitura'}))
    expect(await screen.findByText(/QR válido/)).toBeTruthy()
    expect(screen.queryByRole('button', {name: 'simular leitura'})).toBeNull()
    expect(pegarLido('o5')).toBe(token)
    expect(mockPush).toHaveBeenCalledWith('/entrega/confirmar/o5')
    await tela.unmount()
  })

  it('voltar ao scanner zera o erro e deixa ler o mesmo codigo de novo', async ()=>{
    mockParams = {id: 'o5'}
    mockLeitura = emitirToken('o1').token
    const tela = await render(<Scanner/>)
    await fireEvent.press(screen.getByRole('button', {name: 'simular leitura'}))
    expect(await screen.findByText(/outro pedido/)).toBeTruthy()
    await act(async ()=>{ mockFocos[mockFocos.length - 1]() })
    expect(screen.queryByText(/outro pedido/)).toBeNull()
    await fireEvent.press(screen.getByRole('button', {name: 'simular leitura'}))
    expect(await screen.findByText(/outro pedido/)).toBeTruthy()
    await tela.unmount()
  })

  it('camera negada sem poder pedir de novo mostra Abrir ajustes', async ()=>{
    mockParams = {id: 'o5'}
    mockPermissao = {granted: false, canAskAgain: false}
    const abrir = jest.spyOn(Linking, 'openSettings').mockResolvedValue(undefined as any)
    const tela = await render(<Scanner/>)
    await fireEvent.press(screen.getByRole('button', {name: 'Abrir ajustes'}))
    expect(abrir).toHaveBeenCalled()
    expect(screen.queryByRole('button', {name: 'Permitir câmera'})).toBeNull()
    abrir.mockRestore()
    await tela.unmount()
  })

  it('confere o QR mesmo com o pedido sem responder', async ()=>{
    mockParams = {id: 'o5'}
    guardarLido('o5', emitirToken('o5').token)
    mockPendurar = '/orders/o5'
    const tela = await render(<ConfirmarEntrega/>)
    expect(await screen.findByText('QR DO COMPRADOR VÁLIDO')).toBeTruthy()
    await tela.unmount()
  })

  it('sem QR lido explica que precisa voltar ao scanner', async ()=>{
    mockParams = {id: 'o5'}
    const tela = await render(<ConfirmarEntrega/>)
    expect(await screen.findByText(/Nenhum QR lido ainda/)).toBeTruthy()
    await tela.unmount()
  })

  it('dois toques seguidos em confirmar mandam uma confirmacao so', async ()=>{
    let posts = 0
    respostaFalsa = ()=>{
      posts++
      return new Response(JSON.stringify({orderId: 'o5', status: 'IN_CUSTODY', deliveredAt: new Date().toISOString(), custodyReleasesAt: new Date(Date.now() + 7 * 86400000).toISOString()}), {status: 200})
    }
    mockParams = {id: 'o5'}
    guardarLido('o5', emitirToken('o5').token)
    const tela = await render(<ConfirmarEntrega/>)
    await screen.findByText('QR DO COMPRADOR VÁLIDO')
    await marcarChecklist()
    const botao = screen.getByRole('button', {name: 'Confirmar entrega'})
    await act(async ()=>{
      botao.props.onClick({nativeEvent: {}})
      botao.props.onClick({nativeEvent: {}})
    })
    expect(await screen.findByText('Entrega confirmada')).toBeTruthy()
    expect(posts).toBe(1)
    expect(await contar('qr_lidos')).toBe(1)
    expect(screen.queryByText(MENSAGENS.QR_ALREADY_USED)).toBeNull()
    await tela.unmount()
  })

  it('enviar agora ignora o backoff e mostra a proxima tentativa', async ()=>{
    mockParams = {id: 'o5'}
    guardarLido('o5', emitirToken('o5').token)
    const tela = await render(<ConfirmarEntrega/>)
    await screen.findByText('QR DO COMPRADOR VÁLIDO')
    respostaFalsa = ()=> new Response(JSON.stringify({code: 'ERRO'}), {status: 500})
    await marcarChecklist()
    await fireEvent.press(screen.getByRole('button', {name: 'Confirmar entrega'}))
    expect(await screen.findByText(/Tentativas: 1/)).toBeTruthy()
    await fireEvent.press(screen.getByRole('button', {name: 'Enviar agora'}))
    expect(await screen.findByText(/Tentativas: 2/)).toBeTruthy()
    expect(screen.getByText(/Próxima tentativa em \d+ s/)).toBeTruthy()
    semRede = true
    await fireEvent.press(screen.getByRole('button', {name: 'Enviar agora'}))
    expect(await screen.findByText(/Ainda sem internet/)).toBeTruthy()
    await tela.unmount()
  })

  it('contagem atualiza sem redesenhar o QR e sem anunciar cada segundo', async ()=>{
    mockParams = {id: 'o1'}
    const tela = await render(<MeuQr/>)
    await screen.findByTestId('qrcode')
    const antes = mockDesenhosQr
    const texto = JSON.stringify(screen.getByText(/Vale por/).props.children)
    await act(async ()=>{ await new Promise(r => setTimeout(r, 1100)) })
    expect(JSON.stringify(screen.getByText(/Vale por/).props.children)).not.toBe(texto)
    expect(mockDesenhosQr).toBe(antes)
    expect(screen.getByText(/Vale por/).props.accessibilityLiveRegion).toBeUndefined()
    const imagem = screen.getByRole('image', {name: 'QR Code de entrega'})
    expect(imagem.props.accessibilityHint).toMatch(/token presencial/)
    await tela.unmount()
  })

  it('anuncia so quando o QR expira', async ()=>{
    await salvarInfo('qr:o1', JSON.stringify({token: 'a.b.c', jti: 'j1', expiresAt: new Date(Date.now() + 1500).toISOString()}))
    mockParams = {id: 'o1'}
    semRede = true
    const tela = await render(<MeuQr/>)
    await screen.findByTestId('qrcode')
    await act(async ()=>{ await new Promise(r => setTimeout(r, 2200)) })
    const aviso = screen.getByText('QR expirado. Gere um novo para o vendedor ler.')
    expect(aviso.props.accessibilityLiveRegion).toBe('polite')
    expect(screen.getByRole('image', {name: 'QR Code de entrega expirado'})).toBeTruthy()
    await tela.unmount()
  })
})

describe('token presencial ja usado le o pedido no formato do backend', ()=>{
  const usado = ()=> new Response(JSON.stringify({code: 'QR_ALREADY_USED', detail: 'Já usado'}), {status: 409})

  it('pega custodyReleasesAt de dentro do escrow', async ()=>{
    respostaFalsa = usado
    const r: any = await confirmarComPin('o2', '849210', {serial: true, testado: true})
    expect(r.estado).toBe('CONFIRMADO')
    expect(r.resposta.custodyReleasesAt).toBeTruthy()
    expect(r.resposta.custodyReleasesAt).toBe(pegarPedido('o2').custodyReleasesAt)
  })

  it('ainda aceita custodyReleasesAt na raiz do pedido', async ()=>{
    respostaFalsa = usado
    const antes = globalThis.fetch
    globalThis.fetch = (async (url: any, opcoes: any = {})=>{
      if(String(url).endsWith('/orders/o2')) return new Response(JSON.stringify({id: 'o2', status: 'IN_CUSTODY', deliveredAt: '2026-11-28T10:00:00.000Z', custodyReleasesAt: '2026-12-05T10:00:00.000Z'}), {status: 200})
      return antes(url, opcoes)
    }) as any
    const r: any = await confirmarComPin('o2', '849211', {serial: true, testado: true})
    expect(r.resposta.custodyReleasesAt).toBe('2026-12-05T10:00:00.000Z')
  })
})

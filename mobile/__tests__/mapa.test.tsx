import { render, screen, fireEvent, waitFor, within } from '@testing-library/react-native'
import { Linking } from 'react-native'
import * as Location from 'expo-location'
import * as Clipboard from 'expo-clipboard'
import NetInfo from '@react-native-community/netinfo'
import Mapa from '../app/mapa/index'
import Ecopontos from '../app/mapa/ecopontos'
import Ecoponto from '../app/mapa/ecoponto/[id]'
import Buscar from '../app/(abas)/buscar'
import { resetarMock, respostaMock } from '../src/mock'
import { arredondar, limparCacheMapa, pegarLocalizacao, lerCache, salvarCache, buscarPontos, contextoCache, linkRota, procurarLugar, esquecerLugar, lugarDaSessao, localSemPedir, pontosNoMapa, posicaoDoLugar } from '../src/mapa'
import { abrirBanco, tirarVencidos } from '../src/banco'

const mockPush = jest.fn()
const mockReplace = jest.fn()
const mockBack = jest.fn()
let mockParams: any = {}
jest.mock('expo-router', ()=> {
  const React = require('react')
  return {
    router: {replace: jest.fn(), push: jest.fn()},
    useRouter: ()=> ({push: mockPush, replace: mockReplace, back: mockBack}),
    useLocalSearchParams: ()=> mockParams,
    useFocusEffect: (f: any)=> React.useEffect(f, []),
  }
})

const loc: any = Location
const rede: any = NetInfo

beforeEach(async ()=>{
  resetarMock()
  jest.clearAllMocks()
  mockParams = {}
  esquecerLugar()
  await limparCacheMapa()
})

async function pedir(caminho: string, metodo = 'GET', body: any = null, cab: any = {}){
  const res = await respostaMock(caminho, metodo, body, cab)
  return {status: res.status, dados: await res.json(), res: res}
}

function semRede(){
  return jest.spyOn(globalThis, 'fetch').mockImplementation((async ()=>{ throw new Error('Network request failed') }) as any)
}

describe('rotas do mock', ()=>{
  it('ecopontos vem do GET /ong/ecopontos em lista simples, como no backend da PR 66', async ()=>{
    const r = await pedir('/ong/ecopontos')
    expect(r.status).toBe(200)
    expect(Array.isArray(r.dados)).toBe(true)
    expect(r.dados.map((e: any)=> e.id)).toEqual(['e2', 'e5', 'e3', 'e1', 'e4', 'e6'])
    expect(Object.keys(r.dados[0]).sort()).toEqual(['acceptedMaterials', 'address', 'city', 'contactInfo', 'ecopontoType', 'id', 'latitude', 'longitude', 'mailIn', 'name', 'openingHours', 'preparation', 'responsibleEntity', 'state'])
    expect(r.dados[0]).toEqual(expect.objectContaining({name: 'Coleta do fabricante', ecopontoType: 'PARCEIRO', mailIn: true}))
  })

  it('filtra por cidade e estado sem raio nem distancia', async ()=>{
    expect((await pedir('/ong/ecopontos?cidade=sarandi')).dados.map((e: any)=> e.id)).toEqual(['e6'])
    expect((await pedir('/ong/ecopontos?estado=pr')).dados.length).toBe(6)
    expect((await pedir('/ong/ecopontos?estado=SP')).dados).toEqual([])
    expect((await pedir('/ecopoints?lat=-23.42&lng=-51.933&radiusKm=10')).status).not.toBe(200)
  })

  it('pontos seguros vem do GET /safe-points do backend e a posicao sai do app', async ()=>{
    const r = await pedir('/safe-points')
    expect(r.dados.data.map((p: any)=> Object.keys(p).sort())).toEqual([['address', 'id', 'name'], ['address', 'id', 'name']])
    const lista = await pontosNoMapa(r.dados.data, {lat: -23.42, lng: -51.933})
    expect(lista.map((p: any)=> p.id)).toEqual(['catuai-maringa', 'ecoponto-unicesumar'])
    expect(lista[0]).toEqual(expect.objectContaining({lat: -23.4268, lng: -51.9606, distanceKm: 2.9}))
    expect(await posicaoDoLugar(null, 'Praça em Sarandi')).toEqual({lat: -23.4441, lng: -51.8739})
    expect(await posicaoDoLugar(null, 'Lugar nenhum')).toBeNull()
  })

  it('anuncios no mapa tem posicao aproximada do bairro e contagem por bairro', async ()=>{
    const r = await pedir('/offers/map?lat=-23.42&lng=-51.933&radiusKm=5')
    expect(r.status).toBe(200)
    expect(r.dados.data.length).toBe(12)
    expect(r.dados.data.find((o: any)=> o.id == 'v14')).toBeUndefined()
    r.dados.data.forEach((o: any)=>{
      expect(o.approximate).toBe(true)
      expect(String(o.lat).split('.')[1].length).toBeLessThanOrEqual(3)
      expect(o.address).toBeUndefined()
    })
    expect(r.dados.meta.byNeighborhood[0]).toEqual(expect.objectContaining({neighborhood: expect.any(String), count: 2}))
    const cat = await pedir('/offers/map?lat=-23.42&lng=-51.933&radiusKm=10&category=Placa-m%C3%A3e')
    expect(cat.dados.data.map((o: any)=> o.id)).toEqual(['v12', 'v5'])
  })
})

describe('localizacao', ()=>{
  it('arredonda para 3 casas e usa o GPS quando permitido', async ()=>{
    expect(arredondar(-23.42057)).toBe(-23.421)
    const l = await pegarLocalizacao()
    expect(l).toEqual({lat: -23.42, lng: -51.933, aproximada: false})
  })

  it('cai para o centro de Maringa quando nega ou o GPS falha e diz o motivo', async ()=>{
    loc.requestForegroundPermissionsAsync.mockResolvedValueOnce({status: 'denied', granted: false})
    expect(await pegarLocalizacao()).toEqual({lat: -23.42, lng: -51.933, aproximada: true, motivo: 'negado'})
    loc.getCurrentPositionAsync.mockRejectedValueOnce(new Error('gps'))
    loc.getLastKnownPositionAsync.mockResolvedValueOnce(null)
    expect(await pegarLocalizacao()).toEqual({lat: -23.42, lng: -51.933, aproximada: true, motivo: 'erro'})
  })

  it('procura o lugar digitado com geocodeAsync e guarda na sessao (STY020)', async ()=>{
    expect(await procurarLugar('ab')).toEqual({erro: 'Digite um CEP, cidade ou endereço.'})
    expect(await procurarLugar('Lugar nenhum')).toEqual({erro: 'Não achamos esse lugar. Confira o CEP ou o nome da cidade.'})
    expect(lugarDaSessao()).toBeNull()
    loc.geocodeAsync.mockRejectedValueOnce(new Error('sem servico'))
    expect((await procurarLugar('Sarandi')).erro).toBe('Não deu para procurar esse lugar agora. Tente de novo.')
    const l = await procurarLugar('87020-025')
    expect(loc.geocodeAsync).toHaveBeenLastCalledWith('87020-025, Brasil')
    expect(l).toEqual({lat: -23.425, lng: -51.939, aproximada: false, manual: true, nome: '87020-025'})
    expect(loc.requestForegroundPermissionsAsync).not.toHaveBeenCalled()
    loc.requestForegroundPermissionsAsync.mockResolvedValueOnce({status: 'denied', granted: false})
    expect(await pegarLocalizacao()).toEqual({...l, motivo: 'negado'})
    expect(await pegarLocalizacao()).toEqual({lat: -23.42, lng: -51.933, aproximada: false})
  })

  it('local sem pedir permissao usa o GPS liberado ou o lugar digitado', async ()=>{
    expect(await localSemPedir()).toEqual({lat: -23.42, lng: -51.933, aproximada: false})
    expect(loc.requestForegroundPermissionsAsync).not.toHaveBeenCalled()
    loc.getForegroundPermissionsAsync.mockResolvedValueOnce({status: 'denied', granted: false})
    expect(await localSemPedir()).toBeNull()
    await procurarLugar('Sarandi')
    loc.getForegroundPermissionsAsync.mockResolvedValueOnce({status: 'denied', granted: false})
    expect(await localSemPedir()).toEqual(expect.objectContaining({manual: true, nome: 'Sarandi'}))
  })

  it('GPS que nao responde no prazo volta com motivo tempo', async ()=>{
    jest.useFakeTimers()
    loc.getCurrentPositionAsync.mockImplementationOnce(()=> new Promise(()=>{}))
    loc.getLastKnownPositionAsync.mockResolvedValueOnce(null)
    const promessa = pegarLocalizacao()
    await jest.advanceTimersByTimeAsync(8100)
    expect(await promessa).toEqual({lat: -23.42, lng: -51.933, aproximada: true, motivo: 'tempo'})
    jest.useRealTimers()
  })
})

describe('tela 049 ecopontos', ()=>{
  it('mostra lista e marcadores dos pontos que aceitam o item', async ()=>{
    mockParams = {title: 'GTX 960 2GB · com defeito', category: 'Placa de vídeo'}
    const tela = await render(<Ecopontos/>)
    expect(await screen.findByText('5 pontos aceitam placas de vídeo')).toBeTruthy()
    expect(screen.queryByText('GTX 960 2GB · com defeito')).toBeNull()
    expect(screen.getByText('Placa de vídeo')).toBeTruthy()
    expect(screen.getByText('raio de 10 km')).toBeTruthy()
    expect(screen.getByLabelText('Ecoponto Zona 7')).toBeTruthy()
    expect(screen.getByLabelText('Ecoponto Sarandi')).toBeTruthy()
    expect(screen.queryByLabelText('Cooperativa Recicla Norte')).toBeNull()
    expect(screen.getByRole('button', {name: /^Ecoponto Zona 7, 1,3 km/})).toBeTruthy()
    expect(screen.getByText('Envio gratuito pelos Correios')).toBeTruthy()
    expect(screen.getByText('Antes de levar, retire pilhas e baterias. O descarte em ecoponto ainda não é registrado no app e não conta no seu impacto ESG.')).toBeTruthy()
    expect(loc.requestForegroundPermissionsAsync).toHaveBeenCalledTimes(1)
    await tela.unmount()
  })

  it('troca o raio e filtra no app sem buscar de novo', async ()=>{
    const espiao = jest.spyOn(globalThis, 'fetch')
    await render(<Ecopontos/>)
    expect(await screen.findByText('6 pontos no raio')).toBeTruthy()
    await fireEvent.press(screen.getByRole('button', {name: 'Raio 5 km'}))
    expect(await screen.findByText('5 pontos no raio')).toBeTruthy()
    expect(screen.getByText('raio de 5 km')).toBeTruthy()
    expect(screen.queryByLabelText('Ecoponto Sarandi')).toBeNull()
    expect(espiao.mock.calls.filter((c: any)=> String(c[0]).includes('/ong/ecopontos')).length).toBe(1)
    espiao.mockRestore()
  })

  it('filtra por tipo e o botao de doar mostra as ONGs', async ()=>{
    await render(<Ecopontos/>)
    await screen.findByText('6 pontos no raio')
    await fireEvent.press(screen.getByRole('button', {name: 'Tipo Parceiros'}))
    expect(await screen.findByText('2 pontos no raio')).toBeTruthy()
    expect(screen.queryByLabelText('Ecoponto Zona 7')).toBeNull()
    await fireEvent.press(screen.getByRole('button', {name: 'Doar a uma ONG'}))
    expect(await screen.findByText('1 ponto no raio')).toBeTruthy()
    expect(screen.getByLabelText('ONG Reuso Digital')).toBeTruthy()
  })

  it('seleciona o ponto, abre a rota no app de mapas e o detalhe', async ()=>{
    const abrir = jest.spyOn(Linking, 'openURL').mockResolvedValue(true as any)
    await render(<Ecopontos/>)
    await screen.findByText('6 pontos no raio')
    await fireEvent.press(screen.getByRole('button', {name: /^Ecoponto Zona 7, 1,3 km/}))
    await fireEvent.press(screen.getByRole('button', {name: 'Ver rota até Ecoponto Zona 7'}))
    expect(abrir).toHaveBeenCalledWith('https://www.google.com/maps/dir/?api=1&destination=-23.40790,-51.93380')
    await fireEvent.press(screen.getByRole('button', {name: 'Ver detalhes de Ecoponto Zona 7'}))
    expect(mockPush).toHaveBeenCalledWith('/mapa/ecoponto/e1')
    abrir.mockRestore()
  })

  it('sem permissao usa o centro de Maringa ate digitar um lugar', async ()=>{
    loc.requestForegroundPermissionsAsync.mockResolvedValueOnce({status: 'denied', granted: false})
    const espiao = jest.spyOn(globalThis, 'fetch')
    await render(<Ecopontos/>)
    expect(await screen.findByText('Sem localização. Usando o centro de Maringá até você digitar um lugar.')).toBeTruthy()
    expect(await screen.findByText('6 pontos no raio')).toBeTruthy()
    expect(screen.getByLabelText('Centro de Maringá')).toBeTruthy()
    await fireEvent.changeText(screen.getByLabelText('CEP, cidade ou endereço'), 'Sarandi')
    await fireEvent.press(screen.getByRole('button', {name: 'Usar este lugar'}))
    expect(await screen.findByText('Sem GPS. Usando Sarandi.')).toBeTruthy()
    expect(screen.getByLabelText('Sarandi')).toBeTruthy()
    expect(await screen.findByRole('button', {name: /^Ecoponto Sarandi, 0,1 km/})).toBeTruthy()
    expect(screen.getByRole('button', {name: 'Ver rota até Ecoponto Sarandi'})).toBeTruthy()
    expect(espiao.mock.calls.some((c: any)=> String(c[0]).includes('lat='))).toBe(false)
    espiao.mockRestore()
  })

  it('categoria que nao e item da lista nao vira filtro', async ()=>{
    mockParams = {category: 'constructor'}
    await render(<Ecopontos/>)
    expect(await screen.findByText('6 pontos no raio')).toBeTruthy()
  })

  it('o botao de detalhes fica fora do botao do item', async ()=>{
    await render(<Ecopontos/>)
    await screen.findByText('6 pontos no raio')
    const linha = screen.getByRole('button', {name: /^Ecoponto Zona 7, 1,3 km/})
    expect(within(linha).queryByRole('button', {name: 'Ver detalhes de Ecoponto Zona 7'})).toBeNull()
    expect(screen.getByRole('button', {name: 'Ver detalhes de Ecoponto Zona 7'})).toBeTruthy()
  })

  it('erro ao abrir o app de mapas avisa sem apagar a lista', async ()=>{
    const abrir = jest.spyOn(Linking, 'openURL').mockRejectedValue(new Error('sem app'))
    await render(<Ecopontos/>)
    await screen.findByText('6 pontos no raio')
    await fireEvent.press(screen.getByRole('button', {name: /^Ver rota até/}))
    expect(await screen.findByText('Não deu para abrir o app de mapas.')).toBeTruthy()
    expect(screen.getByText('6 pontos no raio')).toBeTruthy()
    expect(screen.getByRole('button', {name: /^Ecoponto Zona 7, 1,3 km/})).toBeTruthy()
    abrir.mockRestore()
  })

  it('ponto sem acceptedItems nao quebra a tela', async ()=>{
    const original = globalThis.fetch
    const espiao = jest.spyOn(globalThis, 'fetch').mockImplementation((async (url: any, op: any)=>{
      if(String(url).includes('/ong/ecopontos')) return new Response(JSON.stringify([{id: 'x1', name: 'Ponto novo', latitude: -23.41, longitude: -51.93}]), {status: 200})
      return original(url, op)
    }) as any)
    await render(<Ecopontos/>)
    expect(await screen.findByText('1 ponto no raio')).toBeTruthy()
    expect(screen.getByText('Ponto novo')).toBeTruthy()
    espiao.mockRestore()
  })

  it('o cache guarda a lista toda e o filtro continua no app', async ()=>{
    const primeira = await render(<Ecopontos/>)
    await screen.findByText('6 pontos no raio')
    await fireEvent.press(screen.getByRole('button', {name: 'Tipo ONGs'}))
    expect(await screen.findByText('1 ponto no raio')).toBeTruthy()
    await primeira.unmount()
    const espiao = semRede()
    await render(<Ecopontos/>)
    expect(await screen.findByText(/^Mostrando dados salvos de/)).toBeTruthy()
    expect(screen.getByText('6 pontos no raio')).toBeTruthy()
    espiao.mockRestore()
  })

  it('internet sem alcance conta como offline', async ()=>{
    const primeira = await render(<Ecopontos/>)
    await screen.findByText('6 pontos no raio')
    await primeira.unmount()
    rede.fetch.mockResolvedValueOnce({isConnected: true, isInternetReachable: false})
    const espiao = jest.spyOn(globalThis, 'fetch')
    await render(<Ecopontos/>)
    expect(await screen.findByText(/^Mostrando dados salvos de/)).toBeTruthy()
    expect(espiao).not.toHaveBeenCalled()
    espiao.mockRestore()
  })

  it('erro de rede mostra os dados salvos com a data', async ()=>{
    const primeira = await render(<Ecopontos/>)
    await screen.findByText('6 pontos no raio')
    await primeira.unmount()
    const espiao = semRede()
    await render(<Ecopontos/>)
    expect(await screen.findByText(/^Mostrando dados salvos de \d\d\/\d\d às \d\d:\d\d$/)).toBeTruthy()
    expect(screen.getByLabelText('Ecoponto Zona 7')).toBeTruthy()
    espiao.mockRestore()
  })

  it('sem internet no NetInfo usa o cache sem chamar a api', async ()=>{
    const primeira = await render(<Ecopontos/>)
    await screen.findByText('6 pontos no raio')
    await primeira.unmount()
    rede.fetch.mockResolvedValueOnce({isConnected: false})
    const espiao = jest.spyOn(globalThis, 'fetch')
    await render(<Ecopontos/>)
    expect(await screen.findByText(/^Mostrando dados salvos de/)).toBeTruthy()
    expect(espiao).not.toHaveBeenCalled()
    espiao.mockRestore()
  })

  it('erro de rede sem cache mostra erro e tenta de novo', async ()=>{
    const espiao = semRede()
    await render(<Ecopontos/>)
    expect(await screen.findByText('Sem conexão e nada salvo no aparelho. Confira a internet.')).toBeTruthy()
    espiao.mockRestore()
    await fireEvent.press(screen.getByRole('button', {name: 'Tentar de novo'}))
    expect(await screen.findByText('6 pontos no raio')).toBeTruthy()
  })

  it('erro 4xx do servidor aparece na tela', async ()=>{
    const original = globalThis.fetch
    const espiao = jest.spyOn(globalThis, 'fetch').mockImplementation((async (url: any, op: any)=>{
      if(String(url).includes('/ong/ecopontos')) return new Response(JSON.stringify({title: 'Sessão expirada', detail: 'Entre de novo.', status: 403, code: 'FORBIDDEN'}), {status: 403})
      return original(url, op)
    }) as any)
    await render(<Ecopontos/>)
    expect(await screen.findByText('Entre de novo.')).toBeTruthy()
    expect(screen.getByRole('button', {name: 'Tentar de novo'})).toBeTruthy()
    espiao.mockRestore()
  })

  it('calcula a distancia no app e chama a rota sem a posicao', async ()=>{
    loc.getCurrentPositionAsync.mockResolvedValueOnce({coords: {latitude: -23.408123, longitude: -51.930987}})
    const espiao = jest.spyOn(globalThis, 'fetch')
    await render(<Ecopontos/>)
    await screen.findByText(/pontos no raio/)
    const url = String(espiao.mock.calls.find((c: any)=> String(c[0]).includes('/ong/ecopontos'))![0])
    expect(url).toMatch(/\/ong\/ecopontos$/)
    expect(screen.getByRole('button', {name: /^Ecoponto Zona 7, 0,3 km/})).toBeTruthy()
    espiao.mockRestore()
  })

  it('material sem acento do banco casa com o item do app', async ()=>{
    mockParams = {category: 'Memória RAM'}
    await render(<Ecopontos/>)
    expect(await screen.findByText('1 ponto aceita memórias')).toBeTruthy()
    expect(screen.getByLabelText('ONG Reuso Digital')).toBeTruthy()
  })

  it('vazio sugere aumentar o raio', async ()=>{
    mockParams = {category: 'Gabinete'}
    await render(<Ecopontos/>)
    await fireEvent.press(await screen.findByRole('button', {name: 'Tipo ONGs'}))
    expect(await screen.findByText('Nenhum ponto aceita esse item em até 10 km.')).toBeTruthy()
    await fireEvent.press(screen.getByRole('button', {name: 'Aumentar o raio para 25 km'}))
    expect(await screen.findByText('raio de 25 km')).toBeTruthy()
  })
})

describe('detalhe do ecoponto', ()=>{
  it('mostra o detalhe da lista do /ong/ecopontos e copia o endereco', async ()=>{
    mockParams = {id: 'e1'}
    const espiao = jest.spyOn(globalThis, 'fetch')
    await render(<Ecoponto/>)
    expect(await screen.findByText('Ecoponto Zona 7')).toBeTruthy()
    expect(screen.getByText('Ecoponto oficial · Prefeitura de Maringa — SEMA')).toBeTruthy()
    expect(screen.getByText('Rua das Acacias, Zona 7 · Maringa/PR')).toBeTruthy()
    expect(screen.getByText('Seg a sab, 8h as 18h')).toBeTruthy()
    expect(screen.getByText('Retire pilhas e baterias')).toBeTruthy()
    expect(screen.getByText('Perifericos')).toBeTruthy()
    expect(screen.queryByRole('button', {name: 'Confirmar descarte'})).toBeNull()
    expect(screen.getByText(/ainda não registra o descarte em ecoponto/)).toBeTruthy()
    expect(espiao.mock.calls.some((c: any)=> String(c[0]).includes('/ecopoints'))).toBe(false)
    await fireEvent.press(screen.getByRole('button', {name: 'Copiar endereço'}))
    expect(Clipboard.setStringAsync).toHaveBeenCalledWith('Rua das Acacias, Zona 7')
    expect(await screen.findByText('Endereço copiado')).toBeTruthy()
    espiao.mockRestore()
  })

  it('abre a rota com as coordenadas do banco', async ()=>{
    mockParams = {id: 'e1'}
    const abrir = jest.spyOn(Linking, 'openURL').mockResolvedValue(true as any)
    await render(<Ecoponto/>)
    await fireEvent.press(await screen.findByRole('button', {name: 'Ver rota até Ecoponto Zona 7'}))
    expect(abrir).toHaveBeenCalledWith('https://www.google.com/maps/dir/?api=1&destination=-23.40790,-51.93380')
    abrir.mockRestore()
  })

  it('sem internet usa a lista salva', async ()=>{
    const primeira = await render(<Ecopontos/>)
    await screen.findByText('6 pontos no raio')
    await primeira.unmount()
    mockParams = {id: 'e4'}
    const espiao = semRede()
    await render(<Ecoponto/>)
    expect(await screen.findByText('ONG Reuso Digital')).toBeTruthy()
    espiao.mockRestore()
  })

  it('erro ao copiar o endereco avisa', async ()=>{
    mockParams = {id: 'e1'}
    ;(Clipboard.setStringAsync as jest.Mock).mockRejectedValueOnce(new Error('sem clipboard'))
    await render(<Ecoponto/>)
    await fireEvent.press(await screen.findByRole('button', {name: 'Copiar endereço'}))
    expect(await screen.findByText('Não deu para copiar o endereço.')).toBeTruthy()
    expect(screen.queryByText('Endereço copiado')).toBeNull()
  })

  it('id invalido nao chama a api', async ()=>{
    mockParams = {id: ['../users']}
    const espiao = jest.spyOn(globalThis, 'fetch')
    await render(<Ecoponto/>)
    expect(await screen.findByText('Ponto de coleta não encontrado.')).toBeTruthy()
    expect(espiao.mock.calls.some((c: any)=> String(c[0]).includes('ecopontos'))).toBe(false)
    espiao.mockRestore()
  })

  it('ponto que saiu da base mostra o erro', async ()=>{
    mockParams = {id: 'zz'}
    await render(<Ecoponto/>)
    expect(await screen.findByText('Esse ponto saiu da base ou foi desativado.')).toBeTruthy()
    await fireEvent.press(screen.getByRole('button', {name: 'Voltar para os ecopontos'}))
    expect(mockBack).toHaveBeenCalled()
  })
})

describe('tela 019 filtro por localizacao', ()=>{
  it('mostra anuncios por bairro no raio sem endereco exato', async ()=>{
    await render(<Mapa/>)
    expect(await screen.findByText('13 anúncios no raio')).toBeTruthy()
    expect(screen.getByText('Até 10 km')).toBeTruthy()
    expect(screen.getByLabelText(/^Zona 7 · \d+$/)).toBeTruthy()
    expect(screen.getByText('Por segurança, o mapa exibe apenas o bairro aproximado. O local exato é combinado após a reserva.')).toBeTruthy()
    expect(screen.getByRole('button', {name: 'Ver 13 resultados'})).toBeTruthy()
  })

  it('troca o raio e limpa', async ()=>{
    await render(<Mapa/>)
    await screen.findByText('13 anúncios no raio')
    await fireEvent.press(screen.getByRole('button', {name: 'Raio 5 km'}))
    expect(await screen.findByText('12 anúncios no raio')).toBeTruthy()
    expect(screen.getByText('Até 5 km')).toBeTruthy()
    await fireEvent.press(screen.getByRole('button', {name: 'Limpar filtro'}))
    expect(await screen.findByText('13 anúncios no raio')).toBeTruthy()
  })

  it('liga os pontos seguros e vai para os ecopontos', async ()=>{
    await render(<Mapa/>)
    await screen.findByText('13 anúncios no raio')
    await fireEvent(screen.getByLabelText('Mostrar pontos seguros e ecopontos'), 'valueChange', true)
    expect(await screen.findByLabelText('Ponto Seguro · Shopping Catuaí Maringá')).toBeTruthy()
    expect(screen.getByLabelText('Ecoponto Homologado · UniCesumar')).toBeTruthy()
    expect(screen.getByText('2 locais homologados para teste presencial')).toBeTruthy()
    await fireEvent.press(screen.getByRole('button', {name: 'Ver ecopontos'}))
    expect(mockPush).toHaveBeenCalledWith('/mapa/ecopontos')
  })

  it('mostra a lista de resultados e abre o anuncio', async ()=>{
    await render(<Mapa/>)
    await fireEvent.press(await screen.findByRole('button', {name: 'Ver 13 resultados'}))
    await fireEvent.press(await screen.findByRole('button', {name: /^Kit 16GB DDR4 3200/}))
    expect(mockPush).toHaveBeenCalledWith('/detalhes/v3')
  })

  it('offline mostra os anuncios salvos', async ()=>{
    const primeira = await render(<Mapa/>)
    await screen.findByText('13 anúncios no raio')
    await primeira.unmount()
    expect((await lerCache('ofertas|' + contextoCache(-23.42, -51.933, 10)))!.lista.length).toBe(13)
    const espiao = semRede()
    await render(<Mapa/>)
    expect(await screen.findByText(/^Mostrando dados salvos de/)).toBeTruthy()
    expect(screen.getByText('13 anúncios no raio')).toBeTruthy()
    espiao.mockRestore()
  })

  it('falha nos pontos seguros avisa em vez de mostrar 0 locais', async ()=>{
    const original = globalThis.fetch
    const espiao = jest.spyOn(globalThis, 'fetch').mockImplementation((async (url: any, op: any)=>{
      if(String(url).includes('/safe-points')) return new Response(JSON.stringify({title: 'Erro', detail: 'falhou', status: 400}), {status: 400})
      return original(url, op)
    }) as any)
    await render(<Mapa/>)
    await screen.findByText('13 anúncios no raio')
    await fireEvent(screen.getByLabelText('Mostrar pontos seguros e ecopontos'), 'valueChange', true)
    expect(await screen.findByText('Não deu para carregar os pontos seguros agora.')).toBeTruthy()
    expect(screen.queryByText('0 locais homologados para teste presencial')).toBeNull()
    espiao.mockRestore()
  })

  it('sem permissao mostra o centro de Maringa e aceita CEP ou cidade (STY020)', async ()=>{
    loc.requestForegroundPermissionsAsync.mockResolvedValueOnce({status: 'denied', granted: false})
    const espiao = jest.spyOn(globalThis, 'fetch')
    await render(<Mapa/>)
    expect(await screen.findByText('Sem localização. Usando o centro de Maringá até você digitar um lugar.')).toBeTruthy()
    expect(screen.getByText('Centro de Maringá – PR')).toBeTruthy()
    await waitFor(()=> expect(screen.getByText('13 anúncios no raio')).toBeTruthy())
    await fireEvent.changeText(screen.getByLabelText('CEP, cidade ou endereço'), 'Sarandi')
    await fireEvent.press(screen.getByRole('button', {name: 'Usar este lugar'}))
    expect(await screen.findByText('Sem GPS. Usando Sarandi.')).toBeTruthy()
    expect(screen.getAllByText('Sarandi').length).toBeGreaterThan(0)
    await waitFor(()=> expect(espiao.mock.calls.some((c: any)=> String(c[0]).includes('/offers/map?lat=-23.444&lng=-51.874'))).toBe(true))
    espiao.mockRestore()
  })

  it('lugar digitado vale para a sessao e o mapa abre direto nele', async ()=>{
    await procurarLugar('Sarandi')
    loc.requestForegroundPermissionsAsync.mockResolvedValueOnce({status: 'denied', granted: false})
    await render(<Mapa/>)
    expect(await screen.findByText('Sem GPS. Usando Sarandi.')).toBeTruthy()
    expect(screen.queryByText('Sem localização. Usando o centro de Maringá até você digitar um lugar.')).toBeNull()
  })
})

it('a busca tem o atalho para o mapa', async ()=>{
  await render(<Buscar/>)
  await fireEvent.press(screen.getByRole('button', {name: 'Ver no mapa'}))
  expect(mockPush).toHaveBeenCalledWith('/mapa')
})

it('a busca manda a posicao do GPS ja liberado sem pedir permissao', async ()=>{
  const espiao = jest.spyOn(globalThis, 'fetch')
  await render(<Buscar/>)
  await waitFor(()=> expect(loc.getCurrentPositionAsync).toHaveBeenCalled())
  await fireEvent.press(screen.getByRole('button', {name: 'Ver Processador'}))
  await waitFor(()=> expect(espiao.mock.calls.some((c: any)=> String(c[0]).includes('/offers/search') && String(c[0]).includes('&lat=-23.42&lng=-51.933'))).toBe(true))
  expect(loc.requestForegroundPermissionsAsync).not.toHaveBeenCalled()
  espiao.mockRestore()
})

it('sem GPS a busca aceita CEP ou cidade nos filtros (STY020)', async ()=>{
  loc.getForegroundPermissionsAsync.mockResolvedValueOnce({status: 'denied', granted: false})
  const espiao = jest.spyOn(globalThis, 'fetch')
  await render(<Buscar/>)
  await fireEvent.press(screen.getByRole('button', {name: 'Filtros'}))
  expect(await screen.findByText('centro de Maringá (sem GPS)')).toBeTruthy()
  await fireEvent.changeText(screen.getByLabelText('CEP, cidade ou endereço'), 'Maringá, PR')
  await fireEvent.press(screen.getByRole('button', {name: 'Usar este lugar'}))
  expect(await screen.findByText('Maringá, PR')).toBeTruthy()
  await fireEvent.press(screen.getByRole('button', {name: 'Aplicar filtros'}))
  await waitFor(()=> expect(espiao.mock.calls.some((c: any)=> String(c[0]).includes('/offers/search') && String(c[0]).includes('&lat=-23.425&lng=-51.939'))).toBe(true))
  espiao.mockRestore()
})

describe('cache do mapa', ()=>{
  it('resposta sem lista nao vai para o cache', async ()=>{
    const espiao = jest.spyOn(globalThis, 'fetch').mockImplementation((async ()=> new Response(JSON.stringify({data: {erro: true}}), {status: 200})) as any)
    const r = await buscarPontos('/ecopoints?lat=1&lng=1&radiusKm=10', 'ecopontos', 'x')
    expect(r.erro).toBeTruthy()
    expect(await lerCache('ecopontos|x')).toBeNull()
    espiao.mockRestore()
  })

  it('so grava o pedido mais recente', async ()=>{
    const respostas: any[] = []
    const espiao = jest.spyOn(globalThis, 'fetch').mockImplementation(((url: any)=> new Promise(ok => respostas.push({url: String(url), ok: ok}))) as any)
    const velho = buscarPontos('/ecopoints?v=1', 'ecopontos', 'velho')
    await waitFor(()=> expect(respostas.length).toBe(1))
    const novo = buscarPontos('/ecopoints?v=2', 'ecopontos', 'novo')
    await waitFor(()=> expect(respostas.length).toBe(2))
    respostas[1].ok(new Response(JSON.stringify({data: [{id: 'n1'}]}), {status: 200}))
    await novo
    respostas[0].ok(new Response(JSON.stringify({data: [{id: 'v1'}]}), {status: 200}))
    await velho
    expect(await lerCache('ecopontos|velho')).toBeNull()
    expect((await lerCache('ecopontos|novo'))!.lista).toEqual([{id: 'n1'}])
    espiao.mockRestore()
  })

  it('salvar de novo troca a lista inteira', async ()=>{
    await salvarCache('teste', [{id: 'a'}, {id: 'b'}])
    await salvarCache('teste', [{id: 'c'}])
    expect((await lerCache('teste'))!.lista).toEqual([{id: 'c'}])
  })

  it('tirarVencidos limpa o mapa_cache vencido', async ()=>{
    await salvarCache('teste', [{id: 'a'}])
    const db = await abrirBanco()
    await db.runAsync('UPDATE mapa_cache SET expira_em = ?', [Date.now() - 1000])
    await tirarVencidos()
    const linha: any = await db.getFirstAsync('SELECT COUNT(*) as total FROM mapa_cache')
    expect(linha.total).toBe(0)
  })

  it('link da rota confere a coordenada', ()=>{
    expect(linkRota({lat: -23.4, lng: -51.9})).toBe('https://www.google.com/maps/dir/?api=1&destination=-23.40000,-51.90000')
    expect(linkRota({lat: 'x', lng: -51.9})).toBeNull()
    expect(linkRota(null)).toBeNull()
  })
})

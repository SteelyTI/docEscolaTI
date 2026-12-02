import { render, screen, fireEvent, waitFor } from '@testing-library/react-native'
import { Linking } from 'react-native'
import * as Location from 'expo-location'
import * as Clipboard from 'expo-clipboard'
import Agendar from '../app/encontro/agendar/[id]'
import Encontro from '../app/encontro/[id]'
import Conversa from '../app/conversa/[id]'
import { resetarMock, respostaMock } from '../src/mock'
import { mudarHorarioEncontro, mudarStatusEncontro } from '../src/mockEncontro'
import { esquecerLugar } from '../src/mapa'
import { abrirBanco, buscar, listar, salvar, zerarBanco } from '../src/banco'
import { statusEncontro, arredondar, lerEncontro, salvarEncontro, enfileirarCheckIn, linkMaps, meuPapel, montarEncontro, acharConversa, juntarConversa, diasLivres, horariosDoDia, TOLERANCIA_MINUTOS, MARGEM_CACHE } from '../src/encontro'
import { enviarFila, baixarMudancas } from '../src/sincronizar'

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

jest.mock('../src/SessaoContext', ()=> ({
  useSessao: ()=> ({usuario: {id: 'u1', displayName: 'Usuário Teste'}}),
}))

const original = globalThis.fetch

beforeEach(async ()=>{
  resetarMock()
  esquecerLugar()
  jest.clearAllMocks()
  await zerarBanco()
})

afterEach(()=>{
  globalThis.fetch = original
})

function amanha(hora: number){
  const d = new Date()
  d.setDate(d.getDate() + 1)
  d.setHours(hora, 0, 0, 0)
  return d.toISOString()
}

async function pedir(caminho: string, metodo = 'GET', body: any = null, cabecalho: any = {}){
  const res = await respostaMock(caminho, metodo, body, cabecalho)
  return {status: res.status, dados: await res.json()}
}

async function criarEncontro(){
  const r = await pedir('/orders/o1/meetups', 'POST', {scheduledAt: amanha(18), safePointId: 'catuai-maringa'}, {'Idempotency-Key': 'chave-teste'})
  return r.dados
}

async function criarConfirmado(){
  const m = await criarEncontro()
  mudarStatusEncontro(m.id, 'CONFIRMADO')
  return {...m, status: 'CONFIRMADO'}
}

function semInternet(){
  globalThis.fetch = jest.fn(async ()=>{ throw new TypeError('Network request failed') }) as any
}

function chamadas(espiao: any, trecho: string){
  return espiao.mock.calls.filter((c: any)=> String(c[0]).includes(trecho))
}

describe('mock do encontro igual ao backend da EDTS-411', ()=>{
  it('lista os pontos seguros com id, nome e endereco', async ()=>{
    const r = await pedir('/safe-points')
    expect(r.status).toBe(200)
    expect(r.dados).toEqual({data: [
      {id: 'catuai-maringa', name: 'Ponto Seguro · Shopping Catuaí Maringá', address: 'Piso L2 · Bancada monitorada com tomada 110V/220V'},
      {id: 'ecoponto-unicesumar', name: 'Ecoponto Homologado · UniCesumar', address: 'Av. Guedner, 1610 · Bloco 7 · Vistoria técnica assistida'},
    ]})
  })

  it('cria o encontro PENDENTE com os campos do MeetupOut', async ()=>{
    const r = await pedir('/orders/o1/meetups', 'POST', {scheduledAt: amanha(10), safePointId: 'ecoponto-unicesumar', notes: 'Camiseta verde'})
    expect(r.status).toBe(201)
    expect(r.dados).toEqual(expect.objectContaining({orderId: 'o1', safePointId: 'ecoponto-unicesumar', placeName: 'Ecoponto Homologado · UniCesumar', placeAddress: 'Av. Guedner, 1610 · Bloco 7 · Vistoria técnica assistida', status: 'PENDENTE', notes: 'Camiseta verde'}))
    expect(new Date(r.dados.confirmBy).getTime()).toBeLessThanOrEqual(new Date(amanha(10)).getTime())
    const pedido = await pedir('/orders/o1')
    expect(pedido.dados.meetup.id).toBe(r.dados.id)
  })

  it('valida o corpo como o RequestModel do backend', async ()=>{
    expect((await pedir('/orders/o1/meetups', 'POST', {safePointId: 'catuai-maringa', startsAt: amanha(10)})).dados.code).toBe('VALIDATION_ERROR')
    expect((await pedir('/orders/o1/meetups', 'POST', {scheduledAt: amanha(10)})).dados.detail).toBe('Informe safePointId ou customPlace (um dos dois).')
    expect((await pedir('/orders/o1/meetups', 'POST', {scheduledAt: amanha(10), safePointId: 'catuai-maringa', customPlace: {name: 'Praça', address: 'Rua X, 10'}})).status).toBe(422)
    expect((await pedir('/orders/o1/meetups', 'POST', {scheduledAt: '2030-01-01T10:00:00', safePointId: 'catuai-maringa'})).status).toBe(422)
    const passado = await pedir('/orders/o1/meetups', 'POST', {scheduledAt: new Date(Date.now() - 3600000).toISOString(), safePointId: 'catuai-maringa'})
    expect(passado.dados).toEqual(expect.objectContaining({status: 422, code: 'VALIDATION_ERROR', detail: 'Escolha um horário no futuro.'}))
    expect((await pedir('/orders/o1/meetups', 'POST', {scheduledAt: amanha(10), safePointId: 'sp1'})).status).toBe(404)
    expect((await pedir('/orders/o9/meetups', 'POST', {scheduledAt: amanha(10), safePointId: 'catuai-maringa'})).status).toBe(404)
  })

  it('local fora dos pontos seguros exige aceitar o risco', async ()=>{
    const lugar = {name: 'Praça da Catedral', address: 'Av. Tiradentes, s/n'}
    const sem = await pedir('/orders/o1/meetups', 'POST', {scheduledAt: amanha(10), customPlace: lugar})
    expect(sem.status).toBe(422)
    expect(sem.dados.code).toBe('UNSAFE_PLACE_NOT_ACCEPTED')
    const com = await pedir('/orders/o1/meetups', 'POST', {scheduledAt: amanha(10), customPlace: lugar, acceptUnsafePlace: true})
    expect(com.status).toBe(201)
    expect(com.dados).toEqual(expect.objectContaining({safePointId: null, placeName: 'Praça da Catedral', placeAddress: 'Av. Tiradentes, s/n'}))
  })

  it('so o comprador pede e so um encontro ativo por pedido', async ()=>{
    expect((await pedir('/orders/o5/meetups', 'POST', {scheduledAt: amanha(10), safePointId: 'catuai-maringa'})).dados.code).toBe('FORBIDDEN')
    await criarEncontro()
    const outro = await pedir('/orders/o1/meetups', 'POST', {scheduledAt: amanha(10), safePointId: 'ecoponto-unicesumar'})
    expect(outro.status).toBe(409)
    expect(outro.dados.code).toBe('MEETUP_ALREADY_ACTIVE')
  })

  it('vendedor confirma, comprador nao confirma e confirmar duas vezes da 409', async ()=>{
    const ok = await pedir('/meetups/mt1/confirm', 'POST')
    expect(ok.status).toBe(200)
    expect(ok.dados.status).toBe('CONFIRMADO')
    expect((await pedir('/meetups/mt1/confirm', 'POST')).dados.code).toBe('CONFLICT')
    const m = await criarEncontro()
    expect((await pedir('/meetups/' + m.id + '/confirm', 'POST')).dados.code).toBe('FORBIDDEN')
    expect((await pedir('/meetups/zz/confirm', 'POST')).status).toBe(404)
  })

  it('cancela encontro ativo e recusa cancelar de novo', async ()=>{
    const m = await criarEncontro()
    const r = await pedir('/meetups/' + m.id + '/cancel', 'POST')
    expect(r.status).toBe(200)
    expect(r.dados.status).toBe('CANCELADO')
    expect((await pedir('/meetups/' + m.id + '/cancel', 'POST')).dados.code).toBe('CONFLICT')
    expect((await pedir('/orders/o1/meetups', 'POST', {scheduledAt: amanha(10), safePointId: 'catuai-maringa'})).status).toBe(201)
  })

  it('rota (so no mock) sai com polyline, tempo e distancia', async ()=>{
    const m = await criarEncontro()
    const r = await pedir('/meetups/' + m.id + '/route', 'POST', {originLat: -23.421, originLng: -51.933, mode: 'WALK'})
    expect(r.status).toBe(200)
    expect(r.dados.polyline.length).toBeGreaterThan(2)
    expect(r.dados.distanceMeters).toBeGreaterThan(0)
    expect(r.dados.durationSeconds).toBeGreaterThan(0)
    expect((await pedir('/meetups/' + m.id + '/route', 'POST', {originLat: -23.4, originLng: -51.9, mode: 'BIKE'})).status).toBe(422)
  })

  it('check-in (so no mock) exige encontro confirmado', async ()=>{
    const m = await criarEncontro()
    mudarHorarioEncontro(m.id, 20 * 60000)
    expect((await pedir('/meetups/' + m.id + '/check-in', 'POST', {}, {'Idempotency-Key': 'c1'})).dados.code).toBe('MEETUP_NOT_CONFIRMED')
    mudarStatusEncontro(m.id, 'CONFIRMADO')
    const r = await pedir('/meetups/' + m.id + '/check-in', 'POST', {}, {'Idempotency-Key': 'c2'})
    expect(r.dados.checkIns.buyer).toBeTruthy()
  })
})

describe('regras locais', ()=>{
  it('arredonda a origem em 3 casas', ()=>{
    expect(arredondar(-23.42051234)).toBe(-23.421)
    expect(arredondar(-51.93329)).toBe(-51.933)
  })

  it('calcula o status pela janela de tolerancia', ()=>{
    const agora = Date.now()
    const base = {status: 'CONFIRMADO', toleranceMinutes: TOLERANCIA_MINUTOS, checkIns: {}}
    expect(statusEncontro({...base, scheduledAt: new Date(agora + 3 * 3600000).toISOString()}, agora).chave).toBe('CONFIRMADO')
    expect(statusEncontro({...base, scheduledAt: new Date(agora + 30 * 60000).toISOString()}, agora).chave).toBe('EM_ANDAMENTO')
    expect(statusEncontro({...base, scheduledAt: new Date(agora - 30 * 60000).toISOString()}, agora).podeChegar).toBe(true)
    expect(statusEncontro({...base, scheduledAt: new Date(agora - 2 * 3600000).toISOString()}, agora).chave).toBe('NAO_COMPARECEU')
    expect(statusEncontro({...base, status: 'CANCELADO', scheduledAt: new Date(agora).toISOString()}, agora).chave).toBe('CANCELADO')
    const pendente = {status: 'PENDENTE', scheduledAt: new Date(agora + 3 * 3600000).toISOString(), confirmBy: new Date(agora + 3600000).toISOString()}
    expect(statusEncontro(pendente, agora)).toEqual(expect.objectContaining({chave: 'PENDENTE', ativo: true, confirmado: false, podeChegar: false}))
    expect(statusEncontro({...pendente, scheduledAt: new Date(agora + 30 * 60000).toISOString()}, agora).chave).toBe('PENDENTE')
    expect(statusEncontro({...pendente, confirmBy: new Date(agora - 1000).toISOString()}, agora)).toEqual(expect.objectContaining({chave: 'EXPIRADO', ativo: false}))
  })

  it('cache do encontro vale ate o horario mais a tolerancia e uma margem', async ()=>{
    const m = await criarEncontro()
    await salvarEncontro(m)
    const linha: any = await buscar('appointments', m.id)
    expect(linha.expira_em).toBe(new Date(m.scheduledAt).getTime() + TOLERANCIA_MINUTOS * 60000 + MARGEM_CACHE)
  })

  it('encontro vencido no cache volta nulo e sai do banco', async ()=>{
    const m = await criarEncontro()
    await salvarEncontro({...m, scheduledAt: new Date(Date.now() - 3 * 3600000).toISOString()})
    expect(await lerEncontro(m.id)).toBeNull()
    expect(await buscar('appointments', m.id)).toBeNull()
  })

  it('pull do servidor nao apaga os dados locais do encontro e da rota', async ()=>{
    const m = await criarEncontro()
    await salvarEncontro(m)
    await salvar('routes', {id: m.id, appointment_id: m.id, polyline: '[]', modo: 'WALK', origem: '{"gps":true}', salvo_em: 123, expira_em: Date.now() + 3600000})
    const real = globalThis.fetch
    globalThis.fetch = jest.fn(async (url: any, op: any)=>{
      if(String(url).includes('/sync/pull')) return new Response(JSON.stringify({changes: {appointments: {updated: [{id: m.id, status: 'CONCLUIDO'}]}, routes: {updated: [{id: m.id, distancia_metros: 900}]}}, timestamp: 5}), {status: 200})
      return real(url, op)
    }) as any
    await baixarMudancas()
    const encontro: any = await buscar('appointments', m.id)
    expect(encontro.status).toBe('CONCLUIDO')
    expect(JSON.parse(encontro.dados).id).toBe(m.id)
    expect(encontro.salvo_em).toBeTruthy()
    const rota: any = await buscar('routes', m.id)
    expect(rota.distancia_metros).toBe(900)
    expect(rota.modo).toBe('WALK')
    expect(rota.origem).toBe('{"gps":true}')
    expect(rota.salvo_em).toBe(123)
  })

  it('check-in na fila guarda a primeira chave', async ()=>{
    expect(await enfileirarCheckIn('mt1', 'chave-a')).toBe('chave-a')
    expect(await enfileirarCheckIn('mt1', 'chave-b')).toBe('chave-a')
    const fila: any[] = await listar('pending_mutations')
    expect(fila.length).toBe(1)
    expect(fila[0].idempotency_key).toBe('chave-a')
  })

  it('monta o encontro com o pedido do backend e acha o papel pelo usuario', ()=>{
    const m = {id: 'mt9', orderId: 'o9', safePointId: null, placeName: 'Praça', placeAddress: 'Rua X, 10', scheduledAt: amanha(10), status: 'PENDENTE', confirmBy: amanha(9), notes: null}
    const pedido = {id: 'o9', number: 'STY-1', buyerId: 'c1', sellerId: 'u1'}
    expect(meuPapel(pedido, {id: 'u1'})).toBe('SELLER')
    expect(meuPapel(pedido, {id: 'c1'})).toBe('BUYER')
    expect(montarEncontro(m, pedido, {id: 'u1'})).toEqual(expect.objectContaining({orderCode: 'STY-1', role: 'SELLER', chatId: null, buyerId: 'c1'}))
  })

  it('acha a conversa do pedido pelo anuncio e pelo comprador', ()=>{
    const lista = [
      {id: 't2', offer: {id: 'a1'}, buyerId: 'c1', other: {id: 'c1', displayName: 'Marina C.'}},
      {id: 't3', offer: {id: 'a1'}, buyerId: 'c2', other: {id: 'c2', displayName: 'Pedro A.'}},
    ]
    const e = {offerId: 'a1', buyerId: 'c2', counterpartName: '', chatId: null}
    expect(acharConversa(lista, e).id).toBe('t3')
    expect(juntarConversa(e, acharConversa(lista, e))).toEqual(expect.objectContaining({counterpartName: 'Pedro A.', chatId: 't3'}))
    expect(juntarConversa(e, null)).toBe(e)
    expect(juntarConversa(e, {id: 't9'}).counterpartName).toBe('')
    expect(acharConversa(lista, {offerId: 'v1'})).toBeNull()
  })

  it('papel sai do buyerId e do sellerId, nao de um role que venha no pedido', ()=>{
    const pedido: any = {id: 'o9', number: 'STY-2', buyerId: 'u1', sellerId: 's1', role: 'SELLER'}
    expect(meuPapel(pedido, {id: 'u1'})).toBe('BUYER')
    expect(meuPapel(pedido, {id: 's1'})).toBe('SELLER')
    expect(meuPapel(pedido, null)).toBeNull()
    expect(meuPapel(pedido, {id: 'x9'})).toBeNull()
  })

  it('horarios saem do app em dias seguintes sem domingo', ()=>{
    const dias = diasLivres(new Date(2026, 11, 5, 12))
    expect(dias).toEqual(['2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10'])
    const lista = horariosDoDia('2026-12-07', new Date(2026, 11, 7, 12).getTime())
    expect(lista.map(h => h.label)).toEqual(['10:00 – 11:00', '14:00 – 15:00', '18:00 – 19:00'])
    expect(lista.map(h => h.available)).toEqual([false, true, true])
    expect(lista[1].scheduledAt).toBe(new Date(2026, 11, 7, 14).toISOString())
  })

  it('link do Maps confere a coordenada', ()=>{
    expect(linkMaps(-23.4, -51.9)).toBe('https://maps.apple.com/?daddr=-23.40000,-51.90000')
    expect(linkMaps(null, -51.9)).toBeNull()
    expect(linkMaps('abc', -51.9)).toBeNull()
  })

  it('banco ganhou a versao 3 com as colunas novas', async ()=>{
    const db = await abrirBanco()
    const versao: any = await db.getFirstAsync('PRAGMA user_version')
    expect(versao.user_version).toBe(3)
    const colunas: any[] = await db.getAllAsync('PRAGMA table_info(appointments)')
    expect(colunas.map(c => c.name)).toEqual(expect.arrayContaining(['dados', 'salvo_em']))
    const rota: any[] = await db.getAllAsync('PRAGMA table_info(routes)')
    expect(rota.map(c => c.name)).toEqual(expect.arrayContaining(['modo', 'origem', 'salvo_em']))
  })
})

describe('tela 025 agendar', ()=>{
  it('carrega pedido e pontos seguros e solicita o encontro com scheduledAt', async ()=>{
    mockParams = {id: 'o1'}
    const espiao = jest.spyOn(globalThis, 'fetch')
    const tela = await render(<Agendar/>)
    expect(await screen.findByText(/#STY-4829/)).toBeTruthy()
    expect(screen.getByRole('radio', {name: /Shopping Catuaí Maringá/})).toBeTruthy()
    expect(screen.getByText(/tolerância de 60 min/)).toBeTruthy()
    expect(screen.getByRole('button', {name: 'Solicitar encontro'})).toBeDisabled()
    await fireEvent.press(screen.getByRole('radio', {name: /UniCesumar/}))
    await fireEvent.press(screen.getByRole('radio', {name: 'Horário 18:00 – 19:00'}))
    await fireEvent.press(screen.getByRole('button', {name: 'Solicitar encontro'}))
    await waitFor(()=> expect(mockReplace).toHaveBeenCalled())
    expect(mockReplace.mock.calls[0][0]).toMatch(/^\/encontro\/mt\d+\?pedido=o1$/)
    const post: any = espiao.mock.calls.find((c: any)=> c[1] && c[1].method == 'POST')
    expect(String(post[0])).toMatch(/\/orders\/o1\/meetups$/)
    expect(post[1].headers['Idempotency-Key']).toBeTruthy()
    const corpo = JSON.parse(post[1].body)
    expect(Object.keys(corpo).sort()).toEqual(['safePointId', 'scheduledAt'])
    expect(corpo.safePointId).toBe('ecoponto-unicesumar')
    expect(new Date(corpo.scheduledAt).getHours()).toBe(18)
    expect(chamadas(espiao, '/safe-points').length).toBe(1)
    const salvo: any[] = await listar('appointments')
    expect(salvo.length).toBe(1)
    expect(salvo[0].order_id).toBe('o1')
    expect(salvo[0].status).toBe('PENDENTE')
    expect(salvo[0].meeting_point_id).toBe('ecoponto-unicesumar')
    espiao.mockRestore()
    await tela.unmount()
  })

  it('outro local manda customPlace e so libera depois de aceitar o risco', async ()=>{
    mockParams = {id: 'o1'}
    const espiao = jest.spyOn(globalThis, 'fetch')
    const tela = await render(<Agendar/>)
    await fireEvent.press(await screen.findByRole('radio', {name: /^Outro local/}))
    await fireEvent.changeText(screen.getByLabelText('Nome do local'), 'Praça da Catedral')
    await fireEvent.changeText(screen.getByLabelText('Endereço do local'), 'Av. Tiradentes, s/n')
    await fireEvent.press(screen.getByRole('radio', {name: 'Horário 14:00 – 15:00'}))
    expect(screen.getByRole('button', {name: 'Solicitar encontro'})).toBeDisabled()
    await fireEvent(screen.getByLabelText('Aceito o risco do local fora dos pontos seguros'), 'valueChange', true)
    await fireEvent.changeText(screen.getByLabelText('Observação para o vendedor'), 'Chego de camiseta verde')
    await fireEvent.press(screen.getByRole('button', {name: 'Solicitar encontro'}))
    await waitFor(()=> expect(mockReplace).toHaveBeenCalled())
    const post: any = espiao.mock.calls.find((c: any)=> c[1] && c[1].method == 'POST')
    const corpo = JSON.parse(post[1].body)
    expect(corpo).toEqual({scheduledAt: expect.any(String), customPlace: {name: 'Praça da Catedral', address: 'Av. Tiradentes, s/n'}, acceptUnsafePlace: true, notes: 'Chego de camiseta verde'})
    espiao.mockRestore()
    await tela.unmount()
  })

  it('troca o dia e limpa o horario', async ()=>{
    mockParams = {id: 'o1'}
    const tela = await render(<Agendar/>)
    await fireEvent.press(await screen.findByRole('radio', {name: 'Horário 18:00 – 19:00'}))
    const dias = screen.getAllByRole('tab')
    expect(dias.length).toBe(4)
    await fireEvent.press(dias[2])
    expect(screen.getAllByRole('tab')[2].props.accessibilityState.selected).toBe(true)
    expect(screen.getByRole('radio', {name: 'Horário 18:00 – 19:00'}).props.accessibilityState.checked).toBe(false)
    await tela.unmount()
  })

  it('pedido que ja tem encontro avisa e leva ao encontro', async ()=>{
    const m = await criarEncontro()
    mockParams = {id: 'o1'}
    const tela = await render(<Agendar/>)
    expect(await screen.findByText('Esse pedido já tem um encontro marcado. Cancele o atual antes de marcar outro.')).toBeTruthy()
    expect(screen.getByRole('button', {name: 'Solicitar encontro'})).toBeDisabled()
    await fireEvent.press(screen.getByRole('button', {name: 'Ver encontro'}))
    expect(mockPush).toHaveBeenCalledWith('/encontro/' + m.id + '?pedido=o1')
    await tela.unmount()
  })

  it('409 MEETUP_ALREADY_ACTIVE na hora de enviar busca o encontro do pedido', async ()=>{
    mockParams = {id: 'o1'}
    const tela = await render(<Agendar/>)
    await fireEvent.press(await screen.findByRole('radio', {name: 'Horário 10:00 – 11:00'}))
    const m = await criarEncontro()
    await fireEvent.press(screen.getByRole('button', {name: 'Solicitar encontro'}))
    await waitFor(()=> expect(screen.getAllByText('Esse pedido já tem um encontro marcado. Cancele o atual antes de marcar outro.').length).toBeGreaterThan(0))
    await fireEvent.press(await screen.findByRole('button', {name: 'Ver encontro'}))
    expect(mockPush).toHaveBeenCalledWith('/encontro/' + m.id + '?pedido=o1')
    expect(mockReplace).not.toHaveBeenCalled()
    await tela.unmount()
  })

  it('sem internet reenvia com a mesma Idempotency-Key', async ()=>{
    mockParams = {id: 'o1'}
    const real = globalThis.fetch
    const chaves: string[] = []
    let falhar = true
    globalThis.fetch = jest.fn(async (url: any, opcoes: any = {})=>{
      if(opcoes.method == 'POST' && String(url).includes('/meetups')){
        chaves.push(opcoes.headers['Idempotency-Key'])
        if(falhar){
          falhar = false
          throw new TypeError('Network request failed')
        }
      }
      return real(url, opcoes)
    }) as any
    const tela = await render(<Agendar/>)
    await fireEvent.press(await screen.findByRole('radio', {name: 'Horário 18:00 – 19:00'}))
    await fireEvent.press(screen.getByRole('button', {name: 'Solicitar encontro'}))
    expect(await screen.findByText('Sem conexão. Toque de novo para tentar.')).toBeTruthy()
    await fireEvent.press(screen.getByRole('button', {name: 'Solicitar encontro'}))
    await waitFor(()=> expect(mockReplace).toHaveBeenCalled())
    expect(chaves.length).toBe(2)
    expect(chaves[0]).toBe(chaves[1])
    await tela.unmount()
  })

  it('erro 5xx reenvia com a mesma Idempotency-Key', async ()=>{
    mockParams = {id: 'o1'}
    const real = globalThis.fetch
    const chaves: string[] = []
    let falhar = true
    globalThis.fetch = jest.fn(async (url: any, opcoes: any = {})=>{
      if(opcoes.method == 'POST' && String(url).includes('/meetups')){
        chaves.push(opcoes.headers['Idempotency-Key'])
        if(falhar){
          falhar = false
          return new Response(JSON.stringify({detail: 'Instabilidade, tente de novo.'}), {status: 503})
        }
      }
      return real(url, opcoes)
    }) as any
    const tela = await render(<Agendar/>)
    await fireEvent.press(await screen.findByRole('radio', {name: 'Horário 18:00 – 19:00'}))
    await fireEvent.press(screen.getByRole('button', {name: 'Solicitar encontro'}))
    expect(await screen.findByText('Instabilidade, tente de novo.')).toBeTruthy()
    await fireEvent.press(screen.getByRole('button', {name: 'Solicitar encontro'}))
    await waitFor(()=> expect(mockReplace).toHaveBeenCalled())
    expect(chaves.length).toBe(2)
    expect(chaves[0]).toBe(chaves[1])
    await tela.unmount()
  })

  it('id invalido nao chama a api', async ()=>{
    mockParams = {id: ['../users']}
    const espiao = jest.spyOn(globalThis, 'fetch')
    const tela = await render(<Agendar/>)
    expect(await screen.findByText('Pedido não encontrado')).toBeTruthy()
    expect(espiao).not.toHaveBeenCalled()
    espiao.mockRestore()
    await tela.unmount()
  })

  it('erro ao carregar mostra tentar de novo', async ()=>{
    mockParams = {id: 'o9'}
    const tela = await render(<Agendar/>)
    expect(await screen.findByRole('button', {name: 'Tentar de novo'})).toBeTruthy()
    await tela.unmount()
  })
})

describe('botao na conversa', ()=>{
  it('conversa com proposta aceita mostra Agendar encontro', async ()=>{
    mockParams = {id: 't1'}
    const tela = await render(<Conversa/>)
    await fireEvent.press(await screen.findByRole('button', {name: 'Agendar encontro'}, {timeout: 4000}))
    expect(mockPush).toHaveBeenCalledWith('/encontro/agendar/o1')
    await tela.unmount()
  })

  it('aceitar a proposta busca o pedido de novo', async ()=>{
    mockParams = {id: 't2'}
    const espiao = jest.spyOn(globalThis, 'fetch')
    const tela = await render(<Conversa/>)
    await fireEvent.press(await screen.findByRole('button', {name: 'Aceitar proposta'}, {timeout: 4000}))
    expect(await screen.findByText('Aceita', {}, {timeout: 4000})).toBeTruthy()
    await waitFor(()=> expect(espiao.mock.calls.filter((c: any)=> String(c[0]).includes('/orders?limit=100&role=VENDEDOR')).length).toBe(2))
    espiao.mockRestore()
    await tela.unmount()
  })

  it('conversa sem proposta aceita nao mostra o botao', async ()=>{
    mockParams = {id: 't3'}
    const tela = await render(<Conversa/>)
    await screen.findByText('Proposta recebida', {}, {timeout: 4000})
    expect(screen.queryByRole('button', {name: 'Agendar encontro'})).toBeNull()
    await tela.unmount()
  })
})

describe('tela 027 acompanhar encontro', ()=>{
  it('comprador ve o encontro pendente esperando o vendedor', async ()=>{
    const m = await criarEncontro()
    mockParams = {id: m.id, pedido: 'o1'}
    const espiao = jest.spyOn(globalThis, 'fetch')
    const tela = await render(<Encontro/>)
    expect(await screen.findByText(/^Aguardando Lucas M\. confirmar até/)).toBeTruthy()
    expect(screen.getByText('Aguardando vendedor')).toBeTruthy()
    expect(screen.queryByRole('button', {name: 'Confirmar encontro'})).toBeNull()
    expect(screen.queryByRole('button', {name: 'Cheguei'})).toBeNull()
    expect(chamadas(espiao, '/meetups/' + m.id + '?').length + espiao.mock.calls.filter((c: any)=> String(c[0]).endsWith('/meetups/' + m.id)).length).toBe(0)
    expect(chamadas(espiao, '/orders/o1').length).toBeGreaterThan(0)
    expect(await screen.findByTestId('rota', {}, {timeout: 4000})).toBeTruthy()
    espiao.mockRestore()
    await tela.unmount()
  })

  it('vendedor confirma o encontro pendente', async ()=>{
    mockParams = {id: 'mt1', pedido: 'o5'}
    const espiao = jest.spyOn(globalThis, 'fetch')
    const tela = await render(<Encontro/>)
    expect(await screen.findByText('Marina C. pediu este encontro')).toBeTruthy()
    expect(screen.getByRole('button', {name: 'Recusar encontro'})).toBeTruthy()
    await fireEvent.press(screen.getByRole('button', {name: 'Confirmar encontro'}))
    expect(await screen.findByText('Encontro confirmado. Avisamos o comprador.')).toBeTruthy()
    expect(screen.getByText('Confirmado')).toBeTruthy()
    expect(screen.getByText('Vendedor confirmou')).toBeTruthy()
    const post: any = espiao.mock.calls.find((c: any)=> String(c[0]).endsWith('/meetups/mt1/confirm'))
    expect(post[1].method).toBe('POST')
    expect(screen.getByRole('button', {name: 'Cheguei'})).toBeDisabled()
    espiao.mockRestore()
    await tela.unmount()
  })

  it('vendedor recusa o encontro pendente', async ()=>{
    mockParams = {id: 'mt1', pedido: 'o5'}
    const tela = await render(<Encontro/>)
    await fireEvent.press(await screen.findByRole('button', {name: 'Recusar encontro'}))
    await fireEvent.press(screen.getByRole('button', {name: 'Confirmar cancelamento'}))
    expect(await screen.findByText('Encontro cancelado')).toBeTruthy()
    expect(screen.queryByRole('button', {name: 'Reagendar'})).toBeNull()
    await tela.unmount()
  })

  it('sem GET /meetups/{id} acha o encontro nos pedidos do vendedor e do comprador', async ()=>{
    const espiao = jest.spyOn(globalThis, 'fetch').mockImplementation(async (url: any, opcoes: any)=>{
      if(/\/meetups\/mt\w+$/.test(String(url))) return new Response(JSON.stringify({detail: 'Not Found'}), {status: 404, headers: {'Content-Type': 'application/json'}})
      return original(url, opcoes)
    })
    mockParams = {id: 'mt1'}
    const tela = await render(<Encontro/>)
    expect(await screen.findByText('Marina C. pediu este encontro')).toBeTruthy()
    expect(chamadas(espiao, '/orders?role=VENDEDOR&status=AWAITING_MEETUP&limit=100').length).toBe(1)
    expect(chamadas(espiao, '/orders?role=COMPRADOR').length).toBe(0)
    await tela.unmount()

    mockParams = {id: 'mt77'}
    const outra = await render(<Encontro/>)
    expect(await screen.findByText('Encontro não encontrado.')).toBeTruthy()
    expect(chamadas(espiao, '/orders?role=COMPRADOR&status=AWAITING_MEETUP&limit=100').length).toBe(1)
    espiao.mockRestore()
    await outra.unmount()
  })

  it('cancelar de novo com 409 confere o pedido e trata como cancelado', async ()=>{
    const espiao = jest.spyOn(globalThis, 'fetch').mockImplementation(async (url: any, opcoes: any)=>{
      const res = await original(url, opcoes)
      if(!String(url).endsWith('/meetups/mt1/cancel')) return res
      return new Response(JSON.stringify({detail: 'O agendamento está cancelado.', code: 'CONFLICT'}), {status: 409, headers: {'Content-Type': 'application/json'}})
    })
    mockParams = {id: 'mt1', pedido: 'o5'}
    const tela = await render(<Encontro/>)
    await fireEvent.press(await screen.findByRole('button', {name: 'Recusar encontro'}))
    await fireEvent.press(screen.getByRole('button', {name: 'Confirmar cancelamento'}))
    expect(await screen.findByText('Encontro cancelado')).toBeTruthy()
    expect(screen.queryByText('O agendamento está cancelado.')).toBeNull()
    expect(chamadas(espiao, '/orders/o5').length).toBeGreaterThan(1)
    espiao.mockRestore()
    await tela.unmount()
  })

  it('409 no cancelamento com o encontro ainda ativo mostra o aviso', async ()=>{
    const espiao = jest.spyOn(globalThis, 'fetch').mockImplementation(async (url: any, opcoes: any)=>{
      if(String(url).endsWith('/meetups/mt1/cancel')) return new Response(JSON.stringify({detail: 'A janela do encontro começou.', code: 'CONFLICT'}), {status: 409, headers: {'Content-Type': 'application/json'}})
      return original(url, opcoes)
    })
    mockParams = {id: 'mt1', pedido: 'o5'}
    const tela = await render(<Encontro/>)
    await fireEvent.press(await screen.findByRole('button', {name: 'Recusar encontro'}))
    await fireEvent.press(screen.getByRole('button', {name: 'Confirmar cancelamento'}))
    expect(await screen.findByText('A janela do encontro começou.')).toBeTruthy()
    expect(screen.queryByText('Encontro cancelado')).toBeNull()
    espiao.mockRestore()
    await tela.unmount()
  })

  it('sem a conversa o comprador abre o chat pelo anuncio e o vendedor nao ve o botao', async ()=>{
    const m = await criarEncontro()
    const espiao = jest.spyOn(globalThis, 'fetch').mockImplementation(async (url: any, opcoes: any)=>{
      if(String(url).includes('/chats')) return new Response(JSON.stringify({detail: 'erro'}), {status: 500, headers: {'Content-Type': 'application/json'}})
      return original(url, opcoes)
    })
    mockParams = {id: m.id, pedido: 'o1'}
    const tela = await render(<Encontro/>)
    await fireEvent.press(await screen.findByRole('button', {name: 'Abrir chat'}))
    expect(mockPush).toHaveBeenCalledWith('/conversa/nova?anuncio=v1')
    await tela.unmount()

    mockParams = {id: 'mt1', pedido: 'o5'}
    const outra = await render(<Encontro/>)
    await screen.findByText('O comprador pediu este encontro')
    expect(screen.queryByRole('button', {name: 'Abrir chat'})).toBeNull()
    await outra.unmount()
    espiao.mockRestore()
  })

  it('nome e chat da outra pessoa vem da conversa do pedido', async ()=>{
    mockParams = {id: 'mt1', pedido: 'o5'}
    const tela = await render(<Encontro/>)
    expect(await screen.findByText('Marina C. pediu este encontro')).toBeTruthy()
    await fireEvent.press(screen.getByRole('button', {name: 'Abrir chat'}))
    expect(mockPush).toHaveBeenCalledWith('/conversa/t2')
    await tela.unmount()
  })

  it('pedido sem esse encontro mostra erro', async ()=>{
    mockParams = {id: 'mt99', pedido: 'o1'}
    const tela = await render(<Encontro/>)
    expect(await screen.findByText('Encontro não encontrado.')).toBeTruthy()
    await tela.unmount()
  })

  it('desenha a rota a partir do GPS com origem arredondada', async ()=>{
    const m = await criarConfirmado()
    mockParams = {id: m.id}
    const espiao = jest.spyOn(globalThis, 'fetch')
    const tela = await render(<Encontro/>)
    expect(await screen.findByTestId('rota', {}, {timeout: 4000})).toBeTruthy()
    expect(screen.getByText('Sua localização')).toBeTruthy()
    expect(screen.getAllByText('Shopping Catuaí Maringá').length).toBeGreaterThan(0)
    expect(screen.getByText(/min ·/)).toBeTruthy()
    expect(screen.getByText(/PEDIDO #STY-4829/)).toBeTruthy()
    expect(Location.requestForegroundPermissionsAsync).toHaveBeenCalled()
    expect(screen.queryByLabelText('CEP, cidade ou endereço')).toBeNull()
    const chamada: any = espiao.mock.calls.find((c: any)=> String(c[0]).endsWith('/route'))
    const corpo = JSON.parse(chamada[1].body)
    expect(corpo.mode).toBe('DRIVE')
    expect(String(corpo.originLat).split('.')[1].length).toBeLessThanOrEqual(3)
    expect(String(corpo.originLng).split('.')[1].length).toBeLessThanOrEqual(3)
    const rota: any = await buscar('routes', m.id)
    expect(JSON.parse(rota.polyline).length).toBeGreaterThan(2)
    espiao.mockRestore()
    await tela.unmount()
  })

  it('GPS com erro avisa o motivo certo', async ()=>{
    (Location.getCurrentPositionAsync as jest.Mock).mockRejectedValueOnce(new Error('gps'))
    const m = await criarConfirmado()
    mockParams = {id: m.id}
    const tela = await render(<Encontro/>)
    expect(await screen.findByText('Não deu para pegar sua localização. Digite seu CEP, cidade ou endereço; até lá a rota sai do centro de Maringá.')).toBeTruthy()
    expect(await screen.findByTestId('rota', {}, {timeout: 4000})).toBeTruthy()
    expect(screen.getByLabelText('CEP, cidade ou endereço')).toBeTruthy()
    await tela.unmount()
  })

  it('sem permissao calcula do centro e troca pelo lugar digitado (STY029)', async ()=>{
    (Location.requestForegroundPermissionsAsync as jest.Mock).mockResolvedValueOnce({status: 'denied', granted: false})
    const m = await criarConfirmado()
    mockParams = {id: m.id}
    const espiao = jest.spyOn(globalThis, 'fetch')
    const tela = await render(<Encontro/>)
    expect(await screen.findByText('Sem permissão de localização. Digite seu CEP, cidade ou endereço; até lá a rota sai do centro de Maringá.')).toBeTruthy()
    expect(await screen.findByTestId('rota', {}, {timeout: 4000})).toBeTruthy()
    expect(screen.getByText('Centro de Maringá')).toBeTruthy()
    expect(Location.getCurrentPositionAsync).not.toHaveBeenCalled()
    await fireEvent.changeText(screen.getByLabelText('CEP, cidade ou endereço'), 'Sarandi')
    await fireEvent.press(screen.getByRole('button', {name: 'Usar este lugar'}))
    expect(await screen.findByText('Sem GPS. A rota sai de Sarandi, o lugar que você digitou.')).toBeTruthy()
    expect(Location.geocodeAsync).toHaveBeenCalledWith('Sarandi')
    await waitFor(()=> expect(chamadas(espiao, '/route').length).toBe(2))
    const corpo = JSON.parse(chamadas(espiao, '/route')[1][1].body)
    expect(corpo.originLat).toBe(-23.444)
    expect(corpo.originLng).toBe(-51.874)
    espiao.mockRestore()
    await tela.unmount()
  })

  it('lugar nao encontrado avisa e mantem o centro', async ()=>{
    (Location.requestForegroundPermissionsAsync as jest.Mock).mockResolvedValueOnce({status: 'denied', granted: false})
    const m = await criarConfirmado()
    mockParams = {id: m.id}
    const tela = await render(<Encontro/>)
    await screen.findByTestId('rota', {}, {timeout: 4000})
    await fireEvent.changeText(screen.getByLabelText('CEP, cidade ou endereço'), 'Lugar que nao existe')
    await fireEvent.press(screen.getByRole('button', {name: 'Usar este lugar'}))
    expect(await screen.findByText('Não achamos esse lugar. Confira o CEP ou o nome da cidade.')).toBeTruthy()
    expect(screen.getByText('Centro de Maringá')).toBeTruthy()
    await tela.unmount()
  })

  it('rota salva do centro avisa quando abre sem internet', async ()=>{
    (Location.requestForegroundPermissionsAsync as jest.Mock).mockResolvedValueOnce({status: 'denied', granted: false})
    const m = await criarConfirmado()
    mockParams = {id: m.id}
    const primeira = await render(<Encontro/>)
    await screen.findByTestId('rota', {}, {timeout: 4000})
    await primeira.unmount()
    semInternet()
    const tela = await render(<Encontro/>)
    expect(await screen.findByText('A rota salva sai do centro de Maringá, não da sua localização.')).toBeTruthy()
    expect(screen.queryByLabelText('CEP, cidade ou endereço')).toBeNull()
    await tela.unmount()
  })

  it('erro na rota nao troca o modo e deixa calcular de novo', async ()=>{
    const m = await criarConfirmado()
    mockParams = {id: m.id}
    const real = globalThis.fetch
    let falhar = true
    globalThis.fetch = jest.fn(async (url: any, op: any)=>{
      if(String(url).endsWith('/route') && falhar) return new Response(JSON.stringify({detail: 'Serviço de rotas fora do ar.'}), {status: 503})
      return real(url, op)
    }) as any
    const tela = await render(<Encontro/>)
    expect(await screen.findByText('Serviço de rotas fora do ar.')).toBeTruthy()
    expect(screen.getByText('Rota indisponível')).toBeTruthy()
    await fireEvent.press(screen.getByRole('radio', {name: 'A pé'}))
    await waitFor(()=> expect((globalThis.fetch as jest.Mock).mock.calls.filter((c: any)=> String(c[0]).endsWith('/route')).length).toBe(2))
    await screen.findByText('Serviço de rotas fora do ar.')
    expect(screen.getByRole('radio', {name: 'Carro'}).props.accessibilityState.checked).toBe(true)
    expect(screen.getByRole('radio', {name: 'A pé'}).props.accessibilityState.checked).toBe(false)
    falhar = false
    await fireEvent.press(screen.getByRole('button', {name: 'Calcular a rota de novo'}))
    expect(await screen.findByTestId('rota', {}, {timeout: 4000})).toBeTruthy()
    expect(screen.queryByText('Serviço de rotas fora do ar.')).toBeNull()
    await tela.unmount()
  })

  it('abre online com check-in na fila e manda com a mesma chave', async ()=>{
    const m = await criarConfirmado()
    mudarHorarioEncontro(m.id, 20 * 60000)
    await enfileirarCheckIn(m.id, 'chave-da-fila')
    mockParams = {id: m.id}
    const espiao = jest.spyOn(globalThis, 'fetch')
    const tela = await render(<Encontro/>)
    expect(await screen.findByText('Você chegou ao ponto', {}, {timeout: 4000})).toBeTruthy()
    const chamada: any = espiao.mock.calls.find((c: any)=> String(c[0]).endsWith('/check-in'))
    expect(chamada[1].headers['Idempotency-Key']).toBe('chave-da-fila')
    expect((await listar('pending_mutations')).length).toBe(0)
    espiao.mockRestore()
    await tela.unmount()
  })

  it('troca o modo de transporte e recalcula', async ()=>{
    const m = await criarConfirmado()
    mockParams = {id: m.id}
    const espiao = jest.spyOn(globalThis, 'fetch')
    const tela = await render(<Encontro/>)
    await screen.findByTestId('rota', {}, {timeout: 4000})
    await fireEvent.press(screen.getByRole('radio', {name: 'A pé'}))
    await waitFor(()=>{
      const corpos = espiao.mock.calls.filter((c: any)=> String(c[0]).endsWith('/route')).map((c: any)=> JSON.parse(c[1].body).mode)
      expect(corpos).toContain('WALK')
    })
    espiao.mockRestore()
    await tela.unmount()
  })

  it('abre no Maps e copia o endereco', async ()=>{
    const abrir = jest.spyOn(Linking, 'openURL').mockImplementation(async ()=>{})
    const m = await criarConfirmado()
    mockParams = {id: m.id}
    const tela = await render(<Encontro/>)
    await screen.findByTestId('rota', {}, {timeout: 4000})
    await fireEvent.press(screen.getByRole('button', {name: 'Abrir no Maps'}))
    expect(abrir.mock.calls[0][0]).toMatch(/-23\.42680,-51\.96060/)
    await fireEvent.press(screen.getByRole('button', {name: 'Copiar endereço'}))
    expect(Clipboard.setStringAsync).toHaveBeenCalledWith(m.placeAddress)
    expect(await screen.findByText('Endereço copiado')).toBeTruthy()
    abrir.mockRestore()
    await tela.unmount()
  })

  it('sem internet abre do cache com a rota salva', async ()=>{
    const m = await criarConfirmado()
    mockParams = {id: m.id}
    const primeira = await render(<Encontro/>)
    await screen.findByTestId('rota', {}, {timeout: 4000})
    await primeira.unmount()
    semInternet()
    const tela = await render(<Encontro/>)
    expect(await screen.findByText(/^Sem conexão\. Dados salvos de \d\d:\d\d\.$/)).toBeTruthy()
    expect(screen.getByTestId('rota')).toBeTruthy()
    expect(screen.getAllByText('Shopping Catuaí Maringá').length).toBeGreaterThan(0)
    await tela.unmount()
  })

  it('sem internet e sem cache mostra o erro', async ()=>{
    semInternet()
    mockParams = {id: 'mt99'}
    const tela = await render(<Encontro/>)
    expect(await screen.findByText('Sem conexão e nada salvo deste encontro.')).toBeTruthy()
    await tela.unmount()
  })

  it('cancela com Idempotency-Key, apaga o cache e oferece reagendar', async ()=>{
    const m = await criarConfirmado()
    mockParams = {id: m.id}
    const espiao = jest.spyOn(globalThis, 'fetch')
    const tela = await render(<Encontro/>)
    await screen.findByTestId('rota', {}, {timeout: 4000})
    await fireEvent.press(screen.getByRole('button', {name: 'Cancelar encontro'}))
    expect(screen.getByText(/menos de 24 h/)).toBeTruthy()
    await fireEvent.press(screen.getByRole('button', {name: 'Confirmar cancelamento'}))
    expect(await screen.findByText('Encontro cancelado')).toBeTruthy()
    const post: any = espiao.mock.calls.find((c: any)=> String(c[0]).endsWith('/cancel'))
    expect(post[1].headers['Idempotency-Key']).toBeTruthy()
    expect(post[1].body).toBeUndefined()
    expect(await lerEncontro(m.id)).toBeNull()
    expect(await buscar('routes', m.id)).toBeNull()
    await fireEvent.press(screen.getByRole('button', {name: 'Reagendar'}))
    expect(mockPush).toHaveBeenCalledWith('/encontro/agendar/o1')
    espiao.mockRestore()
    await tela.unmount()
  })

  it('cheguei so libera na janela de tolerancia', async ()=>{
    const m = await criarConfirmado()
    mockParams = {id: m.id}
    const tela = await render(<Encontro/>)
    await screen.findByTestId('rota', {}, {timeout: 4000})
    expect(screen.getByRole('button', {name: 'Cheguei'})).toBeDisabled()
    expect(screen.getByText('O check-in libera 60 min antes do horário.')).toBeTruthy()
    await tela.unmount()
  })

  it('faz check-in na janela', async ()=>{
    const m = await criarConfirmado()
    mudarHorarioEncontro(m.id, 20 * 60000)
    mockParams = {id: m.id}
    const tela = await render(<Encontro/>)
    await screen.findByTestId('rota', {}, {timeout: 4000})
    await fireEvent.press(screen.getByRole('button', {name: 'Cheguei'}))
    expect(await screen.findByText('Check-in feito. Avisamos o vendedor.')).toBeTruthy()
    expect(screen.getByText('Você chegou ao ponto')).toBeTruthy()
    await tela.unmount()
  })

  it('check-in sem internet vai para a fila', async ()=>{
    const m = await criarConfirmado()
    mudarHorarioEncontro(m.id, 20 * 60000)
    mockParams = {id: m.id}
    const tela = await render(<Encontro/>)
    await screen.findByTestId('rota', {}, {timeout: 4000})
    semInternet()
    await fireEvent.press(screen.getByRole('button', {name: 'Cheguei'}))
    expect(await screen.findByText('Sem internet. O check-in fica salvo e vai quando a conexão voltar.')).toBeTruthy()
    const fila: any[] = await listar('pending_mutations')
    expect(fila.length).toBe(1)
    expect(fila[0].tipo).toBe('CHECK_IN')
    expect(fila[0].caminho).toBe('/meetups/' + m.id + '/check-in')
    expect(fila[0].idempotency_key).toBeTruthy()
    await tela.unmount()
  })

  it('mostra nao compareceu depois da tolerancia', async ()=>{
    const m = await criarConfirmado()
    mudarHorarioEncontro(m.id, -2 * 3600000)
    mockParams = {id: m.id}
    const tela = await render(<Encontro/>)
    expect(await screen.findByText('Não compareceu')).toBeTruthy()
    expect(screen.queryByTestId('rota')).toBeNull()
    await tela.unmount()
  })
})

describe('fila de mutacoes', ()=>{
  function mutacao(id: string){
    return {id: id, tipo: 'CHECK_IN', caminho: '/meetups/' + id + '/check-in', corpo: '{}', idempotency_key: 'k-' + id, jti: null, lido_em: Date.now(), tentativas: 0}
  }

  it('4xx definitivo sai da fila e 408, 429 e 5xx ficam', async ()=>{
    for(const id of ['a', 'b', 'c', 'd', 'e']) await salvar('pending_mutations', mutacao(id))
    const status: any = {a: 422, b: 408, c: 429, d: 503, e: 409}
    globalThis.fetch = jest.fn(async (url: any)=>{
      const id = String(url).split('/meetups/')[1].split('/')[0]
      return new Response(JSON.stringify({code: id == 'e' ? 'CHECKIN_OUT_OF_WINDOW' : 'ERRO'}), {status: status[id]})
    }) as any
    await enviarFila()
    const fila: any[] = await listar('pending_mutations')
    expect(fila.map(m => m.id).sort()).toEqual(['b', 'c', 'd'])
    expect(fila.every(m => m.tentativas == 1)).toBe(true)
  })

  it('409 IDEMPOTENCY_IN_PROGRESS fica na fila', async ()=>{
    await salvar('pending_mutations', mutacao('a'))
    globalThis.fetch = jest.fn(async ()=> new Response(JSON.stringify({code: 'IDEMPOTENCY_IN_PROGRESS'}), {status: 409})) as any
    await enviarFila()
    expect((await listar('pending_mutations')).length).toBe(1)
  })
})

describe('banco do aparelho', ()=>{
  it('migracao que falha no meio volta atras', async ()=>{
    let banco: any = null
    let db: any = null
    jest.isolateModules(()=>{
      const SQLite = require('expo-sqlite')
      const real = SQLite.openDatabaseAsync
      SQLite.openDatabaseAsync = async ()=>{
        db = await real()
        const exec = db.execAsync
        db.execAsync = async (sql: string)=>{
          if(sql.startsWith('BEGIN;')){
            await exec('BEGIN; ALTER TABLE appointments ADD COLUMN dados TEXT;')
            throw new Error('falhou no meio')
          }
          return exec(sql)
        }
        return db
      }
      banco = require('../src/banco')
    })
    await expect(banco.abrirBanco()).rejects.toThrow('falhou no meio')
    const colunas: any[] = await db.getAllAsync('PRAGMA table_info(appointments)')
    expect(colunas.map(c => c.name)).not.toContain('dados')
    const versao: any = await db.getFirstAsync('PRAGMA user_version')
    expect(versao.user_version).toBe(0)
  })

  it('zerarBanco continua quando uma tabela da erro', async ()=>{
    const db = await abrirBanco()
    await salvar('pending_mutations', {id: 'p1', tipo: 'X', caminho: '/x', corpo: '{}', idempotency_key: 'k', lido_em: 1, tentativas: 0})
    await db.runAsync('INSERT OR REPLACE INTO sync_info (chave, valor) VALUES (?, ?)', ['ultimo_pull', '9'])
    const espiao = jest.spyOn(db, 'runAsync').mockRejectedValueOnce(new Error('travou'))
    await expect(zerarBanco()).rejects.toThrow('travou')
    espiao.mockRestore()
    expect((await listar('pending_mutations')).length).toBe(0)
    expect(await db.getFirstAsync('SELECT * FROM sync_info')).toBeNull()
  })
})

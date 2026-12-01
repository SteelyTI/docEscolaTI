import { render, screen, fireEvent, waitFor } from '@testing-library/react-native'
import { Linking } from 'react-native'
import * as Location from 'expo-location'
import * as Clipboard from 'expo-clipboard'
import Agendar from '../app/encontro/agendar/[id]'
import Encontro from '../app/encontro/[id]'
import Conversa from '../app/conversa/[id]'
import { resetarMock, respostaMock } from '../src/mock'
import { ocuparHorario, mudarHorarioEncontro } from '../src/mockEncontro'
import { abrirBanco, buscar, listar, salvar, zerarBanco } from '../src/banco'
import { statusEncontro, arredondar, lerEncontro, salvarEncontro, enfileirarCheckIn, linkMaps, TOLERANCIA_MINUTOS, MARGEM_CACHE } from '../src/encontro'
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

const original = globalThis.fetch

beforeEach(async ()=>{
  resetarMock()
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
  const r = await pedir('/orders/o1/meetups', 'POST', {safePointId: 'sp1', startsAt: amanha(18)}, {'Idempotency-Key': 'chave-teste'})
  return r.dados
}

function semInternet(){
  globalThis.fetch = jest.fn(async ()=>{ throw new TypeError('Network request failed') }) as any
}

describe('mock do encontro', ()=>{
  it('lista dias, horarios e pontos seguros do pedido', async ()=>{
    const r = await pedir('/orders/o1/meetup-slots')
    expect(r.status).toBe(200)
    expect(r.dados.data.days.length).toBe(4)
    expect(r.dados.data.slots.map((s: any)=> s.label)).toEqual(['10:00 – 11:00', '14:00 – 15:00', '18:00 – 19:00'])
    expect(r.dados.data.safePoints[0].name).toBe('Ponto Seguro · Shopping Catuaí Maringá')
    expect(r.dados.meta.toleranceMinutes).toBe(60)
  })

  it('pedido de outra pessoa da 404', async ()=>{
    expect((await pedir('/orders/o9/meetup-slots')).status).toBe(404)
  })

  it('exige Idempotency-Key e repete a resposta com a mesma chave', async ()=>{
    const corpo = {safePointId: 'sp2', startsAt: amanha(10)}
    expect((await pedir('/orders/o1/meetups', 'POST', corpo)).status).toBe(400)
    const a = await pedir('/orders/o1/meetups', 'POST', corpo, {'Idempotency-Key': 'k1'})
    const b = await pedir('/orders/o1/meetups', 'POST', corpo, {'Idempotency-Key': 'k1'})
    expect(a.status).toBe(201)
    expect(b.status).toBe(201)
    expect(b.dados.id).toBe(a.dados.id)
    expect(a.dados.status).toBe('AGENDADO')
    expect(a.dados.toleranceMinutes).toBe(60)
    const c = await pedir('/orders/o1/meetups', 'POST', {...corpo, safePointId: 'sp1'}, {'Idempotency-Key': 'k1'})
    expect(c.dados.code).toBe('IDEMPOTENCY_KEY_REUSED')
  })

  it('recusa horario passado e fora das 08h as 20h', async ()=>{
    const passado = await pedir('/orders/o1/meetups', 'POST', {safePointId: 'sp1', startsAt: new Date(Date.now() - 3600000).toISOString()}, {'Idempotency-Key': 'k2'})
    expect(passado.status).toBe(422)
    expect(passado.dados.code).toBe('VALIDATION_ERROR')
    const noite = await pedir('/orders/o1/meetups', 'POST', {safePointId: 'sp1', startsAt: amanha(21)}, {'Idempotency-Key': 'k3'})
    expect(noite.status).toBe(422)
    const cedo = await pedir('/orders/o1/meetups', 'POST', {safePointId: 'sp1', startsAt: amanha(7)}, {'Idempotency-Key': 'k4'})
    expect(cedo.status).toBe(422)
  })

  it('horario ocupado da 409 SLOT_TAKEN e segundo encontro da 409 MEETUP_ALREADY_SCHEDULED', async ()=>{
    ocuparHorario(amanha(14))
    const ocupado = await pedir('/orders/o1/meetups', 'POST', {safePointId: 'sp1', startsAt: amanha(14)}, {'Idempotency-Key': 'k5'})
    expect(ocupado.status).toBe(409)
    expect(ocupado.dados.code).toBe('SLOT_TAKEN')
    await criarEncontro()
    const outro = await pedir('/orders/o1/meetups', 'POST', {safePointId: 'sp2', startsAt: amanha(10)}, {'Idempotency-Key': 'k6'})
    expect(outro.dados.code).toBe('MEETUP_ALREADY_SCHEDULED')
    expect(outro.dados.meetupId).toBeTruthy()
  })

  it('rota sai do backend com polyline, tempo e distancia', async ()=>{
    const m = await criarEncontro()
    const r = await pedir('/meetups/' + m.id + '/route', 'POST', {originLat: -23.421, originLng: -51.933, mode: 'WALK'})
    expect(r.status).toBe(200)
    expect(r.dados.polyline.length).toBeGreaterThan(2)
    expect(r.dados.distanceMeters).toBeGreaterThan(0)
    expect(r.dados.durationSeconds).toBeGreaterThan(0)
    expect((await pedir('/meetups/' + m.id + '/route', 'POST', {originLat: -23.4, originLng: -51.9, mode: 'BIKE'})).status).toBe(422)
  })

  it('passou a tolerancia sem check-in vira NAO_COMPARECEU', async ()=>{
    const m = await criarEncontro()
    mudarHorarioEncontro(m.id, -2 * 3600000)
    const r = await pedir('/meetups/' + m.id)
    expect(r.dados.status).toBe('NAO_COMPARECEU')
  })
})

describe('regras locais', ()=>{
  it('arredonda a origem em 3 casas', ()=>{
    expect(arredondar(-23.42051234)).toBe(-23.421)
    expect(arredondar(-51.93329)).toBe(-51.933)
  })

  it('calcula o status pela janela de tolerancia', ()=>{
    const agora = Date.now()
    const base = {status: 'AGENDADO', toleranceMinutes: TOLERANCIA_MINUTOS, checkIns: {}}
    expect(statusEncontro({...base, scheduledAt: new Date(agora + 3 * 3600000).toISOString()}, agora).chave).toBe('AGENDADO')
    expect(statusEncontro({...base, scheduledAt: new Date(agora + 30 * 60000).toISOString()}, agora).chave).toBe('EM_ANDAMENTO')
    expect(statusEncontro({...base, scheduledAt: new Date(agora - 30 * 60000).toISOString()}, agora).podeChegar).toBe(true)
    expect(statusEncontro({...base, scheduledAt: new Date(agora - 2 * 3600000).toISOString()}, agora).chave).toBe('NAO_COMPARECEU')
    expect(statusEncontro({...base, status: 'CANCELADO', scheduledAt: new Date(agora).toISOString()}, agora).chave).toBe('CANCELADO')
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
  it('carrega pontos e horarios e agenda o encontro', async ()=>{
    mockParams = {id: 'o1'}
    const tela = await render(<Agendar/>)
    expect(await screen.findByText(/#STY-4829/)).toBeTruthy()
    expect(screen.getByRole('radio', {name: /Shopping Catuaí Maringá/})).toBeTruthy()
    expect(screen.getByText(/tolerância de 60 min/)).toBeTruthy()
    expect(screen.getByRole('button', {name: 'Confirmar horário'})).toBeDisabled()
    await fireEvent.press(screen.getByRole('radio', {name: /UniCesumar/}))
    await fireEvent.press(screen.getByRole('radio', {name: 'Horário 18:00 – 19:00'}))
    await fireEvent.press(screen.getByRole('button', {name: 'Confirmar horário'}))
    await waitFor(()=> expect(mockReplace).toHaveBeenCalled())
    const destino = mockReplace.mock.calls[0][0]
    expect(destino).toMatch(/^\/encontro\/mt/)
    const salvo: any[] = await listar('appointments')
    expect(salvo.length).toBe(1)
    expect(salvo[0].order_id).toBe('o1')
    expect(JSON.parse(salvo[0].dados).safePoint.id).toBe('sp2')
    await tela.unmount()
  })

  it('troca o dia e busca os horarios de novo', async ()=>{
    mockParams = {id: 'o1'}
    const espiao = jest.spyOn(globalThis, 'fetch')
    const tela = await render(<Agendar/>)
    const dias = await screen.findAllByRole('tab')
    await fireEvent.press(dias[2])
    await waitFor(()=> expect(espiao.mock.calls.some((c: any)=> String(c[0]).includes('meetup-slots?date='))).toBe(true))
    espiao.mockRestore()
    await tela.unmount()
  })

  it('horario que outra pessoa pegou mostra o 409 e recarrega', async ()=>{
    mockParams = {id: 'o1'}
    const tela = await render(<Agendar/>)
    await fireEvent.press(await screen.findByRole('radio', {name: 'Horário 10:00 – 11:00'}))
    const marcado = screen.getByRole('radio', {name: 'Horário 10:00 – 11:00'})
    expect(marcado.props.accessibilityState.checked).toBe(true)
    const dias = screen.getAllByRole('tab')
    expect(dias.length).toBe(4)
    ocuparHorario(amanha(10))
    await fireEvent.press(screen.getByRole('button', {name: 'Confirmar horário'}))
    expect(await screen.findByText('Esse horário acabou de ser reservado. Escolha outro.')).toBeTruthy()
    await waitFor(()=> expect(screen.getByRole('radio', {name: 'Horário 10:00 – 11:00, ocupado'})).toBeDisabled())
    expect(mockReplace).not.toHaveBeenCalled()
    await tela.unmount()
  })

  it('pedido que ja tem encontro mostra o 409 e leva ao encontro', async ()=>{
    const m = await criarEncontro()
    mockParams = {id: 'o1'}
    const tela = await render(<Agendar/>)
    await fireEvent.press(await screen.findByRole('radio', {name: 'Horário 10:00 – 11:00'}))
    await fireEvent.press(screen.getByRole('button', {name: 'Confirmar horário'}))
    expect(await screen.findByText('Esse pedido já tem um encontro marcado.')).toBeTruthy()
    await fireEvent.press(screen.getByRole('button', {name: 'Ver encontro'}))
    expect(mockPush).toHaveBeenCalledWith('/encontro/' + m.id)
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
    await fireEvent.press(screen.getByRole('button', {name: 'Confirmar horário'}))
    expect(await screen.findByText('Sem conexão. Toque de novo para tentar.')).toBeTruthy()
    await fireEvent.press(screen.getByRole('button', {name: 'Confirmar horário'}))
    await waitFor(()=> expect(mockReplace).toHaveBeenCalled())
    expect(chaves.length).toBe(2)
    expect(chaves[0]).toBe(chaves[1])
    await tela.unmount()
  })

  it('dia que falhou nao fica marcado', async ()=>{
    mockParams = {id: 'o1'}
    const real = globalThis.fetch
    const tela = await render(<Agendar/>)
    const dias = await screen.findAllByRole('tab')
    expect(dias[0].props.accessibilityState.selected).toBe(true)
    globalThis.fetch = jest.fn(async (url: any, op: any)=>{
      if(String(url).includes('meetup-slots?date=')) throw new TypeError('Network request failed')
      return real(url, op)
    }) as any
    await fireEvent.press(dias[2])
    expect(await screen.findByText('Sem conexão. Confira a internet.')).toBeTruthy()
    const depois = screen.getAllByRole('tab')
    expect(depois[0].props.accessibilityState.selected).toBe(true)
    expect(depois[2].props.accessibilityState.selected).toBe(false)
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
    await fireEvent.press(screen.getByRole('button', {name: 'Confirmar horário'}))
    expect(await screen.findByText('Instabilidade, tente de novo.')).toBeTruthy()
    await fireEvent.press(screen.getByRole('button', {name: 'Confirmar horário'}))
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
    expect(await screen.findByText('Pedido não encontrado')).toBeTruthy()
    expect(screen.getByRole('button', {name: 'Tentar de novo'})).toBeTruthy()
    await tela.unmount()
  })
})

describe('botao na conversa', ()=>{
  it('conversa com proposta aceita mostra Agendar encontro', async ()=>{
    mockParams = {id: 't1'}
    const tela = await render(<Conversa/>)
    await fireEvent.press(await screen.findByRole('button', {name: 'Agendar encontro'}))
    expect(mockPush).toHaveBeenCalledWith('/encontro/agendar/o1')
    await tela.unmount()
  })

  it('aceitar a proposta busca o pedido de novo', async ()=>{
    mockParams = {id: 't2'}
    const espiao = jest.spyOn(globalThis, 'fetch')
    const tela = await render(<Conversa/>)
    await fireEvent.press(await screen.findByRole('button', {name: 'Aceitar proposta'}))
    expect(await screen.findByText('Aceita')).toBeTruthy()
    await waitFor(()=> expect(espiao.mock.calls.filter((c: any)=> String(c[0]).includes('/orders?limit=100&role=VENDEDOR')).length).toBe(2))
    espiao.mockRestore()
    await tela.unmount()
  })

  it('conversa sem proposta aceita nao mostra o botao', async ()=>{
    mockParams = {id: 't3'}
    const tela = await render(<Conversa/>)
    await screen.findByText('Proposta recebida')
    expect(screen.queryByRole('button', {name: 'Agendar encontro'})).toBeNull()
    await tela.unmount()
  })
})

describe('tela 027 acompanhar encontro', ()=>{
  it('desenha a rota a partir do GPS com origem arredondada', async ()=>{
    const m = await criarEncontro()
    mockParams = {id: m.id}
    const espiao = jest.spyOn(globalThis, 'fetch')
    const tela = await render(<Encontro/>)
    expect(await screen.findByTestId('rota')).toBeTruthy()
    expect(screen.getByText('Sua localização')).toBeTruthy()
    expect(screen.getAllByText('Shopping Catuaí').length).toBeGreaterThan(0)
    expect(screen.getByText(/min ·/)).toBeTruthy()
    expect(Location.requestForegroundPermissionsAsync).toHaveBeenCalled()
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
    const m = await criarEncontro()
    mockParams = {id: m.id}
    const tela = await render(<Encontro/>)
    expect(await screen.findByText('Não deu para pegar sua localização. A rota sai do centro de Maringá.')).toBeTruthy()
    expect(await screen.findByTestId('rota')).toBeTruthy()
    await tela.unmount()
  })

  it('rota salva do centro avisa quando abre sem internet', async ()=>{
    (Location.requestForegroundPermissionsAsync as jest.Mock).mockResolvedValueOnce({status: 'denied', granted: false})
    const m = await criarEncontro()
    mockParams = {id: m.id}
    const primeira = await render(<Encontro/>)
    await screen.findByTestId('rota')
    await primeira.unmount()
    semInternet()
    const tela = await render(<Encontro/>)
    expect(await screen.findByText('A rota salva sai do centro de Maringá, não da sua localização.')).toBeTruthy()
    await tela.unmount()
  })

  it('erro na rota nao troca o modo e deixa calcular de novo', async ()=>{
    const m = await criarEncontro()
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
    expect(await screen.findByTestId('rota')).toBeTruthy()
    expect(screen.queryByText('Serviço de rotas fora do ar.')).toBeNull()
    await tela.unmount()
  })

  it('abre online com check-in na fila e manda com a mesma chave', async ()=>{
    const m = await criarEncontro()
    mudarHorarioEncontro(m.id, 20 * 60000)
    await enfileirarCheckIn(m.id, 'chave-da-fila')
    mockParams = {id: m.id}
    const espiao = jest.spyOn(globalThis, 'fetch')
    const tela = await render(<Encontro/>)
    expect(await screen.findByText('Você chegou ao ponto')).toBeTruthy()
    const chamada: any = espiao.mock.calls.find((c: any)=> String(c[0]).endsWith('/check-in'))
    expect(chamada[1].headers['Idempotency-Key']).toBe('chave-da-fila')
    expect((await listar('pending_mutations')).length).toBe(0)
    espiao.mockRestore()
    await tela.unmount()
  })

  it('sem permissao usa o centro de Maringa e avisa', async ()=>{
    (Location.requestForegroundPermissionsAsync as jest.Mock).mockResolvedValueOnce({status: 'denied', granted: false})
    const m = await criarEncontro()
    mockParams = {id: m.id}
    const tela = await render(<Encontro/>)
    expect(await screen.findByText('Sem permissão de localização. A rota sai do centro de Maringá.')).toBeTruthy()
    expect(await screen.findByTestId('rota')).toBeTruthy()
    expect(screen.getByText('Centro de Maringá')).toBeTruthy()
    expect(Location.getCurrentPositionAsync).not.toHaveBeenCalled()
    await tela.unmount()
  })

  it('troca o modo de transporte e recalcula', async ()=>{
    const m = await criarEncontro()
    mockParams = {id: m.id}
    const espiao = jest.spyOn(globalThis, 'fetch')
    const tela = await render(<Encontro/>)
    await screen.findByTestId('rota')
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
    const m = await criarEncontro()
    mockParams = {id: m.id}
    const tela = await render(<Encontro/>)
    await screen.findByTestId('rota')
    await fireEvent.press(screen.getByRole('button', {name: 'Abrir no Maps'}))
    expect(abrir.mock.calls[0][0]).toMatch(/-23\.42680,-51\.96060/)
    await fireEvent.press(screen.getByRole('button', {name: 'Copiar endereço'}))
    expect(Clipboard.setStringAsync).toHaveBeenCalledWith(m.safePoint.address)
    expect(await screen.findByText('Endereço copiado')).toBeTruthy()
    abrir.mockRestore()
    await tela.unmount()
  })

  it('sem internet abre do cache com a rota salva', async ()=>{
    const m = await criarEncontro()
    mockParams = {id: m.id}
    const primeira = await render(<Encontro/>)
    await screen.findByTestId('rota')
    await primeira.unmount()
    semInternet()
    const tela = await render(<Encontro/>)
    expect(await screen.findByText(/^Sem conexão\. Dados salvos de \d\d:\d\d\.$/)).toBeTruthy()
    expect(screen.getByTestId('rota')).toBeTruthy()
    expect(screen.getAllByText('Shopping Catuaí').length).toBeGreaterThan(0)
    await tela.unmount()
  })

  it('sem internet e sem cache mostra o erro', async ()=>{
    semInternet()
    mockParams = {id: 'mt99'}
    const tela = await render(<Encontro/>)
    expect(await screen.findByText('Sem conexão e nada salvo deste encontro.')).toBeTruthy()
    await tela.unmount()
  })

  it('cancela com motivo, apaga o cache e oferece reagendar', async ()=>{
    const m = await criarEncontro()
    mockParams = {id: m.id}
    const tela = await render(<Encontro/>)
    await screen.findByTestId('rota')
    await fireEvent.press(screen.getByRole('button', {name: 'Cancelar encontro'}))
    expect(screen.getByText(/menos de 24 h/)).toBeTruthy()
    expect(screen.getByRole('button', {name: 'Confirmar cancelamento'})).toBeDisabled()
    await fireEvent.press(screen.getByRole('radio', {name: 'Não vou conseguir ir'}))
    await fireEvent.press(screen.getByRole('button', {name: 'Confirmar cancelamento'}))
    expect(await screen.findByText('Encontro cancelado')).toBeTruthy()
    expect(await lerEncontro(m.id)).toBeNull()
    expect(await buscar('routes', m.id)).toBeNull()
    await fireEvent.press(screen.getByRole('button', {name: 'Reagendar'}))
    expect(mockPush).toHaveBeenCalledWith('/encontro/agendar/o1')
    await tela.unmount()
  })

  it('cheguei so libera na janela de tolerancia', async ()=>{
    const m = await criarEncontro()
    mockParams = {id: m.id}
    const tela = await render(<Encontro/>)
    await screen.findByTestId('rota')
    expect(screen.getByRole('button', {name: 'Cheguei'})).toBeDisabled()
    expect(screen.getByText('O check-in libera 60 min antes do horário.')).toBeTruthy()
    await tela.unmount()
  })

  it('faz check-in na janela', async ()=>{
    const m = await criarEncontro()
    mudarHorarioEncontro(m.id, 20 * 60000)
    mockParams = {id: m.id}
    const tela = await render(<Encontro/>)
    await screen.findByTestId('rota')
    await fireEvent.press(screen.getByRole('button', {name: 'Cheguei'}))
    expect(await screen.findByText('Check-in feito. Avisamos o vendedor.')).toBeTruthy()
    expect(screen.getByText('Você chegou ao ponto')).toBeTruthy()
    await tela.unmount()
  })

  it('check-in sem internet vai para a fila', async ()=>{
    const m = await criarEncontro()
    mudarHorarioEncontro(m.id, 20 * 60000)
    mockParams = {id: m.id}
    const tela = await render(<Encontro/>)
    await screen.findByTestId('rota')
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
    const m = await criarEncontro()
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

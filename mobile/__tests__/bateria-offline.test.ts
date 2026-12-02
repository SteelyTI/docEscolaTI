import NetInfo from '@react-native-community/netinfo'
import { AppState } from 'react-native'
import * as banco from '../src/banco'
import * as cofre from '../src/secureStorage'
import * as qr from '../src/qr'
import { salvar, listar, buscar, contar, lerInfo, salvarInfo, zerarBanco, tirarVencidos, abrirBanco, migrar, versaoBanco, gravarLeitura, foiLido, VERSAO_BANCO } from '../src/banco'
import { sincronizar, enviarFila, baixarMudancas, ligarSincronizacao, espera, ESPERA_MAXIMA, LIMITE_FILA } from '../src/sincronizar'
import { limparAparelho, conferirFila } from '../src/limpeza'
import { quandoExpirar, sessaoExpirou } from '../src/api'
import { salvarTokens, lerAccess, lerRefresh, salvarUsuario, lerUsuario } from '../src/secureStorage'

const original = globalThis.fetch
const HORA = 60 * 60 * 1000

function json(corpo: any, status = 200, headers: any = {}){
  return new Response(JSON.stringify(corpo), {status, headers})
}

function usarFetch(rota: (url: string, opcoes: any)=> any){
  const falso = jest.fn(async (url: any, opcoes: any)=> rota(String(url), opcoes))
  globalThis.fetch = falso as any
  return falso
}

function mutacao(id: string, extra: any = {}){
  return {
    id,
    tipo: 'CONFIRMAR_ENTREGA',
    caminho: '/orders/' + id + '/delivery-confirmation',
    corpo: JSON.stringify({jti: 'qr-' + id}),
    idempotency_key: 'chave-' + id,
    jti: 'qr-' + id,
    lido_em: Date.now(),
    tentativas: 0,
    ...extra,
  }
}

function pullVazio(url: string){
  if(url.includes('/sync/pull')) return json({changes: {}, timestamp: 1})
  return null
}

async function esperar(condicao: ()=> boolean){
  for(let i = 0; i < 50 && !condicao(); i++){
    await new Promise(r => setTimeout(r, 5))
  }
}

beforeEach(async ()=>{
  await zerarBanco()
  await salvarTokens('access-mock-1', 'refresh-mock-1')
  quandoExpirar(jest.fn())
})

afterEach(()=>{
  globalThis.fetch = original
})

describe('fila de mutacoes', ()=>{
  it('envia as mutacoes na ordem em que foram gravadas', async ()=>{
    const ordem: string[] = []
    usarFetch((url)=>{
      ordem.push(url)
      return json({ok: true})
    })
    await salvar('pending_mutations', mutacao('z'))
    await salvar('pending_mutations', mutacao('a'))
    await salvar('pending_mutations', mutacao('m'))
    await enviarFila()
    expect(ordem.map(u => u.split('/orders/')[1].split('/')[0])).toEqual(['z', 'a', 'm'])
    expect(await contar('pending_mutations')).toBe(0)
  })

  it('manda a chave de idempotencia de cada mutacao com o corpo certo', async ()=>{
    const falso = usarFetch(()=> json({ok: true}))
    await salvar('pending_mutations', mutacao('x1'))
    await salvar('pending_mutations', mutacao('x2'))
    await enviarFila()
    const chaves = falso.mock.calls.map((c: any)=> c[1].headers['Idempotency-Key'])
    expect(chaves).toEqual(['chave-x1', 'chave-x2'])
    expect(falso.mock.calls[0][1].method).toBe('POST')
    expect(falso.mock.calls[0][1].body).toBe(JSON.stringify({jti: 'qr-x1'}))
  })

  it('idempotency in progress mantem o item sem somar tentativa', async ()=>{
    usarFetch(()=> json({code: 'IDEMPOTENCY_IN_PROGRESS'}, 409, {'Retry-After': '2'}))
    await salvar('pending_mutations', mutacao('p1', {tentativas: 2}))
    await enviarFila()
    const m: any = await buscar('pending_mutations', 'p1')
    expect(m).not.toBeNull()
    expect(m.tentativas).toBe(2)
  })

  it('idempotency key reused tira o item da fila', async ()=>{
    usarFetch(()=> json({code: 'IDEMPOTENCY_KEY_REUSED'}, 422))
    await salvar('pending_mutations', mutacao('r1'))
    await enviarFila()
    expect(await buscar('pending_mutations', 'r1')).toBeNull()
  })

  it('resposta repetida com sucesso (replayed) tira o item da fila', async ()=>{
    usarFetch(()=> json({ok: true}, 200, {'Idempotent-Replayed': 'true'}))
    await salvar('pending_mutations', mutacao('rp'))
    await enviarFila()
    expect(await contar('pending_mutations')).toBe(0)
  })

  it('item que falhou continua na mesma posicao da fila', async ()=>{
    const base = Date.now()
    await salvar('pending_mutations', mutacao('p1', {lido_em: base + 1000}))
    await salvar('pending_mutations', mutacao('p2', {lido_em: base + 2000}))
    await salvar('pending_mutations', mutacao('p3', {lido_em: base + 3000}))
    usarFetch((url)=> url.includes('/p1/') ? json({code: 'ERRO'}, 500) : json({code: 'IDEMPOTENCY_IN_PROGRESS'}, 409))
    await enviarFila()
    const fila: any = await listar('pending_mutations')
    expect(fila.map((m: any)=> m.id)).toEqual(['p1', 'p2', 'p3'])
  })

  it('erro 500 soma tentativa e segue para o proximo item', async ()=>{
    usarFetch((url)=> url.includes('/e1/') ? json({code: 'ERRO'}, 500) : json({ok: true}))
    await salvar('pending_mutations', mutacao('e1'))
    await salvar('pending_mutations', mutacao('e2'))
    await enviarFila()
    const e1: any = await buscar('pending_mutations', 'e1')
    expect(e1.tentativas).toBe(1)
    expect(await buscar('pending_mutations', 'e2')).toBeNull()
  })

  it('401 com refresh invalido para a fila e nao soma tentativa', async ()=>{
    const aoExpirar = jest.fn()
    quandoExpirar(aoExpirar)
    const falso = usarFetch((url)=>{
      if(url.includes('/auth/refresh')) return json({}, 401)
      return json({}, 401)
    })
    await salvar('pending_mutations', mutacao('u1'))
    await salvar('pending_mutations', mutacao('u2'))
    await enviarFila()
    const chamadasEntrega = falso.mock.calls.filter((c: any)=> String(c[0]).includes('delivery-confirmation'))
    expect(chamadasEntrega.length).toBe(1)
    expect(aoExpirar).toHaveBeenCalled()
    expect(await contar('pending_mutations')).toBe(2)
    const u1: any = await buscar('pending_mutations', 'u1')
    const u2: any = await buscar('pending_mutations', 'u2')
    expect(u1.tentativas).toBe(0)
    expect(u2.tentativas).toBe(0)
  })

  it('401 com refresh valido renova e reenvia a mutacao', async ()=>{
    let entregas = 0
    usarFetch((url)=>{
      if(url.includes('/auth/refresh')) return json({accessToken: 'novo-a', refreshToken: 'novo-r'})
      entregas++
      return entregas == 1 ? json({}, 401) : json({ok: true})
    })
    await salvar('pending_mutations', mutacao('rf'))
    await enviarFila()
    expect(entregas).toBe(2)
    expect(await contar('pending_mutations')).toBe(0)
    expect(await lerAccess()).toBe('novo-a')
  })

  it('erro de rede no meio da fila para e mantem o resto', async ()=>{
    const falso = usarFetch((url)=>{
      if(url.includes('/n2/')) throw new Error('sem rede')
      return json({ok: true})
    })
    await salvar('pending_mutations', mutacao('n1'))
    await salvar('pending_mutations', mutacao('n2'))
    await salvar('pending_mutations', mutacao('n3'))
    await enviarFila()
    expect(await buscar('pending_mutations', 'n1')).toBeNull()
    const n2: any = await buscar('pending_mutations', 'n2')
    const n3: any = await buscar('pending_mutations', 'n3')
    expect(n2.tentativas).toBe(0)
    expect(n3.tentativas).toBe(0)
    expect(falso.mock.calls.length).toBe(2)
  })

  it('fila vazia nao chama a rede', async ()=>{
    const falso = usarFetch(()=> json({}))
    await enviarFila()
    expect(falso).not.toHaveBeenCalled()
  })
})

describe('baixar mudancas', ()=>{
  const agora = Date.now()

  it('aplica created, updated e deleted nas 3 tabelas', async ()=>{
    await salvar('routes', {id: 'r-velha', expira_em: agora + HORA})
    await salvar('routes', {id: 'r-upd', polyline: 'antiga', expira_em: agora + HORA})
    await salvar('appointments', {id: 'a-velho', expira_em: agora + HORA})
    await salvar('appointments', {id: 'a-upd', status: 'PENDENTE', expira_em: agora + HORA})
    await salvar('meeting_points', {id: 'p-velho', expira_em: agora + HORA})
    await salvar('meeting_points', {id: 'p-upd', nome: 'Antigo', expira_em: agora + HORA})
    usarFetch(()=> json({
      changes: {
        routes: {created: [{id: 'r-novo', polyline: 'abc'}], updated: [{id: 'r-upd', polyline: 'nova'}], deleted: ['r-velha']},
        appointments: {created: [{id: 'a-novo', status: 'AGENDADO'}], updated: [{id: 'a-upd', status: 'CONFIRMADO'}], deleted: ['a-velho']},
        meeting_points: {created: [{id: 'p-novo', nome: 'Praca'}], updated: [{id: 'p-upd', nome: 'Novo'}], deleted: ['p-velho']},
      },
      timestamp: 999,
    }))
    await baixarMudancas()
    const rotas: any[] = await listar('routes')
    const consultas: any[] = await listar('appointments')
    const pontos: any[] = await listar('meeting_points')
    expect(rotas.map(r => r.id).sort()).toEqual(['r-novo', 'r-upd'])
    expect(consultas.map(r => r.id).sort()).toEqual(['a-novo', 'a-upd'])
    expect(pontos.map(r => r.id).sort()).toEqual(['p-novo', 'p-upd'])
    expect((await buscar('routes', 'r-upd') as any).polyline).toBe('nova')
    expect((await buscar('appointments', 'a-upd') as any).status).toBe('CONFIRMADO')
    expect((await buscar('meeting_points', 'p-upd') as any).nome).toBe('Novo')
    expect(await lerInfo('ultimo_pull')).toBe('999')
  })

  it('registro sem expira_em ganha a validade da tabela', async ()=>{
    usarFetch(()=> json({
      changes: {
        routes: {created: [{id: 'r1'}]},
        appointments: {created: [{id: 'a1'}]},
        meeting_points: {created: [{id: 'p1'}]},
      },
      timestamp: 1,
    }))
    const antes = Date.now()
    await baixarMudancas()
    const r: any = await buscar('routes', 'r1')
    const a: any = await buscar('appointments', 'a1')
    const p: any = await buscar('meeting_points', 'p1')
    expect(r.expira_em).toBeGreaterThanOrEqual(antes + 24 * HORA)
    expect(a.expira_em).toBeGreaterThanOrEqual(antes + HORA)
    expect(a.expira_em).toBeLessThan(antes + 2 * HORA)
    expect(p.expira_em).toBeGreaterThanOrEqual(antes + 7 * 24 * HORA)
  })

  it('mantem o expira_em que veio do servidor', async ()=>{
    const fixo = agora + 5 * 60 * 1000
    usarFetch(()=> json({changes: {routes: {created: [{id: 'r1', expira_em: fixo}]}}, timestamp: 1}))
    await baixarMudancas()
    expect((await buscar('routes', 'r1') as any).expira_em).toBe(fixo)
  })

  it('o segundo pull manda o lastPulledAt do primeiro timestamp', async ()=>{
    const falso = usarFetch(()=> json({changes: {}, timestamp: 5555}))
    await baixarMudancas()
    await baixarMudancas()
    expect(String(falso.mock.calls[0][0])).toContain('lastPulledAt=0')
    expect(String(falso.mock.calls[1][0])).toContain('lastPulledAt=5555')
  })

  it('erro 500 no pull lanca e nao guarda o horario', async ()=>{
    usarFetch(()=> json({detail: 'falhou'}, 500))
    await expect(baixarMudancas()).rejects.toThrow('falhou')
    expect(await lerInfo('ultimo_pull')).toBeNull()
  })

  it('erro 500 no pull preserva o horario anterior', async ()=>{
    await salvarInfo('ultimo_pull', '777')
    usarFetch(()=> json({}, 500))
    await expect(baixarMudancas()).rejects.toThrow()
    expect(await lerInfo('ultimo_pull')).toBe('777')
  })

  it('resposta sem changes nao quebra e nao apaga nada', async ()=>{
    await salvar('routes', {id: 'r1', expira_em: agora + HORA})
    usarFetch(()=> json({timestamp: 3}))
    await baixarMudancas()
    expect(await contar('routes')).toBe(1)
    expect(await lerInfo('ultimo_pull')).toBe('3')
  })

  it('tabelas desconhecidas em changes sao ignoradas', async ()=>{
    usarFetch(()=> json({changes: {usuarios: {created: [{id: 'x'}]}}, timestamp: 1}))
    await expect(baixarMudancas()).resolves.toBeUndefined()
  })
})

describe('sincronizar', ()=>{
  it('chamadas concorrentes rodam so uma vez', async ()=>{
    const falso = usarFetch((url)=> pullVazio(url) || json({ok: true}))
    await Promise.all([sincronizar(), sincronizar(), sincronizar()])
    const pulls = falso.mock.calls.filter((c: any)=> String(c[0]).includes('/sync/pull'))
    expect(pulls.length).toBe(1)
  })

  it('depois de terminar permite sincronizar de novo', async ()=>{
    const falso = usarFetch((url)=> pullVazio(url) || json({ok: true}))
    await sincronizar()
    await sincronizar()
    const pulls = falso.mock.calls.filter((c: any)=> String(c[0]).includes('/sync/pull'))
    expect(pulls.length).toBe(2)
  })

  it('libera a trava mesmo quando o pull falha', async ()=>{
    usarFetch(()=> json({detail: 'x'}, 500))
    await expect(sincronizar()).rejects.toThrow()
    const falso = usarFetch((url)=> pullVazio(url) || json({}))
    await sincronizar()
    expect(falso).toHaveBeenCalled()
  })

  it('envia a fila antes de baixar e tira os vencidos no fim', async ()=>{
    const ordem: string[] = []
    usarFetch((url)=>{
      ordem.push(url.includes('/sync/pull') ? 'pull' : 'envio')
      return pullVazio(url) || json({ok: true})
    })
    await salvar('pending_mutations', mutacao('s1'))
    await salvar('routes', {id: 'vencida', expira_em: Date.now() - 1000})
    await salvar('routes', {id: 'valida', expira_em: Date.now() + HORA})
    await sincronizar()
    expect(ordem).toEqual(['envio', 'pull'])
    expect((await listar('routes') as any[]).map(r => r.id)).toEqual(['valida'])
  })

  it('segue para o pull mesmo com a fila parada por erro de rede', async ()=>{
    const falso = usarFetch((url)=>{
      if(url.includes('/sync/pull')) return json({changes: {}, timestamp: 1})
      throw new Error('sem rede')
    })
    await salvar('pending_mutations', mutacao('s1'))
    await sincronizar()
    expect(falso.mock.calls.some((c: any)=> String(c[0]).includes('/sync/pull'))).toBe(true)
    expect(await contar('pending_mutations')).toBe(1)
  })
})

describe('tirarVencidos', ()=>{
  it('remove so os vencidos de cada tabela', async ()=>{
    const passado = Date.now() - 1000
    const futuro = Date.now() + HORA
    for(const t of ['routes', 'appointments', 'meeting_points']){
      await salvar(t, {id: 'velho', expira_em: passado})
      await salvar(t, {id: 'novo', expira_em: futuro})
    }
    await salvar('pending_mutations', mutacao('fila'))
    await tirarVencidos()
    for(const t of ['routes', 'appointments', 'meeting_points']){
      expect((await listar(t) as any[]).map(r => r.id)).toEqual(['novo'])
    }
    expect(await contar('pending_mutations')).toBe(1)
  })

  it('nao mexe em banco vazio', async ()=>{
    await expect(tirarVencidos()).resolves.toBeUndefined()
  })
})

describe('ligarSincronizacao', ()=>{
  let ouvinte: any
  let desligar: any

  beforeEach(()=>{
    ouvinte = null
    desligar = jest.fn()
    ;(NetInfo.addEventListener as jest.Mock).mockReset()
    ;(NetInfo.addEventListener as jest.Mock).mockImplementation((f: any)=>{
      ouvinte = f
      return desligar
    })
  })

  function pulls(falso: any){
    return falso.mock.calls.filter((c: any)=> String(c[0]).includes('/sync/pull')).length
  }

  async function ligarEEsperar(falso: any){
    const retorno = ligarSincronizacao()
    await esperar(()=> pulls(falso) == 1)
    await new Promise(r => setTimeout(r, 20))
    return retorno
  }

  it('sincroniza assim que liga', async ()=>{
    const falso = usarFetch((url)=> pullVazio(url) || json({}))
    await ligarEEsperar(falso)
    expect(pulls(falso)).toBe(1)
  })

  it('sincroniza na transicao offline para online', async ()=>{
    const falso = usarFetch((url)=> pullVazio(url) || json({}))
    await ligarEEsperar(falso)
    ouvinte({isConnected: false})
    expect(pulls(falso)).toBe(1)
    ouvinte({isConnected: true})
    await esperar(()=> pulls(falso) > 1)
    expect(pulls(falso)).toBe(2)
  })

  it('nao sincroniza de online para online', async ()=>{
    const falso = usarFetch((url)=> pullVazio(url) || json({}))
    await ligarEEsperar(falso)
    ouvinte({isConnected: true})
    ouvinte({isConnected: true})
    await new Promise(r => setTimeout(r, 50))
    expect(pulls(falso)).toBe(1)
  })

  it('nao sincroniza de online para offline', async ()=>{
    const falso = usarFetch((url)=> pullVazio(url) || json({}))
    await ligarEEsperar(falso)
    ouvinte({isConnected: false})
    await new Promise(r => setTimeout(r, 50))
    expect(pulls(falso)).toBe(1)
  })

  it('sincroniza de novo a cada volta da internet', async ()=>{
    const falso = usarFetch((url)=> pullVazio(url) || json({}))
    await ligarEEsperar(falso)
    ouvinte({isConnected: false})
    ouvinte({isConnected: true})
    await esperar(()=> pulls(falso) == 2)
    await new Promise(r => setTimeout(r, 20))
    ouvinte({isConnected: false})
    ouvinte({isConnected: true})
    await esperar(()=> pulls(falso) == 3)
    expect(pulls(falso)).toBe(3)
  })

  it('isConnected nulo conta como offline', async ()=>{
    const falso = usarFetch((url)=> pullVazio(url) || json({}))
    await ligarEEsperar(falso)
    ouvinte({isConnected: null})
    ouvinte({isConnected: true})
    await esperar(()=> pulls(falso) > 1)
    expect(pulls(falso)).toBe(2)
  })

  it('erro na sincronizacao nao vira excecao solta', async ()=>{
    const aviso = jest.spyOn(console, 'warn').mockImplementation(()=>{})
    const falso = usarFetch(()=> json({detail: 'x'}, 500))
    ligarSincronizacao()
    ouvinte({isConnected: false})
    ouvinte({isConnected: true})
    await esperar(()=> falso.mock.calls.length > 0)
    await new Promise(r => setTimeout(r, 20))
    expect(falso).toHaveBeenCalled()
    expect(aviso).toHaveBeenCalledWith(expect.stringContaining('Não deu para sincronizar'))
    aviso.mockRestore()
  })

  it('volta ao primeiro plano sincroniza e o cleanup tira o ouvinte do AppState', async ()=>{
    let mudou: any = null
    const remover = jest.fn()
    const espiao = jest.spyOn(AppState, 'addEventListener').mockImplementation(((tipo: any, f: any)=>{
      mudou = f
      return {remove: remover}
    }) as any)
    const falso = usarFetch((url)=> pullVazio(url) || json({}))
    const retorno = await ligarEEsperar(falso)
    mudou('background')
    await new Promise(r => setTimeout(r, 30))
    expect(pulls(falso)).toBe(1)
    mudou('active')
    await esperar(()=> pulls(falso) == 2)
    expect(pulls(falso)).toBe(2)
    retorno()
    expect(remover).toHaveBeenCalledTimes(1)
    espiao.mockRestore()
  })

  it('agenda um timer para a menor proxima tentativa, reenvia na hora e limpa ao desligar', async ()=>{
    const falso = usarFetch((url)=> pullVazio(url) || json({code: 'ERRO'}, 500))
    await salvar('pending_mutations', mutacao('t1'))
    const espiaTimer: any = jest.spyOn(global as any, 'setTimeout')
    const espiaLimpa: any = jest.spyOn(global as any, 'clearTimeout')
    const retorno = await ligarEEsperar(falso)
    const item: any = await buscar('pending_mutations', 't1')
    const chamada: any = espiaTimer.mock.calls.find((c: any)=> c[1] >= 3000 && c[1] <= 5000)
    expect(chamada).toBeTruthy()
    const entregas = ()=> falso.mock.calls.filter((c: any)=> String(c[0]).includes('/t1/')).length
    expect(entregas()).toBe(1)
    const relogio = jest.spyOn(Date, 'now').mockReturnValue(item.proxima_tentativa_em + 1)
    chamada[0]()
    await esperar(()=> entregas() == 2)
    relogio.mockRestore()
    expect(entregas()).toBe(2)
    espiaLimpa.mockClear()
    retorno()
    expect(espiaLimpa).toHaveBeenCalled()
    espiaTimer.mockRestore()
    espiaLimpa.mockRestore()
  })

  it('devolve a funcao que cancela o ouvinte', ()=>{
    const retorno = ligarSincronizacao()
    expect(NetInfo.addEventListener).toHaveBeenCalledTimes(1)
    retorno()
    expect(desligar).toHaveBeenCalledTimes(1)
  })
})

describe('limpeza e seguranca dos dados', ()=>{
  it('limparAparelho apaga todas as tabelas, o sync_info e as chaves', async ()=>{
    await salvar('routes', {id: 'r1', expira_em: Date.now() + HORA})
    await salvar('appointments', {id: 'a1', expira_em: Date.now() + HORA})
    await salvar('meeting_points', {id: 'p1', expira_em: Date.now() + HORA})
    await salvar('pending_mutations', mutacao('m1'))
    await salvarInfo('ultimo_pull', '123')
    await limparAparelho()
    expect(await contar('routes')).toBe(0)
    expect(await contar('appointments')).toBe(0)
    expect(await contar('meeting_points')).toBe(0)
    expect(await contar('pending_mutations')).toBe(0)
    expect(await lerInfo('ultimo_pull')).toBeNull()
    expect(await lerAccess()).toBeNull()
    expect(await lerRefresh()).toBeNull()
  })

  it('sessao expirada guarda a fila presa a conta e so devolve para a mesma conta', async ()=>{
    await salvarUsuario({id: 'u1', displayName: 'Ana'})
    await salvar('routes', {id: 'r1', expira_em: Date.now() + HORA})
    await salvar('pending_mutations', mutacao('m1'))
    await gravarLeitura({jti: 'qr-m2', pedido_id: 'm2', lido_em: Date.now(), exp: null}, mutacao('m2'))
    quandoExpirar(null)
    await sessaoExpirou()
    expect(await contar('pending_mutations')).toBe(2)
    expect(await foiLido('qr-m2')).toBe(true)
    expect(await contar('routes')).toBe(0)
    expect(await lerInfo('dono_fila')).toBe('u1')
    expect(await lerAccess()).toBeNull()
    expect(await lerUsuario()).toBeNull()
    const falso = usarFetch(()=> json({}))
    expect(await conferirFila('u1')).toEqual({guardadas: 2, apagadas: 0})
    expect(await contar('pending_mutations')).toBe(2)
    expect(await lerInfo('dono_fila')).toBeNull()
    expect(falso).not.toHaveBeenCalled()

    await salvarUsuario({id: 'u1', displayName: 'Ana'})
    expect(await limparAparelho({guardarFila: true})).toEqual({descartadas: 0, guardadas: 2})
    expect(await conferirFila('u2')).toEqual({guardadas: 0, apagadas: 2})
    expect(await contar('pending_mutations')).toBe(0)
    expect(await foiLido('qr-m2')).toBe(false)
    expect(await lerInfo('dono_fila')).toBeNull()
  })

  it('sessao expirada sem saber de quem e a fila avisa quantas foram descartadas', async ()=>{
    await cofre.apagarChaves()
    await salvar('pending_mutations', mutacao('m1'))
    expect(await limparAparelho({guardarFila: true})).toEqual({descartadas: 1, guardadas: 0})
    expect(await contar('pending_mutations')).toBe(0)
    expect(await conferirFila('u1')).toEqual({guardadas: 0, apagadas: 0})
  })

  it('depois de limpar o proximo pull comeca do zero', async ()=>{
    await salvarInfo('ultimo_pull', '123')
    await limparAparelho()
    const falso = usarFetch(()=> json({changes: {}, timestamp: 9}))
    await baixarMudancas()
    expect(String(falso.mock.calls[0][0])).toContain('lastPulledAt=0')
  })

  it('guarda aspas, acentos e unicode sem quebrar o SQL', async ()=>{
    const textos = [
      "O'Brien",
      "'; DROP TABLE routes; --",
      '" OR 1=1 --',
      'Praça São João, açaí e coração',
      '日本語 🚚📦 مرحبا',
      'linha1\nlinha2\t%_\\',
    ]
    for(let i = 0; i < textos.length; i++){
      await salvar('meeting_points', {id: 'p' + i, nome: textos[i], endereco: textos[i]})
    }
    for(let i = 0; i < textos.length; i++){
      const p: any = await buscar('meeting_points', 'p' + i)
      expect(p.nome).toBe(textos[i])
      expect(p.endereco).toBe(textos[i])
    }
    expect(await contar('routes')).toBe(0)
    expect(await contar('meeting_points')).toBe(textos.length)
  })

  it('id com SQL malicioso e tratado como texto', async ()=>{
    const id = "x'; DELETE FROM meeting_points; --"
    await salvar('meeting_points', {id: 'ok', nome: 'a'})
    await salvar('meeting_points', {id, nome: 'b'})
    expect((await buscar('meeting_points', id) as any).nome).toBe('b')
    expect(await contar('meeting_points')).toBe(2)
  })

  it('corpo da mutacao com json e aspas volta igual', async ()=>{
    const corpo = JSON.stringify({jti: "qr'1", nota: 'ação "dupla"'})
    await salvar('pending_mutations', mutacao('j1', {corpo}))
    expect((await buscar('pending_mutations', 'j1') as any).corpo).toBe(corpo)
  })

  it('salvar com is_deleted true esconde do listar', async ()=>{
    await salvar('routes', {id: 'r1', is_deleted: true})
    await salvar('routes', {id: 'r2', is_deleted: false})
    await salvar('routes', {id: 'r3'})
    expect((await listar('routes') as any[]).map(r => r.id).sort()).toEqual(['r2', 'r3'])
    expect((await buscar('routes', 'r1') as any).is_deleted).toBe(1)
  })

  it('salvar de novo o mesmo id substitui o registro', async ()=>{
    await salvar('routes', {id: 'r1', polyline: 'a'})
    await salvar('routes', {id: 'r1', polyline: 'b'})
    expect(await contar('routes')).toBe(1)
    expect((await buscar('routes', 'r1') as any).polyline).toBe('b')
  })

  it('buscar id que nao existe devolve nulo', async ()=>{
    expect(await buscar('routes', 'nada')).toBeNull()
  })

  it('item marcado como deletado nao e enviado pela fila', async ()=>{
    const falso = usarFetch(()=> json({ok: true}))
    await salvar('pending_mutations', mutacao('d1', {is_deleted: true}))
    await enviarFila()
    expect(falso).not.toHaveBeenCalled()
  })
})

describe('backoff, Retry-After e erros finais da fila (EDTS-445)', ()=>{
  it('espera cresce 2^tentativas * 2 s com jitter e para em 5 min', ()=>{
    for(let i = 0; i < 30; i++){
      const um = espera(1)
      expect(um).toBeGreaterThanOrEqual(3200)
      expect(um).toBeLessThanOrEqual(4800)
      const tres = espera(3)
      expect(tres).toBeGreaterThanOrEqual(12800)
      expect(tres).toBeLessThanOrEqual(19200)
      expect(espera(20)).toBeLessThanOrEqual(ESPERA_MAXIMA)
    }
  })

  it('500 agenda a proxima tentativa e nao reenvia antes da hora', async ()=>{
    const falso = usarFetch(()=> json({code: 'ERRO'}, 500))
    const agora = Date.now()
    await salvar('pending_mutations', mutacao('b1', {lido_em: agora}))
    await enviarFila(agora)
    const b1: any = await buscar('pending_mutations', 'b1')
    expect(b1.tentativas).toBe(1)
    expect(b1.ultimo_erro).toBe('ERRO')
    expect(b1.proxima_tentativa_em - agora).toBeGreaterThanOrEqual(3200)
    expect(b1.proxima_tentativa_em - agora).toBeLessThanOrEqual(4800)
    await enviarFila(agora + 1000)
    expect(falso).toHaveBeenCalledTimes(1)
    await enviarFila(agora + 5000)
    expect(falso).toHaveBeenCalledTimes(2)
    expect((await buscar('pending_mutations', 'b1') as any).tentativas).toBe(2)
  })

  it('409 IDEMPOTENCY_IN_PROGRESS respeita o Retry-After e reenvia com a mesma chave', async ()=>{
    let vez = 0
    const falso = usarFetch(()=>{
      vez++
      return vez == 1 ? json({code: 'IDEMPOTENCY_IN_PROGRESS'}, 409, {'Retry-After': '3'}) : json({status: 'IN_CUSTODY'})
    })
    const agora = Date.now()
    await salvar('pending_mutations', mutacao('ip', {lido_em: agora}))
    await enviarFila(agora)
    const ip: any = await buscar('pending_mutations', 'ip')
    expect(ip.proxima_tentativa_em).toBe(agora + 3000)
    expect(ip.tentativas).toBe(0)
    await enviarFila(agora + 2000)
    expect(falso).toHaveBeenCalledTimes(1)
    await enviarFila(agora + 3000)
    expect(falso).toHaveBeenCalledTimes(2)
    expect(falso.mock.calls[1][1].headers['Idempotency-Key']).toBe('chave-ip')
    expect(await contar('pending_mutations')).toBe(0)
  })

  it('200 com Idempotent-Replayed conta como sucesso e guarda a resposta', async ()=>{
    usarFetch(()=> json({status: 'IN_CUSTODY'}, 200, {'Idempotent-Replayed': 'true'}))
    await salvar('pending_mutations', mutacao('rp2'))
    await enviarFila()
    expect(await contar('pending_mutations')).toBe(0)
    const ok = JSON.parse(await lerInfo('ok:/orders/rp2/delivery-confirmation'))
    expect(ok.status).toBe('IN_CUSTODY')
    expect(ok.replayed).toBe(true)
  })

  it('422 QR_EXPIRED e QR_SIGNATURE_INVALID tiram da fila e guardam o erro', async ()=>{
    usarFetch((url)=> url.includes('/f1/') ? json({code: 'QR_EXPIRED'}, 422) : json({code: 'QR_SIGNATURE_INVALID'}, 422))
    await salvar('pending_mutations', mutacao('f1'))
    await salvar('pending_mutations', mutacao('f2'))
    await enviarFila()
    expect(await contar('pending_mutations')).toBe(0)
    expect(JSON.parse(await lerInfo('erro:/orders/f1/delivery-confirmation')).code).toBe('QR_EXPIRED')
    expect(JSON.parse(await lerInfo('erro:/orders/f2/delivery-confirmation')).code).toBe('QR_SIGNATURE_INVALID')
  })

  it('409 QR_ALREADY_USED tambem e final', async ()=>{
    usarFetch(()=> json({code: 'QR_ALREADY_USED'}, 409))
    await salvar('pending_mutations', mutacao('au'))
    await enviarFila()
    expect(await contar('pending_mutations')).toBe(0)
  })

  it('mutacao com mais de 72 h sai da fila sem chamar a rede', async ()=>{
    const falso = usarFetch(()=> json({ok: true}))
    const agora = Date.now()
    await salvar('pending_mutations', mutacao('velha', {lido_em: agora - LIMITE_FILA - 1000}))
    await enviarFila(agora)
    expect(falso).not.toHaveBeenCalled()
    expect(await contar('pending_mutations')).toBe(0)
    expect(JSON.parse(await lerInfo('erro:/orders/velha/delivery-confirmation')).code).toBe('QUEUE_EXPIRED')
  })
})

describe('migracao do banco por PRAGMA user_version', ()=>{
  it('o banco aberto ja esta na versao atual com as colunas novas', async ()=>{
    const db = await abrirBanco()
    expect(await versaoBanco(db)).toBe(VERSAO_BANCO)
    const colunas: any[] = await db.getAllAsync('PRAGMA table_info(pending_mutations)')
    expect(colunas.map(c => c.name)).toEqual(expect.arrayContaining(['proxima_tentativa_em', 'ultimo_erro']))
  })

  it('migra banco antigo sem as colunas e pode rodar duas vezes', async ()=>{
    const SQLite = require('expo-sqlite')
    const db = await SQLite.openDatabaseAsync('antigo.db')
    await db.execAsync('CREATE TABLE pending_mutations (id TEXT PRIMARY KEY NOT NULL, caminho TEXT, tentativas INTEGER DEFAULT 0);')
    await db.runAsync('INSERT INTO pending_mutations (id, caminho, tentativas) VALUES (?, ?, ?)', ['m1', '/x', 2])
    expect(await versaoBanco(db)).toBe(0)
    await migrar(db)
    await migrar(db)
    await db.execAsync('PRAGMA user_version = 0;')
    await migrar(db)
    expect(await versaoBanco(db)).toBe(VERSAO_BANCO)
    const linha: any = await db.getFirstAsync('SELECT * FROM pending_mutations WHERE id = ?', ['m1'])
    expect(linha.tentativas).toBe(2)
    expect(linha.proxima_tentativa_em).toBe(0)
    expect(linha.ultimo_erro).toBeNull()
    const tabela: any = await db.getFirstAsync("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'qr_lidos'")
    expect(tabela.name).toBe('qr_lidos')
    const lidos: any[] = await db.getAllAsync('PRAGMA table_info(qr_lidos)')
    expect(lidos.map(c => c.name)).toEqual(expect.arrayContaining(['jti', 'pedido_id', 'lido_em', 'exp']))
  })

  it('zerarBanco limpa tambem os QR lidos', async ()=>{
    const db = await abrirBanco()
    await db.runAsync('INSERT INTO qr_lidos (jti, pedido_id, lido_em) VALUES (?, ?, ?)', ['j1', 'o5', 1])
    await zerarBanco()
    expect(await contar('qr_lidos')).toBe(0)
  })
})

describe('revisao EDTS-445 da fila e do banco', ()=>{
  it('429 e 503 respeitam o Retry-After e somam tentativa', async ()=>{
    usarFetch((url)=> url.includes('/r1/') ? json({code: 'RATE_LIMITED'}, 429, {'Retry-After': '7'}) : json({}, 503, {'Retry-After': '9'}))
    const agora = Date.now()
    await salvar('pending_mutations', mutacao('r1', {lido_em: agora}))
    await salvar('pending_mutations', mutacao('r2', {lido_em: agora}))
    await enviarFila(agora)
    const r1: any = await buscar('pending_mutations', 'r1')
    const r2: any = await buscar('pending_mutations', 'r2')
    expect(r1.proxima_tentativa_em).toBe(agora + 7000)
    expect(r1.tentativas).toBe(1)
    expect(r2.proxima_tentativa_em).toBe(agora + 9000)
    expect(r2.ultimo_erro).toBe('503')
  })

  it('503 sem Retry-After usa o backoff', async ()=>{
    usarFetch(()=> json({}, 503))
    const agora = Date.now()
    await salvar('pending_mutations', mutacao('s1', {lido_em: agora}))
    await enviarFila(agora)
    const s1: any = await buscar('pending_mutations', 's1')
    expect(s1.proxima_tentativa_em - agora).toBeGreaterThanOrEqual(3200)
    expect(s1.proxima_tentativa_em - agora).toBeLessThanOrEqual(4800)
  })

  it('se gravar o ok falhar a mutacao continua na fila', async ()=>{
    usarFetch(()=> json({status: 'IN_CUSTODY'}))
    await salvar('pending_mutations', mutacao('g1'))
    const espiao = jest.spyOn(banco, 'salvarInfo').mockRejectedValueOnce(new Error('disco cheio'))
    await expect(enviarFila()).rejects.toThrow('disco cheio')
    espiao.mockRestore()
    expect(await buscar('pending_mutations', 'g1')).not.toBeNull()
  })

  it('se gravar o erro final falhar a mutacao continua na fila', async ()=>{
    usarFetch(()=> json({code: 'QR_EXPIRED'}, 422))
    await salvar('pending_mutations', mutacao('g2'))
    const espiao = jest.spyOn(banco, 'salvarInfo').mockRejectedValueOnce(new Error('disco cheio'))
    await expect(enviarFila()).rejects.toThrow('disco cheio')
    espiao.mockRestore()
    expect(await buscar('pending_mutations', 'g2')).not.toBeNull()
  })

  it('forcar ignora o backoff e devolve a proxima tentativa', async ()=>{
    const falso = usarFetch(()=> json({code: 'ERRO'}, 500))
    const agora = Date.now()
    await salvar('pending_mutations', mutacao('fz', {lido_em: agora}))
    await enviarFila(agora)
    expect((await enviarFila(agora + 10)).pendentes).toBe(1)
    expect(falso).toHaveBeenCalledTimes(1)
    const r = await enviarFila({agora: agora + 10, forcar: true})
    expect(falso).toHaveBeenCalledTimes(2)
    expect(r.pendentes).toBe(1)
    expect(r.proximaTentativaEm).toBeGreaterThan(agora + 10)
  })

  it('sem rede devolve semRede para a tela avisar', async ()=>{
    usarFetch(()=>{ throw new TypeError('Network request failed') })
    await salvar('pending_mutations', mutacao('sr'))
    const r = await enviarFila({forcar: true})
    expect(r.semRede).toBe(true)
    expect(r.pendentes).toBe(1)
  })

  it('duas aberturas do banco em paralelo abrem e migram uma vez so', async ()=>{
    let b: any = null
    let espiao: any = null
    jest.isolateModules(()=>{
      const SQLite = require('expo-sqlite')
      espiao = jest.spyOn(SQLite, 'openDatabaseAsync')
      b = require('../src/banco')
    })
    const [x, y] = await Promise.all([b.abrirBanco(), b.abrirBanco()])
    expect(x).toBe(y)
    expect(espiao).toHaveBeenCalledTimes(1)
  })

  it('gravarLeitura desfaz o qr_lidos quando a mutacao falha', async ()=>{
    await salvar('pending_mutations', mutacao('dup'))
    await expect(gravarLeitura({jti: 'jx', pedido_id: 'o5', lido_em: Date.now()}, {...mutacao('dup'), jti: 'jx'})).rejects.toThrow(/UNIQUE/)
    expect(await foiLido('jx')).toBe(false)
  })

  it('escrita feita durante a transacao que falhou nao e desfeita junto', async ()=>{
    await salvar('pending_mutations', mutacao('dup2'))
    const a = gravarLeitura({jti: 'jy', pedido_id: 'o5', lido_em: Date.now()}, {...mutacao('dup2'), jti: 'jy'})
    const b = salvarInfo('fora', '1')
    await expect(a).rejects.toThrow()
    await b
    expect(await lerInfo('fora')).toBe('1')
    expect(await foiLido('jy')).toBe(false)
  })

  it('logout esquece a chave, envia a fila antes e depois limpa', async ()=>{
    const espiaChave = jest.spyOn(qr, 'esquecerChave')
    const falso = usarFetch(()=> json({status: 'IN_CUSTODY'}))
    await salvar('pending_mutations', mutacao('lg'))
    const r = await limparAparelho({enviarAntes: true})
    expect(espiaChave).toHaveBeenCalled()
    expect(falso.mock.calls.some((c: any)=> String(c[0]).includes('/lg/'))).toBe(true)
    expect(r.descartadas).toBe(0)
    expect(await contar('pending_mutations')).toBe(0)
    espiaChave.mockRestore()
  })

  it('logout nao espera a fila mais que o tempo limite', async ()=>{
    usarFetch(()=> new Promise((_, rejeitar)=> setTimeout(()=> rejeitar(new TypeError('Network request failed')), 300)))
    await salvar('pending_mutations', mutacao('lento'))
    const inicio = Date.now()
    const r = await limparAparelho({enviarAntes: true, tempo: 50}).catch((e: any)=> e)
    expect(Date.now() - inicio).toBeLessThan(1000)
    expect(r.descartadas).toBe(1)
    expect(await contar('pending_mutations')).toBe(0)
    await new Promise(res => setTimeout(res, 400))
  })

  it('um passo da limpeza falhando nao impede os outros e o erro chega a quem chamou', async ()=>{
    await salvarInfo('ultimo_pull', '9')
    const espiao = jest.spyOn(cofre, 'apagarChaves').mockRejectedValueOnce(new Error('keychain travado'))
    await expect(limparAparelho()).rejects.toThrow(/apagar as chaves \(keychain travado\)/)
    espiao.mockRestore()
    expect(await lerInfo('ultimo_pull')).toBeNull()
  })
})

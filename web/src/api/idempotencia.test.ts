import { beforeEach, describe, expect, it } from 'vitest'
import { http, HttpResponse } from 'msw'
import { server } from '@/mocks/server'
import { api, ApiError, configurarSessao } from './http'
import { comChave, esquecerIntencoes } from './idempotencia'
import { renovarSessao } from './auth'
import { tokenDeAcesso } from './token'

const falha = (status: number, code = 'X') => Promise.reject(new ApiError(status, { status, code }))
const usar = async (corpo: unknown, resultado: () => Promise<unknown>) => {
  let usada = ''
  await comChave('/deposito', corpo, (c) => {
    usada = c
    return resultado()
  }).catch(() => undefined)
  return usada
}

describe('idempotência por intenção (ADR-14)', () => {
  beforeEach(esquecerIntencoes)

  it('repete a chave quando a resposta se perde, e troca depois do sucesso', async () => {
    const a = await usar({ v: 1 }, () => falha(0, 'NETWORK_ERROR'))
    const b = await usar({ v: 1 }, () => falha(503))
    const c = await usar({ v: 1 }, () => Promise.resolve('ok'))
    expect(new Set([a, b, c]).size).toBe(1)
    expect(await usar({ v: 1 }, () => Promise.resolve('ok'))).not.toBe(a)
  })

  it('outro corpo, recusa definitiva ou troca de conta usam outra chave', async () => {
    const a = await usar({ v: 1 }, () => falha(0))
    expect(await usar({ v: 2 }, () => falha(0))).not.toBe(a)
    const r = await usar({ v: 3 }, () => falha(409, 'PRICE_CHANGED'))
    expect(await usar({ v: 3 }, () => falha(0))).not.toBe(r)
    esquecerIntencoes()
    expect(await usar({ v: 1 }, () => falha(0))).not.toBe(a)
  })
})

describe('sessão e queda de rede', () => {
  it('503 ao renovar não é "sem sessão"; 401 é', async () => {
    server.use(http.post('*/api/v1/auth/refresh', () => HttpResponse.json({}, { status: 503 })))
    await expect(renovarSessao()).rejects.toBeInstanceOf(ApiError)
    server.use(http.post('*/api/v1/auth/refresh', () => HttpResponse.json({}, { status: 401 })))
    await expect(renovarSessao()).resolves.toBeNull()
  })

  it('token vencido com renovação fora do ar mantém a sessão local', async () => {
    let expirou = false
    configurarSessao({ renovar: () => falha(0, 'NETWORK_ERROR'), expirar: () => (expirou = true) })
    server.use(http.get('*/api/v1/teste', () => HttpResponse.json({}, { status: 401 })))
    tokenDeAcesso.definir('velho')
    await expect(api('/teste', null)).rejects.toMatchObject({ status: 0 })
    expect(expirou).toBe(false)
  })
})

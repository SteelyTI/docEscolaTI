/// <reference types="node" />
import { readFileSync, readdirSync } from 'node:fs'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { screen, waitFor } from '@testing-library/react'
import { http, HttpResponse } from 'msw'
import { DEMO } from '@/mocks/demo'
import { server } from '@/mocks/server'
import { RECURSOS, disponivel, existeNoServidor, telaDisponivel, type Recurso } from '@/lib/recursos'
import { logarComo, renderizarApp } from '@/test/utilidades'
import rotasBackend from './rotas-backend.json'

const limpa = (rota: string) =>
  rota
    .replace(/\$\{sufixo\}|\$\{de \?.*$/g, '')
    .replace(/\?.*$/, '')
    .replace(/\$\{[^}]*\}|\{[^}]*\}/g, '{}')
    .replace(/\/$/, '')
const doServidor = new Set(rotasBackend.rotas.map(limpa))
const semRota = new Set((Object.keys(RECURSOS) as Recurso[]).filter((r) => !existeNoServidor(r)).flatMap((r) => RECURSOS[r].map(limpa)))
/** Rotas de telas já escondidas pelos recursos "perfil" e "seguranca". */
const DAS_TELAS_ESCONDIDAS = /^\/me\/(profile|avatar|security|password|2fa|sessions)/

describe('o front só usa o que existe no servidor', () => {
  it('toda chamada à API está no contrato ou numa tela escondida por falta de rota', () => {
    const inventadas: string[] = []
    let total = 0
    for (const arquivo of readdirSync('src/api').filter((a) => a.endsWith('.ts') && !/test|schema/.test(a))) {
      const texto = readFileSync(`src/api/${arquivo}`, 'utf8')
      for (const m of texto.matchAll(/\bapi(?:<.*?>)?\(\s*(?:\w+ \? )?([`'])(\/.*?)\1/g)) {
        total++
        const rota = limpa(m[2] as string)
        const acao = rota === '/proposals/{}/{}'
        if (!acao && !doServidor.has(rota) && !semRota.has(rota) && !DAS_TELAS_ESCONDIDAS.test(rota)) inventadas.push(`${arquivo}: ${m[2]}`)
      }
    }
    expect(total).toBeGreaterThan(50)
    expect(inventadas).toEqual([])
  })
})

describe('fora da demonstração', () => {
  afterEach(() => vi.unstubAllEnvs())

  it('recurso sem rota no contrato fica indisponível, e o que existe continua', () => {
    vi.stubEnv('VITE_API_MOCK', 'nao')
    for (const r of Object.keys(RECURSOS) as Recurso[]) expect(disponivel(r)).toBe(existeNoServidor(r))
    expect(telaDisponivel('/leiloes/abc')).toBe(existeNoServidor('leiloes'))
    expect(telaDisponivel('/carteira')).toBe(true)
  })

  it('a tela sem rota avisa que o servidor não oferece a função, sem dados simulados', async () => {
    vi.stubEnv('VITE_API_MOCK', 'nao')
    renderizarApp('/leiloes')
    expect(await screen.findByRole('heading', { level: 1, name: 'Função indisponível' })).toBeInTheDocument()
    expect(screen.queryByText(/RTX 3060/)).not.toBeInTheDocument()
  })

  it('o perfil mostra só números que as rotas reais devolvem, e a reputação como indisponível', async () => {
    vi.stubEnv('VITE_API_MOCK', 'nao')
    server.use(
      http.get('*/api/v1/offers/me', () => HttpResponse.json({ data: [{ status: 'ATIVA' }, { status: 'ATIVA' }, { status: 'PAUSADA' }], meta: { hasMore: false, limit: 3, nextCursor: null } })),
      http.get('*/api/v1/esg/me', () => HttpResponse.json({ totalKg: 12.5, co2Kg: 80, items: 3, transactions: 2, period: 'ALL' })),
      http.get('*/api/v1/me/address', () => HttpResponse.json({ neighborhood: 'Zona 7', city: 'Maringá', state: 'PR', latitude: -23.4, longitude: -51.9 })),
    )
    logarComo(DEMO.contas[0].email)
    renderizarApp('/perfil')
    expect(await screen.findByRole('heading', { level: 1, name: 'Perfil' })).toBeInTheDocument()
    expect(await screen.findByText('12,5 kg')).toBeInTheDocument()
    expect(await screen.findByText('Zona 7, Maringá · PR')).toBeInTheDocument()
    expect(await screen.findByText('2 ativos · 1 pausado')).toBeInTheDocument()
    expect(screen.getByText('340')).toBeInTheDocument()
    expect(screen.getByText('ainda não disponível')).toBeInTheDocument()
    expect(screen.getByText(/As avaliações de outras pessoas ainda não estão disponíveis/)).toBeInTheDocument()
    // Sem rota no servidor: nada de editar perfil nem de segurança.
    expect(screen.queryByRole('link', { name: /Editar perfil/ })).not.toBeInTheDocument()
    expect(screen.queryByRole('link', { name: /Segurança/ })).not.toBeInTheDocument()
  })

  it('o perfil mostra "—" onde a rota falha e "Região não informada" quando não há bairro', async () => {
    vi.stubEnv('VITE_API_MOCK', 'nao')
    server.use(
      http.get('*/api/v1/esg/me', () => HttpResponse.json({ code: 'INTERNAL_ERROR', detail: 'erro' }, { status: 500 })),
      http.get('*/api/v1/me/address', () => HttpResponse.json({ code: 'NOT_FOUND', detail: 'Sem bairro' }, { status: 404 })),
    )
    logarComo(DEMO.contas[0].email)
    renderizarApp('/perfil')
    expect(await screen.findByText('Região não informada')).toBeInTheDocument()
    expect(await screen.findByText('de resíduo evitado')).toBeInTheDocument()
    await waitFor(() => expect(screen.getAllByText('—').length).toBeGreaterThanOrEqual(2))
  })
})

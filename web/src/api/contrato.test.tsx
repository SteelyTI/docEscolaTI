/// <reference types="node" />
import { readFileSync, readdirSync } from 'node:fs'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { screen } from '@testing-library/react'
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

  it('o perfil usa os dados de /me/profile quando a rota existe no servidor', async () => {
    vi.stubEnv('VITE_API_MOCK', 'nao')
    server.use(
      http.get('*/api/v1/me/profile', () =>
        HttpResponse.json({
          id: 'user-1',
          displayName: 'Ana Pereira',
          avatarUrl: null,
          bio: 'Colecionador de placas',
          region: 'Zona 7, Maringá · PR',
          memberSince: '2025-01-10T00:00:00Z',
          emailMasked: 'a***@exemplo.com',
          emailVerified: true,
          twoFactorEnabled: false,
          coins: 340,
          listings: { active: 2, paused: 1 },
          reputation: { average: null, reviews: 0, deals: 2, criteria: [] },
          esg: { kgAvoided: 12.5, badges: [{ id: 'b1', kind: 'recycler' }] },
        }),
      ),
    )
    logarComo(DEMO.contas[0].email)
    renderizarApp('/perfil')
    expect(await screen.findByRole('heading', { level: 1, name: 'Perfil' })).toBeInTheDocument()
    expect(await screen.findByText('12,5 kg')).toBeInTheDocument()
    expect(await screen.findByText(/Zona 7, Maringá · PR/)).toBeInTheDocument()
    expect(screen.getByText('340')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /Editar perfil/ })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /Segurança/ })).toBeInTheDocument()
  })

  it('o perfil mostra "—" quando não há avaliações e "Região não informada" sem bairro', async () => {
    vi.stubEnv('VITE_API_MOCK', 'nao')
    server.use(
      http.get('*/api/v1/me/profile', () =>
        HttpResponse.json({
          id: 'user-1',
          displayName: 'Ana Pereira',
          avatarUrl: null,
          bio: '',
          region: '',
          memberSince: '2025-01-10T00:00:00Z',
          emailMasked: 'a***@exemplo.com',
          emailVerified: true,
          twoFactorEnabled: false,
          coins: 0,
          listings: { active: 0, paused: 0 },
          reputation: { average: null, reviews: 0, deals: 0, criteria: [] },
          esg: { kgAvoided: 0, badges: [] },
        }),
      ),
    )
    logarComo(DEMO.contas[0].email)
    renderizarApp('/perfil')
    expect(await screen.findByText(/Região não informada/)).toBeInTheDocument()
    expect(await screen.findByText('de resíduo evitado')).toBeInTheDocument()
    expect(screen.getByText('—')).toBeInTheDocument()
  })
})

import { describe, expect, it } from 'vitest'
import { screen } from '@testing-library/react'
import { DEMO } from '@/mocks/demo'
import { esperarSemViolacoes, logarComo, renderizarApp } from '@/test/utilidades'
import { distanciaKm, projetar } from './EcopontosPage'
import { inicioDoPeriodo } from './ImpactoEsgPage'

const ANA = DEMO.contas[0].email

describe('Impacto ESG, ecopontos e doação (EDTS-447)', () => {
  it('mostra o painel pessoal com o gráfico e a tabela do período', async () => {
    logarComo(ANA)
    const { usuario } = renderizarApp('/impacto-esg')
    expect(await screen.findByRole('heading', { level: 1, name: 'Meu impacto ESG' })).toBeInTheDocument()
    expect(await screen.findByText('Selo circular prata')).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Evolução mensal (kg)' })).toBeInTheDocument()
    await esperarSemViolacoes()

    await usuario.click(screen.getByRole('radio', { name: 'Desde o início' }))
    expect(await screen.findByText('4,1 kg')).toBeInTheDocument()
  })

  it('avisa quando a região é escalada para o Brasil por falta de amostra', async () => {
    logarComo(ANA)
    const { usuario } = renderizarApp('/impacto-esg')
    await usuario.click(await screen.findByRole('tab', { name: 'Global' }))
    await usuario.selectOptions(await screen.findByLabelText('Região'), 'NORTE')
    expect(await screen.findByText(/Norte ainda não tem 30 negociações/)).toBeInTheDocument()
    expect(screen.getByText('Resíduo evitado · Brasil')).toBeInTheDocument()
    expect(await screen.findByText(/1 região fica fora do gráfico/)).toBeInTheDocument()
    await esperarSemViolacoes()
  })

  it('doa moedas dentro do saldo e mostra o protocolo', async () => {
    logarComo(ANA)
    const { usuario } = renderizarApp('/doar')
    expect(await screen.findByRole('heading', { level: 1, name: 'Doar para ONG' })).toBeInTheDocument()
    await screen.findByText('340 disponíveis')
    await esperarSemViolacoes()
    await usuario.type(screen.getByLabelText(/Identificador da ONG/), 'ong-verde-01')
    await usuario.type(screen.getByLabelText(/Quantidade de moedas/), '999')
    await usuario.click(screen.getByRole('button', { name: 'Confirmar doação' }))
    expect(screen.getByText('Você tem 340 moedas disponíveis.')).toBeInTheDocument()
    await usuario.clear(screen.getByLabelText(/Quantidade de moedas/))
    await usuario.type(screen.getByLabelText(/Quantidade de moedas/), '10')
    await usuario.click(screen.getByRole('button', { name: 'Confirmar doação' }))
    expect(await screen.findByText('Doação registrada')).toBeInTheDocument()
    expect(screen.getByText(/^DON-/)).toBeInTheDocument()
  })

  it('filtra os ecopontos por cidade e aponta a rota do ponto escolhido', async () => {
    logarComo(ANA)
    const { usuario } = renderizarApp('/ecopontos')
    expect(await screen.findByRole('heading', { name: 'Ecoponto Central Maringá' })).toBeInTheDocument()
    await esperarSemViolacoes()
    await usuario.click(screen.getByRole('button', { name: /Ecoponto 2:/ }))
    expect(screen.getByRole('link', { name: /Ver rota\s*até Ponto Verde UniCesumar/ })).toHaveAttribute('href', expect.stringContaining('destination=-23.4419,-51.9167'))
    expect(screen.getByText(/Recebe por envio/)).toBeInTheDocument()
    await usuario.type(screen.getByLabelText('Cidade'), 'Curitiba')
    expect(await screen.findByText('1 ponto encontrado')).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'Ecoponto Central Maringá' })).not.toBeInTheDocument()
  })

  it('calcula o início do período, a distância e a posição no mapa', () => {
    expect(inicioDoPeriodo('1', new Date(2026, 10, 30))).toBe('2026-11-01')
    expect(inicioDoPeriodo('12', new Date(2026, 10, 30))).toBe('2025-12-01')
    expect(inicioDoPeriodo('tudo')).toBeNull()
    const a = { latitude: -23.4075, longitude: -51.9389 }
    expect(distanciaKm(a, { latitude: -23.4419, longitude: -51.9167 })).toBeCloseTo(4.4, 0)
    // Um ponto só fica no centro do quadro, sem divisão por zero.
    expect(projetar([a])(a)).toEqual({ x: 180, y: 110 })
  })
})

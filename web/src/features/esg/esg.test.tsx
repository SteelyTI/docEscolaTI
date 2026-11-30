import { describe, expect, it } from 'vitest'
import { screen, within } from '@testing-library/react'
import { DEMO } from '@/mocks/demo'
import { esperarSemViolacoes, logarComo, renderizarApp } from '@/test/utilidades'

const ANA = DEMO.contas[0].email

describe('Impacto ESG, ecopontos e doação (EDTS-447)', () => {
  it('mostra os totais pessoais e a plataforma só com k-anonimato', async () => {
    logarComo(ANA)
    const { usuario } = renderizarApp('/impacto-esg')
    expect(await screen.findByRole('heading', { level: 1, name: 'Meu impacto ESG' })).toBeInTheDocument()
    expect(await screen.findByText('Selo circular prata')).toBeInTheDocument()
    expect(await screen.findByText('4,1 kg')).toBeInTheDocument()
    await esperarSemViolacoes()

    await usuario.selectOptions(screen.getByLabelText('Região'), 'SUL')
    expect(await screen.findByText(/ainda não tem 30 negociações/)).toBeInTheDocument()
  })

  it('doa moedas para uma ONG e recebe o protocolo', async () => {
    logarComo(ANA)
    const { usuario } = renderizarApp('/impacto-esg')
    await screen.findByRole('heading', { level: 1, name: 'Meu impacto ESG' })
    await usuario.click(screen.getByRole('button', { name: 'Doar para ONG' }))
    const dialogo = await screen.findByRole('dialog', { name: 'Doar moedas para ONG' })
    await usuario.type(within(dialogo).getByLabelText(/ID da ONG/), 'ong-verde-01')
    await usuario.type(within(dialogo).getByLabelText(/Quantidade de moedas/), '10')
    await usuario.click(within(dialogo).getByRole('button', { name: 'Confirmar doação' }))
    expect(await screen.findByText(/Doação confirmada. Protocolo DON-/)).toBeInTheDocument()
  })

  it('filtra os ecopontos por cidade', async () => {
    logarComo(ANA)
    const { usuario } = renderizarApp('/ecopontos')
    expect(await screen.findByText('Ecoponto Central Maringá - ReciclaTech')).toBeInTheDocument()
    await usuario.type(screen.getByLabelText('Cidade'), 'Curitiba')
    expect(await screen.findByText('Ponto Verde Curitiba - Centro')).toBeInTheDocument()
    expect(screen.queryByText('Ecoponto Central Maringá - ReciclaTech')).not.toBeInTheDocument()
  })
})

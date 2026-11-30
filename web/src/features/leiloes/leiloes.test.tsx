import { describe, expect, it } from 'vitest'
import { screen, within } from '@testing-library/react'
import { DEMO } from '@/mocks/demo'
import { esperarSemViolacoes, logarComo, renderizarApp } from '@/test/utilidades'

const ANA = DEMO.contas[0].email

describe('Leilões em tempo real (EDTS-417)', () => {
  it('lista os leilões e mostra o encerrado sem permitir lance', async () => {
    logarComo(ANA)
    renderizarApp('/leiloes')
    expect(await screen.findByRole('heading', { level: 1, name: 'Leilões' })).toBeInTheDocument()
    expect(await screen.findByText('RTX 3060 Ti 8 GB (leilão exclusivo)')).toBeInTheDocument()
    expect(await screen.findByText('Ryzen 5 5600 com cooler (leilão encerrado)')).toBeInTheDocument()
    await esperarSemViolacoes()
  })

  it('dá um lance válido, bloqueia o lance abaixo do mínimo e mostra o novo valor', async () => {
    logarComo(ANA)
    const { usuario } = renderizarApp('/leiloes/auc-demo-rtx3060')
    expect(await screen.findByRole('heading', { level: 1, name: 'RTX 3060 Ti 8 GB (leilão exclusivo)' })).toBeInTheDocument()
    expect(await screen.findByText('R$ 800,00')).toBeInTheDocument()
    await esperarSemViolacoes()

    await usuario.type(screen.getByLabelText(/Seu lance/), '700,00')
    await usuario.click(screen.getByRole('button', { name: 'Dar lance' }))
    expect(await screen.findByText(/O lance mínimo agora é R\$ 800,00/)).toBeInTheDocument()

    await usuario.clear(screen.getByLabelText(/Seu lance/))
    await usuario.type(screen.getByLabelText(/Seu lance/), '900,00')
    await usuario.click(screen.getByRole('button', { name: 'Dar lance' }))
    expect(await screen.findByText(/Você está na liderança/)).toBeInTheDocument()
    expect(await screen.findByText('R$ 900,00')).toBeInTheDocument()
  })

  it('mostra o leilão encerrado com vencedor e sem formulário de lance', async () => {
    logarComo(ANA)
    renderizarApp('/leiloes/auc-demo-ryzen')
    expect(await screen.findByText('Você venceu este leilão.')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Dar lance' })).not.toBeInTheDocument()
    expect(within(screen.getByRole('main')).getByText(/Encerrado/)).toBeInTheDocument()
  })
})

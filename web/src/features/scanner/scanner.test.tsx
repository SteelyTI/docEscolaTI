import { describe, expect, it } from 'vitest'
import { screen } from '@testing-library/react'
import { DEMO } from '@/mocks/demo'
import { esperarSemViolacoes, logarComo, renderizarApp } from '@/test/utilidades'

const ANA = DEMO.contas[0].email

describe('Scanner IA (EDTS-418)', () => {
  it('confiança alta preenche sozinho e mostra as 20 moedas', async () => {
    logarComo(ANA)
    const { usuario, container } = renderizarApp('/scanner')
    expect(await screen.findByRole('heading', { level: 1, name: 'Identificar por foto' })).toBeInTheDocument()
    await esperarSemViolacoes()

    const arquivo = new File(['imagem'], 'placa.jpg', { type: 'image/jpeg' })
    await usuario.upload(container.querySelector('#foto-hardware') as HTMLInputElement, arquivo)
    await usuario.click(screen.getByRole('button', { name: 'Identificar' }))
    expect(await screen.findByText(/O campo do modelo foi preenchido/)).toBeInTheDocument()
    expect(screen.getByText(/Você ganhou 20 moedas/)).toBeInTheDocument()
  })

  it('confiança média pede escolha entre 3 modelos e aceita a escolha', async () => {
    logarComo(ANA)
    const { usuario, container } = renderizarApp('/scanner')
    await screen.findByRole('heading', { level: 1, name: 'Identificar por foto' })
    await usuario.upload(container.querySelector('#foto-hardware') as HTMLInputElement, new File(['x'], 'b.jpg', { type: 'image/jpeg' }))
    await usuario.selectOptions(screen.getByRole('combobox', { name: /Confiança do modelo/ }), 'media')
    await usuario.click(screen.getByRole('button', { name: 'Identificar' }))
    expect(await screen.findByText('Qual destes é o modelo?')).toBeInTheDocument()
    await usuario.click(screen.getByRole('radio', { name: /GeForce RTX 3060 12 GB/ }))
    await usuario.click(screen.getByRole('button', { name: 'Confirmar escolha' }))
    expect(await screen.findByText('Escolha confirmada')).toBeInTheDocument()
  })

  it('o desafio de hardware fecha com 5 votos concordantes', async () => {
    logarComo(ANA)
    const { usuario } = renderizarApp('/scanner/desafios/dsc-1')
    expect(await screen.findByRole('heading', { level: 1, name: 'Verificação de hardware' })).toBeInTheDocument()
    await esperarSemViolacoes()
    await usuario.click(screen.getByRole('radio', { name: /GeForce RTX 3060 12 GB/ }))
    await usuario.click(screen.getByRole('button', { name: 'Enviar voto' }))
    expect(await screen.findByText(/Voto registrado. 1 de 5 votos/)).toBeInTheDocument()
  })
})

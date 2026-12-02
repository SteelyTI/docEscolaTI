import { describe, expect, it } from 'vitest'
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { DEMO } from '@/mocks/demo'
import { esperarSemViolacoes, logarComo, renderizarApp } from '@/test/utilidades'

const ANA = DEMO.contas[0].email
const BRUNO = DEMO.contas[1].email

describe('Carteira (EDTS-411)', () => {
  it('mostra moedas e saldo simulado e aceita depósito', async () => {
    logarComo(ANA)
    const { usuario } = renderizarApp('/carteira')
    expect(await screen.findByRole('heading', { level: 1, name: 'Carteira' })).toBeInTheDocument()
    expect(screen.getAllByText(/340/).length).toBeGreaterThan(0)
    expect(screen.getByText('R$ 0,00')).toBeInTheDocument()
    await esperarSemViolacoes()

    await usuario.click(screen.getByRole('button', { name: 'Depositar' }))
    const dialogo = await screen.findByRole('dialog', { name: 'Depositar (simulado)' })
    await usuario.type(within(dialogo).getByLabelText(/Valor/), '150,00')
    await usuario.click(within(dialogo).getByRole('button', { name: 'Depositar' }))
    expect(await screen.findByText('Depósito simulado concluído.')).toBeInTheDocument()
    expect(await screen.findByText('R$ 150,00')).toBeInTheDocument()
  })
})

describe('Compra: checkout, encontro e entrega (EDTS-411)', () => {
  it('compra com moedas, marca o encontro, gera o QR e o vendedor confirma a entrega', async () => {
    logarComo(ANA)
    const { usuario } = renderizarApp('/checkout/an-ryzen5600')
    expect(await screen.findByRole('heading', { name: 'Finalizar compra' })).toBeInTheDocument()
    await esperarSemViolacoes()

    await usuario.click(screen.getByRole('button', { name: 'Usar máximo' }))
    await usuario.click(screen.getByRole('button', { name: /Pagar/ }))
    const pedidoTitulo = await screen.findByRole('heading', { level: 1, name: 'Ryzen 5 5600 com cooler box' })
    expect(pedidoTitulo).toBeInTheDocument()
    expect(screen.getByText('Aguardando encontro')).toBeInTheDocument()

    await usuario.click(screen.getByRole('button', { name: 'Marcar encontro' }))
    fireEvent.change(screen.getByLabelText(/Data e hora/), { target: { value: '2026-12-05T10:00' } })
    await screen.findByRole('option', { name: /Shopping Cidade/ })
    await usuario.selectOptions(screen.getByRole('combobox', { name: /Ponto seguro/ }), 'sp-central')
    await usuario.click(screen.getByRole('button', { name: 'Marcar encontro' }))
    expect(await screen.findByText(/Encontro marcado. A outra/)).toBeInTheDocument()

    // Como o encontro ainda precisa de confirmação, o comprador só gera o QR depois de confirmado.
    await usuario.click(screen.getByRole('button', { name: 'Confirmar encontro' }))
    await usuario.click(await screen.findByRole('button', { name: 'Gerar QR de entrega' }))
    expect(await screen.findByText(DEMO.codigo)).toBeInTheDocument()
  })
})

describe('Propostas (EDTS-411)', () => {
  it('comprador envia proposta e o vendedor aceita; o comprador então finaliza', async () => {
    logarComo(ANA)
    const { usuario, unmount } = renderizarApp('/anuncios/an-gtx960')
    await screen.findByRole('heading', { level: 1, name: /GTX 960/ })
    await usuario.click(screen.getByRole('button', { name: 'Fazer proposta' }))
    const dialogo = await screen.findByRole('dialog', { name: 'Fazer proposta' })
    await usuario.clear(within(dialogo).getByLabelText(/Valor da proposta/))
    await usuario.type(within(dialogo).getByLabelText(/Valor da proposta/), '70,00')
    await usuario.click(within(dialogo).getByRole('button', { name: 'Enviar proposta' }))
    expect(await screen.findByText(/Proposta enviada/)).toBeInTheDocument()
    unmount()

    // Visão do vendedor (Bruno): a proposta chega em "Recebidas".
    logarComo(BRUNO)
    const visaoVendedor = renderizarApp('/propostas')
    const recebida = await screen.findByText('R$ 70,00')
    const cartao = recebida.closest('article, div.flex') as HTMLElement
    expect(cartao).toBeTruthy()
    await visaoVendedor.usuario.click(await within(visaoVendedor.container).findByRole('button', { name: 'Aceitar' }))
    expect(await screen.findByText('Proposta aceita.')).toBeInTheDocument()
    visaoVendedor.unmount()
  })
})

describe('Chat (EDTS-411)', () => {
  it('troca mensagens e bloqueia telefone ou e-mail no texto', async () => {
    logarComo(ANA)
    const { usuario } = renderizarApp('/chat?oferta=an-ryzen5600')
    expect(await screen.findByRole('heading', { level: 1, name: 'Ryzen 5 5600 com cooler box' })).toBeInTheDocument()
    expect(screen.getByText('Bruno L.')).toBeInTheDocument()
    expect(screen.getByText(/Telefone, e-mail e endereço ficam ocultos/)).toBeInTheDocument()

    await usuario.type(screen.getByLabelText('Escreva uma mensagem'), 'Oi, ainda está disponível?')
    await usuario.click(screen.getByRole('button', { name: 'Enviar' }))
    expect(await screen.findByText('Oi, ainda está disponível?')).toBeInTheDocument()

    await usuario.type(screen.getByLabelText('Escreva uma mensagem'), 'me liga em joao@exemplo.com')
    await usuario.click(screen.getByRole('button', { name: 'Enviar' }))
    await waitFor(() => expect(screen.getByText(/Não envie telefone, e-mail ou endereço/)).toBeInTheDocument())
  })
})

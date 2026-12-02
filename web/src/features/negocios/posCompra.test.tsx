import { describe, expect, it } from 'vitest'
import { screen } from '@testing-library/react'
import { ANA, BRUNO, pedidoEntregue, pedidoPago } from '@/test/pedidos'
import { esperarSemViolacoes, logarComo, renderizarApp } from '@/test/utilidades'

describe('Cancelar e avaliar pedido (telas 036 e 037)', () => {
  it('cancela antes da entrega, escolhendo o motivo', async () => {
    const id = await pedidoPago()
    logarComo(ANA)
    const { usuario } = renderizarApp(`/pedidos/${id}`)
    await usuario.click(await screen.findByRole('link', { name: 'Cancelar pedido' }))
    expect(await screen.findByRole('heading', { level: 1, name: 'Cancelar pedido' })).toBeInTheDocument()
    await esperarSemViolacoes()

    await usuario.click(screen.getByRole('button', { name: 'Cancelar pedido' }))
    expect(screen.getByText('Escolha o motivo do cancelamento.')).toBeInTheDocument()
    await usuario.click(screen.getByRole('radio', { name: 'Desisti da compra' }))
    await usuario.click(screen.getByRole('button', { name: 'Cancelar pedido' }))
    expect(await screen.findByText(/Pedido cancelado. O valor em custódia volta/)).toBeInTheDocument()
    expect(await screen.findByText('Cancelado')).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'Encontro' })).not.toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Cancelar pedido' })).not.toBeInTheDocument()
  })

  it('manda a mensagem dentro do motivo, que é o único campo da API', async () => {
    const id = await pedidoPago()
    logarComo(ANA)
    const { usuario } = renderizarApp(`/pedidos/${id}/cancelar`)
    await usuario.click(await screen.findByRole('radio', { name: 'Não consigo ir ao encontro' }))
    await usuario.type(screen.getByLabelText(/Mensagem ao vendedor/), 'Surgiu uma viagem.')
    await usuario.click(screen.getByRole('button', { name: 'Cancelar pedido' }))
    expect(await screen.findByText('Não consigo ir ao encontro: Surgiu uma viagem.')).toBeInTheDocument()
  })

  it('quem vendeu também cancela, com motivo opcional', async () => {
    const id = await pedidoPago()
    logarComo(BRUNO)
    const { usuario } = renderizarApp(`/pedidos/${id}`)
    await usuario.click(await screen.findByRole('link', { name: 'Cancelar pedido' }))
    expect(await screen.findByLabelText(/Motivo \(opcional\)/)).toBeInTheDocument()
    await esperarSemViolacoes()
    await usuario.click(screen.getByRole('button', { name: 'Cancelar pedido' }))
    expect(await screen.findByText('Pedido cancelado. O valor em custódia volta para quem comprou.')).toBeInTheDocument()
    expect(await screen.findByText('Cancelado')).toBeInTheDocument()
  })

  it('não cancela depois da entrega', async () => {
    const id = await pedidoEntregue()
    logarComo(ANA)
    renderizarApp(`/pedidos/${id}/cancelar`)
    expect(await screen.findByText(/Depois da entrega o pedido não pode ser cancelado/)).toBeInTheDocument()
  })

  it('oferece garantia e disputa no pedido entregue', async () => {
    const id = await pedidoEntregue()
    logarComo(ANA)
    renderizarApp(`/pedidos/${id}`)
    expect(await screen.findByRole('link', { name: 'Pedir garantia' })).toHaveAttribute('href', `/pedidos/${id}/garantia`)
    expect(screen.getByRole('link', { name: 'Abrir disputa' })).toHaveAttribute('href', `/pedidos/${id}/disputa`)
  })

  it('avalia a transação uma única vez', async () => {
    const id = await pedidoEntregue()
    logarComo(ANA)
    const primeira = renderizarApp(`/pedidos/${id}/avaliar`)
    expect(await screen.findByRole('heading', { level: 1, name: 'Avaliar transação' })).toBeInTheDocument()
    await esperarSemViolacoes()
    await primeira.usuario.click(screen.getByRole('button', { name: 'Enviar avaliação' }))
    expect(screen.getByText('Escolha uma nota de 1 a 5.')).toBeInTheDocument()
    await primeira.usuario.click(screen.getByRole('radio', { name: '4 de 5: Muito boa' }))
    await primeira.usuario.click(screen.getByRole('button', { name: 'Resposta rápida' }))
    await primeira.usuario.click(screen.getByRole('button', { name: 'Enviar avaliação' }))
    expect(await screen.findByText('Avaliação enviada. Obrigado!')).toBeInTheDocument()
    primeira.unmount()

    logarComo(ANA)
    renderizarApp(`/pedidos/${id}/avaliar`)
    expect(await screen.findByText(/Você já avaliou este pedido/)).toBeInTheDocument()
  })
})

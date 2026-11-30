import { describe, expect, it } from 'vitest'
import { screen, within } from '@testing-library/react'
import { DEMO } from '@/mocks/demo'
import { esperarSemViolacoes, logarComo, renderizarApp } from '@/test/utilidades'

const ANA = DEMO.contas[0].email
const BRUNO = DEMO.contas[1].email
const SESSAO_ANA = 'ses_teste_usr_ana'
const SESSAO_BRUNO = 'ses_teste_usr_bruno'
const BASE = 'http://localhost/api/v1'

async function chamar(caminho: string, sessao: string, metodo: string, corpo?: unknown) {
  const r = await fetch(`${BASE}${caminho}`, {
    method: metodo,
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer mock.${sessao}` },
    body: corpo === undefined ? undefined : JSON.stringify(corpo),
  })
  return r.json() as Promise<Record<string, unknown>>
}

/** Cria um pedido entregue (IN_CUSTODY) pela própria API simulada: comprador Ana, vendedor Bruno. */
async function pedidoEntregue() {
  logarComo(ANA)
  logarComo(BRUNO)
  const pedido = await chamar('/checkout', SESSAO_ANA, 'POST', {
    offerId: 'an-ryzen5600',
    paymentMethod: 'PIX_SANDBOX',
    expectedAmountCents: 62000,
    coinsDiscount: 0,
  })
  const id = pedido.id as string
  const encontro = await chamar(`/orders/${id}/meetups`, SESSAO_ANA, 'POST', { scheduledAt: '2026-12-05T10:00:00.000Z', safePointId: 'sp-central' })
  await chamar(`/meetups/${encontro.id as string}/confirm`, SESSAO_BRUNO, 'POST', { acceptUnsafePlace: false })
  await chamar(`/orders/${id}/delivery-confirmation`, SESSAO_BRUNO, 'POST', { manualCode: DEMO.codigo })
  return id
}

describe('Garantia e disputas (EDTS-470)', () => {
  it('abre garantia depois da entrega e bloqueia laudo vazio', async () => {
    const pedidoId = await pedidoEntregue()
    logarComo(ANA)
    const { usuario } = renderizarApp(`/pedidos/${pedidoId}/garantia`)
    expect(await screen.findByRole('heading', { level: 1, name: 'Pedir garantia' })).toBeInTheDocument()
    await esperarSemViolacoes()

    await usuario.type(screen.getByLabelText(/O que aconteceu/), 'Placa chegou com o ventilador travado.')
    await usuario.click(screen.getByRole('button', { name: 'Abrir pedido de garantia' }))
    expect(await screen.findByText(/Pedido de garantia aberto/)).toBeInTheDocument()

    const titulo = await screen.findByRole('heading', { level: 1, name: 'Disputa' })
    expect(titulo).toBeInTheDocument()
    expect(screen.getByText('Aberta')).toBeInTheDocument()

    // Abre o formulário; depois dele só resta um botão "Enviar laudo", que é o de envio.
    await usuario.click(screen.getByRole('button', { name: 'Enviar laudo' }))
    await usuario.click(screen.getByRole('button', { name: 'Enviar laudo' }))
    expect(await screen.findByText(/Preencha pelo menos um campo/)).toBeInTheDocument()

    await usuario.type(screen.getByLabelText(/Relato do defeito/), 'O ventilador não gira e a placa esquenta.')
    await usuario.click(screen.getByRole('button', { name: 'Enviar laudo' }))
    expect(await screen.findByText('Laudo enviado.')).toBeInTheDocument()
    expect(await screen.findByText('O ventilador não gira e a placa esquenta.')).toBeInTheDocument()
  })

  it('a mesa de moderação decide a arbitragem e o resultado aparece para as partes', async () => {
    const pedidoId = await pedidoEntregue()
    logarComo(ANA)
    const comprador = await chamar(`/garantia/solicitacoes`, SESSAO_ANA, 'POST', { orderId: pedidoId, descricao: 'O item veio com defeito grave.' })
    const disputaId = comprador.id as string
    expect(disputaId).toBeTruthy()

    logarComo(BRUNO)
    const { usuario, unmount } = renderizarApp('/moderacao')
    expect(await screen.findByRole('heading', { level: 1, name: 'Moderação' })).toBeInTheDocument()
    expect(await screen.findByText('O item veio com defeito grave.')).toBeInTheDocument()
    await usuario.click(screen.getByRole('button', { name: 'Decidir' }))
    const dialogo = await screen.findByRole('dialog', { name: 'Decisão da mesa' })
    await usuario.type(within(dialogo).getByLabelText(/Motivo/), 'Laudo confirma o defeito relatado.')
    await usuario.click(within(dialogo).getByRole('button', { name: 'Registrar decisão' }))
    expect(await screen.findByText('Decisão registrada.')).toBeInTheDocument()
    unmount()

    logarComo(ANA)
    const { unmount: sair } = renderizarApp(`/disputas/${disputaId}`)
    expect(await screen.findByText('Resolvida a favor do comprador')).toBeInTheDocument()
    // As partes veem o resultado e o motivo; o detalhe da arbitragem é só para moderadores.
    expect(await screen.findByText(/Resultado: Laudo confirma o defeito relatado/)).toBeInTheDocument()
    sair()
  })

  it('quem não modera não vê a fila de moderação', async () => {
    logarComo(ANA)
    renderizarApp('/moderacao')
    expect(await screen.findByText('Esta área é só para a equipe de moderação.')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Decidir' })).not.toBeInTheDocument()
  })
})

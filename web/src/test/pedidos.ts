import { DEMO } from '@/mocks/demo'
import { logarComo } from './utilidades'
import { ID_ANA, ID_BRUNO, ID_CARLA } from '@/mocks/ids'

export const ANA = DEMO.contas[0].email
export const BRUNO = DEMO.contas[1].email
export const CARLA = DEMO.contas[2].email
export const SESSAO_ANA = `ses_teste_${ID_ANA}`
export const SESSAO_BRUNO = `ses_teste_${ID_BRUNO}`
export const SESSAO_CARLA = `ses_teste_${ID_CARLA}`

/** Chamada direta à API simulada, com a chave de idempotência que o backend exige. */
export async function chamar(caminho: string, sessao: string, metodo: string, corpo?: unknown) {
  const r = await fetch(`http://localhost/api/v1${caminho}`, {
    method: metodo,
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer mock.${sessao}`, 'Idempotency-Key': crypto.randomUUID() },
    body: corpo === undefined ? undefined : JSON.stringify(corpo),
  })
  return r.json() as Promise<Record<string, unknown>>
}

/** Cria um pedido pago: comprador Ana, vendedor Bruno. */
export async function pedidoPago() {
  logarComo(ANA)
  logarComo(BRUNO)
  const pedido = await chamar('/checkout', SESSAO_ANA, 'POST', { offerId: 'an-ryzen5600', paymentMethod: 'PIX_SANDBOX', expectedAmountCents: 62000, coinsDiscount: 0 })
  return pedido.id as string
}

/** Pedido já entregue (IN_CUSTODY), dentro da garantia. */
export async function pedidoEntregue() {
  const id = await pedidoPago()
  const encontro = await chamar(`/orders/${id}/meetups`, SESSAO_ANA, 'POST', { scheduledAt: '2026-12-05T10:00:00.000Z', safePointId: 'sp-central' })
  await chamar(`/meetups/${encontro.id as string}/confirm`, SESSAO_BRUNO, 'POST', { acceptUnsafePlace: false })
  await chamar(`/orders/${id}/delivery-confirmation`, SESSAO_BRUNO, 'POST', { manualCode: DEMO.codigo })
  return id
}

import type { Pedido } from '@/api/contratos'

/** Até a entrega, quem comprou ou vendeu pode cancelar; a API recusa o comprador com a janela do encontro aberta. */
export const podeCancelar = (p: Pedido) => (p.status === 'CREATED' || p.status === 'AWAITING_MEETUP') && !p.deliveredAt

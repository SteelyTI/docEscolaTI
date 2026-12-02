import type { components } from './schema'

/**
 * Apelidos dos tipos gerados do OpenAPI do FastAPI (schema.d.ts). Nada aqui é escrito à mão:
 * para mudar um campo, mude o backend e rode `npm run api:types`.
 */
type E = components['schemas']

export type Categoria = E['EntryCategory']
export type MetodoPagamento = E['PaymentMethod']
export type MetodoDeposito = E['DepositMethod']
export type ModoEntrega = E['DeliveryMode']
export type StatusPedido = E['OrderStatus']
export type StatusProposta = E['ProposalStatus']
export type Carteira = E['WalletOut']
export type Lancamento = E['EntryOut']
export type LoteMoeda = E['CoinLotOut']
export type Movimento = E['MovementOut']
export type Encontro = E['MeetupOut']
export type Pedido = E['OrderOut']
export type Proposta = E['ProposalOut']
export type Chat = E['ChatOut']
export type Mensagem = E['MessageOut']
export type Notificacao = E['NotificationOut']
export type PaginaNotificacoes = E['NotificationPage']
export type PreviaCheckout = E['CheckoutPreview']
export type QrCode = E['QrCodeOut']
export type Entrega = E['DeliveryOut']
export type Ecoponto = E['EcopontoOut']
export type PedidoExclusao = E['DeletionOut']
export type LocalSeguro = E['SafePointOut']
export type MeuAnuncio = E['MyOfferOut']
export type ImpactoPessoal = E['EsgMeOut']
export type EnderecoVendedor = E['AddressOut']

export type Pagina<T> = { data: T[]; meta: E['PageMeta'] }

/** Corpos aceitos pela API. */
/** O gerador marca como obrigatório o que tem valor padrão no servidor; aqui volta a ser opcional. */
export type NovaCompra = Omit<E['CheckoutIn'], 'coinsDiscount'> & Partial<Pick<E['CheckoutIn'], 'coinsDiscount'>>
export type NovoEncontro = Omit<E['MeetupIn'], 'acceptUnsafePlace'> & Partial<Pick<E['MeetupIn'], 'acceptUnsafePlace'>>
export type CancelamentoPedido = E['CancelOrderIn']
export type ConfirmacaoEntrega = E['DeliveryIn']
export type NovaProposta = E['ProposalIn']
export type NovaContraproposta = E['CounterIn']

/** Avaliação (tela 037): sem rota no contrato; só existe na demonstração. */
export type Avaliacao = { id: string; orderId: string; reviewerId: string; reviewedId: string; rating: number; tags: string[]; comment: string; createdAt: string }

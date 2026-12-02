import { useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router'
import { ShieldCheck } from 'lucide-react'
import { useFinalizarCompra, usePreviaCheckout } from '@/api/negocios'
import { mensagemDeErro } from '@/api/erros'
import { ApiError } from '@/api/http'
import type { MetodoPagamento } from '@/api/contratos'
import { preco } from '@/lib/anuncios'
import { numeroInteiro } from '@/lib/formatar'
import { avisar } from '@/stores/avisos'
import { MetaPagina } from '@/components/MetaPagina'
import { Button } from '@/components/ui/Button'
import { RotuloCampo, classeEntrada } from '@/components/ui/Campo'
import { CaixaInfo, Cartao } from '@/components/ui/Exibicao'
import { Carregando } from '@/components/ui/Spinner'

const METODOS: Record<MetodoPagamento, string> = { PIX_SANDBOX: 'Pix (simulado)', CARTAO_SANDBOX: 'Cartão (simulado)' }

/** Checkout (EDTS-411): total com desconto em moedas, forma de pagamento e retenção em custódia. */
export default function CheckoutPage() {
  const { anuncioId = '' } = useParams()
  const [params] = useSearchParams()
  const proposta = params.get('proposta') ?? undefined
  const navigate = useNavigate()
  const previa = usePreviaCheckout(anuncioId, proposta)
  const finalizar = useFinalizarCompra()
  const [metodo, setMetodo] = useState<MetodoPagamento>('PIX_SANDBOX')
  const [moedas, setMoedas] = useState(0)

  if (previa.isPending) return <Carregando texto="Preparando o pagamento…" />
  if (previa.isError) {
    return (
      <div className="mx-auto flex max-w-xl flex-col items-start gap-4 py-10">
        <MetaPagina titulo="Checkout" privada />
        <CaixaInfo tom="danger" role="alert">
          <span className="text-fg">{mensagemDeErro(previa.error, 'Não foi possível abrir o pagamento.')}</span>
        </CaixaInfo>
        <Button asChild variant="secondary">
          {/* 404: o anúncio não existe mais, então "voltar a ele" levaria a outra página de erro. */}
          {previa.error instanceof ApiError && previa.error.status === 404 ? <Link to="/buscar">Buscar outras peças</Link> : <Link to={`/anuncios/${anuncioId}`}>Voltar ao anúncio</Link>}
        </Button>
      </div>
    )
  }

  const p = previa.data
  const maximo = p.maxCoinsDiscount
  const usadas = Math.min(moedas, maximo)
  const desconto = usadas * p.coinValueCents
  const total = p.amountCents - desconto
  const precoMudou = finalizar.error instanceof ApiError && finalizar.error.code === 'PRICE_CHANGED'

  function confirmar() {
    finalizar.mutate(
      {
        offerId: anuncioId,
        paymentMethod: metodo,
        expectedAmountCents: p.amountCents,
        coinsDiscount: usadas,
        proposalId: proposta,
      },
      {
        onSuccess: (pedido) => {
          avisar(`Pedido ${pedido.number} criado. O valor fica guardado até a entrega.`)
          navigate(`/pedidos/${pedido.id}`, { replace: true })
        },
        onError: (e) => {
          if (e instanceof ApiError && e.code === 'PRICE_CHANGED') previa.refetch()
        },
      },
    )
  }

  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-6">
      <MetaPagina titulo="Finalizar compra" privada />
      <header className="flex flex-col gap-1">
        <h1 className="font-title text-24 font-bold">Finalizar compra</h1>
        <p className="text-14 text-muted">{p.offerTitle}</p>
      </header>

      <Cartao className="flex flex-col gap-4 p-5">
        <dl className="flex flex-col gap-2 text-14">
          <div className="flex justify-between">
            <dt className="text-muted">{p.proposalId ? 'Valor da proposta aceita' : 'Preço do anúncio'}</dt>
            <dd className="font-semibold">{preco(p.amountCents)}</dd>
          </div>
          {desconto > 0 && (
            <div className="flex justify-between">
              <dt className="text-muted">Desconto com moedas</dt>
              <dd className="font-semibold text-brand">− {preco(desconto)}</dd>
            </div>
          )}
          <div className="flex justify-between border-t border-line pt-3 text-16">
            <dt className="font-semibold">Total</dt>
            <dd className="font-title text-20 font-bold text-brand">{preco(total)}</dd>
          </div>
        </dl>

        <div className="flex flex-col gap-2">
          <RotuloCampo htmlFor="moedas" label={`Usar moedas (você tem ${numeroInteiro(p.coinsAvailable)})`} />
          <div className="flex gap-2">
            <input
              id="moedas"
              type="number"
              min={0}
              max={maximo}
              value={usadas}
              onChange={(e) => setMoedas(Math.max(0, Math.min(maximo, Number(e.target.value) || 0)))}
              className={classeEntrada}
              aria-describedby="moedas-ajuda"
            />
            <Button variant="secondary" className="shrink-0 whitespace-nowrap" disabled={maximo === 0} onClick={() => setMoedas(maximo)}>
              Usar máximo
            </Button>
          </div>
          <p id="moedas-ajuda" className="text-13 text-muted">
            Até {numeroInteiro(maximo)} moedas neste pedido (cada moeda vale {preco(p.coinValueCents)}).
          </p>
        </div>

        <fieldset className="flex flex-col gap-2">
          <legend className="mb-2 text-13 text-muted">Forma de pagamento</legend>
          {p.paymentMethods.map((m) => (
            <label key={m} className="flex min-h-12 cursor-pointer items-center gap-3 rounded-md border border-line bg-field px-4 text-14 has-checked:border-brand has-checked:bg-brand-subtle">
              <input type="radio" name="pagamento" value={m} checked={metodo === m} onChange={() => setMetodo(m)} className="size-4 accent-brand" />
              {METODOS[m]}
            </label>
          ))}
        </fieldset>
      </Cartao>

      <CaixaInfo icon={<ShieldCheck className="size-4" />}>
        Pagamento de teste (sandbox), sem dinheiro real. O valor fica retido pelo Steely e só vai para o vendedor depois da entrega e de {p.custodyDays} dias de garantia.
      </CaixaInfo>

      {precoMudou && (
        <CaixaInfo tom="danger" role="alert">
          <span className="text-fg">O preço mudou. Confira o novo total antes de pagar.</span>
        </CaixaInfo>
      )}
      {finalizar.isError && !precoMudou && (
        <CaixaInfo tom="danger" role="alert">
          <span className="text-fg">{mensagemDeErro(finalizar.error)}</span>
        </CaixaInfo>
      )}

      <div className="flex flex-col-reverse gap-3 md:flex-row md:justify-end">
        <Button asChild variant="secondary">
          <Link to={`/anuncios/${anuncioId}`}>Cancelar</Link>
        </Button>
        <Button loading={finalizar.isPending} onClick={confirmar}>
          Pagar {preco(total)}
        </Button>
      </div>
    </div>
  )
}

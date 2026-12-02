import { useState, type FormEvent } from 'react'
import { ArrowDownToLine, ArrowUpFromLine, Coins, Wallet } from 'lucide-react'
import { useCarteira, useDepositar, useExtrato, useLotesMoeda, useSacar } from '@/api/negocios'
import { mensagemDeErro } from '@/api/erros'
import type { Categoria, Lancamento } from '@/api/contratos'
import { centavosDe, preco } from '@/lib/anuncios'
import { dataCurta, numeroInteiro } from '@/lib/formatar'
import { avisar } from '@/stores/avisos'
import { MetaPagina } from '@/components/MetaPagina'
import { Button } from '@/components/ui/Button'
import { CampoTexto } from '@/components/ui/Campo'
import { CaixaInfo, Cartao, Etiqueta } from '@/components/ui/Exibicao'
import { Modal } from '@/components/ui/Modal'
import { Carregando } from '@/components/ui/Spinner'
import { cn } from '@/lib/cn'

const FILTROS: Array<{ valor: Categoria | undefined; rotulo: string }> = [
  { valor: undefined, rotulo: 'Tudo' },
  { valor: 'GANHO', rotulo: 'Ganhos' },
  { valor: 'GASTO', rotulo: 'Gastos' },
  { valor: 'BLOQUEIO', rotulo: 'Bloqueios' },
]

function Movimento({ l }: { l: Lancamento }) {
  const moedas = l.currency === 'COINS'
  const valor = moedas ? `${l.amount > 0 ? '+' : ''}${numeroInteiro(l.amount)} moedas` : `${l.amount < 0 ? '−' : '+'} ${preco(Math.abs(l.amount))}`
  return (
    <li className="flex items-center justify-between gap-3 py-3">
      <div className="min-w-0">
        <p className="truncate text-14 font-semibold">{l.description}</p>
        <p className="text-11 font-medium text-muted">
          {dataCurta(l.createdAt)}
          {l.lotExpiresAt ? ` · expira em ${dataCurta(l.lotExpiresAt)}` : ''}
        </p>
      </div>
      <div className="flex shrink-0 flex-col items-end gap-1">
        <span className={cn('font-title text-15 font-bold', l.amount < 0 ? 'text-fg' : 'text-brand')}>{valor}</span>
        {l.category === 'BLOQUEIO' && <Etiqueta tom="muted">Em custódia</Etiqueta>}
      </div>
    </li>
  )
}

function DialogoValor({ titulo, aberto, aoMudar, aoConfirmar, carregando, rotuloBotao, aviso, maximoCentavos }: {
  titulo: string
  aberto: boolean
  aoMudar: (v: boolean) => void
  aoConfirmar: (centavos: number) => void
  carregando: boolean
  rotuloBotao: string
  aviso?: string
  /** Limite do valor (saldo disponível no saque). Com 0, o diálogo explica e não deixa enviar. */
  maximoCentavos?: number
}) {
  const [erro, setErro] = useState<string | null>(null)
  const semSaldo = maximoCentavos === 0
  function enviar(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const centavos = centavosDe(String(new FormData(e.currentTarget).get('valor') ?? ''))
    if (!centavos) return setErro('Informe um valor maior que zero.')
    if (maximoCentavos !== undefined && centavos > maximoCentavos) return setErro(`O valor passa do saldo disponível (${preco(maximoCentavos)}).`)
    setErro(null)
    aoConfirmar(centavos)
  }
  return (
    <Modal
      aberto={aberto}
      aoMudar={(v) => {
        if (!v) setErro(null)
        aoMudar(v)
      }}
      titulo={titulo}
      descricao={aviso}
    >
      <form onSubmit={enviar} noValidate className="flex flex-col gap-4">
        {semSaldo && <CaixaInfo>Você ainda não tem saldo para sacar. O valor das vendas entra aqui depois que a entrega é confirmada.</CaixaInfo>}
        <CampoTexto label="Valor (R$)" name="valor" required inputMode="decimal" placeholder="0,00" disabled={semSaldo} error={erro ?? undefined} onChange={() => erro && setErro(null)} />
        <Button type="submit" full loading={carregando} disabled={semSaldo}>
          {rotuloBotao}
        </Button>
      </form>
    </Modal>
  )
}

/** Carteira (EDTS-411): saldo em moedas e em reais simulados, extrato com filtros e lotes de moedas. */
export default function CarteiraPage() {
  const carteira = useCarteira()
  const [filtro, setFiltro] = useState<Categoria | undefined>(undefined)
  const extrato = useExtrato(filtro)
  const lotes = useLotesMoeda()
  const depositar = useDepositar()
  const sacar = useSacar()
  const [dialogo, setDialogo] = useState<'depositar' | 'sacar' | null>(null)

  if (carteira.isPending) return <Carregando texto="Carregando sua carteira…" />
  if (carteira.isError) {
    return (
      <CaixaInfo tom="danger" role="alert">
        <span className="text-fg">{mensagemDeErro(carteira.error, 'Não foi possível carregar a carteira.')}</span>
      </CaixaInfo>
    )
  }

  const { coins, money, isFrozen } = carteira.data
  const itens = extrato.data?.pages.flatMap((p) => p.data) ?? []

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-6">
      <MetaPagina titulo="Carteira" privada />
      <header className="flex flex-col gap-1">
        <h1 className="font-title text-24 font-bold">Carteira</h1>
        <p className="text-14 text-muted">Suas moedas e o dinheiro simulado do Steely.</p>
      </header>

      {isFrozen && (
        <CaixaInfo tom="danger" role="alert">
          <span className="text-fg">Sua carteira está bloqueada temporariamente. Fale com o suporte pela Central de Ajuda.</span>
        </CaixaInfo>
      )}

      <div className="grid gap-4 md:grid-cols-2">
        <Cartao className="flex flex-col gap-3 p-5">
          <div className="flex items-center gap-2 text-13 font-semibold text-muted">
            <Coins aria-hidden="true" className="size-4 text-brand" /> Moedas
          </div>
          <p className="font-title text-24 font-bold">
            {numeroInteiro(coins.available)} <span className="text-14 font-medium text-muted">disponíveis</span>
          </p>
          <p className="text-13 text-muted">
            Valem cerca de {preco(coins.referenceValueCents)} em descontos. Moedas não são sacáveis.
          </p>
          {coins.pending > 0 && <p className="text-13 text-muted">{numeroInteiro(coins.pending)} a liberar após a garantia.</p>}
          {coins.expiringSoon.amount > 0 && (
            <CaixaInfo>
              {numeroInteiro(coins.expiringSoon.amount)} moedas expiram em {coins.expiringSoon.withinDays} dias.
            </CaixaInfo>
          )}
        </Cartao>

        <Cartao className="flex flex-col gap-3 p-5">
          <div className="flex items-center gap-2 text-13 font-semibold text-muted">
            <Wallet aria-hidden="true" className="size-4 text-brand" /> Dinheiro simulado
          </div>
          <p className="font-title text-24 font-bold">{preco(money.availableCents)}</p>
          <p className="text-13 text-muted">
            {preco(money.salesHeldCents)} de vendas em custódia · {preco(money.purchasesHeldCents)} de compras em custódia
          </p>
          <div className="mt-auto grid grid-cols-2 gap-2">
            <Button variant="secondary" size="sm" icon={<ArrowDownToLine aria-hidden="true" className="size-4" />} disabled={isFrozen} onClick={() => setDialogo('depositar')}>
              Depositar
            </Button>
            <Button variant="secondary" size="sm" icon={<ArrowUpFromLine aria-hidden="true" className="size-4" />} disabled={isFrozen} onClick={() => setDialogo('sacar')}>
              Sacar
            </Button>
          </div>
        </Cartao>
      </div>

      {lotes.data && lotes.data.data.length > 0 && (
        <Cartao className="flex flex-col gap-2 p-4">
          <h2 className="font-title text-16 font-medium">Lotes de moedas</h2>
          <p className="text-13 text-muted">As moedas mais antigas são usadas primeiro.</p>
          <ul className="flex flex-col divide-y divide-line text-13">
            {lotes.data.data.map((l) => (
              <li key={l.entryId} className="flex items-center justify-between py-2">
                <span>
                  {numeroInteiro(l.remainingAmount)} de {numeroInteiro(l.initialAmount)} moedas
                </span>
                <span className="text-muted">expira em {dataCurta(l.expiresAt)}</span>
              </li>
            ))}
          </ul>
        </Cartao>
      )}

      <section aria-labelledby="titulo-extrato" className="flex flex-col gap-3">
        <h2 id="titulo-extrato" className="font-title text-18 font-bold">
          Extrato
        </h2>
        <div role="group" aria-label="Filtrar extrato" className="flex flex-wrap gap-2">
          {FILTROS.map((f) => (
            <button
              key={f.rotulo}
              type="button"
              aria-pressed={filtro === f.valor}
              onClick={() => setFiltro(f.valor)}
              className="touch-target rounded-full border border-control bg-field px-4 text-13 font-semibold text-muted aria-pressed:border-brand aria-pressed:bg-brand aria-pressed:text-on-brand"
            >
              {f.rotulo}
            </button>
          ))}
        </div>

        {extrato.isPending ? (
          <Carregando texto="Carregando extrato…" />
        ) : extrato.isError ? (
          <CaixaInfo tom="danger" role="alert">
            <span className="text-fg">{mensagemDeErro(extrato.error, 'Não foi possível carregar o extrato.')}</span>
          </CaixaInfo>
        ) : itens.length === 0 ? (
          <p className="rounded-md border border-dashed border-line p-6 text-center text-14 text-muted">Nenhum movimento por aqui ainda.</p>
        ) : (
          <ul className="divide-y divide-line">
            {itens.map((l: Lancamento) => (
              <Movimento key={l.id} l={l} />
            ))}
          </ul>
        )}
        {extrato.hasNextPage && (
          <Button variant="secondary" className="self-center" loading={extrato.isFetchingNextPage} onClick={() => extrato.fetchNextPage()}>
            Carregar mais
          </Button>
        )}
      </section>

      <DialogoValor
        titulo="Depositar (simulado)"
        aberto={dialogo === 'depositar'}
        aoMudar={(v) => !v && setDialogo(null)}
        carregando={depositar.isPending}
        rotuloBotao="Depositar"
        aviso="Depósito de teste: nenhum dinheiro real é movimentado."
        aoConfirmar={(centavos) =>
          depositar.mutate(
            { amountCents: centavos, method: 'PIX_SANDBOX' },
            {
              onSuccess: () => {
                avisar('Depósito simulado concluído.')
                setDialogo(null)
              },
              onError: (e) => avisar(mensagemDeErro(e), 'erro'),
            },
          )
        }
      />
      <DialogoValor
        titulo="Sacar (simulado)"
        aberto={dialogo === 'sacar'}
        aoMudar={(v) => !v && setDialogo(null)}
        carregando={sacar.isPending}
        rotuloBotao="Sacar"
        aviso={`Saldo disponível: ${preco(money.availableCents)}.`}
        maximoCentavos={money.availableCents}
        aoConfirmar={(centavos) =>
          sacar.mutate(
            { amountCents: centavos },
            {
              onSuccess: () => {
                avisar('Saque simulado concluído.')
                setDialogo(null)
              },
              onError: (e) => avisar(mensagemDeErro(e), 'erro'),
            },
          )
        }
      />
    </div>
  )
}

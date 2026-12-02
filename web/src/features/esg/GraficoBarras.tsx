import { useId } from 'react'
import { Bar, BarChart, CartesianGrid, Rectangle, ResponsiveContainer, Tooltip, XAxis, YAxis, type BarShapeProps } from 'recharts'
import { Cartao } from '@/components/ui/Exibicao'

export type Barra = { rotulo: string; nome: string; valor: number }

type Props = {
  titulo: string
  periodo?: string
  dados: Barra[]
  unidade: string
  /** `colunas` para evolução no tempo; `linhas` para comparar categorias com nomes longos. */
  forma?: 'colunas' | 'linhas'
  /** Destaca a última coluna (o mês corrente), como no protótipo 050. */
  destacarUltimo?: boolean
}

const valorBr = (v: number) => v.toLocaleString('pt-BR', { maximumFractionDigits: 2 })
const EIXO = { fill: 'var(--st-text-muted)', fontSize: 11 }

function Dica({ active, payload, unidade }: { active?: boolean; payload?: ReadonlyArray<{ payload?: unknown }>; unidade: string }) {
  const barra = payload?.[0]?.payload as Barra | undefined
  if (!active || !barra) return null
  return (
    <div className="rounded-sm border border-control bg-app px-3 py-2">
      <p className="text-11 font-medium text-muted">{barra.nome}</p>
      <p className="text-14 font-semibold text-fg">
        {valorBr(barra.valor)} {unidade}
      </p>
    </div>
  )
}

/**
 * Gráfico de barras de uma série só (uma cor, sem legenda: o título nomeia a série). Passar o
 * mouse ou usar as setas mostra o valor; a tabela abaixo traz os mesmos dados em texto.
 */
export function GraficoBarras({ titulo, periodo, dados, unidade, forma = 'colunas', destacarUltimo }: Props) {
  const id = useId()
  const linhas = forma === 'linhas'
  const barra = (p: BarShapeProps) => <Rectangle {...p} fillOpacity={destacarUltimo && p.index !== dados.length - 1 ? 0.6 : 1} />

  return (
    <Cartao aria-labelledby={id} className="flex min-w-0 flex-col gap-3 p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id={id} className="text-15 font-semibold">
          {titulo}
        </h2>
        {periodo && <p className="text-11 font-medium text-muted">{periodo}</p>}
      </div>
      <div className="min-w-0">
        <ResponsiveContainer width="100%" height={linhas ? Math.max(120, dados.length * 40 + 32) : 200} initialDimension={{ width: 320, height: 200 }}>
          <BarChart data={dados} layout={linhas ? 'vertical' : 'horizontal'} margin={{ top: 4, right: 8, bottom: 0, left: 0 }} title={titulo}>
            <CartesianGrid stroke="var(--st-border-default)" vertical={linhas} horizontal={!linhas} />
            {linhas ? (
              <>
                <XAxis type="number" tick={EIXO} tickLine={false} axisLine={false} tickFormatter={(v: number) => v.toLocaleString('pt-BR', { notation: 'compact' })} />
                <YAxis type="category" dataKey="rotulo" width={112} tick={EIXO} tickLine={false} axisLine={false} />
              </>
            ) : (
              <>
                <XAxis dataKey="rotulo" tick={EIXO} tickLine={false} axisLine={false} interval="preserveStartEnd" />
                <YAxis width={44} tick={EIXO} tickLine={false} axisLine={false} tickFormatter={(v: number) => v.toLocaleString('pt-BR', { notation: 'compact' })} />
              </>
            )}
            <Tooltip cursor={{ fill: 'var(--st-bg-muted-soft)', stroke: 'none' }} content={<Dica unidade={unidade} />} isAnimationActive={false} />
            <Bar dataKey="valor" fill="var(--st-bg-brand)" shape={barra} radius={linhas ? [0, 4, 4, 0] : [4, 4, 0, 0]} maxBarSize={linhas ? 20 : 36} isAnimationActive={false} />
          </BarChart>
        </ResponsiveContainer>
      </div>
      <details className="text-13">
        <summary className="flex min-h-11 cursor-pointer items-center text-muted">Ver dados em tabela</summary>
        <table className="w-full text-left">
          <caption className="sr-only">{titulo}</caption>
          <thead>
            <tr className="text-muted">
              <th scope="col" className="py-1 font-medium">
                Item
              </th>
              <th scope="col" className="py-1 text-right font-medium">
                {unidade}
              </th>
            </tr>
          </thead>
          <tbody>
            {dados.map((d) => (
              <tr key={d.nome} className="border-t border-line">
                <th scope="row" className="py-1.5 font-medium">
                  {d.nome}
                </th>
                <td className="py-1.5 text-right tabular-nums">{valorBr(d.valor)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </Cartao>
  )
}

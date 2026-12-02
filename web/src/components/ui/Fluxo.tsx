import type { ComponentProps, ReactNode } from 'react'
import { Link } from 'react-router'
import { Check, ChevronLeft } from 'lucide-react'
import { cn } from '@/lib/cn'

/** Peças das telas de fluxo (032 a 037, 049 e 051): topo com voltar, opção (.opt) e etapas. */

export function CabecalhoTela({ titulo, voltar, rotuloVoltar, subtitulo, acao }: { titulo: string; voltar: string; rotuloVoltar: string; subtitulo?: ReactNode; acao?: ReactNode }) {
  return (
    <header className="flex flex-wrap items-center gap-3">
      <Link to={voltar} aria-label={rotuloVoltar} className="touch-target flex items-center justify-center rounded-sm border border-line hover:border-control">
        <ChevronLeft aria-hidden="true" className="size-4" />
      </Link>
      {/* Largura mínima do título: no celular, a ação passa para a linha de baixo. */}
      <div className="min-w-0 flex-1 basis-52">
        <h1 className="font-title text-24 font-bold">{titulo}</h1>
        {subtitulo && <p className="text-14 text-muted">{subtitulo}</p>}
      </div>
      {acao}
    </header>
  )
}

/** Opção de escolha única em cartão (.opt dos protótipos). Agrupe em um <fieldset> com <legend>. */
export function Opcao({ children, detalhe, className, ...input }: ComponentProps<'input'> & { detalhe?: ReactNode }) {
  return (
    <label className={cn('flex min-h-12 cursor-pointer items-center gap-3 rounded-md border border-line bg-field px-4 py-2 has-checked:border-brand has-checked:bg-brand-subtle', className)}>
      <input type="radio" className="size-4 shrink-0 accent-brand" {...input} />
      <span className="flex flex-col">
        <span className="text-14 font-semibold">{children}</span>
        {detalhe && <span className="text-11 font-medium text-muted">{detalhe}</span>}
      </span>
    </label>
  )
}

export function Legenda({ children, obrigatorio }: { children: ReactNode; obrigatorio?: boolean }) {
  return (
    <legend className="mb-2 text-13 text-muted">
      {children}
      {obrigatorio && (
        <>
          <span aria-hidden="true" className="text-danger">
            {' '}*
          </span>
          <span className="sr-only"> (obrigatório)</span>
        </>
      )}
    </legend>
  )
}

export type Etapa = { titulo: string; detalhe: string; estado: 'feita' | 'atual' | 'pendente' }

const TEXTO_ESTADO = { feita: 'concluída', atual: 'em andamento', pendente: 'pendente' }

/** Acompanhamento em etapas (telas 033 e 035). O estado também é anunciado em texto. */
export function Etapas({ etapas, rotulo }: { etapas: Etapa[]; rotulo: string }) {
  return (
    <ol aria-label={rotulo} className="flex flex-col">
      {etapas.map((e, i) => (
        <li key={e.titulo} aria-current={e.estado === 'atual' ? 'step' : undefined} className="flex gap-3">
          <span aria-hidden="true" className="flex flex-col items-center">
            <span
              className={cn(
                'flex size-6 shrink-0 items-center justify-center rounded-full border-2',
                e.estado === 'feita' && 'border-brand bg-brand text-on-brand',
                e.estado === 'atual' && 'border-brand',
                e.estado === 'pendente' && 'border-line',
              )}
            >
              {e.estado === 'feita' && <Check className="size-3.5" strokeWidth={3} />}
              {e.estado === 'atual' && <span className="size-2.5 rounded-full bg-brand" />}
            </span>
            {i < etapas.length - 1 && <span className={cn('w-0.5 flex-1', e.estado === 'feita' ? 'bg-brand' : 'bg-raised')} />}
          </span>
          <span className={cn('flex flex-col', i < etapas.length - 1 && 'pb-4')}>
            <span className={cn('text-14 font-semibold', e.estado === 'pendente' && 'text-muted')}>
              {e.titulo}
              <span className="sr-only"> ({TEXTO_ESTADO[e.estado]})</span>
            </span>
            <span className="text-11 font-medium text-muted">{e.detalhe}</span>
          </span>
        </li>
      ))}
    </ol>
  )
}

/** Ações do fim da tela (.footer): empilhadas no celular, lado a lado a partir de 768 px. */
export function Rodape({ children }: { children: ReactNode }) {
  return <div className="flex flex-col-reverse gap-3 md:flex-row md:justify-end">{children}</div>
}

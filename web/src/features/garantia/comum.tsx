import { useState, type FormEvent } from 'react'
import { Package } from 'lucide-react'
import { useAbrirDenuncia, type MotivoDenuncia, type StatusDenuncia, type StatusDisputa } from '@/api/garantia'
import { mensagemDeErro } from '@/api/erros'
import type { Pedido } from '@/api/contratos'
import { preco } from '@/lib/anuncios'
import { dataCurta } from '@/lib/formatar'
import { avisar } from '@/stores/avisos'
import { Button } from '@/components/ui/Button'
import { CampoArea, RotuloCampo, classeEntrada } from '@/components/ui/Campo'
import { CaixaInfo, Cartao, IconeEmCaixa } from '@/components/ui/Exibicao'
import { Modal } from '@/components/ui/Modal'

export const ROTULO_DISPUTA: Record<StatusDisputa, string> = {
  ABERTA: 'Aberta',
  EM_MEDIACAO: 'Em mediação',
  EM_ANALISE_TECNICA: 'Em análise técnica',
  AGUARDANDO_DUPLA_APROVACAO: 'Aguardando segunda aprovação',
  RESOLVIDA_COMPRADOR: 'Resolvida a favor do comprador',
  RESOLVIDA_VENDEDOR: 'Resolvida a favor do vendedor',
  ENCERRADA: 'Encerrada',
}

export const disputaResolvida = (s: StatusDisputa) => s === 'RESOLVIDA_COMPRADOR' || s === 'RESOLVIDA_VENDEDOR' || s === 'ENCERRADA'
export const tomDisputa = (s: StatusDisputa) => (s.startsWith('RESOLVIDA') ? 'brand' : s === 'ENCERRADA' ? 'muted' : 'danger')

export const MOTIVOS: Record<MotivoDenuncia, string> = {
  ANUNCIO_FALSO: 'Anúncio falso ou enganoso',
  GOLPE: 'Golpe ou tentativa de fraude',
  CONDUTA_INADEQUADA: 'Conduta inadequada',
  SPAM: 'Spam',
  OUTRO: 'Outro motivo',
}

export const ROTULO_DENUNCIA: Record<StatusDenuncia, string> = {
  ABERTA: 'Em análise',
  EM_ANALISE: 'Em análise',
  PROCEDENTE: 'Procedente',
  IMPROCEDENTE: 'Improcedente',
}

/** Protocolo exibido ao usuário: o identificador da API (de um UUID, só o primeiro bloco). */
export const protocolo = (id: string) => (id.length > 20 ? id.slice(0, 8) : id).toUpperCase()

export function ErroCaixa({ erro, titulo }: { erro: unknown; titulo: string }) {
  return (
    <CaixaInfo tom="danger" role="alert">
      <span className="text-fg">
        {titulo} {mensagemDeErro(erro)}
      </span>
    </CaixaInfo>
  )
}

/** Cartão do item negociado no topo das telas 032, 036 e 037. */
export function CartaoPedido({ pedido, detalhe, mostrarValor }: { pedido: Pedido; detalhe?: string; mostrarValor?: boolean }) {
  return (
    <Cartao className="flex items-center gap-3 p-4">
      <IconeEmCaixa className="size-12">
        <Package className="size-5" />
      </IconeEmCaixa>
      <div className="min-w-0 flex-1">
        <p className="font-semibold">{pedido.offerTitle}</p>
        <p className="text-13 text-muted">
          Pedido {pedido.number}
          {detalhe ? ` · ${detalhe}` : pedido.deliveredAt ? ` · entregue em ${dataCurta(pedido.deliveredAt)}` : ''}
        </p>
      </div>
      {mostrarValor && <p className="font-title text-16 font-bold text-brand">{preco(pedido.paidCents)}</p>}
    </Cartao>
  )
}

/** Realizar denúncia (tela 057, STY049). Usada no anúncio, no pedido e na disputa. */
export function DenunciarDialog({ usuarioId, pedidoId, aberto, aoMudar }: { usuarioId: string; pedidoId?: string; aberto: boolean; aoMudar: (v: boolean) => void }) {
  const denunciar = useAbrirDenuncia()
  const [motivo, setMotivo] = useState<MotivoDenuncia>('GOLPE')
  const [erroDescricao, setErroDescricao] = useState('')

  function enviar(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const f = new FormData(e.currentTarget)
    const descricao = String(f.get('descricao') ?? '').trim()
    if (descricao.length < 10) return setErroDescricao('Descreva o motivo com pelo menos 10 caracteres.')
    setErroDescricao('')
    const evidencias = String(f.get('evidencias') ?? '')
      .split('\n')
      .map((u) => u.trim())
      .filter(Boolean)
    if (evidencias.length > 10) return avisar('Envie no máximo 10 links de evidência.', 'erro')
    denunciar.mutate(
      { reportedUserId: usuarioId, reason: motivo, description: descricao, evidenceUrls: evidencias, orderId: pedidoId },
      {
        onSuccess: (d) => {
          avisar(`Denúncia enviada. Protocolo ${protocolo(d.id)}. A moderação vai analisar.`)
          aoMudar(false)
        },
        onError: (er) => avisar(mensagemDeErro(er), 'erro'),
      },
    )
  }

  return (
    <Modal aberto={aberto} aoMudar={aoMudar} titulo="Denunciar" descricao="Sua identidade não é revelada à pessoa denunciada (STY049-RN03).">
      <form onSubmit={enviar} noValidate className="flex flex-col gap-4">
        <div className="flex flex-col gap-2">
          <RotuloCampo htmlFor="motivo-denuncia" label="Motivo" required />
          <select id="motivo-denuncia" value={motivo} onChange={(e) => setMotivo(e.target.value as MotivoDenuncia)} className={classeEntrada}>
            {(Object.keys(MOTIVOS) as MotivoDenuncia[]).map((m) => (
              <option key={m} value={m} className="bg-surface">
                {MOTIVOS[m]}
              </option>
            ))}
          </select>
        </div>
        <CampoArea label="Descreva o que aconteceu" name="descricao" required rows={4} maxLength={2000} error={erroDescricao || undefined} />
        <CampoArea label="Links de evidências (opcional, um por linha)" name="evidencias" rows={2} />
        <Button type="submit" variant="danger" loading={denunciar.isPending}>
          Enviar denúncia
        </Button>
      </form>
    </Modal>
  )
}

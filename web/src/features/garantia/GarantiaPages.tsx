import { useState, type FormEvent } from 'react'
import { Link, useNavigate, useParams } from 'react-router'
import { Check, FileText, ShieldAlert, X } from 'lucide-react'
import { usePedido } from '@/api/negocios'
import { useSessao } from '@/api/auth'
import {
  useAbrirDenuncia, useAbrirGarantia, useDecidirArbitragem, useDecidirDenuncia, useDecisaoArbitragem, useDisputa, useDisputas, useEnviarLaudo,
  useEscalonar, useFilaArbitragem, useFilaDenuncias, useLaudos, useMeuPapel, useMinhasDenuncias, useSancionar,
  type Denuncia, type Disputa, type MotivoDenuncia, type StatusDisputa,
} from '@/api/garantia'
import { mensagemDeErro } from '@/api/erros'
import { ApiError } from '@/api/http'
import { dataCurta, haQuanto } from '@/lib/formatar'
import { avisar } from '@/stores/avisos'
import { MetaPagina } from '@/components/MetaPagina'
import { Button } from '@/components/ui/Button'
import { CampoArea, CampoTexto, RotuloCampo, classeEntrada } from '@/components/ui/Campo'
import { CaixaInfo, Cartao, Etiqueta } from '@/components/ui/Exibicao'
import { Modal } from '@/components/ui/Modal'
import { Carregando } from '@/components/ui/Spinner'

const ROTULO_DISPUTA: Record<StatusDisputa, string> = {
  ABERTA: 'Aberta',
  EM_MEDIACAO: 'Em mediação',
  EM_ANALISE_TECNICA: 'Em análise técnica',
  AGUARDANDO_DUPLA_APROVACAO: 'Aguardando segunda aprovação',
  RESOLVIDA_COMPRADOR: 'Resolvida a favor do comprador',
  RESOLVIDA_VENDEDOR: 'Resolvida a favor do vendedor',
  ENCERRADA: 'Encerrada',
}
const tomDisputa = (s: StatusDisputa) => (s.startsWith('RESOLVIDA') ? 'brand' : s === 'ENCERRADA' ? 'muted' : 'danger')

const MOTIVOS: Record<MotivoDenuncia, string> = {
  ANUNCIO_FALSO: 'Anúncio falso ou enganoso',
  GOLPE: 'Golpe ou tentativa de fraude',
  CONDUTA_INADEQUADA: 'Conduta inadequada',
  SPAM: 'Spam',
  OUTRO: 'Outro motivo',
}

function ErroCaixa({ erro, titulo }: { erro: unknown; titulo: string }) {
  return (
    <CaixaInfo tom="danger" role="alert">
      <span className="text-fg">
        {titulo} {mensagemDeErro(erro)}
      </span>
    </CaixaInfo>
  )
}

/** Pedir garantia (STY031): descrição do problema; a entrega precisa ter acontecido há no máximo 7 dias. */
export default function GarantiaPage() {
  const { id = '' } = useParams()
  const navigate = useNavigate()
  const pedido = usePedido(id)
  const abrir = useAbrirGarantia()
  const [descricao, setDescricao] = useState('')

  if (pedido.isPending) return <Carregando texto="Carregando pedido…" />
  if (pedido.isError) return <ErroCaixa erro={pedido.error} titulo="Não foi possível abrir o pedido." />
  const p = pedido.data

  function enviar(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (descricao.trim().length < 10) return avisar('Descreva o problema com pelo menos 10 caracteres.', 'erro')
    abrir.mutate(
      { orderId: p.id, descricao: descricao.trim() },
      {
        onSuccess: (d) => {
          avisar('Pedido de garantia aberto. O vendedor tem 3 dias para responder.')
          navigate(`/disputas/${d.id}`, { replace: true })
        },
        onError: (er) => avisar(mensagemDeErro(er), 'erro'),
      },
    )
  }

  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-6">
      <MetaPagina titulo="Pedir garantia" privada />
      <header className="flex flex-col gap-1">
        <h1 className="font-title text-24 font-bold">Pedir garantia</h1>
        <p className="text-14 text-muted">{p.offerTitle} · {p.number}</p>
      </header>
      {p.status !== 'IN_CUSTODY' ? (
        <CaixaInfo tom="danger">
          <span className="text-fg">A garantia só pode ser pedida depois da entrega, durante a garantia de 7 dias.</span>
        </CaixaInfo>
      ) : (
        <CaixaInfo icon={<ShieldAlert className="size-4" />}>
          Use a garantia se o item não for o que foi anunciado. Você poderá enviar relato, vídeo, número de série e fotos depois de abrir o pedido.
        </CaixaInfo>
      )}
      <form onSubmit={enviar} className="flex flex-col gap-4">
        <CampoArea label="O que aconteceu?" required rows={5} maxLength={2000} value={descricao} onChange={(e) => setDescricao(e.target.value)} hint="Mínimo de 10 caracteres." />
        <Button type="submit" loading={abrir.isPending} disabled={p.status !== 'IN_CUSTODY'}>
          Abrir pedido de garantia
        </Button>
      </form>
      <Link to={`/pedidos/${p.id}`} className="text-13 font-semibold text-brand hover:underline">
        Voltar ao pedido
      </Link>
    </div>
  )
}

/** Lista de disputas e denúncias enviadas (EDTS-470). */
export function DisputasPage() {
  const disputas = useDisputas()
  const denuncias = useMinhasDenuncias()
  const { data: usuario } = useSessao()
  const papel = useMeuPapel()
  const lista = disputas.data ?? []
  const moderador = papel.data?.role === 'MODERATOR'

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-8">
      <MetaPagina titulo="Disputas e denúncias" privada />
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex flex-col gap-1">
          <h1 className="font-title text-24 font-bold">Disputas e denúncias</h1>
          <p className="text-14 text-muted">Acompanhe garantias, reclamações e denúncias que você abriu.</p>
        </div>
        {moderador && (
          <Button asChild variant="secondary" size="sm">
            <Link to="/moderacao">Área de moderação</Link>
          </Button>
        )}
      </header>

      <section aria-labelledby="titulo-disputas" className="flex flex-col gap-3">
        <h2 id="titulo-disputas" className="font-title text-18 font-bold">
          Garantias e reclamações
        </h2>
        {disputas.isPending ? (
          <Carregando texto="Carregando disputas…" />
        ) : disputas.isError ? (
          <ErroCaixa erro={disputas.error} titulo="Não foi possível carregar as disputas." />
        ) : lista.length === 0 ? (
          <p className="rounded-md border border-dashed border-line p-6 text-center text-14 text-muted">Nenhuma disputa por aqui.</p>
        ) : (
          <ul className="flex flex-col gap-3">
            {lista.map((d: Disputa) => (
              <li key={d.id}>
                <Link to={`/disputas/${d.id}`} className="flex flex-col gap-2 rounded-md border border-line bg-surface p-4 hover:border-control">
                  <div className="flex items-center justify-between gap-3">
                    <span className="text-11 font-medium text-muted">{d.reason === 'DEVOLUCAO' ? 'Garantia' : 'Reclamação'} · {d.id}</span>
                    <Etiqueta tom={tomDisputa(d.status)}>{ROTULO_DISPUTA[d.status]}</Etiqueta>
                  </div>
                  <p className="line-clamp-2 text-14">{d.description}</p>
                  <p className="text-11 font-medium text-muted">
                    {d.openedBy === usuario?.id ? 'Você abriu' : 'Aberta contra você'} · {haQuanto(d.createdAt)}
                  </p>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section aria-labelledby="titulo-denuncias" className="flex flex-col gap-3">
        <h2 id="titulo-denuncias" className="font-title text-18 font-bold">
          Minhas denúncias
        </h2>
        {denuncias.isPending ? (
          <Carregando texto="Carregando denúncias…" />
        ) : (denuncias.data ?? []).length === 0 ? (
          <p className="text-14 text-muted">Você não denunciou ninguém.</p>
        ) : (
          <ul className="flex flex-col divide-y divide-line rounded-md border border-line bg-surface">
            {(denuncias.data ?? []).map((d: Denuncia) => (
              <li key={d.id} className="flex items-center justify-between gap-3 p-4">
                <div>
                  <p className="text-14 font-semibold">{MOTIVOS[d.reason as MotivoDenuncia]}</p>
                  <p className="text-13 text-muted">{haQuanto(d.createdAt)}</p>
                </div>
                <Etiqueta tom={d.status === 'PROCEDENTE' ? 'brand' : d.status === 'IMPROCEDENTE' ? 'muted' : 'danger'}>
                  {d.status === 'ABERTA' ? 'Em análise' : d.status === 'PROCEDENTE' ? 'Procedente' : d.status === 'IMPROCEDENTE' ? 'Improcedente' : 'Em análise'}
                </Etiqueta>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  )
}

/** Disputa (EDTS-470): status, prazo, laudos e escalonamento. */
export function DisputaPage() {
  const { id = '' } = useParams()
  const { data: usuario } = useSessao()
  const disputa = useDisputa(id)
  const laudos = useLaudos(id)
  const enviar = useEnviarLaudo(id)
  const escalonar = useEscalonar(id)
  const decisao = useDecisaoArbitragem(id)
  const [formulario, setFormulario] = useState(false)
  const papel = useMeuPapel()

  if (disputa.isPending) return <Carregando texto="Carregando disputa…" />
  if (disputa.isError) return <ErroCaixa erro={disputa.error} titulo="Não foi possível abrir a disputa." />
  const d = disputa.data
  const ehComprador = usuario?.id === d.buyerId
  const aberta = !d.status.startsWith('RESOLVIDA') && d.status !== 'ENCERRADA'

  function submeter(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const f = new FormData(e.currentTarget)
    const fotos = String(f.get('fotos') ?? '')
      .split('\n')
      .map((u) => u.trim())
      .filter(Boolean)
    enviar.mutate(
      {
        relato: String(f.get('relato') ?? '').trim(),
        videoUrl: String(f.get('video') ?? '').trim(),
        serialNumberInformed: String(f.get('serie') ?? '').trim(),
        photoUrls: fotos,
      },
      {
        onSuccess: () => {
          avisar('Laudo enviado.')
          setFormulario(false)
        },
        onError: (er) => {
          if (er instanceof ApiError && er.code === 'EVIDENCE_INCOMPLETE') avisar('Preencha pelo menos um campo: relato, vídeo, número de série ou fotos.', 'erro')
          else avisar(mensagemDeErro(er), 'erro')
        },
      },
    )
  }

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-6">
      <MetaPagina titulo={`Disputa ${d.id}`} privada />
      <header className="flex flex-col gap-2">
        <p className="text-11 font-medium text-muted">{d.reason === 'DEVOLUCAO' ? 'Garantia' : 'Reclamação'} · {d.id}</p>
        <h1 className="font-title text-24 font-bold">Disputa</h1>
        <Etiqueta tom={tomDisputa(d.status)}>{ROTULO_DISPUTA[d.status]}</Etiqueta>
      </header>

      <Cartao className="flex flex-col gap-3 p-5">
        <p className="text-14">{d.description}</p>
        {aberta && (
          <p className="text-13 text-muted">
            Prazo de resposta do vendedor: {dataCurta(d.responseDeadline)}. Depois disso, o caso vai para a mesa de arbitragem.
          </p>
        )}
        {d.resolutionNotes && <p className="text-13 text-brand">Resultado: {d.resolutionNotes}</p>}
        {aberta && !ehComprador && d.escalationLevel === 0 && (
          <Button variant="secondary" size="sm" loading={escalonar.isPending} onClick={() => escalonar.mutate(undefined, { onSuccess: () => avisar('Pedido de segunda análise enviado.'), onError: (er) => avisar(mensagemDeErro(er), 'erro') })}>
            Pedir segunda análise
          </Button>
        )}
      </Cartao>

      <section aria-labelledby="titulo-laudos" className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 id="titulo-laudos" className="font-title text-18 font-bold">
            Laudos e evidências
          </h2>
          {aberta && ehComprador && !formulario && (
            <Button size="sm" icon={<FileText aria-hidden="true" className="size-4" />} onClick={() => setFormulario(true)}>
              Enviar laudo
            </Button>
          )}
        </div>

        {formulario && (
          <form onSubmit={submeter} className="flex flex-col gap-4 rounded-md border border-line bg-surface p-4">
            <CampoArea label="Relato do defeito" name="relato" rows={4} maxLength={2000} />
            <CampoTexto label="Link de vídeo (opcional)" name="video" type="url" maxLength={500} />
            <CampoTexto label="Número de série informado (opcional)" name="serie" maxLength={120} />
            <div className="flex flex-col gap-2">
              <RotuloCampo htmlFor="fotos" label="Links das fotos (um por linha, até 10)" />
              <textarea id="fotos" name="fotos" rows={3} className={classeEntrada} />
            </div>
            <div className="flex flex-col-reverse gap-3 md:flex-row md:justify-end">
              <Button variant="secondary" onClick={() => setFormulario(false)}>
                Cancelar
              </Button>
              <Button type="submit" loading={enviar.isPending}>
                Enviar laudo
              </Button>
            </div>
          </form>
        )}

        {laudos.isPending ? (
          <Carregando texto="Carregando laudos…" />
        ) : (laudos.data ?? []).length === 0 ? (
          <p className="text-14 text-muted">Nenhum laudo enviado ainda.</p>
        ) : (
          <ul className="flex flex-col gap-3">
            {(laudos.data ?? []).map((l) => (
              <li key={l.id}>
                <Cartao className="flex flex-col gap-2 p-4">
                  <p className="text-11 font-medium text-muted">
                    {l.submittedBy === usuario?.id ? 'Você' : 'Outra parte'} · {haQuanto(l.createdAt)}
                  </p>
                  {l.relato && <p className="text-14">{l.relato}</p>}
                  {l.serialNumberInformed && <p className="text-13 text-muted">Série: {l.serialNumberInformed}</p>}
                  {l.videoUrl && (
                    <a href={l.videoUrl} className="text-13 font-semibold text-brand hover:underline" rel="noopener noreferrer" target="_blank">
                      Ver vídeo<span className="sr-only"> (abre em nova aba)</span>
                    </a>
                  )}
                  {l.photoUrls.length > 0 && <p className="text-13 text-muted">{l.photoUrls.length} foto(s) anexada(s)</p>}
                </Cartao>
              </li>
            ))}
          </ul>
        )}
      </section>

      {decisao.data && (
        <CaixaInfo icon={<Check className="size-4" />}>
          <span className="text-fg">
            Decisão da mesa: {decisao.data.outcome === 'REFUND_BUYER' ? 'reembolso ao comprador' : 'valor liberado ao vendedor'}. {decisao.data.reason}
          </span>
        </CaixaInfo>
      )}
      {papel.data?.role === 'MODERATOR' && <Link to="/moderacao" className="text-13 font-semibold text-brand hover:underline">Ir para a moderação</Link>}
    </div>
  )
}

/** Formulário de garantia/reclamação usado no detalhe do pedido e no perfil (STY033). */
export function DenunciarDialog({ usuarioId, pedidoId, aberto, aoMudar }: { usuarioId: string; pedidoId?: string; aberto: boolean; aoMudar: (v: boolean) => void }) {
  const denunciar = useAbrirDenuncia()
  const [motivo, setMotivo] = useState<MotivoDenuncia>('GOLPE')

  function enviar(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const f = new FormData(e.currentTarget)
    const descricao = String(f.get('descricao') ?? '').trim()
    if (descricao.length < 10) return avisar('Descreva o motivo com pelo menos 10 caracteres.', 'erro')
    denunciar.mutate(
      { reportedUserId: usuarioId, reason: motivo, description: descricao, evidenceUrls: [], orderId: pedidoId },
      {
        onSuccess: () => {
          avisar('Denúncia enviada. A moderação vai analisar.')
          aoMudar(false)
        },
        onError: (er) => avisar(mensagemDeErro(er), 'erro'),
      },
    )
  }

  return (
    <Modal aberto={aberto} aoMudar={aoMudar} titulo="Denunciar" descricao="Sua identidade não é revelada à pessoa denunciada (STY033-RN03).">
      <form onSubmit={enviar} className="flex flex-col gap-4">
        <div className="flex flex-col gap-2">
          <RotuloCampo htmlFor="motivo-denuncia" label="Motivo" required />
          <select id="motivo-denuncia" value={motivo} onChange={(e) => setMotivo(e.target.value as MotivoDenuncia)} className={classeEntrada}>
            {(Object.keys(MOTIVOS) as MotivoDenuncia[]).map((m) => (
              <option key={m} value={m}>
                {MOTIVOS[m]}
              </option>
            ))}
          </select>
        </div>
        <CampoArea label="Descreva o que aconteceu" name="descricao" required rows={4} maxLength={2000} />
        <Button type="submit" variant="danger" loading={denunciar.isPending}>
          Enviar denúncia
        </Button>
      </form>
    </Modal>
  )
}

/** Mesa de moderação (EDTS-470): fila de arbitragem e de denúncias, com decisão e sanção. Só MODERATOR. */
export function ModeracaoPage() {
  const papel = useMeuPapel()
  const fila = useFilaArbitragem()
  const denuncias = useFilaDenuncias()
  const [aba, setAba] = useState<'arbitragem' | 'denuncias'>('arbitragem')

  if (papel.isPending) return <Carregando texto="Verificando acesso…" />
  if (papel.data?.role !== 'MODERATOR') {
    return (
      <div className="mx-auto flex max-w-xl flex-col items-start gap-4 py-10">
        <MetaPagina titulo="Moderação" privada />
        <CaixaInfo tom="danger">
          <span className="text-fg">Esta área é só para a equipe de moderação.</span>
        </CaixaInfo>
        <Button asChild variant="secondary">
          <Link to="/disputas">Voltar às disputas</Link>
        </Button>
      </div>
    )
  }

  return (
    <div className="mx-auto flex w-full max-w-4xl flex-col gap-6">
      <MetaPagina titulo="Moderação" privada />
      <header className="flex flex-col gap-1">
        <h1 className="font-title text-24 font-bold">Moderação</h1>
        <p className="text-14 text-muted">Decisões de arbitragem e denúncias. Toda decisão fica registrada.</p>
      </header>
      <div role="group" aria-label="Fila" className="flex gap-2">
        {(['arbitragem', 'denuncias'] as const).map((a) => (
          <button
            key={a}
            type="button"
            aria-pressed={aba === a}
            onClick={() => setAba(a)}
            className="touch-target rounded-full border border-control bg-field px-4 text-13 font-semibold text-muted aria-pressed:border-brand aria-pressed:bg-brand aria-pressed:text-on-brand"
          >
            {a === 'arbitragem' ? `Arbitragem (${fila.data?.length ?? 0})` : `Denúncias (${denuncias.data?.length ?? 0})`}
          </button>
        ))}
      </div>
      {aba === 'arbitragem' ? <FilaArbitragem disputas={fila.data ?? []} carregando={fila.isPending} /> : <FilaDenuncias denuncias={denuncias.data ?? []} carregando={denuncias.isPending} />}
    </div>
  )
}

function FilaArbitragem({ disputas, carregando }: { disputas: Disputa[]; carregando: boolean }) {
  if (carregando) return <Carregando />
  if (disputas.length === 0) return <p className="text-14 text-muted">Nenhuma disputa aguardando decisão.</p>
  return (
    <ul className="flex flex-col gap-3">
      {disputas.map((d) => (
        <li key={d.id}>
          <CasoArbitragem disputa={d} />
        </li>
      ))}
    </ul>
  )
}

function CasoArbitragem({ disputa }: { disputa: Disputa }) {
  const decidir = useDecidirArbitragem(disputa.id)
  const [aberto, setAberto] = useState(false)
  return (
    <Cartao className="flex flex-col gap-3 p-4">
      <div className="flex items-center justify-between gap-3">
        <p className="font-semibold">{disputa.reason === 'DEVOLUCAO' ? 'Garantia' : 'Reclamação'} · pedido {disputa.orderId}</p>
        <Etiqueta tom={tomDisputa(disputa.status)}>{ROTULO_DISPUTA[disputa.status]}</Etiqueta>
      </div>
      <p className="text-14 text-muted">{disputa.description}</p>
      <div className="flex flex-wrap gap-2">
        <Link to={`/disputas/${disputa.id}`} className="text-13 font-semibold text-brand hover:underline">
          Ver laudos
        </Link>
        <Button size="sm" onClick={() => setAberto(true)}>
          Decidir
        </Button>
      </div>
      <Modal aberto={aberto} aoMudar={setAberto} titulo="Decisão da mesa" descricao="Use a rubrica e o motivo. O resultado não pode ser desfeito.">
        <form
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault()
            const f = new FormData(e.currentTarget)
            const outcome = String(f.get('outcome')) as 'REFUND_BUYER' | 'RELEASE_SELLER'
            const motivo = String(f.get('motivo') ?? '').trim()
            if (motivo.length < 10) return avisar('O motivo precisa de pelo menos 10 caracteres.', 'erro')
            decidir.mutate(
              { outcome, motivo, rubrica: { laudoAnalisado: true } },
              {
                onSuccess: () => {
                  avisar('Decisão registrada.')
                  setAberto(false)
                },
                onError: (er) => avisar(mensagemDeErro(er), 'erro'),
              },
            )
          }}
        >
          <fieldset className="flex flex-col gap-2">
            <legend className="mb-2 text-13 text-muted">Resultado</legend>
            <label className="flex min-h-12 cursor-pointer items-center gap-3 rounded-md border border-line bg-field px-4 has-checked:border-brand">
              <input type="radio" name="outcome" value="REFUND_BUYER" defaultChecked className="size-4 accent-brand" /> Reembolsar o comprador
            </label>
            <label className="flex min-h-12 cursor-pointer items-center gap-3 rounded-md border border-line bg-field px-4 has-checked:border-brand">
              <input type="radio" name="outcome" value="RELEASE_SELLER" className="size-4 accent-brand" /> Liberar o valor ao vendedor
            </label>
          </fieldset>
          <CampoArea label="Motivo" name="motivo" required rows={4} maxLength={2000} />
          <Button type="submit" loading={decidir.isPending}>
            Registrar decisão
          </Button>
        </form>
      </Modal>
    </Cartao>
  )
}

function FilaDenuncias({ denuncias, carregando }: { denuncias: Denuncia[]; carregando: boolean }) {
  if (carregando) return <Carregando />
  if (denuncias.length === 0) return <p className="text-14 text-muted">Nenhuma denúncia aguardando análise.</p>
  return (
    <ul className="flex flex-col gap-3">
      {denuncias.map((d) => (
        <li key={d.id}>
          <CasoDenuncia denuncia={d} />
        </li>
      ))}
    </ul>
  )
}

function CasoDenuncia({ denuncia }: { denuncia: Denuncia }) {
  const decidir = useDecidirDenuncia(denuncia.id)
  const sancionar = useSancionar(denuncia.id)
  const [sancao, setSancao] = useState(false)
  return (
    <Cartao className="flex flex-col gap-3 p-4">
      <p className="font-semibold">{MOTIVOS[denuncia.reason as MotivoDenuncia]}</p>
      <p className="text-14 text-muted">{denuncia.description}</p>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" icon={<Check aria-hidden="true" className="size-4" />} loading={decidir.isPending} onClick={() => decidir.mutate({ procedente: true, motivo: 'Denúncia confirmada pela análise.' }, { onSuccess: () => avisar('Denúncia marcada como procedente.'), onError: (er) => avisar(mensagemDeErro(er), 'erro') })}>
          Procedente
        </Button>
        <Button size="sm" variant="secondary" icon={<X aria-hidden="true" className="size-4" />} loading={decidir.isPending} onClick={() => decidir.mutate({ procedente: false, motivo: 'Sem evidências suficientes para sancionar.' }, { onSuccess: () => avisar('Denúncia marcada como improcedente.'), onError: (er) => avisar(mensagemDeErro(er), 'erro') })}>
          Improcedente
        </Button>
        <Button size="sm" variant="danger" onClick={() => setSancao(true)}>
          Aplicar sanção
        </Button>
      </div>
      <Modal aberto={sancao} aoMudar={setSancao} titulo="Aplicar sanção" descricao="Só denúncias procedentes geram sanção. Banimento permanente exige dupla aprovação.">
        <form
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault()
            const f = new FormData(e.currentTarget)
            const tipo = String(f.get('tipo'))
            const motivo = String(f.get('motivo') ?? '').trim()
            const dias = Number(f.get('dias') ?? 0)
            if (motivo.length < 10) return avisar('O motivo precisa de pelo menos 10 caracteres.', 'erro')
            sancionar.mutate(
              { tipo: tipo as 'WARNING' | 'TEMP_SUSPENSION' | 'PERMANENT_BAN', motivo, diasSuspensao: tipo === 'TEMP_SUSPENSION' ? dias : undefined },
              {
                onSuccess: () => {
                  avisar('Sanção aplicada.')
                  setSancao(false)
                },
                onError: (er) => avisar(mensagemDeErro(er), 'erro'),
              },
            )
          }}
        >
          <div className="flex flex-col gap-2">
            <RotuloCampo htmlFor="tipo-sancao" label="Tipo" required />
            <select id="tipo-sancao" name="tipo" defaultValue="WARNING" className={classeEntrada}>
              <option value="WARNING">Advertência</option>
              <option value="TEMP_SUSPENSION">Suspensão temporária</option>
              <option value="PERMANENT_BAN">Banimento permanente</option>
            </select>
          </div>
          <CampoTexto label="Dias de suspensão (se houver)" name="dias" type="number" min={1} max={365} defaultValue={7} />
          <CampoArea label="Motivo" name="motivo" required rows={3} maxLength={2000} />
          <Button type="submit" variant="danger" loading={sancionar.isPending}>
            Aplicar
          </Button>
        </form>
      </Modal>
    </Cartao>
  )
}


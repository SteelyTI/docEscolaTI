import { useState, type FormEvent } from 'react'
import { Link, useParams } from 'react-router'
import { CalendarDays, Check, FileText, Lock, MessageCircle, TriangleAlert } from 'lucide-react'
import { usePedido } from '@/api/negocios'
import { useSessao } from '@/api/auth'
import {
  PAPEL_MODERADOR, useDisputa, useDisputas, useEnviarLaudo, useEscalonar, useLaudos, useMeuPapel, useMinhasDenuncias,
  type Disputa, type Laudo,
} from '@/api/garantia'
import { mensagemDeErro } from '@/api/erros'
import type { Pedido } from '@/api/contratos'
import { preco } from '@/lib/anuncios'
import { dataCurta, dataHora, haQuanto } from '@/lib/formatar'
import { useAgora } from '@/lib/useAgora'
import { avisar } from '@/stores/avisos'
import { MetaPagina } from '@/components/MetaPagina'
import { Button } from '@/components/ui/Button'
import { CampoArea, CampoTexto } from '@/components/ui/Campo'
import { CaixaInfo, Cartao, Etiqueta } from '@/components/ui/Exibicao'
import { CabecalhoTela, Etapas, Rodape, type Etapa } from '@/components/ui/Fluxo'
import { Carregando } from '@/components/ui/Spinner'
import { DenunciarDialog, ErroCaixa, MOTIVOS, ROTULO_DENUNCIA, ROTULO_DISPUTA, disputaResolvida, protocolo, tomDisputa } from './comum'

/** Lista de garantias e disputas, com o histórico de denúncias (tela 058). */
export default function DisputasPage() {
  const disputas = useDisputas()
  const denuncias = useMinhasDenuncias()
  const { data: usuario } = useSessao()
  const papel = useMeuPapel()
  const lista = disputas.data ?? []

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-8">
      <MetaPagina titulo="Disputas e denúncias" privada />
      <CabecalhoTela
        titulo="Disputas e denúncias"
        voltar="/perfil"
        rotuloVoltar="Voltar ao perfil"
        subtitulo="Acompanhe garantias, reclamações e denúncias que você abriu."
        acao={
          papel.data?.role === PAPEL_MODERADOR && (
            <Button asChild variant="secondary" size="sm">
              <Link to="/moderacao">Área de moderação</Link>
            </Button>
          )
        }
      />

      <section aria-labelledby="titulo-disputas" className="flex flex-col gap-3">
        <h2 id="titulo-disputas" className="font-title text-18 font-bold">
          Garantias e reclamações
        </h2>
        {disputas.isPending ? (
          <Carregando texto="Carregando disputas…" />
        ) : disputas.isError ? (
          <ErroCaixa erro={disputas.error} titulo="Não foi possível carregar as disputas." />
        ) : lista.length === 0 ? (
          <p className="rounded-md border border-dashed border-line p-6 text-center text-14 text-muted">
            Nenhuma disputa por aqui. Para pedir garantia, abra o pedido em{' '}
            <Link to="/pedidos" className="font-semibold text-brand hover:underline">
              Meus pedidos
            </Link>
            .
          </p>
        ) : (
          <ul className="flex flex-col gap-3">
            {lista.map((d) => (
              <li key={d.id}>
                <Link to={`/disputas/${d.id}`} className="flex flex-col gap-2 rounded-md border border-line bg-surface p-4 hover:border-control">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-11 font-medium text-muted">
                      {d.reason === 'DEVOLUCAO' ? 'Garantia' : 'Reclamação'} · {protocolo(d.id)}
                    </span>
                    <Etiqueta tom={tomDisputa(d.status)}>{ROTULO_DISPUTA[d.status]}</Etiqueta>
                  </div>
                  <p className="line-clamp-2 break-words text-14">{d.description}</p>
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
        ) : denuncias.isError ? (
          <ErroCaixa erro={denuncias.error} titulo="Não foi possível carregar as denúncias." />
        ) : (denuncias.data ?? []).length === 0 ? (
          <p className="text-14 text-muted">Você não denunciou ninguém.</p>
        ) : (
          <ul className="flex flex-col divide-y divide-line rounded-md border border-line bg-surface">
            {(denuncias.data ?? []).map((d) => (
              <li key={d.id} className="flex flex-col gap-2 p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-14 font-semibold">{MOTIVOS[d.reason]}</p>
                  <Etiqueta tom={d.status === 'PROCEDENTE' ? 'brand' : d.status === 'IMPROCEDENTE' ? 'muted' : 'danger'}>{ROTULO_DENUNCIA[d.status]}</Etiqueta>
                </div>
                <p className="break-words text-13 text-muted">{d.description}</p>
                {d.resolutionNotes && <p className="break-words text-13">Parecer da moderação: {d.resolutionNotes}</p>}
                <p className="text-11 font-medium text-muted">
                  Protocolo {protocolo(d.id)} · {haQuanto(d.createdAt)}
                </p>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  )
}

function etapas(d: Disputa, laudos: Laudo[]): Etapa[] {
  const resolvida = disputaResolvida(d.status)
  const resposta = laudos.find((l) => l.submittedBy === d.sellerId)
  const emAnalise = d.status === 'EM_ANALISE_TECNICA' || d.status === 'AGUARDANDO_DUPLA_APROVACAO'
  return [
    { titulo: d.reason === 'DEVOLUCAO' ? 'Solicitação enviada' : 'Disputa aberta', detalhe: dataCurta(d.createdAt), estado: 'feita' },
    {
      titulo: 'Resposta do vendedor',
      detalhe: resposta ? dataCurta(resposta.createdAt) : resolvida || emAnalise ? 'Sem resposta registrada' : `Aguardando · prazo até ${dataHora(d.responseDeadline)}`,
      estado: resposta || resolvida ? 'feita' : emAnalise ? 'pendente' : 'atual',
    },
    {
      titulo: 'Análise do moderador',
      detalhe: d.status === 'AGUARDANDO_DUPLA_APROVACAO' ? 'Aguardando o segundo moderador' : `Nível ${d.escalationLevel || 1}`,
      estado: resolvida ? 'feita' : emAnalise ? 'atual' : 'pendente',
    },
    {
      titulo: 'Decisão',
      detalhe: d.resolvedAt ? `${ROTULO_DISPUTA[d.status]} em ${dataCurta(d.resolvedAt)}` : 'Estorno ao comprador ou liberação ao vendedor',
      estado: resolvida ? 'feita' : 'pendente',
    },
  ]
}

function FormularioLaudo({ disputaId, aoFechar }: { disputaId: string; aoFechar: () => void }) {
  const enviar = useEnviarLaudo(disputaId)
  const [erros, setErros] = useState<Record<string, string>>({})

  function submeter(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const f = new FormData(e.currentTarget)
    const dados = {
      relato: String(f.get('relato') ?? '').trim(),
      videoUrl: String(f.get('video') ?? '').trim(),
      serialNumberInformed: String(f.get('serie') ?? '').trim(),
      photoUrls: String(f.get('fotos') ?? '')
        .split('\n')
        .map((u) => u.trim())
        .filter(Boolean),
    }
    // Os três são obrigatórios no backend (STY031-RN03).
    const novos: Record<string, string> = {}
    if (!dados.relato) novos.relato = 'Escreva o relato.'
    if (!dados.videoUrl) novos.video = 'Informe o link do vídeo.'
    if (!dados.serialNumberInformed) novos.serie = 'Informe o número de série.'
    if (dados.photoUrls.length > 10) novos.fotos = 'Envie no máximo 10 fotos.'
    setErros(novos)
    if (Object.keys(novos).length) return
    enviar.mutate(dados, {
      onSuccess: () => {
        avisar('Evidência enviada.')
        aoFechar()
      },
      onError: (er) => avisar(mensagemDeErro(er), 'erro'),
    })
  }

  return (
    <form onSubmit={submeter} noValidate aria-label="Nova evidência" className="flex flex-col gap-4 rounded-md border border-line bg-surface p-4">
      <CampoArea label="Relato" required name="relato" rows={4} maxLength={2000} error={erros.relato} />
      <CampoTexto label="Link do vídeo" required name="video" type="url" maxLength={500} placeholder="https://" error={erros.video} />
      <CampoTexto label="Número de série" required name="serie" autoComplete="off" maxLength={120} error={erros.serie} />
      <CampoArea label="Links das fotos (opcional, um por linha, até 10)" name="fotos" rows={3} error={erros.fotos} />
      <Rodape>
        <Button variant="secondary" onClick={aoFechar}>
          Cancelar
        </Button>
        <Button type="submit" loading={enviar.isPending}>
          Enviar evidência
        </Button>
      </Rodape>
    </form>
  )
}

function ResumoPedido({ disputa, pedido }: { disputa: Disputa; pedido: Pedido | undefined }) {
  return (
    <Cartao className="flex flex-col gap-2 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-11 font-medium text-muted">
          Protocolo {protocolo(disputa.id)} · aberta em {dataCurta(disputa.createdAt)}
        </p>
        <Etiqueta tom={tomDisputa(disputa.status)}>{ROTULO_DISPUTA[disputa.status]}</Etiqueta>
      </div>
      {pedido && (
        <>
          <p className="font-title text-18 font-bold">{pedido.offerTitle}</p>
          <div className="flex items-center justify-between gap-3">
            <p className="text-13 text-muted">Pedido {pedido.number}</p>
            <p className="font-title text-18 font-bold text-brand">{preco(pedido.amountCents)}</p>
          </div>
        </>
      )}
    </Cartao>
  )
}

/** Telas 033 (acompanhar garantia) e 035 (detalhes da disputa). */
export function DisputaPage() {
  const { id = '' } = useParams()
  const { data: usuario } = useSessao()
  const disputa = useDisputa(id)
  const laudos = useLaudos(id)
  const escalonar = useEscalonar(id)
  const pedido = usePedido(disputa.data?.orderId ?? '', Boolean(disputa.data))
  const [formulario, setFormulario] = useState(false)
  const [denunciando, setDenunciando] = useState(false)
  const agora = useAgora()

  if (disputa.isPending) return <Carregando texto="Carregando disputa…" />
  if (disputa.isError) return <ErroCaixa erro={disputa.error} titulo="Não foi possível abrir a disputa." />
  const d = disputa.data
  const ehComprador = usuario?.id === d.buyerId
  const resolvida = disputaResolvida(d.status)
  const aceitaEvidencia = !resolvida && d.status !== 'AGUARDANDO_DUPLA_APROVACAO'
  // Backend: só após uma decisão, abaixo do nível 2 e dentro de 10 dias (STY034, PRM-33).
  const podeEscalar = resolvida && d.escalationLevel < 2 && Boolean(d.escalationRequestDeadline) && Date.parse(d.escalationRequestDeadline ?? '') > agora
  const garantia = d.reason === 'DEVOLUCAO'
  const outraParte = ehComprador ? d.sellerId : d.buyerId

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-5">
      <MetaPagina titulo={`${garantia ? 'Garantia' : 'Disputa'} ${protocolo(d.id)}`} privada />
      <CabecalhoTela titulo={garantia ? 'Acompanhar garantia' : 'Detalhes da disputa'} voltar="/disputas" rotuloVoltar="Voltar às disputas" />
      <ResumoPedido disputa={d} pedido={pedido.data} />

      {d.status === 'ABERTA' || d.status === 'EM_MEDIACAO' ? (
        <CaixaInfo icon={<TriangleAlert className="size-4" />}>
          <strong className="text-fg">
            {ehComprador ? 'O vendedor tem' : 'Você tem'} até {dataHora(d.responseDeadline)} para responder.
          </strong>{' '}
          Sem resposta nesse prazo, a devolução é deferida ao comprador.
        </CaixaInfo>
      ) : !resolvida ? (
        <CaixaInfo icon={<CalendarDays className="size-4" />}>
          O caso está com a mesa de arbitragem. O estorno exige a aprovação de <strong className="text-fg">dois moderadores</strong>.
        </CaixaInfo>
      ) : (
        <CaixaInfo icon={<Check className="size-4" />} role="status">
          <strong className="text-fg">{ROTULO_DISPUTA[d.status]}.</strong>
          {d.resolutionNotes && <span className="break-words"> Resultado: {d.resolutionNotes}</span>}
          {podeEscalar && <span> Você pode pedir uma segunda análise até {dataHora(d.escalationRequestDeadline!)}.</span>}
        </CaixaInfo>
      )}

      <Cartao className="p-4">
        <Etapas rotulo="Andamento do caso" etapas={etapas(d, laudos.data ?? [])} />
      </Cartao>

      {!resolvida && pedido.data && (
        <CaixaInfo tom="esg" icon={<Lock className="size-4" />}>
          <strong className="text-esg">{preco(pedido.data.amountCents)}</strong> seguem retidos. O repasse ao vendedor está bloqueado.
        </CaixaInfo>
      )}

      <section aria-labelledby="titulo-alegacao" className="flex flex-col gap-1">
        <h2 id="titulo-alegacao" className="text-13 text-muted">
          {ehComprador ? 'Você alega' : 'O comprador alega'}
        </h2>
        <p className="break-words text-15 font-semibold">{d.description}</p>
      </section>

      <section aria-labelledby="titulo-laudos" className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 id="titulo-laudos" className="font-title text-18 font-bold">
            Laudos e evidências
          </h2>
          {aceitaEvidencia && !formulario && (
            <Button size="sm" variant="secondary" icon={<FileText aria-hidden="true" className="size-4" />} onClick={() => setFormulario(true)}>
              {ehComprador ? 'Enviar evidência' : 'Responder com evidência'}
            </Button>
          )}
        </div>

        {formulario && aceitaEvidencia && <FormularioLaudo disputaId={d.id} aoFechar={() => setFormulario(false)} />}

        {laudos.isPending ? (
          <Carregando texto="Carregando laudos…" />
        ) : laudos.isError ? (
          <ErroCaixa erro={laudos.error} titulo="Não foi possível carregar as evidências." />
        ) : laudos.data.length === 0 ? (
          <p className="text-14 text-muted">Nenhuma evidência enviada ainda.</p>
        ) : (
          <ul className="flex flex-col gap-3">
            {laudos.data.map((l) => (
              <li key={l.id}>
                <Cartao className="flex flex-col gap-2 p-4">
                  <p className="text-11 font-medium text-muted">
                    {l.submittedBy === usuario?.id ? 'Você' : l.submittedBy === d.sellerId ? 'Vendedor' : 'Comprador'} · {haQuanto(l.createdAt)}
                  </p>
                  {l.relato && <p className="break-words text-14">{l.relato}</p>}
                  <div className="flex flex-wrap items-center gap-2">
                    {l.serialNumberInformed && <Etiqueta>Série {l.serialNumberInformed}</Etiqueta>}
                    {l.serialNumberMatches === false && <Etiqueta tom="danger">Série diferente da anunciada</Etiqueta>}
                    {l.serialNumberMatches === true && <Etiqueta tom="esg">Série confere</Etiqueta>}
                    {l.photoUrls.length > 0 && <Etiqueta tom="muted">{l.photoUrls.length} foto(s)</Etiqueta>}
                  </div>
                  {/^https?:\/\//i.test(l.videoUrl) && (
                    <a href={l.videoUrl} className="flex min-h-11 items-center self-start text-13 font-semibold text-brand hover:underline" rel="noopener noreferrer" target="_blank">
                      Ver vídeo<span className="sr-only"> (abre em nova aba)</span>
                    </a>
                  )}
                </Cartao>
              </li>
            ))}
          </ul>
        )}
      </section>

      <Rodape>
        <Button variant="ghost" className="text-danger" onClick={() => setDenunciando(true)}>
          Denunciar a outra parte
        </Button>
        {podeEscalar && (
          <Button
            variant="secondary"
            loading={escalonar.isPending}
            onClick={() => escalonar.mutate(undefined, { onSuccess: () => avisar('Pedido de segunda análise enviado.'), onError: (er) => avisar(mensagemDeErro(er), 'erro') })}
          >
            Pedir segunda análise
          </Button>
        )}
        <Button asChild variant="secondary">
          <Link to={`/pedidos/${d.orderId}`}>Ver pedido</Link>
        </Button>
        <Button asChild>
          {/* Só o comprador abre conversa pelo anúncio; o vendedor entra pela lista. */}
          <Link to={ehComprador && pedido.data ? `/chat?oferta=${pedido.data.offerId}` : '/chat'}>
            <MessageCircle aria-hidden="true" className="size-4" />
            {ehComprador ? 'Falar com o vendedor' : 'Ver mensagens'}
          </Link>
        </Button>
      </Rodape>

      <DenunciarDialog usuarioId={outraParte} pedidoId={d.orderId} aberto={denunciando} aoMudar={setDenunciando} />
    </div>
  )
}

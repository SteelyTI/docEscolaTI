import { useState, type FormEvent } from 'react'
import { Link } from 'react-router'
import { useSessao } from '@/api/auth'
import {
  PAPEL_MODERADOR, useAprovarBanimento, useDecidirArbitragem, useDecisaoArbitragem, useFilaArbitragem, useFilaDenuncias, useJulgarDenuncia, useMeuPapel,
  type DecisaoArbitragem, type Denuncia, type Disputa, type ResultadoArbitragem, type TipoSancao,
} from '@/api/garantia'
import { mensagemDeErro } from '@/api/erros'
import { preco } from '@/lib/anuncios'
import { haQuanto } from '@/lib/formatar'
import { avisar } from '@/stores/avisos'
import { MetaPagina } from '@/components/MetaPagina'
import { Button } from '@/components/ui/Button'
import { CampoArea, CampoTexto, RotuloCampo, classeEntrada } from '@/components/ui/Campo'
import { CaixaInfo, Cartao, Etiqueta } from '@/components/ui/Exibicao'
import { CabecalhoTela, Legenda, Opcao } from '@/components/ui/Fluxo'
import { Modal } from '@/components/ui/Modal'
import { Carregando } from '@/components/ui/Spinner'
import { ErroCaixa, MOTIVOS, ROTULO_DISPUTA, protocolo, tomDisputa } from './comum'

const RESULTADO: Record<ResultadoArbitragem, string> = {
  REFUND_BUYER: 'Reembolsar o comprador',
  RELEASE_SELLER: 'Liberar o valor ao vendedor',
}

/** Critérios objetivos do ADR-06, registrados junto da decisão. */
const RUBRICA = [
  { chave: 'serialDivergente', rotulo: 'Número de série diverge do anúncio' },
  { chave: 'evidenciasCompletas', rotulo: 'Relato, vídeo e número de série presentes' },
  { chave: 'dentroDoPrazo', rotulo: 'Pedido dentro dos 7 dias de garantia' },
  { chave: 'vendedorSemResposta', rotulo: 'Vendedor não respondeu no prazo' },
] as const

/** Mesa de moderação (STY035 e STY050): arbitragem e denúncias. Só o papel `moderador`. */
export default function ModeracaoPage() {
  const papel = useMeuPapel()
  const moderador = papel.data?.role === PAPEL_MODERADOR
  const fila = useFilaArbitragem(moderador)
  const denuncias = useFilaDenuncias(moderador)
  const [aba, setAba] = useState<'arbitragem' | 'denuncias'>('arbitragem')

  if (papel.isPending) return <Carregando texto="Verificando acesso…" />
  if (!moderador) {
    return (
      <div className="mx-auto flex max-w-xl flex-col items-start gap-4 py-10">
        <MetaPagina titulo="Moderação" privada />
        <h1 className="font-title text-24 font-bold">Moderação</h1>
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
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-6">
      <MetaPagina titulo="Moderação" privada />
      <CabecalhoTela titulo="Moderação" voltar="/disputas" rotuloVoltar="Voltar às disputas" subtitulo="Decisões de arbitragem e denúncias. Toda decisão fica registrada." />
      <div role="group" aria-label="Fila" className="flex flex-wrap gap-2">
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
      {aba === 'arbitragem' ? (
        fila.isPending ? (
          <Carregando />
        ) : fila.isError ? (
          <ErroCaixa erro={fila.error} titulo="Não foi possível carregar a fila." />
        ) : fila.data.length === 0 ? (
          <p className="text-14 text-muted">Nenhuma disputa aguardando decisão.</p>
        ) : (
          <ul className="flex flex-col gap-3">
            {fila.data.map((d) => (
              <li key={d.id}>
                <CasoArbitragem disputa={d} />
              </li>
            ))}
          </ul>
        )
      ) : (
        <FilaDenuncias denuncias={denuncias.data} carregando={denuncias.isPending} erro={denuncias.error} />
      )}
    </div>
  )
}

function CasoArbitragem({ disputa }: { disputa: Disputa }) {
  const [aberto, setAberto] = useState(false)
  const aguardando = disputa.status === 'AGUARDANDO_DUPLA_APROVACAO'
  return (
    <Cartao className="flex flex-col gap-3 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="font-semibold">
          {disputa.reason === 'DEVOLUCAO' ? 'Garantia' : 'Reclamação'} · {protocolo(disputa.id)}
        </p>
        <Etiqueta tom={tomDisputa(disputa.status)}>{ROTULO_DISPUTA[disputa.status]}</Etiqueta>
      </div>
      <p className="break-words text-14 text-muted">{disputa.description}</p>
      <p className="text-11 font-medium text-muted">
        Nível {disputa.escalationLevel || 1} · aberta {haQuanto(disputa.createdAt)}
      </p>
      <Button size="sm" className="self-start" onClick={() => setAberto(true)}>
        {aguardando ? 'Revisar e aprovar' : 'Decidir'}
      </Button>
      <Modal aberto={aberto} aoMudar={setAberto} titulo={aguardando ? 'Segunda aprovação' : 'Decisão da mesa'} descricao="Registre o critério e o motivo. A decisão finalizada não pode ser desfeita aqui.">
        <FormularioDecisao disputa={disputa} aoFechar={() => setAberto(false)} />
      </Modal>
    </Cartao>
  )
}

function FormularioDecisao({ disputa, aoFechar }: { disputa: Disputa; aoFechar: () => void }) {
  const decisao = useDecisaoArbitragem(disputa.id)
  const decidir = useDecidirArbitragem(disputa.id)
  const { data: usuario } = useSessao()
  const [erroMotivo, setErroMotivo] = useState('')

  if (decisao.isPending) return <Carregando />
  if (decisao.isError) return <ErroCaixa erro={decisao.error} titulo="Não foi possível ler a decisão." />
  const pendente: DecisaoArbitragem | null = decisao.data && !decisao.data.finalized ? decisao.data : null
  const minha = pendente?.moderator1Id === usuario?.id

  function enviar(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const f = new FormData(e.currentTarget)
    const motivo = String(f.get('motivo') ?? '').trim()
    if (motivo.length < 10) return setErroMotivo('O motivo precisa de pelo menos 10 caracteres.')
    setErroMotivo('')
    const outcome = pendente?.outcome ?? (String(f.get('outcome')) as ResultadoArbitragem)
    const rubrica = Object.fromEntries(RUBRICA.map((r) => [r.chave, f.get(r.chave) === 'on']))
    decidir.mutate(
      { outcome, motivo, rubrica },
      {
        onSuccess: (r) => {
          avisar(r.finalized ? 'Decisão finalizada.' : 'Primeira aprovação registrada. Falta um segundo moderador.')
          aoFechar()
        },
        onError: (er) => avisar(mensagemDeErro(er), 'erro'),
      },
    )
  }

  return (
    <form className="flex flex-col gap-4" onSubmit={enviar} noValidate>
      {pendente ? (
        <CaixaInfo>
          <span className="text-fg">
            1ª aprovação: <strong>{RESULTADO[pendente.outcome]}</strong> ({preco(pendente.amountCents)}). {pendente.reason}
          </span>
        </CaixaInfo>
      ) : (
        <>
          <fieldset className="flex flex-col gap-2">
            <Legenda obrigatorio>Resultado</Legenda>
            <Opcao name="outcome" value="REFUND_BUYER" defaultChecked detalhe="Exige a aprovação de dois moderadores">
              {RESULTADO.REFUND_BUYER}
            </Opcao>
            <Opcao name="outcome" value="RELEASE_SELLER" detalhe="Acima de R$ 500, exige dois moderadores">
              {RESULTADO.RELEASE_SELLER}
            </Opcao>
          </fieldset>
          <fieldset className="flex flex-col">
            <Legenda>Critérios observados (ADR-06)</Legenda>
            {RUBRICA.map((r) => (
              <label key={r.chave} className="flex min-h-11 cursor-pointer items-center gap-3 text-14">
                <input type="checkbox" name={r.chave} className="size-4 shrink-0 accent-brand" /> {r.rotulo}
              </label>
            ))}
          </fieldset>
        </>
      )}
      {minha ? (
        <CaixaInfo tom="danger" role="status">
          <span className="text-fg">Você registrou a primeira aprovação. A segunda precisa ser de outro moderador.</span>
        </CaixaInfo>
      ) : (
        <>
          <CampoArea label="Motivo" name="motivo" required rows={4} maxLength={2000} error={erroMotivo || undefined} />
          <Button type="submit" loading={decidir.isPending}>
            {pendente ? 'Aprovar decisão' : 'Registrar decisão'}
          </Button>
        </>
      )}
    </form>
  )
}

function FilaDenuncias({ denuncias, carregando, erro }: { denuncias: Denuncia[] | undefined; carregando: boolean; erro: unknown }) {
  const [aviso, setAviso] = useState('')
  return (
    <div className="flex flex-col gap-4">
      {aviso && (
        <CaixaInfo role="status">
          <span className="break-words text-fg">{aviso}</span>
        </CaixaInfo>
      )}
      {carregando ? (
        <Carregando />
      ) : erro ? (
        <ErroCaixa erro={erro} titulo="Não foi possível carregar as denúncias." />
      ) : !denuncias || denuncias.length === 0 ? (
        <p className="text-14 text-muted">Nenhuma denúncia aguardando análise.</p>
      ) : (
        <ul className="flex flex-col gap-3">
          {denuncias.map((d) => (
            <li key={d.id}>
              <CasoDenuncia denuncia={d} aoConcluir={setAviso} />
            </li>
          ))}
        </ul>
      )}
      <SegundaAprovacaoBanimento aoConcluir={setAviso} />
    </div>
  )
}

function CasoDenuncia({ denuncia, aoConcluir }: { denuncia: Denuncia; aoConcluir: (aviso: string) => void }) {
  const [aberto, setAberto] = useState(false)
  const [procedente, setProcedente] = useState(true)
  const [tipo, setTipo] = useState<TipoSancao | 'NENHUMA'>('WARNING')
  const [erroMotivo, setErroMotivo] = useState('')
  const julgar = useJulgarDenuncia(denuncia.id, ({ sancao, erroSancao, denuncia: julgada }) => {
    const base = `Denúncia ${protocolo(julgada.id)} julgada ${julgada.status === 'PROCEDENTE' ? 'procedente' : 'improcedente'}.`
    if (erroSancao) aoConcluir(`${base} A sanção não foi aplicada: ${mensagemDeErro(erroSancao)} Código para reenviar: ${julgada.id}`)
    else if (sancao && !sancao.finalized) aoConcluir(`${base} Banimento aguardando a segunda aprovação. Código para o outro moderador: ${julgada.id}`)
    else aoConcluir(sancao ? `${base} Sanção aplicada.` : base)
    avisar('Decisão registrada.')
    setAberto(false)
  })

  function enviar(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const f = new FormData(e.currentTarget)
    const motivo = String(f.get('motivo') ?? '').trim()
    const dias = Number(f.get('dias') ?? 0)
    if (motivo.length < 10) return setErroMotivo('O parecer precisa de pelo menos 10 caracteres.')
    setErroMotivo('')
    if (procedente && tipo === 'TEMP_SUSPENSION' && !(Number.isInteger(dias) && dias >= 1 && dias <= 365)) return avisar('A suspensão vai de 1 a 365 dias.', 'erro')
    julgar.mutate(
      { procedente, motivo, sancao: procedente && tipo !== 'NENHUMA' ? { tipo, motivo, diasSuspensao: tipo === 'TEMP_SUSPENSION' ? dias : undefined } : undefined },
      { onError: (er) => avisar(mensagemDeErro(er), 'erro') },
    )
  }

  return (
    <Cartao className="flex flex-col gap-3 p-4">
      <p className="font-semibold">
        {MOTIVOS[denuncia.reason]} · {protocolo(denuncia.id)}
      </p>
      <p className="break-words text-14 text-muted">{denuncia.description}</p>
      {denuncia.evidenceUrls.length > 0 && (
        <ul aria-label="Evidências" className="flex flex-col">
          {denuncia.evidenceUrls.map((u) => (
            <li key={u} className="break-all text-13">
              {/^https?:\/\//i.test(u) ? (
                <a href={u} target="_blank" rel="noopener noreferrer" className="text-brand hover:underline">
                  {u}
                  <span className="sr-only"> (abre em nova aba)</span>
                </a>
              ) : (
                u
              )}
            </li>
          ))}
        </ul>
      )}
      <p className="text-11 font-medium text-muted">Enviada {haQuanto(denuncia.createdAt)}</p>
      <Button size="sm" className="self-start" onClick={() => setAberto(true)}>
        Analisar
      </Button>
      <Modal aberto={aberto} aoMudar={setAberto} titulo="Analisar denúncia" descricao="A sanção deve ser proporcional à infração e à reincidência (STY050-RN01).">
        <form className="flex flex-col gap-4" onSubmit={enviar} noValidate>
          <fieldset className="flex flex-col gap-2">
            <Legenda obrigatorio>Desfecho</Legenda>
            <Opcao name="desfecho" checked={procedente} onChange={() => setProcedente(true)}>
              Procedente
            </Opcao>
            <Opcao name="desfecho" checked={!procedente} onChange={() => setProcedente(false)}>
              Improcedente
            </Opcao>
          </fieldset>
          {procedente && (
            <div className="flex flex-col gap-2">
              <RotuloCampo htmlFor="tipo-sancao" label="Sanção" required />
              <select id="tipo-sancao" value={tipo} onChange={(e) => setTipo(e.target.value as TipoSancao | 'NENHUMA')} className={classeEntrada}>
                <option value="WARNING" className="bg-surface">Advertência</option>
                <option value="TEMP_SUSPENSION" className="bg-surface">Suspensão temporária</option>
                <option value="PERMANENT_BAN" className="bg-surface">Banimento definitivo (dois moderadores)</option>
                <option value="NENHUMA" className="bg-surface">Sem sanção</option>
              </select>
            </div>
          )}
          {procedente && tipo === 'TEMP_SUSPENSION' && <CampoTexto label="Dias de suspensão" name="dias" type="number" min={1} max={365} defaultValue={30} />}
          <CampoArea label="Parecer" name="motivo" required rows={3} maxLength={2000} error={erroMotivo || undefined} />
          <Button type="submit" variant={procedente && tipo !== 'NENHUMA' ? 'danger' : 'primary'} loading={julgar.isPending}>
            Confirmar decisão
          </Button>
        </form>
      </Modal>
    </Cartao>
  )
}

/** A API não lista sanções pendentes: o segundo moderador informa o código da denúncia. */
function SegundaAprovacaoBanimento({ aoConcluir }: { aoConcluir: (aviso: string) => void }) {
  const aprovar = useAprovarBanimento()

  function enviar(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const formulario = e.currentTarget
    const f = new FormData(formulario)
    const denunciaId = String(f.get('codigo') ?? '').trim()
    const motivo = String(f.get('motivoBanimento') ?? '').trim()
    if (!denunciaId || motivo.length < 10) return avisar('Informe o código da denúncia e um motivo com pelo menos 10 caracteres.', 'erro')
    aprovar.mutate(
      { denunciaId, motivo },
      {
        onSuccess: (s) => {
          aoConcluir(s.finalized ? 'Banimento definitivo aplicado.' : 'Primeira aprovação registrada. Falta um segundo moderador.')
          formulario.reset()
        },
        onError: (er) => avisar(mensagemDeErro(er), 'erro'),
      },
    )
  }

  return (
    <details className="rounded-md border border-line bg-surface p-4">
      <summary className="flex min-h-11 cursor-pointer items-center text-14 font-semibold">Segunda aprovação de banimento</summary>
      <form onSubmit={enviar} noValidate className="mt-3 flex flex-col gap-4">
        <CampoTexto label="Código da denúncia" name="codigo" required autoComplete="off" />
        <CampoArea label="Motivo da aprovação" name="motivoBanimento" required rows={3} maxLength={2000} />
        <Button type="submit" variant="danger" loading={aprovar.isPending}>
          Aprovar banimento
        </Button>
      </form>
    </details>
  )
}

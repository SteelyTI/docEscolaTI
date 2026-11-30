import { useState, type FormEvent } from 'react'
import { HeartHandshake, Leaf, MapPin } from 'lucide-react'
import { useEcopontos, useDoar, useEsgPessoal, useEsgPlataforma, useMetodologia } from '@/api/esg'
import { mensagemDeErro } from '@/api/erros'
import { numeroInteiro, umaCasa } from '@/lib/formatar'
import { avisar } from '@/stores/avisos'
import { MetaPagina } from '@/components/MetaPagina'
import { Button } from '@/components/ui/Button'
import { CampoTexto } from '@/components/ui/Campo'
import { CaixaInfo, Cartao, Etiqueta, IconeEmCaixa } from '@/components/ui/Exibicao'
import { Modal } from '@/components/ui/Modal'
import { Carregando } from '@/components/ui/Spinner'

const REGIOES = [
  { valor: 'BRASIL_CONSOLIDADO', rotulo: 'Brasil' },
  { valor: 'SUL', rotulo: 'Sul' },
  { valor: 'SUDESTE', rotulo: 'Sudeste' },
]

function Indicador({ rotulo, valor }: { rotulo: string; valor: string }) {
  return (
    <div className="grid gap-1">
      <dt className="text-13 text-muted">{rotulo}</dt>
      <dd className="font-display text-20 font-semibold">{valor}</dd>
    </div>
  )
}

/** Meu impacto ESG (EDTS-447): totais pessoais, plataforma com k-anonimato e doação para ONG. */
export default function ImpactoEsgPage() {
  const pessoal = useEsgPessoal()
  const [regiao, setRegiao] = useState('BRASIL_CONSOLIDADO')
  const plataforma = useEsgPlataforma(regiao)
  const metodologia = useMetodologia()
  const [doando, setDoando] = useState(false)

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-6">
      <MetaPagina titulo="Meu impacto ESG" descricao="Quanto lixo eletrônico e CO₂e você ajudou a evitar." privada />
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-24 font-bold">Meu impacto ESG</h1>
          <p className="mt-1 text-14 text-muted">Cada negociação de hardware reaproveitado entra aqui.</p>
        </div>
        <Button variant="secondary" icon={<HeartHandshake size={18} aria-hidden="true" />} onClick={() => setDoando(true)}>
          Doar para ONG
        </Button>
      </header>

      <section aria-labelledby="esg-pessoal" className="grid gap-3">
        <h2 id="esg-pessoal" className="font-display text-18 font-semibold">Seus números</h2>
        {pessoal.isPending && <Carregando texto="Calculando seu impacto…" />}
        {pessoal.isError && <CaixaInfo tom="danger" role="alert"><span className="text-fg">{mensagemDeErro(pessoal.error)}</span></CaixaInfo>}
        {pessoal.data && (
          <Cartao className="grid gap-5 p-5">
            <div className="flex items-center gap-3">
              <IconeEmCaixa tom="esg"><Leaf size={20} aria-hidden="true" /></IconeEmCaixa>
              <Etiqueta tom="esg">Selo {pessoal.data.selo_sustentabilidade.replace('_', ' ').toLowerCase()}</Etiqueta>
            </div>
            <dl className="grid grid-cols-2 gap-5 sm:grid-cols-4">
              <Indicador rotulo="Lixo eletrônico evitado" valor={`${umaCasa(pessoal.data.lixo_eletronico_evitado_kg)} kg`} />
              <Indicador rotulo="CO₂e evitado" valor={`${umaCasa(pessoal.data.co2e_evitado_kg)} kg`} />
              <Indicador rotulo="Minerais preservados" valor={`${numeroInteiro(pessoal.data.minerais_preservados_g)} g`} />
              <Indicador rotulo="Água poupada" valor={`${numeroInteiro(pessoal.data.agua_poupada_litros)} L`} />
            </dl>
            <p className="text-13 text-muted">Com base em {numeroInteiro(pessoal.data.total_transacoes)} negociações concluídas.</p>
          </Cartao>
        )}
      </section>

      <section aria-labelledby="esg-plataforma" className="grid gap-3">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <h2 id="esg-plataforma" className="font-display text-18 font-semibold">Impacto da plataforma</h2>
          <div>
            <label htmlFor="regiao" className="text-13 text-muted">Região</label>
            <select id="regiao" value={regiao} onChange={(e) => setRegiao(e.target.value)} className="control-height ml-2 rounded-md border border-line bg-field px-3 text-14">
              {REGIOES.map((r) => (
                <option key={r.valor} value={r.valor}>{r.rotulo}</option>
              ))}
            </select>
          </div>
        </div>
        {plataforma.isPending && <Carregando texto="Carregando a plataforma…" />}
        {plataforma.data && !plataforma.data.k_anonimato_atendido && (
          <CaixaInfo tom="brand" role="status">
            <span className="text-fg">
              Esta região ainda não tem {plataforma.data.min_k_exigido} negociações, então os totais ficam ocultos para proteger quem negocia.
            </span>
          </CaixaInfo>
        )}
        {plataforma.data?.k_anonimato_atendido && (
          <Cartao className="p-5">
            <dl className="grid grid-cols-2 gap-5 sm:grid-cols-4">
              <Indicador rotulo="Lixo evitado" valor={`${umaCasa(plataforma.data.lixo_eletronico_evitado_kg)} kg`} />
              <Indicador rotulo="CO₂e evitado" valor={`${umaCasa(plataforma.data.co2e_evitado_kg)} kg`} />
              <Indicador rotulo="Minerais" valor={`${numeroInteiro(plataforma.data.minerais_preservados_g)} g`} />
              <Indicador rotulo="Água" valor={`${numeroInteiro(plataforma.data.agua_poupada_litros)} L`} />
            </dl>
          </Cartao>
        )}
      </section>

      {metodologia.data && (
        <details className="rounded-md border border-line bg-surface p-5">
          <summary className="cursor-pointer text-15 font-semibold">Metodologia {metodologia.data.versao}</summary>
          <p className="mt-3 text-13 text-muted">Referência: {metodologia.data.padrao_referencia}. Vigente desde {metodologia.data.vigente_desde.slice(0, 10)}.</p>
          <ul className="mt-3 grid gap-2">
            {metodologia.data.fatores.map((f) => (
              <li key={f.categoria} className="text-13">
                <span className="font-semibold">{f.categoria}</span>: {umaCasa(f.massa_media_kg)} kg médios, {umaCasa(f.co2e_evitado_kg)} kg de CO₂e. Fonte: {f.fonte_metodologia}
              </li>
            ))}
          </ul>
        </details>
      )}

      <DialogoDoacao aberto={doando} aoMudar={setDoando} />
    </div>
  )
}

function DialogoDoacao({ aberto, aoMudar }: { aberto: boolean; aoMudar: (v: boolean) => void }) {
  const doar = useDoar()
  const [ong, setOng] = useState('')
  const [moedas, setMoedas] = useState('')

  function enviar(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const quantidade = Number(moedas)
    if (!ong.trim() || !Number.isInteger(quantidade) || quantidade <= 0) return avisar('Informe a ONG e uma quantidade inteira de moedas.', 'erro')
    doar.mutate(
      { ong_id: ong.trim(), moedas_doacao: quantidade },
      {
        onSuccess: (r) => {
          avisar(`Doação confirmada. Protocolo ${r.protocolo_doacao}.`)
          aoMudar(false)
        },
        onError: (erro) => avisar(mensagemDeErro(erro), 'erro'),
      },
    )
  }

  return (
    <Modal aberto={aberto} aoMudar={aoMudar} titulo="Doar moedas para ONG" descricao="A doação sai do seu saldo de moedas e gera bônus de impacto no perfil.">
      <form onSubmit={enviar} noValidate className="flex flex-col gap-4">
        <CampoTexto label="ID da ONG parceira" required value={ong} onChange={(e) => setOng(e.target.value)} hint="Informe o identificador da ONG indicado pela plataforma." />
        <CampoTexto label="Quantidade de moedas" required inputMode="numeric" value={moedas} onChange={(e) => setMoedas(e.target.value)} />
        <Button type="submit" loading={doar.isPending} full icon={<HeartHandshake size={18} aria-hidden="true" />}>Confirmar doação</Button>
      </form>
    </Modal>
  )
}

/** Ecopontos credenciados para descarte de e-waste (ADR-26). Público. */
export function EcopontosPage() {
  const [cidade, setCidade] = useState('')
  const [estado, setEstado] = useState('')
  const ecopontos = useEcopontos(cidade, estado)

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-6">
      <MetaPagina titulo="Ecopontos" descricao="Locais homologados para descarte de lixo eletrônico." />
      <header>
        <h1 className="font-display text-24 font-bold">Ecopontos</h1>
        <p className="mt-1 text-14 text-muted">Descarte correto de placas, fontes e outras peças de computador.</p>
      </header>
      <div className="grid gap-4 sm:grid-cols-2">
        <CampoTexto label="Cidade" value={cidade} onChange={(e) => setCidade(e.target.value)} />
        <CampoTexto label="UF" maxLength={2} value={estado} onChange={(e) => setEstado(e.target.value)} />
      </div>

      {ecopontos.isPending && <Carregando texto="Buscando ecopontos…" />}
      {ecopontos.isError && <CaixaInfo tom="danger" role="alert"><span className="text-fg">{mensagemDeErro(ecopontos.error)}</span></CaixaInfo>}
      {ecopontos.data && ecopontos.data.length === 0 && <p className="text-14 text-muted">Nenhum ecoponto nesta busca.</p>}

      <ul className="grid gap-4">
        {ecopontos.data?.map((e) => (
          <li key={e.id}>
            <Cartao className="grid gap-3 p-5">
              <h2 className="font-display text-18 font-semibold">{e.nome}</h2>
              <p className="flex items-start gap-2 text-14"><MapPin size={16} aria-hidden="true" className="mt-0.5 shrink-0 text-muted" /> {e.endereco_completo}, {e.cidade} · {e.estado}</p>
              <p className="text-13 text-muted">{e.horario_funcionamento} · {e.contato}</p>
              <ul className="flex flex-wrap gap-2">
                {e.tipo_coleta.map((t) => (
                  <li key={t}><Etiqueta tom="esg">{t.replace('_', ' ')}</Etiqueta></li>
                ))}
              </ul>
            </Cartao>
          </li>
        ))}
      </ul>
    </div>
  )
}


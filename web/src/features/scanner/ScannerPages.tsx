import { useState, type FormEvent } from 'react'
import { useParams } from 'react-router'
import { Camera, CircleCheck, ScanSearch, TriangleAlert } from 'lucide-react'
import { CATALOGO_SCANNER, useAnalisarScanner, useVotarDesafio, type DecisaoScanner, type Hipotese, type VotoDesafio } from '@/api/scanner'
import { mensagemDeErro } from '@/api/erros'
import { avisar } from '@/stores/avisos'
import { MetaPagina } from '@/components/MetaPagina'
import { Button } from '@/components/ui/Button'
import { RotuloCampo } from '@/components/ui/Campo'
import { CaixaInfo, Cartao, Etiqueta } from '@/components/ui/Exibicao'

/** Cenários de confiança para testar o limiar enquanto o modelo de visão não está ligado (ADR-12). */
const CENARIOS = [
  { valor: 'alta', rotulo: 'Alta confiança (92%)', confianca: 0.92, tremida: false },
  { valor: 'media', rotulo: 'Média confiança (65%)', confianca: 0.65, tremida: false },
  { valor: 'baixa', rotulo: 'Baixa confiança (30%)', confianca: 0.3, tremida: false },
  { valor: 'tremida', rotulo: 'Foto tremida ou escura', confianca: 0.9, tremida: true },
] as const

/** Impressão digital da foto para o limiar; sem Web Crypto (ambientes de teste), usa nome, tamanho e data. */
async function hashDaFoto(arquivo: File): Promise<string> {
  try {
    if (globalThis.crypto?.subtle && typeof arquivo.arrayBuffer === 'function') {
      const digest = await crypto.subtle.digest('SHA-256', await arquivo.arrayBuffer())
      return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('')
    }
  } catch {
    // Ambientes jsdom/Node podem recusar File.arrayBuffer() em SubtleCrypto.
  }
  return `${arquivo.name}-${arquivo.size}-${arquivo.lastModified}`
}

/** Tela do Scanner IA: envia a foto e mostra a faixa de decisão (EDTS-418). */
export default function ScannerPage() {
  const analisar = useAnalisarScanner()
  const [arquivo, setArquivo] = useState<File | null>(null)
  const [cenario, setCenario] = useState<(typeof CENARIOS)[number]['valor']>('alta')
  const [hash, setHash] = useState<string | null>(null)
  const [resultado, setResultado] = useState<DecisaoScanner | null>(null)
  const [escolhido, setEscolhido] = useState('')

  const dados = CENARIOS.find((c) => c.valor === cenario) ?? CENARIOS[0]

  async function enviar(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (!arquivo) return avisar('Escolha uma foto do hardware.', 'erro')
    const imagem = hash ?? (await hashDaFoto(arquivo))
    setHash(imagem)
    analisar.mutate(
      {
        image_hash: imagem,
        top_confidence: dados.confianca,
        detected_sku: 'RTX-3060-12GB',
        detected_category: 'gpu',
        is_blurry_or_low_light: dados.tremida,
      },
      { onSuccess: setResultado, onError: (erro) => avisar(mensagemDeErro(erro), 'erro') },
    )
  }

  function confirmarOpcao(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (!hash || !escolhido) return avisar('Escolha uma das opções.', 'erro')
    analisar.mutate(
      {
        image_hash: hash,
        top_confidence: dados.confianca,
        detected_sku: escolhido,
        detected_category: 'gpu',
        is_blurry_or_low_light: false,
        selected_hypothesis_sku: escolhido,
      },
      { onSuccess: setResultado, onError: (erro) => avisar(mensagemDeErro(erro), 'erro') },
    )
  }

  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-6">
      <MetaPagina titulo="Identificar hardware por foto" descricao="Scanner IA para identificar o modelo a partir de uma foto." privada />
      <header>
        <h1 className="font-display text-24 font-bold">Identificar por foto</h1>
        <p className="mt-1 text-14 text-muted">
          A IA sugere o modelo. Com alta confiança, o campo é preenchido sozinho e você ganha 20 moedas.
        </p>
      </header>

      <Cartao className="grid gap-5 p-5">
        <form onSubmit={enviar} noValidate className="grid gap-4">
          <div>
            <RotuloCampo htmlFor="foto-hardware" label="Foto do hardware" required />
            <input
              id="foto-hardware"
              type="file"
              accept="image/jpeg,image/png"
              className="mt-2 block w-full text-14"
              onChange={(e) => {
                setArquivo(e.target.files?.[0] ?? null)
                setHash(null)
                setResultado(null)
              }}
            />
          </div>
          <div>
            <label htmlFor="cenario" className="text-14 font-semibold">Confiança do modelo (simulação)</label>
            <select id="cenario" value={cenario} onChange={(e) => setCenario(e.target.value as typeof cenario)} className="control-height mt-2 w-full rounded-md border border-line bg-field px-3 text-15">
              {CENARIOS.map((c) => (
                <option key={c.valor} value={c.valor}>{c.rotulo}</option>
              ))}
            </select>
            <p className="mt-1 text-13 text-muted">O modelo de visão ainda não está ligado ao backend; esta opção simula a leitura.</p>
          </div>
          <Button type="submit" loading={analisar.isPending} icon={<ScanSearch size={18} aria-hidden="true" />} full>
            Identificar
          </Button>
        </form>
      </Cartao>

      {resultado && <ResultadoScanner decisao={resultado} escolhido={escolhido} setEscolhido={setEscolhido} onConfirmar={confirmarOpcao} carregando={analisar.isPending} />}
    </div>
  )
}

function ResultadoScanner({
  decisao, escolhido, setEscolhido, onConfirmar, carregando,
}: {
  decisao: DecisaoScanner
  escolhido: string
  setEscolhido: (v: string) => void
  onConfirmar: (e: FormEvent<HTMLFormElement>) => void
  carregando: boolean
}) {
  const badge = <Etiqueta tom="brand">{decisao.badge}</Etiqueta>

  if (decisao.decision_band === 'LOW_QUALITY_RECAPTURE') {
    return (
      <CaixaInfo tom="danger" icon={<TriangleAlert aria-hidden="true" size={18} />} role="alert">
        <span className="text-fg">Foto tremida ou escura. Tire outra foto com luz natural e sem movimento.</span>
      </CaixaInfo>
    )
  }
  if (decisao.decision_band === 'AUTO_L5') {
    return (
      <Cartao className="grid gap-3 p-5" aria-live="polite">
        {badge}
        <p className="text-15">Identificado: <strong>{decisao.auto_filled_sku}</strong>. O campo do modelo foi preenchido.</p>
        <p className="flex items-center gap-2 text-14 text-brand"><CircleCheck aria-hidden="true" size={18} /> Você ganhou {decisao.coins_awarded} moedas.</p>
      </Cartao>
    )
  }
  if (decisao.decision_band === 'TOP3_HYPOTHESES') {
    const opcoes: Hipotese[] = decisao.candidates.length ? decisao.candidates : CATALOGO_SCANNER.slice(0, 3)
    return (
      <Cartao className="grid gap-4 p-5" aria-live="polite">
        {badge}
        <form onSubmit={onConfirmar} className="grid gap-4">
          <fieldset className="grid gap-3">
            <legend className="text-15 font-semibold">Qual destes é o modelo?</legend>
            {opcoes.map((h) => (
              <label key={h.sku} className="flex cursor-pointer items-center justify-between gap-3 rounded-md border border-line p-3 has-[:checked]:border-brand">
                <span className="flex items-center gap-3">
                  <input type="radio" name="hipotese" value={h.sku} checked={escolhido === h.sku} onChange={() => setEscolhido(h.sku)} className="size-4 accent-brand" />
                  <span className="text-15">{h.model_name}</span>
                </span>
                {h.confidence > 0 && <span className="text-13 text-muted">{Math.round(h.confidence * 100)}%</span>}
              </label>
            ))}
          </fieldset>
          <Button type="submit" loading={carregando} full>Confirmar escolha</Button>
        </form>
      </Cartao>
    )
  }
  return (
    <CaixaInfo tom="brand" icon={<Camera aria-hidden="true" size={18} />}>
      <span className="text-fg">Não conseguimos identificar com segurança. Enviamos a foto para revisão manual; preencha o modelo no anúncio.</span>
    </CaixaInfo>
  )
}

/** Desafio de verificação por hardware (tela 041): cinco votos com maioria confirmam o modelo. */
export function HardwareCaptchaPage() {
  const { id = '' } = useParams()
  const votar = useVotarDesafio(id)
  const [escolhido, setEscolhido] = useState('')
  const [resultado, setResultado] = useState<VotoDesafio | null>(null)

  function enviar(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (!escolhido) return avisar('Escolha o modelo que aparece na foto.', 'erro')
    votar.mutate({ chosen_sku: escolhido }, { onSuccess: setResultado, onError: (erro) => avisar(mensagemDeErro(erro), 'erro') })
  }

  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-6">
      <MetaPagina titulo="Verificação de hardware" descricao="Ajude a confirmar o modelo do hardware." privada />
      <header>
        <h1 className="font-display text-24 font-bold">Verificação de hardware</h1>
        <p className="mt-1 text-14 text-muted">Escolha o modelo que aparece na foto. Quando 5 pessoas concordarem, o modelo é confirmado e você ganha 2 moedas.</p>
      </header>

      <div role="img" aria-label="Foto do hardware a verificar" className="flex aspect-video items-center justify-center rounded-md border border-line bg-field text-14 text-muted">
        Foto do desafio
      </div>

      {resultado ? (
        <CaixaInfo tom="brand" role="status" icon={<CircleCheck aria-hidden="true" size={18} />}>
          <span className="text-fg">
            {resultado.consensus_reached
              ? `Consenso alcançado: ${resultado.winning_sku}. Você ganhou ${resultado.coins_rewarded} moedas.`
              : `Voto registrado. ${resultado.total_votes} de ${resultado.required_votes} votos.`}
          </span>
        </CaixaInfo>
      ) : (
        <Cartao className="p-5">
          <form onSubmit={enviar} className="grid gap-4">
            <fieldset className="grid gap-3">
              <legend className="text-15 font-semibold">Qual é o modelo?</legend>
              {CATALOGO_SCANNER.map((h) => (
                <label key={h.sku} className="flex cursor-pointer items-center gap-3 rounded-md border border-line p-3 has-[:checked]:border-brand">
                  <input type="radio" name="modelo" value={h.sku} checked={escolhido === h.sku} onChange={() => setEscolhido(h.sku)} className="size-4 accent-brand" />
                  <span className="text-15">{h.model_name}</span>
                </label>
              ))}
            </fieldset>
            <Button type="submit" loading={votar.isPending} full>Enviar voto</Button>
          </form>
        </Cartao>
      )}
    </div>
  )
}

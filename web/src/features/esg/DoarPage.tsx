import { useState, type FormEvent } from 'react'
import { Link } from 'react-router'
import { Check, HeartHandshake, Leaf } from 'lucide-react'
import { useDoar, type ResultadoDoacao } from '@/api/esg'
import { useCarteira } from '@/api/negocios'
import { mensagemDeErro } from '@/api/erros'
import { numeroInteiro } from '@/lib/formatar'
import { avisar } from '@/stores/avisos'
import { MetaPagina } from '@/components/MetaPagina'
import { Button } from '@/components/ui/Button'
import { CampoArea, CampoTexto } from '@/components/ui/Campo'
import { CaixaInfo, Cartao } from '@/components/ui/Exibicao'
import { CabecalhoTela, Legenda, Opcao, Rodape } from '@/components/ui/Fluxo'

function Comprovante({ r, aoDoarDeNovo }: { r: ResultadoDoacao; aoDoarDeNovo: () => void }) {
  return (
    <Cartao role="status" className="flex flex-col gap-3 border-brand-line bg-brand-subtle p-5">
      <h2 className="flex items-center gap-2 font-title text-18 font-bold">
        <Check aria-hidden="true" className="size-5 text-brand" /> Doação registrada
      </h2>
      <p className="break-words text-14">
        Protocolo <strong>{r.protocolo_doacao}</strong> para {r.ong_id}.
      </p>
      <p className="text-13 text-muted">
        {r.moedas_transferidas > 0 ? `${numeroInteiro(r.moedas_transferidas)} moedas transferidas · ` : ''}
        {numeroInteiro(r.impacto_estimado.pontos_esg_creditados)} pontos ESG · impacto estimado em {numeroInteiro(r.impacto_estimado.vidas_impactadas_estimadas)}{' '}
        {r.impacto_estimado.vidas_impactadas_estimadas === 1 ? 'pessoa' : 'pessoas'}.
      </p>
      <Rodape>
        <Button variant="secondary" onClick={aoDoarDeNovo}>
          Fazer outra doação
        </Button>
        <Button asChild>
          <Link to="/impacto-esg">Ver meu impacto</Link>
        </Button>
      </Rodape>
    </Cartao>
  )
}

type Erros = Partial<Record<'ong' | 'moedas' | 'item', string>>

/** Tela 051 · Doar para ONG ou instituição parceira (ADR-10 e ADR-22). */
export default function DoarPage() {
  const doar = useDoar()
  const carteira = useCarteira()
  const saldo = carteira.data?.coins.available
  const [tipo, setTipo] = useState<'MOEDAS' | 'HARDWARE'>('MOEDAS')
  const [ong, setOng] = useState('')
  const [moedas, setMoedas] = useState('')
  const [item, setItem] = useState('')
  const [mensagem, setMensagem] = useState('')
  const [erros, setErros] = useState<Erros>({})

  function enviar(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const quantidade = Number(moedas)
    const novos: Erros = {}
    if (!ong.trim()) novos.ong = 'Informe a ONG parceira.'
    if (tipo === 'MOEDAS') {
      if (!/^\d+$/.test(moedas.trim()) || quantidade <= 0) novos.moedas = 'Informe uma quantidade inteira de moedas.'
      else if (saldo !== undefined && quantidade > saldo) novos.moedas = `Você tem ${numeroInteiro(saldo)} moedas disponíveis.`
    } else if (item.trim().length < 5) novos.item = 'Descreva a peça que você vai doar.'
    setErros(novos)
    if (Object.keys(novos).length) return
    const base = { ong_id: ong.trim(), mensagem_apoio: mensagem.trim() || undefined }
    doar.mutate(tipo === 'MOEDAS' ? { ...base, tipo_doacao: tipo, moedas_doacao: quantidade } : { ...base, tipo_doacao: tipo, descricao_hardware: item.trim() }, {
      onError: (erro) => avisar(mensagemDeErro(erro), 'erro'),
    })
  }

  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-5">
      <MetaPagina titulo="Doar para ONG" privada />
      <CabecalhoTela titulo="Doar para ONG" voltar="/impacto-esg" rotuloVoltar="Voltar ao impacto ESG" subtitulo="Moedas ou peças paradas viram impacto para instituições parceiras." />
      {doar.data ? (
        <Comprovante
          r={doar.data}
          aoDoarDeNovo={() => {
            doar.reset()
            setMoedas('')
            setItem('')
            setMensagem('')
          }}
        />
      ) : (
        <form onSubmit={enviar} noValidate className="flex flex-col gap-5">
          <fieldset>
            <Legenda obrigatorio>O que você vai doar</Legenda>
            <div className="grid gap-2 md:grid-cols-2">
              <Opcao name="tipo" checked={tipo === 'MOEDAS'} onChange={() => setTipo('MOEDAS')} detalhe={saldo === undefined ? 'Saldo da carteira' : `${numeroInteiro(saldo)} disponíveis`}>
                Moedas Steely
              </Opcao>
              <Opcao name="tipo" checked={tipo === 'HARDWARE'} onChange={() => setTipo('HARDWARE')} detalhe="Entrega combinada com a ONG">
                Uma peça de hardware
              </Opcao>
            </div>
          </fieldset>
          <CampoTexto label="Identificador da ONG parceira" required maxLength={80} value={ong} onChange={(e) => setOng(e.target.value)} error={erros.ong} hint="Informe o identificador indicado pela instituição." />
          {tipo === 'MOEDAS' ? (
            <CampoTexto label="Quantidade de moedas" required inputMode="numeric" value={moedas} onChange={(e) => setMoedas(e.target.value)} error={erros.moedas} />
          ) : (
            <CampoArea label="Peça que você vai doar" required rows={3} maxLength={300} value={item} onChange={(e) => setItem(e.target.value)} error={erros.item} hint="Ex.: GTX 960 de 2 GB, funcionando." />
          )}
          <CampoArea label="Mensagem de apoio (opcional)" rows={2} maxLength={300} value={mensagem} onChange={(e) => setMensagem(e.target.value)} />
          <CaixaInfo tom="esg" icon={<Leaf className="size-4" />}>
            A doação gera um protocolo e entra no seu impacto ESG. Não escreva telefone, e-mail ou endereço.
          </CaixaInfo>
          <Rodape>
            <Button asChild variant="secondary">
              <Link to="/impacto-esg">Voltar</Link>
            </Button>
            <Button type="submit" loading={doar.isPending} icon={<HeartHandshake aria-hidden="true" className="size-4" />}>
              Confirmar doação
            </Button>
          </Rodape>
        </form>
      )}
    </div>
  )
}

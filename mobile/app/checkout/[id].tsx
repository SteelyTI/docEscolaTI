import { StyleSheet, Text, View, ScrollView, TouchableOpacity, ActivityIndicator } from 'react-native'
import { useState, useEffect, useRef } from 'react'
import { useRouter, useLocalSearchParams } from 'expo-router'
import Ionicons from '@expo/vector-icons/Ionicons'
import * as Crypto from 'expo-crypto'
import { reais } from '../../src/RascunhoContext'
import { chamar, lerResposta } from '../../src/api'
import { cores, fontes } from '../../src/cores'

const FORMAS: any = {
  PIX_SANDBOX: {titulo: 'PIX com Custódia Steely', texto: 'Aprovação imediata · Sem taxa de serviço', icone: 'flash-outline'},
  CARTAO_SANDBOX: {titulo: 'Cartão de crédito', texto: 'Final 4242 (simulado) · à vista', icone: 'lock-closed-outline'},
}

const intencoes = new Map<string, any>()

function definitivo(res: any, resposta: any){
  if(res.status < 400 || res.status >= 500) return false
  if(res.status == 401 || res.status == 408 || res.status == 429) return false
  if(res.status == 409 && resposta.code == 'IDEMPOTENCY_IN_PROGRESS') return false
  return true
}

function comCentavos(cents: number){
  return (cents / 100).toLocaleString('pt-BR', {minimumFractionDigits: 2, maximumFractionDigits: 2})
}

function caminhoPrevia(id: string){
  const x = encodeURIComponent(id)
  return '/checkout/preview?offerId=' + x + '&offer_id=' + x
}

export default function Checkout(){
  const router = useRouter()
  const params = useLocalSearchParams()
  const id = Array.isArray(params.id) ? params.id[0] : params.id
  const idValido = !!id && /^[A-Za-z0-9-]+$/.test(id)

  const [dados, setDados] = useState<any>(null)
  const [carregando, setCarregando] = useState(true)
  const [erro, setErro] = useState('')
  const [forma, setForma] = useState('PIX_SANDBOX')
  const [indisponivel, setIndisponivel] = useState(false)
  const [usarMoedas, setUsarMoedas] = useState(false)
  const [enviando, setEnviando] = useState(false)
  const [aviso, setAviso] = useState('')
  const ocupado = useRef(false)

  async function carregar(){
    if(!idValido){
      setErro('Esse anúncio não está mais disponível.')
      setCarregando(false)
      return
    }
    setCarregando(true)
    setErro('')
    try{
      const res = await chamar(caminhoPrevia(id || ''))
      const resposta = await lerResposta(res)
      if(res.ok) setDados(resposta)
      else if(resposta.code == 'OFFER_NOT_AVAILABLE' || res.status == 404) setErro('Esse anúncio não está mais disponível para compra.')
      else if(resposta.code == 'OWN_OFFER') setErro('Você não pode comprar o seu próprio anúncio.')
      else setErro(resposta.detail || 'erro ao abrir o checkout')
    }catch(e){
      setErro('Sem conexão. Confira a internet.')
    }
    setCarregando(false)
  }

  async function atualizarPrevia(){
    try{
      const res = await chamar(caminhoPrevia(id || ''))
      const resposta = await lerResposta(res)
      if(res.ok) setDados(resposta)
      else if(resposta.code == 'OFFER_NOT_AVAILABLE') setIndisponivel(true)
    }catch(e){
      return
    }
  }

  useEffect(()=>{
    carregar()
  },[id])

  function Topo(){
    return (
      <View style={styles.topo}>
        <TouchableOpacity style={styles.botaoicone} onPress={()=> router.back()} accessibilityRole="button" accessibilityLabel="Voltar" hitSlop={8}>
          <Ionicons name="chevron-back" size={18} color={cores.branco}/>
        </TouchableOpacity>
        <Text style={styles.titulotopo}>Checkout e pagamento</Text>
        <View style={{width:40}}/>
      </View>
    )
  }

  if(carregando){
    return (
      <View style={styles.container}>
        <Topo/>
        <ActivityIndicator color={cores.verde} style={{marginTop:40}}/>
      </View>
    )
  }

  if(erro || !dados){
    return (
      <View style={styles.container}>
        <Topo/>
        <View style={styles.vazio}>
          <Ionicons name="alert-circle-outline" size={36} color={cores.cinza}/>
          <Text style={styles.textovazio} accessibilityLiveRegion="polite">{erro}</Text>
          {erro.startsWith('Sem conexão') ? (
            <TouchableOpacity style={styles.botao} onPress={carregar} accessibilityRole="button">
              <Text style={styles.textobotao}>Tentar de novo</Text>
            </TouchableOpacity>
          ) : (
            <TouchableOpacity style={styles.botao} onPress={()=> router.back()} accessibilityRole="button">
              <Text style={styles.textobotao}>Voltar</Text>
            </TouchableOpacity>
          )}
        </View>
      </View>
    )
  }

  const moedasMaximo = dados.maxCoinsDiscount || 0
  const moedas = usarMoedas ? moedasMaximo : 0
  const desconto = moedas * dados.coinValueCents
  const total = dados.amountCents - desconto
  const opcoes = (dados.paymentMethods || []).filter((f: string)=> FORMAS[f]).map((f: string)=> ({valor: f, ...FORMAS[f]}))

  async function finalizar(){
    if(ocupado.current) return
    ocupado.current = true
    setEnviando(true)
    setAviso('')
    const corpo: any = {offerId: dados.offerId, paymentMethod: forma, expectedAmountCents: total, coinsDiscount: moedas}
    if(dados.proposalId) corpo.proposalId = dados.proposalId
    const texto = JSON.stringify(corpo)
    let intencao = intencoes.get(dados.offerId)
    if(!intencao || intencao.corpo != texto){
      intencao = {corpo: texto, chave: Crypto.randomUUID()}
      intencoes.set(dados.offerId, intencao)
    }
    try{
      const res = await chamar('/checkout', {method: 'POST', headers: {'Idempotency-Key': intencao.chave}, body: texto})
      const resposta = await lerResposta(res)
      if(res.ok){
        intencoes.delete(dados.offerId)
        router.replace('/checkout/confirmado/' + resposta.id)
        return
      }
      if(definitivo(res, resposta)) intencoes.delete(dados.offerId)
      if(resposta.code == 'OFFER_NOT_AVAILABLE') setIndisponivel(true)
      if(resposta.code == 'COIN_DISCOUNT_LIMIT_EXCEEDED' || resposta.code == 'INSUFFICIENT_BALANCE') setUsarMoedas(false)
      if(resposta.code == 'PRICE_CHANGED' || resposta.code == 'PROPOSAL_NOT_ACCEPTED' || resposta.code == 'COIN_DISCOUNT_LIMIT_EXCEEDED' || resposta.code == 'INSUFFICIENT_BALANCE') await atualizarPrevia()
      setAviso(resposta.code == 'PRICE_CHANGED' ? 'O valor mudou. Confira o novo total e toque de novo para pagar.' : (resposta.detail || 'Não deu para finalizar o pagamento.'))
    }catch(e){
      setAviso('Sem conexão. Toque de novo para tentar: a cobrança não vai ser duplicada.')
    }
    ocupado.current = false
    setEnviando(false)
  }

  const pode = !indisponivel && !enviando && opcoes.some((o: any)=> o.valor == forma)

  return (
    <View style={styles.container}>
      <Topo/>
      <ScrollView contentContainerStyle={{padding:24, gap:14, paddingBottom:40}}>
        <View style={[styles.card, styles.linha, {gap:12}]}>
          <View style={styles.foto}>
            <Ionicons name="hardware-chip-outline" size={22} color={cores.cinza}/>
          </View>
          <View style={{flex:1, gap:4}}>
            <Text style={styles.titulo} numberOfLines={2}>{dados.offerTitle}</Text>
            <Text style={styles.caption}>{dados.proposalId ? 'Valor da proposta aceita' : 'Preço do anúncio'}</Text>
          </View>
          <Text style={styles.preco}>R$ {reais(dados.amountCents)}</Text>
        </View>

        {indisponivel ? (
          <View style={styles.alerta}>
            <Ionicons name="alert-circle-outline" size={16} color={cores.vermelho}/>
            <Text style={[styles.caption, {flex:1, color:cores.branco}]}>Esse anúncio não está mais disponível para compra.</Text>
          </View>
        ) : null}

        <Text style={styles.rotulo}>Forma de pagamento <Text style={{color:cores.vermelho}}>*</Text></Text>

        <View accessibilityRole="radiogroup" style={{gap:10}}>
          {opcoes.map((f: any) => (
            <TouchableOpacity key={f.valor} style={[styles.opcao, forma == f.valor && styles.opcaoativa]} onPress={()=>{ setForma(f.valor); setAviso('') }} accessibilityRole="radio" accessibilityState={{checked: forma == f.valor}} accessibilityLabel={f.titulo + '. ' + f.texto}>
              <View style={[styles.radio, forma == f.valor && {borderColor:cores.verde}]}>
                {forma == f.valor ? <View style={styles.radiodentro}/> : null}
              </View>
              <View style={{flex:1, gap:2}}>
                <Text style={styles.titulo}>{f.titulo}</Text>
                <Text style={styles.caption}>{f.texto}</Text>
              </View>
              <Ionicons name={f.icone as any} size={20} color={forma == f.valor ? cores.verde : cores.cinza}/>
            </TouchableOpacity>
          ))}
        </View>

        {moedasMaximo > 0 ? (
          <TouchableOpacity style={[styles.moedas, usarMoedas && styles.moedasativa]} onPress={()=>{ setUsarMoedas(!usarMoedas); setAviso('') }} accessibilityRole="switch" accessibilityState={{checked: usarMoedas}} accessibilityLabel={'Usar ' + moedasMaximo + ' moedas ESG'}>
            <Ionicons name="leaf-outline" size={20} color={cores.verdeEsg}/>
            <Text style={[styles.textobranco, {flex:1}]}>Usar <Text style={{color:cores.verdeEsg}}>{moedasMaximo} moedas ESG</Text></Text>
            <Text style={[styles.textobranco, {color: usarMoedas ? cores.verdeEsg : cores.cinza}]}>- R$ {comCentavos(moedasMaximo * dados.coinValueCents)}</Text>
          </TouchableOpacity>
        ) : (
          <Text style={styles.caption}>Você não tem moedas ESG para usar nessa compra.</Text>
        )}

        <View style={[styles.card, {gap:12}]}>
          <View style={styles.resumo}>
            <Text style={styles.caption}>Valor acordado da peça</Text>
            <Text style={styles.textobranco}>R$ {comCentavos(dados.amountCents)}</Text>
          </View>
          <View style={styles.resumo}>
            <Text style={styles.caption}>Proteção Custódia + Garantia {dados.custodyDays} dias</Text>
            <Text style={[styles.textobranco, {color:cores.verde}]}>Grátis</Text>
          </View>
          {usarMoedas ? (
            <View style={styles.resumo}>
              <Text style={styles.caption}>Abatimento Moedas ESG</Text>
              <Text style={[styles.textobranco, {color:cores.verdeEsg}]}>- R$ {comCentavos(desconto)}</Text>
            </View>
          ) : null}
          <View style={styles.separador}/>
          <View style={styles.resumo}>
            <Text style={styles.rotulo}>Total a pagar</Text>
            <Text style={styles.total}>R$ {comCentavos(total)}</Text>
          </View>
        </View>

        <View style={[styles.linha, {alignItems:'flex-start'}]}>
          <Ionicons name="shield-checkmark-outline" size={14} color={cores.verde}/>
          <Text style={[styles.caption, {flex:1}]}>O vendedor só recebe após você testar a peça e confirmar o QR Code. Pagamento simulado: nenhum valor real é cobrado.</Text>
        </View>

        {aviso ? <Text style={styles.erro} accessibilityLiveRegion="polite">{aviso}</Text> : null}
      </ScrollView>

      <View style={styles.rodape}>
        <TouchableOpacity style={[styles.botao, styles.linha, {justifyContent:'center'}, !pode && styles.desligado]} onPress={finalizar} disabled={!pode} accessibilityRole="button" accessibilityLabel={'Finalizar pagamento de R$ ' + reais(total)} accessibilityState={{disabled: !pode, busy: enviando}}>
          {enviando ? <ActivityIndicator color={cores.fundo}/> : <Ionicons name="lock-closed-outline" size={18} color={cores.fundo}/>}
          <Text style={styles.textobotao}>Finalizar pagamento · R$ {reais(total)}</Text>
        </TouchableOpacity>
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  container:   {flex:1, backgroundColor:cores.fundo, paddingTop:42},
  topo:        {flexDirection:'row', alignItems:'center', justifyContent:'space-between', paddingHorizontal:24, paddingBottom:8},
  botaoicone:  {width:40, height:40, borderRadius:12, borderWidth:1, borderColor:cores.borda, alignItems:'center', justifyContent:'center'},
  titulotopo:  {fontFamily:fontes.titulo, fontSize:18, color:cores.branco},
  card:        {padding:14, borderRadius:12, borderWidth:1, borderColor:cores.borda, backgroundColor:cores.card},
  linha:       {flexDirection:'row', alignItems:'center', gap:8},
  foto:        {width:44, height:44, borderRadius:10, borderWidth:1, borderColor:cores.borda, backgroundColor:cores.verdeFraco, alignItems:'center', justifyContent:'center'},
  titulo:      {fontFamily:fontes.textoForte, fontSize:14, color:cores.branco},
  caption:     {fontFamily:fontes.texto, fontSize:13, color:cores.cinza},
  preco:       {fontFamily:fontes.titulo, fontSize:18, color:cores.verde},
  rotulo:      {fontFamily:fontes.textoForte, fontSize:15, color:cores.branco},
  opcao:       {flexDirection:'row', alignItems:'center', gap:12, padding:14, minHeight:64, borderRadius:12, borderWidth:1, borderColor:cores.borda, backgroundColor:cores.card},
  opcaoativa:  {borderColor:cores.verde, backgroundColor:cores.verdeMedio},
  radio:       {width:20, height:20, borderRadius:10, borderWidth:2, borderColor:cores.borda, alignItems:'center', justifyContent:'center'},
  radiodentro: {width:10, height:10, borderRadius:5, backgroundColor:cores.verde},
  moedas:      {flexDirection:'row', alignItems:'center', gap:10, padding:14, minHeight:52, borderRadius:12, borderWidth:1, borderColor:cores.borda},
  moedasativa: {borderColor:cores.verdeEsg, backgroundColor:cores.verdeFraco},
  resumo:      {flexDirection:'row', alignItems:'center', justifyContent:'space-between', gap:8},
  separador:   {height:1, backgroundColor:cores.borda},
  total:       {fontFamily:fontes.titulo, fontSize:20, color:cores.verde},
  textobranco: {fontFamily:fontes.textoForte, fontSize:14, color:cores.branco},
  alerta:      {flexDirection:'row', alignItems:'center', gap:8, padding:12, borderRadius:12, borderWidth:1, borderColor:cores.vermelho, backgroundColor:cores.vermelhoFraco},
  erro:        {fontFamily:fontes.textoMedio, fontSize:13, color:cores.vermelho},
  rodape:      {paddingHorizontal:24, paddingTop:12, paddingBottom:34, borderTopWidth:1, borderTopColor:cores.borda, backgroundColor:cores.fundo},
  botao:       {height:52, paddingHorizontal:18, borderRadius:12, backgroundColor:cores.verde, alignItems:'center', justifyContent:'center'},
  textobotao:  {fontFamily:fontes.textoForte, fontSize:15, color:cores.fundo},
  desligado:   {opacity:0.4},
  vazio:       {alignItems:'center', gap:12, marginTop:60, paddingHorizontal:24},
  textovazio:  {fontFamily:fontes.texto, fontSize:14, color:cores.cinza, textAlign:'center'},
})

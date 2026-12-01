import { StyleSheet, Text, View, ScrollView, TouchableOpacity, ActivityIndicator } from 'react-native'
import { useState, useEffect } from 'react'
import { useRouter, useLocalSearchParams } from 'expo-router'
import Ionicons from '@expo/vector-icons/Ionicons'
import { chamar, lerResposta } from '../../../src/api'
import { cores, fontes } from '../../../src/cores'

const FORMAS: any = {
  PIX_SANDBOX: 'PIX Custódia Steely',
  CARTAO_SANDBOX: 'Cartão final 4242 (simulado)',
}

function comCentavos(cents: number){
  return (cents / 100).toLocaleString('pt-BR', {minimumFractionDigits: 2, maximumFractionDigits: 2})
}

export default function PedidoConfirmado(){
  const router = useRouter()
  const params = useLocalSearchParams()
  const id = Array.isArray(params.id) ? params.id[0] : params.id
  const idValido = !!id && /^[A-Za-z0-9-]+$/.test(id)

  const [pedido, setPedido] = useState<any>(null)
  const [carregando, setCarregando] = useState(true)
  const [erro, setErro] = useState('')

  async function carregar(){
    if(!idValido){
      setErro('Pedido não encontrado.')
      setCarregando(false)
      return
    }
    setCarregando(true)
    setErro('')
    try{
      const res = await chamar('/orders/' + id)
      const dados = await lerResposta(res)
      if(res.ok) setPedido(dados)
      else if(res.status == 404) setErro('Pedido não encontrado.')
      else setErro(dados.detail || 'erro ao abrir o pedido')
    }catch(e){
      setErro('Sem conexão. Confira a internet.')
    }
    setCarregando(false)
  }

  useEffect(()=>{
    carregar()
  },[id])

  function agendar(){
    if(pedido && pedido.offerId) router.push('/conversa/nova?anuncio=' + pedido.offerId)
    else router.push('/chat')
  }

  function Topo(){
    return (
      <View style={styles.topo}>
        <TouchableOpacity style={styles.botaoicone} onPress={()=> router.replace('/pedidos')} accessibilityRole="button" accessibilityLabel="Fechar" hitSlop={8}>
          <Ionicons name="close" size={18} color={cores.branco}/>
        </TouchableOpacity>
        <Text style={styles.titulotopo}>Pedido confirmado</Text>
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

  if(erro || !pedido){
    return (
      <View style={styles.container}>
        <Topo/>
        <View style={styles.vazio}>
          <Ionicons name="alert-circle-outline" size={36} color={cores.cinza}/>
          <Text style={styles.textovazio} accessibilityLiveRegion="polite">{erro}</Text>
          <TouchableOpacity style={styles.botao} onPress={erro.startsWith('Sem conexão') ? carregar : ()=> router.replace('/pedidos')} accessibilityRole="button">
            <Text style={styles.textobotao}>{erro.startsWith('Sem conexão') ? 'Tentar de novo' : 'Meus pedidos'}</Text>
          </TouchableOpacity>
        </View>
      </View>
    )
  }

  const p = pedido

  return (
    <View style={styles.container}>
      <Topo/>
      <ScrollView contentContainerStyle={{padding:24, gap:14, paddingBottom:40}}>
        <View style={styles.sucesso}>
          <View style={styles.selo}>
            <Ionicons name="checkmark" size={32} color={cores.fundo}/>
          </View>
          <Text style={styles.grande} accessibilityRole="header">Pagamento confirmado!</Text>
          <Text style={[styles.caption, {textAlign:'center'}]}>Pedido #{p.number} · O valor fica reservado e só entra em custódia quando o vendedor ler o QR na entrega; depois disso são 7 dias de garantia.</Text>
        </View>

        <View style={[styles.card, {gap:12}]}>
          <View style={[styles.linha, {gap:12}]}>
            <View style={styles.foto}>
              <Ionicons name="hardware-chip-outline" size={20} color={cores.cinza}/>
            </View>
            <View style={{flex:1}}>
              <Text style={styles.titulo}>{p.offerTitle}</Text>
              <Text style={styles.caption}>Pagamento simulado · {p.escrow.gatewayProvider}</Text>
            </View>
          </View>
          <View style={styles.separador}/>
          <View style={styles.resumo}>
            <Text style={styles.caption}>Valor reservado</Text>
            <Text style={styles.valor}>R$ {comCentavos(p.paidCents)}</Text>
          </View>
          {p.discountCents > 0 ? (
            <View style={styles.resumo}>
              <Text style={styles.caption}>Moedas ESG usadas</Text>
              <Text style={styles.textobranco}>{p.coinsDiscountUsed} · - R$ {comCentavos(p.discountCents)}</Text>
            </View>
          ) : null}
          <View style={styles.resumo}>
            <Text style={styles.caption}>Método de pagamento</Text>
            <Text style={styles.textobranco}>{FORMAS[p.paymentMethod] || p.paymentMethod}</Text>
          </View>
          <View style={styles.resumo}>
            <Text style={styles.caption}>Ponto de encontro</Text>
            <Text style={styles.textobranco}>{p.meetup ? p.meetup.placeName : 'A combinar no chat'}</Text>
          </View>
        </View>

        <View style={styles.esg} accessible accessibilityLabel="Moedas ESG de cashback entram depois da entrega e liberam quando a garantia terminar">
          <Ionicons name="leaf-outline" size={20} color={cores.verdeEsg}/>
          <View style={{flex:1}}>
            <Text style={styles.titulo}>Compra circular</Text>
            <Text style={[styles.caption, {color:cores.verdeEsg}]}>O cashback em moedas ESG entra na entrega e libera depois da garantia.</Text>
          </View>
        </View>

        <View style={styles.info}>
          <Ionicons name="calendar-outline" size={16} color={cores.verde}/>
          <Text style={[styles.caption, {flex:1, color:cores.branco}]}>Agora agende o horário de retirada. O QR Code de liberação estará disponível em Meus Pedidos.</Text>
        </View>
      </ScrollView>

      <View style={styles.rodape}>
        <TouchableOpacity style={styles.botaosecundario} onPress={()=> router.replace('/pedidos')} accessibilityRole="button">
          <Text style={styles.textobranco}>Meus pedidos</Text>
        </TouchableOpacity>
        <TouchableOpacity style={[styles.botao, styles.linha, {flex:1, justifyContent:'center'}]} onPress={agendar} accessibilityRole="button" accessibilityLabel="Agendar retirada" accessibilityHint="Abre a conversa com o vendedor para combinar o horário">
          <Ionicons name="calendar-outline" size={18} color={cores.fundo}/>
          <Text style={styles.textobotao}>Agendar retirada</Text>
        </TouchableOpacity>
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  container:      {flex:1, backgroundColor:cores.fundo, paddingTop:42},
  topo:           {flexDirection:'row', alignItems:'center', justifyContent:'space-between', paddingHorizontal:24, paddingBottom:8},
  botaoicone:     {width:40, height:40, borderRadius:12, borderWidth:1, borderColor:cores.borda, alignItems:'center', justifyContent:'center'},
  titulotopo:     {fontFamily:fontes.titulo, fontSize:18, color:cores.branco},
  sucesso:        {alignItems:'center', gap:8, paddingVertical:8},
  selo:           {width:64, height:64, borderRadius:32, backgroundColor:cores.verde, alignItems:'center', justifyContent:'center'},
  grande:         {fontFamily:fontes.titulo, fontSize:24, color:cores.branco},
  card:           {padding:14, borderRadius:12, borderWidth:1, borderColor:cores.borda, backgroundColor:cores.card},
  linha:          {flexDirection:'row', alignItems:'center', gap:8},
  foto:           {width:44, height:44, borderRadius:10, borderWidth:1, borderColor:cores.borda, backgroundColor:cores.verdeFraco, alignItems:'center', justifyContent:'center'},
  titulo:         {fontFamily:fontes.textoForte, fontSize:14, color:cores.branco},
  caption:        {fontFamily:fontes.texto, fontSize:13, color:cores.cinza},
  separador:      {height:1, backgroundColor:cores.borda},
  resumo:         {flexDirection:'row', alignItems:'center', justifyContent:'space-between', gap:8},
  valor:          {fontFamily:fontes.titulo, fontSize:18, color:cores.verde},
  textobranco:    {fontFamily:fontes.textoForte, fontSize:14, color:cores.branco},
  esg:            {flexDirection:'row', alignItems:'center', gap:12, padding:14, borderRadius:12, borderWidth:1, borderColor:cores.verdeEsg, backgroundColor:cores.verdeFraco},
  info:           {flexDirection:'row', alignItems:'center', gap:8, padding:12, borderRadius:12, backgroundColor:cores.cinzaFraco},
  rodape:         {flexDirection:'row', gap:10, paddingHorizontal:24, paddingTop:12, paddingBottom:34, borderTopWidth:1, borderTopColor:cores.borda, backgroundColor:cores.fundo},
  botao:          {height:52, paddingHorizontal:18, borderRadius:12, backgroundColor:cores.verde, alignItems:'center', justifyContent:'center'},
  textobotao:     {fontFamily:fontes.textoForte, fontSize:15, color:cores.fundo},
  botaosecundario:{height:52, paddingHorizontal:18, borderRadius:12, borderWidth:1, borderColor:cores.borda, alignItems:'center', justifyContent:'center'},
  vazio:          {alignItems:'center', gap:12, marginTop:60, paddingHorizontal:24},
  textovazio:     {fontFamily:fontes.texto, fontSize:14, color:cores.cinza, textAlign:'center'},
})

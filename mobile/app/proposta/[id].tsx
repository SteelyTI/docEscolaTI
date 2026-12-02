import { StyleSheet, Text, View, TextInput, ScrollView, TouchableOpacity, ActivityIndicator, KeyboardAvoidingView, Platform } from 'react-native'
import { useState, useEffect, useRef } from 'react'
import { useRouter, useLocalSearchParams } from 'expo-router'
import Ionicons from '@expo/vector-icons/Ionicons'
import { reais, paraCentavos } from '../../src/RascunhoContext'
import { chamar, lerResposta } from '../../src/api'
import { cores, fontes } from '../../src/cores'

const DESCONTOS = [10, 6, 3]

function redondo(c: number, preco: number){
  const r = preco >= 10000 ? Math.round(c / 1000) * 1000 : Math.floor(c / 100) * 100
  return Math.min(r, preco)
}

export default function Proposta(){
  const router = useRouter()
  const params = useLocalSearchParams()
  const id = Array.isArray(params.id) ? params.id[0] : params.id

  const [anuncio, setAnuncio] = useState<any>(null)
  const [valor, setValor] = useState('')
  const [mensagem, setMensagem] = useState('')
  const [carregando, setCarregando] = useState(true)
  const [enviando, setEnviando] = useState(false)
  const travado = useRef(false)
  const [erro, setErro] = useState('')
  const [erroValor, setErroValor] = useState('')
  const [erroEnvio, setErroEnvio] = useState('')

  async function carregar(){
    if(!id || !/^[A-Za-z0-9-]+$/.test(id)){
      setErro('Anúncio não encontrado.')
      setCarregando(false)
      return
    }
    try{
      const res = await chamar('/offers/' + id)
      const dados = await lerResposta(res)
      if(res.ok) setAnuncio(dados)
      else setErro(res.status == 404 ? 'Esse anúncio não está mais disponível.' : (dados.detail || 'erro ao abrir o anúncio'))
    }catch(e){
      setErro('Sem conexão. Confira a internet.')
    }
    setCarregando(false)
  }

  useEffect(()=>{
    carregar()
  },[id])

  async function enviar(){
    setErroValor('')
    setErroEnvio('')
    const centavos = paraCentavos(valor)
    if(!centavos){
      setErroValor('Informe o valor da sua oferta.')
      return
    }
    if(centavos > anuncio.priceCents){
      setErroValor('A proposta não pode passar do preço anunciado.')
      return
    }
    if(travado.current) return
    travado.current = true
    setEnviando(true)
    try{
      const corpo: any = {amountCents: centavos, deliveryMode: 'PONTO_SEGURO'}
      if(mensagem.trim()) corpo.message = mensagem.trim()
      const res = await chamar('/offers/' + anuncio.id + '/proposals', {method: 'POST', body: JSON.stringify(corpo)})
      const dados = await lerResposta(res)
      if(res.ok){
        router.replace('/conversa/nova?anuncio=' + dados.offerId)
        return
      }else if(dados.code == 'PROPOSAL_BELOW_MINIMUM' || dados.code == 'VALIDATION_ERROR'){
        setErroValor(dados.detail)
      }else{
        setErroEnvio(dados.detail || 'Não deu para enviar a proposta.')
      }
    }catch(e){
      setErroEnvio('Sem conexão. A proposta não foi enviada.')
    }
    travado.current = false
    setEnviando(false)
  }

  const topo = (
    <View style={styles.topo}>
      <TouchableOpacity style={styles.botaoicone} onPress={()=> router.back()} accessibilityRole="button" accessibilityLabel="Voltar" hitSlop={8}>
        <Ionicons name="chevron-back" size={18} color={cores.branco}/>
      </TouchableOpacity>
      <Text style={styles.titulotopo}>Enviar proposta</Text>
      <View style={{width:40}}/>
    </View>
  )

  if(carregando){
    return (
      <View style={styles.container}>
        {topo}
        <ActivityIndicator color={cores.verde} style={{marginTop:40}}/>
      </View>
    )
  }

  if(erro){
    return (
      <View style={styles.container}>
        {topo}
        <View style={styles.vazio}>
          <Text style={styles.textovazio} accessibilityLiveRegion="polite">{erro}</Text>
          <TouchableOpacity style={styles.botao} onPress={()=> router.back()} accessibilityRole="button">
            <Text style={styles.textobotao}>Voltar</Text>
          </TouchableOpacity>
        </View>
      </View>
    )
  }

  const centavos = paraCentavos(valor)
  const diferenca = centavos ? Math.round((centavos - anuncio.priceCents) / anuncio.priceCents * 100) : null
  const podeProposta = anuncio.status == 'ATIVA' && !anuncio.inAuction

  return (
    <KeyboardAvoidingView style={styles.container} behavior={Platform.OS == 'ios' ? 'padding' : undefined}>
      {topo}
      <ScrollView contentContainerStyle={{padding:24, gap:18, paddingBottom:40}} keyboardShouldPersistTaps="handled">
        <View style={styles.card}>
          <View style={styles.icone}>
            <Ionicons name="hardware-chip-outline" size={22} color={cores.verde}/>
          </View>
          <View style={{flex:1}}>
            <Text style={styles.titulo} numberOfLines={2}>{anuncio.title}</Text>
            <Text style={styles.caption}>Anunciado por R$ {reais(anuncio.priceCents)} · {anuncio.seller ? anuncio.seller.displayName : ''}</Text>
          </View>
        </View>

        {!podeProposta ? (
          <View style={styles.aviso}>
            <Ionicons name="information-circle-outline" size={16} color={cores.cinza}/>
            <Text style={[styles.caption, {flex:1}]}>Esse anúncio não está aceitando propostas agora.</Text>
          </View>
        ) : null}

        <View style={{gap:8}}>
          <Text style={styles.rotulo}>Valor da sua oferta <Text style={{color:cores.vermelho}}>*</Text></Text>
          <View style={[styles.campovalor, erroValor ? {borderColor:cores.vermelho} : null]}>
            <Text style={styles.cifrao}>R$</Text>
            <TextInput
              style={styles.inputvalor}
              value={valor}
              onChangeText={(t)=>{ setValor(t.replace(/[^\d,.]/g, '')); setErroValor('') }}
              keyboardType="decimal-pad"
              placeholder="0"
              placeholderTextColor={cores.placeholder}
              accessibilityLabel="Valor da sua oferta"
            />
            {diferenca != null ? <Text style={[styles.caption, diferenca > 0 && {color:cores.vermelho}]}>{diferenca > 0 ? '+' : ''}{diferenca}% do pedido</Text> : null}
          </View>
          {erroValor ? <Text style={styles.erro} accessibilityLiveRegion="polite">{erroValor}</Text> : null}
          <View style={styles.linha}>
            {DESCONTOS.map(d => redondo(anuncio.priceCents * (100 - d) / 100, anuncio.priceCents)).filter((c, i, l)=> c >= 100 && c < anuncio.priceCents && l.indexOf(c) == i).map(c => {
              const ativo = centavos == c
              return (
                <TouchableOpacity key={c} style={[styles.chip, ativo && styles.chipativo]} onPress={()=>{ setValor(String(c / 100)); setErroValor('') }} accessibilityRole="button" accessibilityLabel={'Oferecer R$ ' + reais(c)}>
                  <Text style={[styles.textochip, {color: ativo ? cores.verde : cores.branco}]}>R$ {reais(c)}</Text>
                </TouchableOpacity>
              )
            })}
          </View>
        </View>

        <View style={{gap:8}}>
          <Text style={styles.rotulo}>Modalidade de entrega <Text style={{color:cores.vermelho}}>*</Text></Text>
          <View style={[styles.opcao, styles.chipativo]} accessibilityRole="radio" accessibilityState={{checked: true}}>
            <Ionicons name="shield-checkmark-outline" size={20} color={cores.verde}/>
            <View style={{flex:1}}>
              <Text style={styles.titulo}>Encontro em ponto seguro</Text>
              <Text style={styles.caption}>O local é combinado no chat · Validação por QR</Text>
            </View>
            <Ionicons name="radio-button-on" size={20} color={cores.verde}/>
          </View>
        </View>

        <View style={{gap:8}}>
          <Text style={styles.rotulo}>Mensagem ao vendedor</Text>
          <TextInput
            style={styles.input}
            value={mensagem}
            onChangeText={setMensagem}
            placeholder="Ex.: consigo retirar amanhã às 18h no ponto seguro."
            placeholderTextColor={cores.placeholder}
            maxLength={300}
            multiline
            accessibilityLabel="Mensagem ao vendedor"
          />
        </View>

        <View style={styles.aviso}>
          <Ionicons name="time-outline" size={16} color={cores.cinza}/>
          <Text style={[styles.caption, {flex:1}]}>Proposta válida por 24 h. Pagamento protegido pela Custódia Steely.</Text>
        </View>

        {erroEnvio ? <Text style={styles.erro} accessibilityLiveRegion="polite">{erroEnvio}</Text> : null}
      </ScrollView>

      <View style={styles.rodape}>
        <TouchableOpacity style={styles.botaosecundario} onPress={()=> router.back()} accessibilityRole="button">
          <Text style={styles.textobranco}>Cancelar</Text>
        </TouchableOpacity>
        <TouchableOpacity style={[styles.botao, {flex:1}, (!podeProposta || enviando) && {opacity:0.4}]} onPress={enviar} disabled={!podeProposta || enviando} accessibilityRole="button" accessibilityState={{disabled: !podeProposta || enviando}}>
          {enviando ? <ActivityIndicator color={cores.fundo}/> : <Text style={styles.textobotao}>Enviar proposta</Text>}
        </TouchableOpacity>
      </View>
    </KeyboardAvoidingView>
  )
}

const styles = StyleSheet.create({
  container:      {flex:1, backgroundColor:cores.fundo, paddingTop:42},
  topo:           {flexDirection:'row', alignItems:'center', justifyContent:'space-between', paddingHorizontal:24, paddingBottom:8},
  botaoicone:     {width:40, height:40, borderRadius:12, borderWidth:1, borderColor:cores.borda, alignItems:'center', justifyContent:'center'},
  titulotopo:     {fontFamily:fontes.textoForte, fontSize:16, color:cores.branco},
  card:           {flexDirection:'row', alignItems:'center', gap:12, padding:14, borderRadius:12, borderWidth:1, borderColor:cores.borda, backgroundColor:cores.card},
  icone:          {width:48, height:48, borderRadius:10, backgroundColor:cores.verdeFraco, alignItems:'center', justifyContent:'center'},
  titulo:         {fontFamily:fontes.textoForte, fontSize:15, color:cores.branco},
  caption:        {fontFamily:fontes.texto, fontSize:13, color:cores.cinza},
  rotulo:         {fontFamily:fontes.textoForte, fontSize:14, color:cores.branco},
  campovalor:     {flexDirection:'row', alignItems:'center', gap:8, minHeight:56, paddingHorizontal:16, borderRadius:12, borderWidth:1, borderColor:cores.verde, backgroundColor:cores.campo},
  cifrao:         {fontFamily:fontes.titulo, fontSize:20, color:cores.cinza},
  inputvalor:     {flex:1, fontFamily:fontes.titulo, fontSize:24, color:cores.branco},
  linha:          {flexDirection:'row', gap:8},
  chip:           {flex:1, minHeight:44, borderRadius:999, borderWidth:1, borderColor:cores.borda, backgroundColor:cores.campo, alignItems:'center', justifyContent:'center'},
  chipativo:      {borderColor:cores.verde, backgroundColor:cores.verdeFraco},
  textochip:      {fontFamily:fontes.textoMedio, fontSize:13},
  opcao:          {flexDirection:'row', alignItems:'center', gap:12, padding:14, borderRadius:12, borderWidth:1},
  input:          {minHeight:80, padding:14, borderRadius:12, borderWidth:1, borderColor:cores.borda, backgroundColor:cores.campo, color:cores.branco, fontFamily:fontes.texto, fontSize:15, textAlignVertical:'top'},
  aviso:          {flexDirection:'row', alignItems:'center', gap:8, padding:12, borderRadius:12, backgroundColor:cores.cinzaFraco},
  erro:           {fontFamily:fontes.textoMedio, fontSize:13, color:cores.vermelho},
  rodape:         {flexDirection:'row', gap:10, paddingHorizontal:24, paddingTop:12, paddingBottom:34, borderTopWidth:1, borderTopColor:cores.borda, backgroundColor:cores.fundo},
  botao:          {height:52, paddingHorizontal:18, borderRadius:12, backgroundColor:cores.verde, alignItems:'center', justifyContent:'center'},
  textobotao:     {fontFamily:fontes.textoForte, fontSize:15, color:cores.fundo},
  botaosecundario:{height:52, paddingHorizontal:18, borderRadius:12, borderWidth:1, borderColor:cores.borda, alignItems:'center', justifyContent:'center'},
  textobranco:    {fontFamily:fontes.textoForte, fontSize:15, color:cores.branco},
  vazio:          {alignItems:'center', gap:12, marginTop:60, paddingHorizontal:24},
  textovazio:     {fontFamily:fontes.texto, fontSize:14, color:cores.cinza, textAlign:'center'},
})

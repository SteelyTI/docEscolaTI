import { StyleSheet, Text, View, ScrollView, TouchableOpacity, ActivityIndicator, TextInput, KeyboardAvoidingView, Platform } from 'react-native'
import { useState, useCallback, useRef } from 'react'
import { useRouter, useFocusEffect, useLocalSearchParams } from 'expo-router'
import Ionicons from '@expo/vector-icons/Ionicons'
import { randomUUID } from 'expo-crypto'
import { chamar, lerResposta } from '../../../src/api'
import { cores, fontes } from '../../../src/cores'

function dataCurta(data: string){
  const partes = String(data || '').split('-')
  if(partes.length < 3) return ''
  return partes[2] + '/' + partes[1] + '/' + partes[0]
}

function km(n: any){
  if(n == null || !Number.isFinite(Number(n))) return ''
  return Number(n).toFixed(1).replace('.', ',') + ' km'
}

function selo(ong: any){
  const partes = []
  if(ong.verified) partes.push('ONG verificada')
  if(km(ong.distanceKm)) partes.push(km(ong.distanceKm))
  return partes.join(' · ')
}

function definitivo(res: any, dados: any){
  if(res.status < 400 || res.status >= 500) return false
  if(res.status == 401 || res.status == 408 || res.status == 429) return false
  if(res.status == 409 && dados.code == 'IDEMPOTENCY_IN_PROGRESS') return false
  return true
}

function iconeItem(titulo: string){
  if(/mem[oó]ria/i.test(titulo)) return 'albums-outline'
  if(/processador/i.test(titulo)) return 'hardware-chip-outline'
  return 'game-controller-outline'
}

export default function DoarParaOng(){
  const router = useRouter()
  const {id} = useLocalSearchParams<any>()

  const [pedido, setPedido] = useState<any>(null)
  const [carregando, setCarregando] = useState(true)
  const [erro, setErro] = useState('')
  const [escolhido, setEscolhido] = useState('')
  const [mensagem, setMensagem] = useState('')
  const [enviando, setEnviando] = useState(false)
  const [erroEnvio, setErroEnvio] = useState('')
  const [feito, setFeito] = useState<any>(null)
  const chave = useRef('')
  const ultimoCorpo = useRef('')
  const travado = useRef(false)

  async function carregar(){
    setCarregando(true)
    setErro('')
    try{
      const res = await chamar('/ong/requests/' + encodeURIComponent(String(id || '')))
      const dados = await lerResposta(res)
      if(res.ok){
        setPedido(dados)
        const itens = dados.compatibleItems || []
        setEscolhido(atual => {
          if(atual && itens.find((i: any)=> i.offerId == atual)) return atual
          const ativo = itens.find((i: any)=> i.status == 'ATIVA') || itens[0]
          return ativo ? ativo.offerId : ''
        })
      }else if(res.status != 401){
        setErro(dados.detail || 'Não deu pra abrir esse pedido.')
      }
    }catch(e){
      setErro('Sem conexão. Confira a internet.')
    }
    setCarregando(false)
  }

  useFocusEffect(useCallback(()=>{
    carregar()
  },[id]))

  function escolher(offerId: string){
    if(offerId == escolhido) return
    setEscolhido(offerId)
    setErroEnvio('')
  }

  function mudarMensagem(t: string){
    setMensagem(t)
    setErroEnvio('')
  }

  async function oferecer(){
    if(travado.current) return
    if(!escolhido){
      setErroEnvio('Escolha o item que você vai doar.')
      return
    }
    travado.current = true
    setEnviando(true)
    setErroEnvio('')
    const corpo = JSON.stringify({offerId: escolhido, message: mensagem.trim()})
    if(!chave.current || corpo != ultimoCorpo.current) chave.current = randomUUID()
    ultimoCorpo.current = corpo
    try{
      const res = await chamar('/ong/requests/' + encodeURIComponent(pedido.id) + '/donations', {
        method: 'POST',
        headers: {'Idempotency-Key': chave.current},
        body: corpo
      })
      const dados = await lerResposta(res)
      if(res.ok){
        setFeito(dados)
      }else if(res.status != 401){
        if(dados.code == 'REQUEST_FULFILLED') setPedido({...pedido, status: 'CONCLUIDO'})
        setErroEnvio(dados.detail || 'Não deu pra oferecer a doação.')
        if(definitivo(res, dados)) chave.current = ''
      }
    }catch(e){
      setErroEnvio('Sem conexão. Confira a internet e tente de novo.')
    }
    travado.current = false
    setEnviando(false)
  }

  if(carregando && !pedido){
    return (
      <View style={[styles.tela, styles.centro]}>
        <ActivityIndicator color={cores.verde}/>
      </View>
    )
  }

  if(!pedido){
    return (
      <View style={[styles.tela, styles.centro]}>
        <Ionicons name="cloud-offline-outline" size={36} color={cores.cinza}/>
        <Text style={styles.textoerro}>{erro || 'Não deu pra abrir esse pedido.'}</Text>
        <TouchableOpacity style={styles.botaotentar} onPress={carregar} accessibilityRole="button">
          <Text style={styles.textotentar}>Tentar de novo</Text>
        </TouchableOpacity>
      </View>
    )
  }

  if(feito){
    return (
      <View style={[styles.tela, styles.centro]}>
        <View style={styles.sucesso}>
          <Ionicons name="checkmark" size={28} color={cores.fundo}/>
        </View>
        <Text style={[styles.titulo, {marginTop:16, textAlign:'center'}]} accessibilityRole="header">Doação oferecida!</Text>
        <Text style={[styles.textoerro, {lineHeight:20}]}>Leve o item até {pedido.ong.name}. Na entrega, a ONG lê o seu QR Code e confirma.</Text>
        <Text style={[styles.textoerro, {color:cores.verdeEsg, marginTop:8}]}>Você ganha {feito.coinsOnDelivery != null ? feito.coinsOnDelivery : feito.coinsEarned} moedas quando a entrega for confirmada.</Text>
        {feito.protocolCode ? <Text style={[styles.textoerro, {marginTop:8}]}>Protocolo {feito.protocolCode}</Text> : null}
        <TouchableOpacity style={[styles.botao, {alignSelf:'stretch', marginTop:24}]} onPress={()=> router.back()} accessibilityRole="button" accessibilityLabel="Voltar ao mural">
          <Text style={styles.textobotao}>Voltar ao mural</Text>
        </TouchableOpacity>
      </View>
    )
  }

  const itens = pedido.compatibleItems || []
  const atendido = pedido.status != 'ABERTO' || pedido.received >= pedido.goal
  const pct = pedido.goal > 0 ? Math.min(100, (pedido.received / pedido.goal) * 100) : 0

  return (
    <KeyboardAvoidingView style={styles.tela} behavior={Platform.OS == 'ios' ? 'padding' : undefined}>
      <ScrollView contentContainerStyle={styles.conteudo} keyboardShouldPersistTaps="handled">
        <View style={styles.topo}>
          <TouchableOpacity style={styles.botaoicone} onPress={()=> router.back()} accessibilityRole="button" accessibilityLabel="Voltar" hitSlop={8}>
            <Ionicons name="chevron-back" size={16} color={cores.branco}/>
          </TouchableOpacity>
          <Text style={styles.titulo} accessibilityRole="header">Doar para ONG</Text>
          <View style={{width:32}}/>
        </View>

        <View style={styles.card}>
          <View style={{flexDirection:'row', alignItems:'center'}}>
            <View style={styles.tileong}>
              <Ionicons name="people-outline" size={22} color={cores.verdeEsg}/>
            </View>
            <View style={{flex:1, marginLeft:12}}>
              <Text style={styles.nome}>{pedido.ong.name}</Text>
              <View style={{flexDirection:'row', alignItems:'center', marginTop:2}}>
                {pedido.ong.verified ? <Ionicons name="shield-checkmark-outline" size={12} color={cores.verde}/> : null}
                <Text style={styles.verde}>{selo(pedido.ong)}</Text>
              </View>
            </View>
          </View>
          <Text style={styles.titulopedido}>{pedido.title}</Text>
          <View style={styles.chips}>
            {[...(pedido.categories || []), pedido.requirement].filter(t => t).map((c: string)=> (
              <View key={c} style={styles.chip}><Text style={styles.textochip}>{c}</Text></View>
            ))}
          </View>
          <View style={[styles.linhaentre, {marginTop:6}]} accessible accessibilityLabel={'Itens recebidos: ' + pedido.received + ' de ' + pedido.goal}>
            <Text style={styles.cinza}>Itens recebidos</Text>
            <Text style={styles.forte}>{pedido.received} de {pedido.goal}</Text>
          </View>
          <View style={styles.trilho}>
            <View style={[styles.preenchido, {width: pct + '%'}]}/>
          </View>
          <View style={{flexDirection:'row', alignItems:'center', marginTop:10}}>
            <Ionicons name="time-outline" size={13} color={cores.cinza}/>
            <Text style={[styles.cinza, {marginLeft:5}]}>Pedido aberto até {dataCurta(pedido.openUntil)} · {pedido.daysOnBoard} dias no mural</Text>
          </View>
        </View>

        {atendido ? (
          <View style={[styles.info, {marginTop:16}]} accessibilityLiveRegion="polite">
            <Ionicons name="checkmark-circle-outline" size={16} color={cores.verdeEsg}/>
            <Text style={[styles.cinza, {flex:1, marginLeft:8, fontSize:13}]}>Esse pedido já foi atendido. Obrigado! Veja outros pedidos no mural.</Text>
          </View>
        ) : null}

        <Text style={styles.rotulo}>Item que você vai doar <Text style={{color:cores.vermelho}}>*</Text></Text>
        {itens.length == 0 ? (
          <View style={styles.vazio}>
            <Text style={[styles.cinza, {fontSize:13, lineHeight:18}]}>Você não tem anúncios que combinam com esse pedido ({(pedido.categories || []).join(', ')}).</Text>
            <TouchableOpacity onPress={()=> router.push('/anuncios')} accessibilityRole="button" accessibilityLabel="Ver meus anúncios" style={{marginTop:8}}>
              <Text style={styles.link}>Ver meus anúncios</Text>
            </TouchableOpacity>
          </View>
        ) : itens.map((it: any)=> {
          const on = it.offerId == escolhido
          const status = it.status == 'PAUSADA' ? 'Compatível · anúncio pausado' : 'Compatível com o pedido'
          return (
            <TouchableOpacity key={it.offerId} style={[styles.opcao, on && styles.opcaoon]} onPress={()=> escolher(it.offerId)} disabled={atendido} accessibilityRole="radio" accessibilityLabel={it.title + ', ' + status} accessibilityState={{checked: on, disabled: atendido}}>
              <View style={[styles.radio, on && styles.radioon]}>{on ? <View style={styles.ponto}/> : null}</View>
              <View style={styles.tileitem}>
                <Ionicons name={iconeItem(it.title) as any} size={18} color={cores.cinza}/>
              </View>
              <View style={{flex:1, marginLeft:12}}>
                <Text style={styles.forte}>{it.title}</Text>
                <Text style={[styles.cinza, on && {color:cores.verde}, {marginTop:2}]}>{status}</Text>
              </View>
            </TouchableOpacity>
          )
        })}

        <Text style={styles.rotulo}>Como entregar <Text style={{color:cores.vermelho}}>*</Text></Text>
        <View style={[styles.opcao, styles.opcaoon]} accessible accessibilityRole="radio" accessibilityLabel="Levar até a ONG, confirmação por QR Code na entrega" accessibilityState={{checked: true}}>
          <View style={[styles.radio, styles.radioon]}><View style={styles.ponto}/></View>
          <View style={{flex:1, marginLeft:12}}>
            <Text style={styles.forte}>Levar até a ONG</Text>
            <Text style={[styles.cinza, {marginTop:2}]}>Confirmação por QR Code na entrega</Text>
          </View>
          <Ionicons name="qr-code-outline" size={20} color={cores.verde}/>
        </View>

        <Text style={styles.rotulo}>Mensagem para a ONG (opcional)</Text>
        <TextInput
          style={[styles.input, erroEnvio && /contato|telefone|e-mail/i.test(erroEnvio) ? {borderColor:cores.vermelho} : null]}
          value={mensagem}
          onChangeText={mudarMensagem}
          placeholder="Ex.: a placa funciona, só precisa de limpeza"
          placeholderTextColor={cores.placeholder}
          multiline
          maxLength={280}
          editable={!atendido}
          accessibilityLabel="Mensagem para a ONG"
        />

        <View style={[styles.info, {marginTop:14}]}>
          <Ionicons name="leaf-outline" size={16} color={cores.verdeEsg}/>
          <Text style={[styles.cinza, {flex:1, marginLeft:8, fontSize:13, lineHeight:18}]}>Após a entrega, você recebe o Termo de Doação em PDF e o item entra no seu impacto ESG.</Text>
        </View>

        {erroEnvio ? <Text style={styles.erro} accessibilityRole="alert">{erroEnvio}</Text> : null}
      </ScrollView>

      <View style={styles.rodape}>
        <TouchableOpacity style={styles.botaovoltar} onPress={()=> router.back()} accessibilityRole="button" accessibilityLabel="Voltar ao mural">
          <Text style={styles.textovoltar}>Voltar</Text>
        </TouchableOpacity>
        <TouchableOpacity style={[styles.botao, {flex:1, marginLeft:12}, (enviando || atendido || itens.length == 0) && {opacity:0.5}]} onPress={oferecer} disabled={enviando || atendido || itens.length == 0} accessibilityRole="button" accessibilityLabel="Oferecer doação" accessibilityState={{disabled: enviando || atendido || itens.length == 0, busy: enviando}}>
          {enviando ? <ActivityIndicator color={cores.fundo}/> : (
            <View style={{flexDirection:'row', alignItems:'center'}}>
              <Ionicons name="heart-outline" size={18} color={cores.fundo}/>
              <Text style={styles.textobotao}>Oferecer doação</Text>
            </View>
          )}
        </TouchableOpacity>
      </View>
    </KeyboardAvoidingView>
  )
}

const styles = StyleSheet.create({
  tela:         {flex:1, backgroundColor:cores.fundo},
  centro:       {alignItems:'center', justifyContent:'center', paddingHorizontal:32},
  conteudo:     {paddingHorizontal:20, paddingTop:56, paddingBottom:32},
  topo:         {flexDirection:'row', alignItems:'center', justifyContent:'space-between'},
  titulo:       {fontFamily:fontes.titulo, fontSize:18, color:cores.branco},
  botaoicone:   {width:32, height:32, borderWidth:1, borderColor:cores.borda, borderRadius:8, alignItems:'center', justifyContent:'center'},
  card:         {backgroundColor:cores.card, borderWidth:1, borderColor:cores.borda, borderRadius:12, padding:14, marginTop:20},
  tileong:      {width:44, height:44, borderRadius:10, alignItems:'center', justifyContent:'center', backgroundColor:'rgba(168,239,196,0.12)'},
  nome:         {fontFamily:fontes.textoForte, fontSize:14, color:cores.branco},
  verde:        {fontFamily:fontes.textoMedio, fontSize:11, color:cores.verde, marginLeft:4},
  titulopedido: {fontFamily:fontes.tituloMedio, fontSize:16, lineHeight:22, color:cores.branco, marginTop:12},
  chips:        {flexDirection:'row', flexWrap:'wrap', marginTop:10},
  chip:         {backgroundColor:cores.verdeForte, borderRadius:999, paddingHorizontal:10, paddingVertical:4, marginRight:6, marginBottom:6},
  textochip:    {fontFamily:fontes.textoMedio, fontSize:11, color:cores.verde},
  linhaentre:   {flexDirection:'row', alignItems:'center', justifyContent:'space-between'},
  cinza:        {fontFamily:fontes.textoMedio, fontSize:11, color:cores.cinza},
  forte:        {fontFamily:fontes.textoForte, fontSize:14, color:cores.branco},
  trilho:       {height:6, borderRadius:999, backgroundColor:cores.borda, marginTop:6, overflow:'hidden'},
  preenchido:   {height:6, borderRadius:999, backgroundColor:cores.verde},
  rotulo:       {fontFamily:fontes.texto, fontSize:13, color:cores.cinza, marginTop:20, marginBottom:8},
  opcao:        {flexDirection:'row', alignItems:'center', borderWidth:1, borderColor:cores.borda, borderRadius:12, backgroundColor:cores.campo, paddingHorizontal:14, paddingVertical:12, marginBottom:8, minHeight:56},
  opcaoon:      {borderColor:cores.verde, backgroundColor:cores.verdeMedio},
  radio:        {width:18, height:18, borderRadius:9, borderWidth:2, borderColor:cores.borda, alignItems:'center', justifyContent:'center'},
  radioon:      {borderColor:cores.verde},
  ponto:        {width:8, height:8, borderRadius:4, backgroundColor:cores.verde},
  tileitem:     {width:36, height:36, borderRadius:8, alignItems:'center', justifyContent:'center', backgroundColor:cores.borda, marginLeft:12},
  vazio:        {borderWidth:1, borderColor:cores.borda, borderRadius:12, padding:14},
  link:         {fontFamily:fontes.textoForte, fontSize:13, color:cores.verde},
  input:        {minHeight:80, borderWidth:1, borderColor:cores.borda, borderRadius:12, backgroundColor:cores.campo, paddingHorizontal:14, paddingTop:12, fontFamily:fontes.texto, fontSize:14, color:cores.branco, textAlignVertical:'top'},
  info:         {flexDirection:'row', alignItems:'flex-start', padding:12, borderRadius:12, backgroundColor:'rgba(168,239,196,0.08)', borderWidth:1, borderColor:'rgba(168,239,196,0.2)'},
  erro:         {fontFamily:fontes.textoMedio, fontSize:13, color:cores.vermelho, marginTop:12},
  rodape:       {flexDirection:'row', borderTopWidth:1, borderTopColor:cores.borda, paddingHorizontal:20, paddingTop:14, paddingBottom:28},
  botaovoltar:  {height:48, paddingHorizontal:20, borderRadius:12, borderWidth:1, borderColor:cores.borda, alignItems:'center', justifyContent:'center'},
  textovoltar:  {fontFamily:fontes.textoForte, fontSize:15, color:cores.branco},
  botao:        {height:48, borderRadius:12, backgroundColor:cores.verde, alignItems:'center', justifyContent:'center'},
  textobotao:   {fontFamily:fontes.textoForte, fontSize:15, color:cores.fundo, marginLeft:8},
  sucesso:      {width:56, height:56, borderRadius:28, backgroundColor:cores.verde, alignItems:'center', justifyContent:'center'},
  textoerro:    {fontFamily:fontes.texto, fontSize:14, color:cores.cinza, textAlign:'center', marginTop:12},
  botaotentar:  {borderWidth:1, borderColor:cores.borda, borderRadius:10, paddingHorizontal:18, height:44, justifyContent:'center', marginTop:16},
  textotentar:  {fontFamily:fontes.textoMedio, fontSize:14, color:cores.branco},
})

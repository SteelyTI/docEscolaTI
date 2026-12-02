import { StyleSheet, Text, View, TextInput, TouchableOpacity, FlatList, ActivityIndicator, KeyboardAvoidingView, Platform } from 'react-native'
import { useState, useEffect, useRef, useCallback } from 'react'
import { useRouter, useLocalSearchParams, useFocusEffect } from 'expo-router'
import Ionicons from '@expo/vector-icons/Ionicons'
import { reais } from '../../src/RascunhoContext'
import { chamar, lerResposta } from '../../src/api'
import { useSessao } from '../../src/SessaoContext'
import { cores, fontes } from '../../src/cores'

const STATUS: any = {
  PENDENTE: 'Esperando resposta',
  ACEITA: 'Aceita',
  RECUSADA: 'Recusada',
  CANCELADA: 'Cancelada',
  EXPIRADA: 'Expirada',
}

function hora(data: string){
  const d = new Date(data)
  return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0')
}

export default function Conversa(){
  const router = useRouter()
  const sessao = useSessao()
  const eu = sessao && sessao.usuario ? sessao.usuario.id : ''
  const params = useLocalSearchParams()
  const id = Array.isArray(params.id) ? params.id[0] : params.id
  const anuncio = Array.isArray(params.anuncio) ? params.anuncio[0] : params.anuncio

  const [conversa, setConversa] = useState<any>(null)
  const [mensagens, setMensagens] = useState<any[]>([])
  const [texto, setTexto] = useState('')
  const [carregando, setCarregando] = useState(true)
  const [enviando, setEnviando] = useState(false)
  const [erro, setErro] = useState('')
  const [aviso, setAviso] = useState('')
  const [respondendo, setRespondendo] = useState(false)
  const [pedidoAceito, setPedidoAceito] = useState<any>(null)
  const [erroMensagens, setErroMensagens] = useState(false)
  const lista = useRef<any>(null)
  const pedido = useRef(0)
  const busca = useRef(0)
  const versao = useRef(0)
  const conversaAtual = useRef<any>(null)
  const euAtual = useRef(eu)
  euAtual.current = eu

  async function buscarMensagens(tid: string){
    const meu = ++pedido.current
    const res = await chamar('/chats/' + tid + '/messages')
    const dados = await lerResposta(res)
    if(meu != pedido.current) return
    if(res.ok){
      setMensagens((dados.data || []).slice().reverse())
      setErroMensagens(false)
    }else{
      setErroMensagens(true)
    }
  }

  async function recarregar(tid: string){
    const minha = ++versao.current
    const res = await chamar('/chats/' + tid)
    const dados = await lerResposta(res)
    if(minha != versao.current) return
    if(res.ok && conversaAtual.current && conversaAtual.current.id == dados.id){
      setConversa(dados)
      conversaAtual.current = dados
    }
  }

  async function buscarPedido(c: any){
    const minha = ++busca.current
    const meuId = euAtual.current
    if(!meuId){
      setPedidoAceito(null)
      return
    }
    const comprador = c.buyerId == meuId
    try{
      const res = await chamar('/orders?limit=100&role=' + (comprador ? 'COMPRADOR' : 'VENDEDOR'))
      const dados = await lerResposta(res)
      if(!res.ok || minha != busca.current) return
      const p = (dados.data || []).find((x: any)=> x.offerId == c.offer.id && x.status == 'AWAITING_MEETUP' && x.buyerId == c.buyerId)
      setPedidoAceito(p || null)
    }catch(e){
      return
    }
  }

  useFocusEffect(useCallback(()=>{
    if(conversaAtual.current) buscarPedido(conversaAtual.current)
  }, []))

  useEffect(()=>{
    if(conversaAtual.current) buscarPedido(conversaAtual.current)
  }, [eu])

  async function abrir(){
    setErro('')
    try{
      let res
      if(id == 'nova'){
        if(!anuncio || !/^[A-Za-z0-9-]+$/.test(anuncio)){
          setErro('Anúncio não encontrado.')
          setCarregando(false)
          return
        }
        res = await chamar('/chats', {method: 'POST', body: JSON.stringify({offerId: anuncio})})
      }else{
        if(!id || !/^[A-Za-z0-9-]+$/.test(id)){
          setErro('Conversa não encontrada.')
          setCarregando(false)
          return
        }
        res = await chamar('/chats/' + id)
      }
      const dados = await lerResposta(res)
      if(!res.ok){
        setErro(dados.detail || 'erro ao abrir a conversa')
      }else{
        versao.current++
        setConversa(dados)
        conversaAtual.current = dados
        await buscarMensagens(dados.id)
        buscarPedido(dados)
      }
    }catch(e){
      setErro('Sem conexão. Confira a internet.')
    }
    setCarregando(false)
  }

  useEffect(()=>{
    abrir()
  },[id, anuncio])

  const idConversa = conversa ? conversa.id : null

  useFocusEffect(useCallback(()=>{
    if(!idConversa) return
    const t = setInterval(()=>{
      buscarMensagens(idConversa).catch(()=>{})
      recarregar(idConversa).catch(()=>{})
    }, 5000)
    return ()=> clearInterval(t)
  },[idConversa]))

  async function enviar(){
    const t = texto.trim()
    if(!t || enviando) return
    setEnviando(true)
    setAviso('')
    pedido.current++
    try{
      const res = await chamar('/chats/' + conversa.id + '/messages', {method: 'POST', body: JSON.stringify({content: t})})
      const dados = await lerResposta(res)
      if(res.ok){
        setTexto('')
        setMensagens(m => [...m, dados])
      }else{
        setAviso(dados.detail || 'Não deu para mandar a mensagem.')
      }
    }catch(e){
      setAviso('Sem conexão. A mensagem não foi enviada.')
    }
    setEnviando(false)
  }

  async function responder(proposta: any, acao: string){
    if(respondendo) return
    setRespondendo(true)
    setAviso('')
    try{
      const res = await chamar('/proposals/' + proposta.id + '/' + acao, {method: 'POST'})
      const dados = await lerResposta(res)
      if(!res.ok) setAviso(dados.detail || 'Não deu para responder a proposta.')
      await recarregar(conversa.id)
      if(res.ok && acao == 'accept') buscarPedido(conversa)
    }catch(e){
      setAviso('Sem conexão. Tente de novo.')
    }
    setRespondendo(false)
  }

  const topo = (
    <View style={styles.topo}>
      <TouchableOpacity style={styles.botaoicone} onPress={()=> router.back()} accessibilityRole="button" accessibilityLabel="Voltar" hitSlop={8}>
        <Ionicons name="chevron-back" size={18} color={cores.branco}/>
      </TouchableOpacity>
      {conversa && eu ? (
        <View style={{flex:1}}>
          <Text style={styles.nome} numberOfLines={1}>{conversa.other && conversa.other.displayName ? conversa.other.displayName : conversa.buyerId == eu ? 'Vendedor' : 'Comprador'}</Text>
          <Text style={styles.caption}>{conversa.contactsReleased ? 'Contatos liberados pela reserva' : 'Contatos bloqueados até a reserva'}</Text>
        </View>
      ) : (
        <Text style={[styles.nome, {flex:1}]}>Conversa</Text>
      )}
    </View>
  )

  if(carregando || (!erro && !eu)){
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
          <TouchableOpacity style={styles.botao} onPress={()=>{ setCarregando(true); abrir() }} accessibilityRole="button">
            <Text style={styles.textobotao}>Tentar de novo</Text>
          </TouchableOpacity>
        </View>
      </View>
    )
  }

  const comprador = conversa.buyerId == eu
  const p = conversa.proposal
  const minhaVez = !!p && p.status == 'PENDENTE' && p.awaiting == (comprador ? 'COMPRADOR' : 'VENDEDOR')
  const cartaoProposta = p ? (
    <View style={[styles.proposta, comprador ? {alignSelf:'flex-end'} : {alignSelf:'flex-start'}]}>
      <Text style={styles.caption}>{comprador ? 'Proposta enviada' : 'Proposta recebida'}</Text>
      <Text style={styles.valor}>R$ {reais(p.amountCents)}</Text>
      {p.message ? <Text style={styles.texto}>{p.message}</Text> : null}
      <Text style={[styles.caption, p.status == 'ACEITA' && {color:cores.verde}]}>{minhaVez ? 'Esperando sua resposta' : (STATUS[p.status] || p.status)}{p.counterRounds > 0 ? ' · contraproposta' : ''}</Text>
      {minhaVez ? (
        <View style={styles.linha}>
          <TouchableOpacity style={[styles.botaopequeno, {flex:1, backgroundColor:cores.verde}]} onPress={()=> responder(p, 'accept')} disabled={respondendo} accessibilityRole="button" accessibilityLabel="Aceitar proposta">
            <Text style={[styles.textopequeno, {color:cores.fundo}]}>Aceitar</Text>
          </TouchableOpacity>
          <TouchableOpacity style={[styles.botaopequeno, {flex:1}]} onPress={()=> responder(p, 'reject')} disabled={respondendo} accessibilityRole="button" accessibilityLabel="Recusar proposta">
            <Text style={styles.textopequeno}>Recusar</Text>
          </TouchableOpacity>
        </View>
      ) : null}
    </View>
  ) : undefined

  return (
    <KeyboardAvoidingView style={styles.container} behavior={Platform.OS == 'ios' ? 'padding' : undefined}>
      {topo}

      <View style={styles.anuncio}>
        <View style={styles.icone}>
          <Ionicons name="hardware-chip-outline" size={20} color={cores.verde}/>
        </View>
        <View style={{flex:1}}>
          <Text style={styles.tituloanuncio} numberOfLines={1}>{conversa.offer.title}</Text>
          <Text style={styles.preco}>R$ {reais(conversa.offer.priceCents)}</Text>
        </View>
        {comprador && !conversa.readOnly ? (
          <TouchableOpacity style={styles.botaopequeno} onPress={()=> router.push('/proposta/' + conversa.offer.id)} accessibilityRole="button" accessibilityLabel="Fazer proposta">
            <Text style={styles.textopequeno}>Proposta</Text>
          </TouchableOpacity>
        ) : null}
      </View>

      <View style={styles.seguranca}>
        <Ionicons name="shield-outline" size={16} color={cores.vermelho}/>
        <Text style={[styles.caption, {flex:1, color:cores.branco}]}>Segurança: nunca pague fora do app nem mande telefone ou PIX no chat.</Text>
      </View>

      {pedidoAceito ? (
        <TouchableOpacity style={styles.agendar} onPress={()=> router.push(pedidoAceito.meetup ? '/encontro/' + pedidoAceito.meetup.id + '?pedido=' + pedidoAceito.id : '/encontro/agendar/' + pedidoAceito.id)} accessibilityRole="button" accessibilityLabel={pedidoAceito.meetup ? 'Ver encontro' : 'Agendar encontro'}>
          <Ionicons name="calendar-outline" size={18} color={cores.fundo}/>
          <Text style={styles.textobotao}>{pedidoAceito.meetup ? 'Ver encontro' : 'Agendar encontro'}</Text>
        </TouchableOpacity>
      ) : null}

      <FlatList
        ref={lista}
        testID="mensagens"
        data={mensagens}
        keyExtractor={(item)=> item.id}
        contentContainerStyle={{padding:24, gap:10}}
        onContentSizeChange={()=> lista.current && lista.current.scrollToEnd({animated:false})}
        ListEmptyComponent={erroMensagens ? <Text style={styles.aviso} accessibilityLiveRegion="polite">Não deu para carregar as mensagens.</Text> : p ? undefined : <Text style={styles.textovazio}>Mande a primeira mensagem para o {comprador ? 'vendedor' : 'comprador'}.</Text>}
        ListFooterComponent={cartaoProposta}
        renderItem={({item})=>{
          const minha = item.senderId == eu
          return (
            <View style={[styles.balao, minha ? styles.minha : styles.dele]}>
              <Text style={[styles.texto, minha && {color:cores.fundo}]}>{item.content}</Text>
              <Text style={[styles.hora, minha && {color:cores.fundo}]}>{hora(item.createdAt)}{minha && item.readAt ? ' · Lida' : ''}</Text>
            </View>
          )
        }}
      />

      {aviso ? <Text style={styles.aviso} accessibilityLiveRegion="polite">{aviso}</Text> : null}

      {conversa.readOnly ? (
        <View style={styles.rodape}>
          <Text style={[styles.caption, {flex:1, textAlign:'center'}]}>Anúncio encerrado: a conversa é só para leitura.</Text>
        </View>
      ) : (
      <View style={styles.rodape}>
        <TextInput
          style={styles.input}
          value={texto}
          onChangeText={setTexto}
          placeholder="Mensagem segura..."
          placeholderTextColor={cores.placeholder}
          maxLength={2000}
          multiline
          accessibilityLabel="Mensagem"
        />
        <TouchableOpacity style={[styles.enviar, (!texto.trim() || enviando) && {opacity:0.4}]} onPress={enviar} disabled={!texto.trim() || enviando} accessibilityRole="button" accessibilityLabel="Enviar mensagem">
          <Ionicons name="send" size={18} color={cores.fundo}/>
        </TouchableOpacity>
      </View>
      )}
    </KeyboardAvoidingView>
  )
}

const styles = StyleSheet.create({
  container:    {flex:1, backgroundColor:cores.fundo, paddingTop:42},
  topo:         {flexDirection:'row', alignItems:'center', gap:12, paddingHorizontal:24, paddingBottom:12},
  botaoicone:   {width:40, height:40, borderRadius:12, borderWidth:1, borderColor:cores.borda, alignItems:'center', justifyContent:'center'},
  nome:         {fontFamily:fontes.textoForte, fontSize:16, color:cores.branco},
  caption:      {fontFamily:fontes.texto, fontSize:13, color:cores.cinza},
  anuncio:      {flexDirection:'row', alignItems:'center', gap:12, marginHorizontal:24, padding:12, borderRadius:12, borderWidth:1, borderColor:cores.borda, backgroundColor:cores.card},
  icone:        {width:40, height:40, borderRadius:10, backgroundColor:cores.verdeFraco, alignItems:'center', justifyContent:'center'},
  tituloanuncio:{fontFamily:fontes.textoForte, fontSize:14, color:cores.branco},
  preco:        {fontFamily:fontes.titulo, fontSize:16, color:cores.verde},
  agendar:      {flexDirection:'row', gap:8, height:48, marginHorizontal:24, marginTop:10, borderRadius:12, backgroundColor:cores.verde, alignItems:'center', justifyContent:'center'},
  seguranca:    {flexDirection:'row', alignItems:'center', gap:8, marginHorizontal:24, marginTop:10, padding:10, borderRadius:12, borderWidth:1, borderColor:cores.vermelho, backgroundColor:cores.vermelhoFraco},
  balao:        {maxWidth:'80%', padding:12, borderRadius:14, gap:4},
  minha:        {alignSelf:'flex-end', backgroundColor:cores.verde, borderBottomRightRadius:4},
  dele:         {alignSelf:'flex-start', backgroundColor:cores.card, borderWidth:1, borderColor:cores.borda, borderBottomLeftRadius:4},
  texto:        {fontFamily:fontes.texto, fontSize:14, lineHeight:20, color:cores.branco},
  hora:         {fontFamily:fontes.texto, fontSize:11, color:cores.cinza, alignSelf:'flex-end'},
  proposta:     {width:'80%', padding:14, borderRadius:12, borderWidth:1, borderColor:cores.verde, backgroundColor:cores.verdeFraco, gap:6},
  valor:        {fontFamily:fontes.titulo, fontSize:20, color:cores.verde},
  linha:        {flexDirection:'row', gap:8, marginTop:4},
  botaopequeno: {height:40, paddingHorizontal:14, borderRadius:10, borderWidth:1, borderColor:cores.verde, alignItems:'center', justifyContent:'center'},
  textopequeno: {fontFamily:fontes.textoForte, fontSize:13, color:cores.verde},
  aviso:        {fontFamily:fontes.textoMedio, fontSize:13, color:cores.vermelho, paddingHorizontal:24, paddingBottom:6},
  rodape:       {flexDirection:'row', alignItems:'flex-end', gap:10, paddingHorizontal:24, paddingTop:10, paddingBottom:34, borderTopWidth:1, borderTopColor:cores.borda},
  input:        {flex:1, minHeight:48, maxHeight:120, paddingHorizontal:14, paddingTop:13, paddingBottom:13, borderRadius:12, borderWidth:1, borderColor:cores.borda, backgroundColor:cores.campo, color:cores.branco, fontFamily:fontes.texto, fontSize:15},
  enviar:       {width:48, height:48, borderRadius:12, backgroundColor:cores.verde, alignItems:'center', justifyContent:'center'},
  vazio:        {alignItems:'center', gap:12, marginTop:60, paddingHorizontal:24},
  textovazio:   {fontFamily:fontes.texto, fontSize:14, color:cores.cinza, textAlign:'center'},
  botao:        {height:48, paddingHorizontal:18, borderRadius:12, backgroundColor:cores.verde, alignItems:'center', justifyContent:'center'},
  textobotao:   {fontFamily:fontes.textoForte, fontSize:15, color:cores.fundo},
})

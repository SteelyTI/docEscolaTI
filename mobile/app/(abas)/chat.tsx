import { StyleSheet, Text, View, TouchableOpacity, FlatList, ActivityIndicator, RefreshControl } from 'react-native'
import { useState, useCallback } from 'react'
import { useRouter, useFocusEffect } from 'expo-router'
import Ionicons from '@expo/vector-icons/Ionicons'
import { reais } from '../../src/RascunhoContext'
import { chamar, lerResposta } from '../../src/api'
import { cores, fontes } from '../../src/cores'

function quando(data: string){
  if(!data) return ''
  const d = new Date(data)
  const hoje = new Date()
  if(d.toDateString() == hoje.toDateString()) return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0')
  return String(d.getDate()).padStart(2, '0') + '/' + String(d.getMonth() + 1).padStart(2, '0')
}

function previa(c: any){
  const m = c.lastMessage
  if(!m) return 'Nenhuma mensagem ainda'
  if(m.kind == 'PROPOSAL') return m.senderId == c.other.id ? 'Mandou uma proposta' : 'Você mandou uma proposta'
  return m.content
}

export default function Chat(){
  const router = useRouter()

  const [conversas, setConversas] = useState<any[]>([])
  const [pendentes, setPendentes] = useState(0)
  const [carregando, setCarregando] = useState(true)
  const [atualizando, setAtualizando] = useState(false)
  const [erro, setErro] = useState('')

  async function carregar(){
    setErro('')
    try{
      const res = await chamar('/chats')
      const dados = await lerResposta(res)
      if(!res.ok){
        setErro(dados.detail || 'erro ao carregar as conversas')
      }else{
        setConversas(dados.data || [])
        const res2 = await chamar('/proposals?role=VENDEDOR&status=PENDENTE&limit=100')
        const dados2 = await lerResposta(res2)
        if(res2.ok) setPendentes((dados2.data || []).filter((p: any)=> p.awaiting == 'VENDEDOR').length)
      }
    }catch(e){
      setErro('Sem conexão. Confira a internet.')
    }
    setCarregando(false)
    setAtualizando(false)
  }

  useFocusEffect(useCallback(()=>{
    carregar()
  },[]))

  return (
    <View style={styles.container}>
      <View style={styles.topo}>
        <Text style={styles.titulo}>Conversas</Text>
      </View>

      <TouchableOpacity style={styles.propostas} onPress={()=> router.push('/propostas')} accessibilityRole="button" accessibilityLabel={'Propostas recebidas, ' + pendentes + ' pendentes'}>
        <Ionicons name="pricetags-outline" size={20} color={cores.verde}/>
        <View style={{flex:1}}>
          <Text style={styles.nome}>Propostas recebidas</Text>
          <Text style={styles.caption}>{pendentes > 0 ? pendentes + ' esperando sua resposta' : 'Nenhuma pendente'}</Text>
        </View>
        {pendentes > 0 ? <View style={styles.bolinha}><Text style={styles.numero}>{pendentes}</Text></View> : null}
        <Ionicons name="chevron-forward" size={16} color={cores.cinza}/>
      </TouchableOpacity>

      {carregando ? (
        <ActivityIndicator color={cores.verde} style={{marginTop:40}}/>
      ) : erro ? (
        <View style={styles.vazio}>
          <Text style={styles.textovazio} accessibilityLiveRegion="polite">{erro}</Text>
          <TouchableOpacity style={styles.botao} onPress={()=>{ setCarregando(true); carregar() }} accessibilityRole="button">
            <Text style={styles.textobotao}>Tentar de novo</Text>
          </TouchableOpacity>
        </View>
      ) : (
        <FlatList
          testID="conversas"
          data={conversas}
          keyExtractor={(item)=> item.id}
          contentContainerStyle={{paddingHorizontal:24, paddingBottom:120, gap:10}}
          refreshControl={<RefreshControl refreshing={atualizando} onRefresh={()=>{ setAtualizando(true); carregar() }} tintColor={cores.verde}/>}
          renderItem={({item})=>(
            <TouchableOpacity style={styles.item} onPress={()=> router.push('/conversa/' + item.id)} accessibilityRole="button" accessibilityLabel={'Conversa com ' + item.other.displayName + ' sobre ' + item.offer.title + (item.unread > 0 ? ', ' + item.unread + ' não lidas' : '')}>
              <View style={styles.avatar}>
                <Ionicons name="person-outline" size={20} color={cores.branco}/>
              </View>
              <View style={{flex:1, gap:2}}>
                <View style={styles.linha}>
                  <Text style={[styles.nome, {flex:1}]} numberOfLines={1}>{item.other.displayName}</Text>
                  <Text style={styles.caption}>{quando(item.updatedAt)}</Text>
                </View>
                <Text style={styles.anuncio} numberOfLines={1}>{item.offer.title} · R$ {reais(item.offer.priceCents)}</Text>
                <View style={styles.linha}>
                  <Text style={[styles.caption, {flex:1}, item.unread > 0 && {color:cores.branco}]} numberOfLines={1}>{previa(item)}</Text>
                  {item.unread > 0 ? <View style={styles.bolinha}><Text style={styles.numero}>{item.unread}</Text></View> : null}
                </View>
              </View>
            </TouchableOpacity>
          )}
          ListEmptyComponent={
            <View style={styles.vazio}>
              <Ionicons name="chatbubbles-outline" size={36} color={cores.cinza}/>
              <Text style={styles.textovazio}>Você ainda não conversou com ninguém. Abra um anúncio e toque em Chat.</Text>
            </View>
          }
        />
      )}
    </View>
  )
}

const styles = StyleSheet.create({
  container:  {flex:1, backgroundColor:cores.fundo, paddingTop:42},
  topo:       {paddingHorizontal:24, paddingBottom:12},
  titulo:     {fontFamily:fontes.titulo, fontSize:24, color:cores.branco},
  propostas:  {flexDirection:'row', alignItems:'center', gap:12, marginHorizontal:24, marginBottom:16, padding:14, borderRadius:12, borderWidth:1, borderColor:cores.verde, backgroundColor:cores.verdeFraco},
  item:       {flexDirection:'row', alignItems:'center', gap:12, padding:12, borderRadius:12, borderWidth:1, borderColor:cores.borda, backgroundColor:cores.card},
  avatar:     {width:44, height:44, borderRadius:22, backgroundColor:cores.borda, alignItems:'center', justifyContent:'center'},
  linha:      {flexDirection:'row', alignItems:'center', gap:8},
  nome:       {fontFamily:fontes.textoForte, fontSize:15, color:cores.branco},
  anuncio:    {fontFamily:fontes.textoMedio, fontSize:13, color:cores.verde},
  caption:    {fontFamily:fontes.texto, fontSize:13, color:cores.cinza},
  bolinha:    {minWidth:20, height:20, paddingHorizontal:6, borderRadius:10, backgroundColor:cores.verde, alignItems:'center', justifyContent:'center'},
  numero:     {fontFamily:fontes.textoForte, fontSize:11, color:cores.fundo},
  vazio:      {alignItems:'center', gap:12, marginTop:60, paddingHorizontal:24},
  textovazio: {fontFamily:fontes.texto, fontSize:14, color:cores.cinza, textAlign:'center'},
  botao:      {height:48, paddingHorizontal:18, borderRadius:12, backgroundColor:cores.verde, alignItems:'center', justifyContent:'center'},
  textobotao: {fontFamily:fontes.textoForte, fontSize:15, color:cores.fundo},
})

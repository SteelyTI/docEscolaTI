import { StyleSheet, Text, View, TouchableOpacity, SectionList, ActivityIndicator, ScrollView, RefreshControl } from 'react-native'
import { useState, useCallback, useRef } from 'react'
import { useRouter, useFocusEffect } from 'expo-router'
import Ionicons from '@expo/vector-icons/Ionicons'
import { chamar, lerResposta } from '../src/api'
import { rotaValida } from '../src/notificacoes'
import { cores, fontes } from '../src/cores'

const FILTROS = [
  {nome: 'Todas', categoria: ''},
  {nome: 'Negociações', categoria: 'NEGOTIATION'},
  {nome: 'Anúncios', categoria: 'LISTING'},
  {nome: 'Conta', categoria: 'ACCOUNT'},
]

const ICONES: any = {
  PROPOSAL: 'pricetag-outline',
  MESSAGE:  'chatbubble-outline',
  AUCTION:  'hammer-outline',
  MEETING:  'calendar-outline',
  LISTING:  'checkmark-circle-outline',
  PRICE:    'trending-down-outline',
  SECURITY: 'shield-outline',
}

const DIAS = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb']

function diasAtras(data: string){
  const hoje = new Date()
  hoje.setHours(0, 0, 0, 0)
  const d = new Date(data)
  d.setHours(0, 0, 0, 0)
  return Math.round((hoje.getTime() - d.getTime()) / 86400000)
}

function quando(data: string){
  const min = Math.floor((Date.now() - new Date(data).getTime()) / 60000)
  const dias = diasAtras(data)
  if(dias == 0){
    if(min < 1) return 'agora'
    if(min < 60) return min + ' min'
    return Math.floor(min / 60) + ' h'
  }
  if(dias == 1) return 'ontem'
  if(dias < 7) return DIAS[new Date(data).getDay()]
  const d = new Date(data)
  return String(d.getDate()).padStart(2, '0') + '/' + String(d.getMonth() + 1).padStart(2, '0')
}

function grupo(data: string){
  const dias = diasAtras(data)
  if(dias == 0) return 'Hoje'
  if(dias == 1) return 'Ontem'
  if(dias < 7) return 'Esta semana'
  return 'Anteriores'
}

function agrupar(lista: any[]){
  const secoes: any[] = []
  lista.forEach(n => {
    const nome = grupo(n.createdAt)
    let s = secoes.find(x => x.title == nome)
    if(!s){
      s = {title: nome, data: []}
      secoes.push(s)
    }
    s.data.push(n)
  })
  return secoes
}

export default function Notificacoes(){
  const router = useRouter()

  const [lista, setLista] = useState<any[]>([])
  const [filtro, setFiltro] = useState(0)
  const [naoLidas, setNaoLidas] = useState(0)
  const [cursor, setCursor] = useState<any>(null)
  const [carregando, setCarregando] = useState(true)
  const [carregandoMais, setCarregandoMais] = useState(false)
  const [atualizando, setAtualizando] = useState(false)
  const [erro, setErro] = useState('')
  const [aviso, setAviso] = useState('')
  const jaCarregou = useRef(false)
  const filtroAtual = useRef(0)
  const pedido = useRef(0)

  async function carregar(f = filtroAtual.current, proximo: any = null){
    const meu = ++pedido.current
    let caminho = '/notifications?limit=10'
    if(FILTROS[f].categoria) caminho += '&category=' + FILTROS[f].categoria
    if(proximo) caminho += '&cursor=' + proximo
    try{
      const res = await chamar(caminho)
      const dados = await lerResposta(res)
      if(meu != pedido.current) return
      if(!res.ok){
        if(!proximo) setErro(dados.detail || 'erro ao carregar as notificações')
        return
      }
      setErro('')
      if(proximo) setLista(l => [...l, ...(dados.data || [])])
      else setLista(dados.data || [])
      setCursor(dados.meta && dados.meta.hasMore ? dados.meta.nextCursor : null)
      if(dados.meta && dados.meta.unreadCount != undefined) setNaoLidas(dados.meta.unreadCount)
      jaCarregou.current = true
    }catch(e){
      if(!jaCarregou.current) setErro('Sem conexão. Confira a internet.')
    }
  }

  useFocusEffect(useCallback(()=>{
    if(!jaCarregou.current) setCarregando(true)
    carregar().finally(()=> setCarregando(false))
  },[]))

  async function trocarFiltro(i: number){
    if(i == filtro) return
    filtroAtual.current = i
    setFiltro(i)
    setAviso('')
    setCarregando(true)
    setCursor(null)
    await carregar(i)
    setCarregando(false)
  }

  async function maisItens(){
    if(!cursor || carregandoMais) return
    setCarregandoMais(true)
    await carregar(filtro, cursor)
    setCarregandoMais(false)
  }

  async function atualizar(){
    setAtualizando(true)
    await carregar()
    setAtualizando(false)
  }

  async function abrir(n: any){
    if(!n.readAt){
      setLista(l => l.map(x => x.id == n.id ? {...x, readAt: new Date().toISOString()} : x))
      setNaoLidas(q => Math.max(0, q - 1))
      chamar('/notifications/' + n.id + '/read', {method: 'POST'}).catch(()=>{})
    }
    const rota = rotaValida(n.route)
    if(rota) router.push(rota as any)
  }

  async function lerTodas(){
    setAviso('')
    try{
      const res = await chamar('/notifications/read-all', {method: 'POST'})
      if(res.ok){
        const agora = new Date().toISOString()
        setLista(l => l.map(x => x.readAt ? x : {...x, readAt: agora}))
        setNaoLidas(0)
        setAviso('Todas as notificações foram marcadas como lidas.')
      }else{
        setAviso('Não deu para marcar como lidas. Tente de novo.')
      }
    }catch(e){
      setAviso('Sem conexão. Tente de novo.')
    }
  }

  const secoes = agrupar(lista)

  function Item({n}: {n: any}){
    const lida = !!n.readAt
    const seguranca = n.type == 'SECURITY'
    const fundoIcone = seguranca ? cores.vermelhoFraco : n.category == 'LISTING' ? 'rgba(168,239,196,0.12)' : cores.verdeForte
    const corIcone = seguranca ? cores.vermelho : n.category == 'LISTING' ? cores.verdeEsg : cores.verde
    return (
      <TouchableOpacity style={[styles.card, !lida && styles.naolida]} onPress={()=> abrir(n)} accessibilityRole="button" accessibilityLabel={(lida ? '' : 'Não lida. ') + n.title + '. ' + n.body}>
        <View style={[styles.icone, {backgroundColor: fundoIcone}]}>
          <Ionicons name={ICONES[n.type] || 'notifications-outline'} size={18} color={corIcone}/>
        </View>
        <View style={{flex:1, gap:4}}>
          <View style={styles.linha}>
            <Text style={styles.titulo} numberOfLines={1}>{n.title}</Text>
            <Text style={styles.caption}>{quando(n.createdAt)}</Text>
            {!lida ? <View style={styles.ponto}/> : null}
          </View>
          <Text style={styles.texto}>{n.body}</Text>
        </View>
      </TouchableOpacity>
    )
  }

  return (
    <View style={styles.container}>
      <View style={styles.topo}>
        <TouchableOpacity style={styles.botaoicone} onPress={()=> router.back()} accessibilityRole="button" accessibilityLabel="Voltar" hitSlop={8}>
          <Ionicons name="chevron-back" size={18} color={cores.branco}/>
        </TouchableOpacity>
        <Text style={styles.titulotopo}>Notificações</Text>
        <View style={{width:40}}/>
      </View>

      <View>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
          {FILTROS.map((f, i) => (
            <TouchableOpacity key={f.nome} style={[styles.chip, filtro == i && styles.chipativo]} onPress={()=> trocarFiltro(i)} accessibilityRole="tab" accessibilityLabel={f.nome} accessibilityState={{selected: filtro == i}}>
              <Text style={[styles.textochip, {color: filtro == i ? cores.verde : cores.branco}]}>{f.nome}</Text>
              {i == 0 && naoLidas > 0 ? (
                <View style={styles.contador}>
                  <Text style={styles.textocontador}>{naoLidas}</Text>
                </View>
              ) : null}
            </TouchableOpacity>
          ))}
        </ScrollView>
      </View>

      {aviso ? <Text style={styles.aviso} accessibilityLiveRegion="polite">{aviso}</Text> : null}

      {carregando ? (
        <ActivityIndicator color={cores.verde} style={{marginTop:40}}/>
      ) : erro ? (
        <View style={styles.vazio}>
          <Text style={styles.textovazio} accessibilityLiveRegion="polite">{erro}</Text>
          <TouchableOpacity style={styles.botao} onPress={()=>{ setCarregando(true); carregar().finally(()=> setCarregando(false)) }} accessibilityRole="button">
            <Text style={styles.textobotao}>Tentar de novo</Text>
          </TouchableOpacity>
        </View>
      ) : (
        <SectionList
          testID="notificacoes"
          sections={secoes}
          keyExtractor={(item)=> item.id}
          contentContainerStyle={{paddingHorizontal:24, paddingTop:14, paddingBottom:60, gap:10}}
          stickySectionHeadersEnabled={false}
          renderItem={({item})=> <Item n={item}/>}
          renderSectionHeader={({section})=>(
            <View style={styles.cabecalho}>
              <Text style={styles.grupo}>{section.title}</Text>
              {section.title == secoes[0].title && naoLidas > 0 ? (
                <TouchableOpacity onPress={lerTodas} accessibilityRole="button" hitSlop={8}>
                  <Text style={styles.link}>Marcar todas como lidas</Text>
                </TouchableOpacity>
              ) : null}
            </View>
          )}
          onEndReached={maisItens}
          onEndReachedThreshold={0.3}
          refreshControl={<RefreshControl refreshing={atualizando} onRefresh={atualizar} tintColor={cores.verde}/>}
          ListFooterComponent={carregandoMais ? <ActivityIndicator color={cores.verde} style={{marginVertical:16}}/> : <View/>}
          ListEmptyComponent={
            <View style={styles.vazio}>
              <Ionicons name="notifications-off-outline" size={28} color={cores.cinza}/>
              <Text style={styles.textovazio}>{filtro == 0 ? 'Nenhuma notificação por aqui.' : 'Nenhuma notificação de ' + FILTROS[filtro].nome.toLowerCase() + '.'}</Text>
            </View>
          }
        />
      )}
    </View>
  )
}

const styles = StyleSheet.create({
  container:    {flex:1, backgroundColor:cores.fundo, paddingTop:42},
  topo:         {flexDirection:'row', alignItems:'center', justifyContent:'space-between', paddingHorizontal:24, paddingBottom:12},
  botaoicone:   {width:40, height:40, borderRadius:12, borderWidth:1, borderColor:cores.borda, alignItems:'center', justifyContent:'center'},
  titulotopo:   {fontFamily:fontes.textoForte, fontSize:16, color:cores.branco},
  chips:        {gap:8, paddingHorizontal:24},
  chip:         {flexDirection:'row', alignItems:'center', gap:6, minHeight:44, paddingHorizontal:14, borderRadius:999, borderWidth:1, borderColor:cores.borda, backgroundColor:cores.campo},
  chipativo:    {borderColor:cores.verde, backgroundColor:cores.verdeFraco},
  textochip:    {fontFamily:fontes.textoMedio, fontSize:13},
  contador:     {minWidth:18, height:18, paddingHorizontal:4, borderRadius:9, backgroundColor:cores.verde, alignItems:'center', justifyContent:'center'},
  textocontador:{fontFamily:fontes.textoForte, fontSize:11, color:cores.fundo},
  aviso:        {fontFamily:fontes.textoMedio, fontSize:13, color:cores.verde, paddingHorizontal:24, paddingTop:12},
  cabecalho:    {flexDirection:'row', alignItems:'center', justifyContent:'space-between', marginTop:4},
  grupo:        {fontFamily:fontes.textoForte, fontSize:11, color:cores.cinza, letterSpacing:0.6, textTransform:'uppercase'},
  link:         {fontFamily:fontes.textoForte, fontSize:13, color:cores.verde},
  card:         {flexDirection:'row', gap:12, paddingVertical:12, paddingHorizontal:14, borderRadius:12, borderWidth:1, borderColor:cores.borda, backgroundColor:cores.campo},
  naolida:      {backgroundColor:cores.verdeFraco, borderColor:'rgba(29,219,106,0.14)'},
  icone:        {width:36, height:36, borderRadius:10, alignItems:'center', justifyContent:'center'},
  linha:        {flexDirection:'row', alignItems:'center', gap:8},
  titulo:       {flex:1, fontFamily:fontes.textoForte, fontSize:14, color:cores.branco},
  caption:      {fontFamily:fontes.textoMedio, fontSize:11, color:cores.cinza},
  ponto:        {width:8, height:8, borderRadius:4, backgroundColor:cores.verde},
  texto:        {fontFamily:fontes.texto, fontSize:13, color:cores.cinza},
  vazio:        {alignItems:'center', gap:12, marginTop:60, paddingHorizontal:24},
  textovazio:   {fontFamily:fontes.texto, fontSize:14, color:cores.cinza, textAlign:'center'},
  botao:        {height:48, paddingHorizontal:18, borderRadius:12, backgroundColor:cores.verde, alignItems:'center', justifyContent:'center'},
  textobotao:   {fontFamily:fontes.textoForte, fontSize:15, color:cores.fundo},
})

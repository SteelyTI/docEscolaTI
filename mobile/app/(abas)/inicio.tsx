import { StyleSheet, Text, View, ScrollView, TouchableOpacity, FlatList, ActivityIndicator, RefreshControl, Image } from 'react-native'
import { useState, useCallback, useRef } from 'react'
import { useRouter, useFocusEffect } from 'expo-router'
import Ionicons from '@expo/vector-icons/Ionicons'
import { useSessao } from '../../src/SessaoContext'
import { reais, CATEGORIAS } from '../../src/RascunhoContext'
import { chamar, lerResposta } from '../../src/api'
import { cores, fontes } from '../../src/cores'

const CHIPS = ['Todos', ...CATEGORIAS]

function km(n: number){
  if(n == null) return ''
  return n.toFixed(1).replace('.', ',') + ' km'
}

function impulsionado(a: any){
  if(!a.boostedUntil) return false
  return new Date(a.boostedUntil).getTime() > Date.now()
}

export default function Inicio(){
  const router = useRouter()
  const {usuario} = useSessao()

  const [lista, setLista] = useState<any[]>([])
  const [categoria, setCategoria] = useState('Todos')
  const [carregando, setCarregando] = useState(true)
  const [atualizando, setAtualizando] = useState(false)
  const [carregandoMais, setCarregandoMais] = useState(false)
  const [cursor, setCursor] = useState<any>(null)
  const [erro, setErro] = useState('')
  const [naoLidas, setNaoLidas] = useState(0)
  const jaCarregou = useRef(false)
  const catAtual = useRef('Todos')
  const pedido = useRef(0)
  const buscandoMais = useRef(false)

  async function contarAvisos(){
    try{
      const res = await chamar('/notifications?limit=1')
      const dados = await lerResposta(res)
      if(res.ok) setNaoLidas(dados.unreadCount || 0)
    }catch(e){
    }
  }

  async function carregar(cat = catAtual.current, proximo: any = null){
    const meu = ++pedido.current
    let caminho = '/offers/feed?limit=10'
    if(cat != 'Todos') caminho += '&category=' + encodeURIComponent(cat)
    if(proximo) caminho += '&cursor=' + proximo
    try{
      const res = await chamar(caminho)
      const dados = await lerResposta(res)
      if(meu != pedido.current) return
      if(!res.ok){
        if(!proximo) setErro(dados.detail || 'erro ao carregar o feed')
        return
      }
      setErro('')
      if(proximo) setLista(l => [...l, ...(dados.data || [])])
      else setLista(dados.data || [])
      setCursor(dados.meta && dados.meta.hasMore ? dados.meta.nextCursor : null)
      jaCarregou.current = true
    }catch(e){
      if(meu == pedido.current && !jaCarregou.current) setErro('Sem conexão. Confira a internet.')
    }
  }

  useFocusEffect(useCallback(()=>{
    if(!jaCarregou.current) setCarregando(true)
    carregar().finally(()=> setCarregando(false))
    contarAvisos()
  },[]))

  async function trocarCategoria(c: string){
    if(c == categoria) return
    setCategoria(c)
    catAtual.current = c
    setCarregando(true)
    setCursor(null)
    await carregar(c)
    setCarregando(false)
  }

  async function atualizar(){
    setAtualizando(true)
    await carregar()
    setAtualizando(false)
  }

  async function tentarDeNovo(){
    setCarregando(true)
    await carregar()
    setCarregando(false)
  }

  async function maisItens(){
    if(!cursor || buscandoMais.current) return
    buscandoMais.current = true
    setCarregandoMais(true)
    await carregar(catAtual.current, cursor)
    buscandoMais.current = false
    setCarregandoMais(false)
  }

  const destaques = lista.filter(a => impulsionado(a))
  const perto = lista.filter(a => !impulsionado(a))
  const nome = usuario && usuario.displayName ? usuario.displayName.split(' ')[0] : ''

  function Tag({texto, cor}: {texto: string, cor: string}){
    return (
      <View style={[styles.tag, {borderColor: cor}]}>
        <Text style={[styles.textotag, {color: cor}]}>{texto}</Text>
      </View>
    )
  }

  function temFoto(url: any){
    return typeof url == 'string' && url.startsWith('http')
  }

  function Item({a}: {a: any}){
    return (
      <TouchableOpacity style={styles.item} onPress={()=> router.push('/detalhes/' + a.id)} accessibilityRole="button" accessibilityLabel={a.title + ', R$ ' + reais(a.priceCents) + (a.distanceKm != null ? ', a ' + km(a.distanceKm) : '')}>
        {temFoto(a.coverUrl)
          ? <Image source={{uri: a.coverUrl}} style={styles.icone} accessibilityIgnoresInvertColors/>
          : <View style={styles.icone}>
              <Ionicons name="hardware-chip-outline" size={22} color={cores.verde}/>
            </View>}
        <View style={{flex:1, gap:4}}>
          <Text style={styles.titulo} numberOfLines={2}>{a.title}</Text>
          <Text style={styles.caption}>{a.distanceKm != null ? km(a.distanceKm) + ' · ' : ''}{a.neighborhood}</Text>
          <View style={styles.linha}>
            {a.inAuction ? <Tag texto="Leilão" cor={cores.verde}/> : null}
            {a.operationalState != 'FUNCIONA' ? <Tag texto="Reuso" cor={cores.verdeEsg}/> : null}
          </View>
        </View>
        <Text style={styles.preco}>R$ {reais(a.priceCents)}</Text>
      </TouchableOpacity>
    )
  }

  const cabecalho = (
    <View style={{gap:16}}>
      <View style={styles.topo}>
        <View>
          <Text style={styles.ola}>Olá{nome ? ', ' + nome : ''}</Text>
          <Text style={styles.caption}>Raio de 25 km da sua região</Text>
        </View>
        <TouchableOpacity style={styles.sino} onPress={()=> router.push('/notificacoes')} accessibilityRole="button" accessibilityLabel={naoLidas > 0 ? 'Notificações, ' + naoLidas + ' não lidas' : 'Notificações'}>
          <Ionicons name="notifications-outline" size={20} color={cores.branco}/>
          {naoLidas > 0 ? (
            <View style={styles.contador}>
              <Text style={styles.textocontador}>{naoLidas > 9 ? '9+' : naoLidas}</Text>
            </View>
          ) : null}
        </TouchableOpacity>
      </View>

      <TouchableOpacity style={styles.busca} onPress={()=> router.push('/buscar')} accessibilityRole="search" accessibilityLabel="Buscar peças e componentes">
        <Ionicons name="search-outline" size={18} color={cores.cinza}/>
        <Text style={styles.textobusca}>Buscar peças e componentes</Text>
      </TouchableOpacity>

      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
        {CHIPS.map(c => (
          <TouchableOpacity key={c} style={[styles.chip, categoria == c && styles.chipativo]} onPress={()=> trocarCategoria(c)} accessibilityRole="button" accessibilityLabel={'Categoria: ' + c} accessibilityState={{selected: categoria == c}}>
            <Text style={[styles.textochip, {color: categoria == c ? cores.verde : cores.branco}]}>{c}</Text>
          </TouchableOpacity>
        ))}
      </ScrollView>

      <TouchableOpacity style={styles.scanner} onPress={()=> router.push('/anunciar/fotos')} accessibilityRole="button" accessibilityLabel="Scanner IA. Anuncie em segundos com IA.">
        <Ionicons name="scan-outline" size={26} color={cores.fundo}/>
        <View>
          <Text style={styles.tituloscanner}>Scanner IA</Text>
          <Text style={styles.textoscanner}>Anuncie em segundos com IA.</Text>
        </View>
      </TouchableOpacity>

      {destaques.length > 0 && (
        <View style={{gap:10}}>
          <Text style={styles.secao}>Em destaque</Text>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{gap:10, paddingHorizontal:24}}>
            {destaques.map(a => (
              <TouchableOpacity key={a.id} style={styles.destaque} onPress={()=> router.push('/detalhes/' + a.id)} accessibilityRole="button" accessibilityLabel={'Impulsionado: ' + a.title + ', R$ ' + reais(a.priceCents)}>
                {temFoto(a.coverUrl)
                  ? <Image source={{uri: a.coverUrl}} style={styles.fotodestaque} accessibilityIgnoresInvertColors/>
                  : <View style={styles.fotodestaque}>
                      <Ionicons name="hardware-chip-outline" size={30} color={cores.verde}/>
                    </View>}
                <Tag texto="Impulsionado" cor={cores.verde}/>
                <Text style={styles.titulo} numberOfLines={2}>{a.title}</Text>
                <Text style={styles.preco}>R$ {reais(a.priceCents)}</Text>
              </TouchableOpacity>
            ))}
          </ScrollView>
        </View>
      )}

      <Text style={styles.secao}>Perto de você</Text>
    </View>
  )

  if(carregando){
    return (
      <View style={styles.container}>
        {cabecalho}
        <ActivityIndicator color={cores.verde} style={{marginTop:30}}/>
      </View>
    )
  }

  return (
    <View style={styles.container}>
      {erro ? (
        <View>
          {cabecalho}
          <View style={styles.vazio}>
            <Text style={styles.textovazio} accessibilityLiveRegion="polite">{erro}</Text>
            <TouchableOpacity style={styles.botao} onPress={tentarDeNovo} accessibilityRole="button">
              <Text style={styles.textobotao}>Tentar de novo</Text>
            </TouchableOpacity>
          </View>
        </View>
      ) : (
        <FlatList
          testID="feed"
          data={perto}
          keyExtractor={(item)=> item.id}
          renderItem={({item})=> <Item a={item}/>}
          ListHeaderComponent={cabecalho}
          contentContainerStyle={{paddingBottom:24, gap:10}}
          onEndReached={maisItens}
          onEndReachedThreshold={0.3}
          refreshControl={<RefreshControl refreshing={atualizando} onRefresh={atualizar} tintColor={cores.verde}/>}
          ListFooterComponent={carregandoMais ? <ActivityIndicator color={cores.verde} style={{marginVertical:16}}/> : <View/>}
          ListEmptyComponent={
            <View style={styles.vazio}>
              <Text style={styles.textovazio}>{categoria == 'Todos' ? 'Ainda não tem anúncios perto de você.' : 'Nenhum anúncio de ' + categoria + ' perto de você.'}</Text>
            </View>
          }
        />
      )}
    </View>
  )
}

const styles = StyleSheet.create({
  container:    {flex:1, backgroundColor:cores.fundo, paddingTop:42},
  topo:         {flexDirection:'row', alignItems:'center', justifyContent:'space-between', paddingHorizontal:24},
  ola:          {fontFamily:fontes.titulo, fontSize:24, color:cores.branco},
  sino:         {width:44, height:44, borderRadius:12, borderWidth:1, borderColor:cores.borda, alignItems:'center', justifyContent:'center'},
  contador:     {position:'absolute', top:-5, right:-5, minWidth:18, height:18, paddingHorizontal:4, borderRadius:9, backgroundColor:cores.verde, alignItems:'center', justifyContent:'center'},
  textocontador:{fontFamily:fontes.textoForte, fontSize:11, color:cores.fundo},
  busca:        {flexDirection:'row', alignItems:'center', gap:10, minHeight:49, marginHorizontal:24, paddingHorizontal:16, borderRadius:12, borderWidth:1, borderColor:cores.borda, backgroundColor:cores.campo},
  textobusca:   {fontFamily:fontes.texto, fontSize:15, color:cores.cinza},
  chips:        {gap:8, paddingHorizontal:24},
  chip:         {minHeight:44, paddingHorizontal:14, borderRadius:999, borderWidth:1, borderColor:cores.borda, backgroundColor:cores.campo, justifyContent:'center'},
  chipativo:    {borderColor:cores.verde, backgroundColor:cores.verdeFraco},
  textochip:    {fontFamily:fontes.textoMedio, fontSize:13},
  scanner:      {flexDirection:'row', alignItems:'center', gap:14, marginHorizontal:24, padding:16, borderRadius:12, backgroundColor:cores.verde},
  tituloscanner:{fontFamily:fontes.titulo, fontSize:16, color:cores.fundo},
  textoscanner: {fontFamily:fontes.textoMedio, fontSize:13, color:cores.fundo},
  secao:        {fontFamily:fontes.titulo, fontSize:18, color:cores.branco, paddingHorizontal:24},
  destaque:     {width:150, padding:10, borderRadius:12, borderWidth:1, borderColor:cores.borda, backgroundColor:cores.card, gap:6},
  fotodestaque: {height:90, borderRadius:8, backgroundColor:cores.verdeFraco, alignItems:'center', justifyContent:'center'},
  item:         {flexDirection:'row', alignItems:'center', gap:12, marginHorizontal:24, padding:12, borderRadius:12, borderWidth:1, borderColor:cores.borda, backgroundColor:cores.card},
  icone:        {width:48, height:48, borderRadius:10, backgroundColor:cores.verdeFraco, alignItems:'center', justifyContent:'center'},
  titulo:       {fontFamily:fontes.textoForte, fontSize:14, color:cores.branco},
  caption:      {fontFamily:fontes.textoMedio, fontSize:11, color:cores.cinza},
  linha:        {flexDirection:'row', gap:6},
  tag:          {alignSelf:'flex-start', paddingHorizontal:8, paddingVertical:2, borderRadius:999, borderWidth:1},
  textotag:     {fontFamily:fontes.textoMedio, fontSize:11},
  preco:        {fontFamily:fontes.titulo, fontSize:16, color:cores.verde},
  vazio:        {alignItems:'center', gap:12, marginTop:30, paddingHorizontal:24},
  textovazio:   {fontFamily:fontes.texto, fontSize:14, color:cores.cinza, textAlign:'center'},
  botao:        {height:48, paddingHorizontal:18, borderRadius:12, backgroundColor:cores.verde, alignItems:'center', justifyContent:'center'},
  textobotao:   {fontFamily:fontes.textoForte, fontSize:15, color:cores.fundo},
  vermapa:      {fontFamily:fontes.textoMedio, fontSize:13, color:cores.verde},
})

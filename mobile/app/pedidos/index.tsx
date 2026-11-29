import { StyleSheet, Text, View, TextInput, TouchableOpacity, FlatList, ActivityIndicator, RefreshControl, ScrollView } from 'react-native'
import { useState, useCallback, useRef } from 'react'
import { useRouter, useFocusEffect } from 'expo-router'
import Ionicons from '@expo/vector-icons/Ionicons'
import { reais } from '../../src/RascunhoContext'
import { chamar, lerResposta } from '../../src/api'
import { cores, fontes } from '../../src/cores'

const FILTROS = [
  {nome: 'Todos', status: ''},
  {nome: 'Em andamento', status: 'AWAITING_MEETUP,IN_CUSTODY'},
  {nome: 'Entregues', status: 'COMPLETED'},
  {nome: 'Em disputa', status: 'DISPUTED'},
]

const STATUS: any = {
  AWAITING_MEETUP: {texto: 'Pronto p/ retirada', icone: 'flash-outline', cor: cores.verde},
  IN_CUSTODY:      {texto: 'Em custódia', icone: 'lock-closed-outline', cor: cores.verde},
  COMPLETED:       {texto: 'Concluído', icone: 'checkmark-circle-outline', cor: cores.verdeEsg},
  DISPUTED:        {texto: 'Em disputa', icone: 'warning-outline', cor: cores.vermelho},
  CANCELLED:       {texto: 'Cancelado', icone: 'close-circle-outline', cor: cores.cinza},
}

const MESES = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez']

function quando(data: string){
  const d = new Date(data)
  if(d.toDateString() == new Date().toDateString()) return 'Hoje'
  return d.getDate() + ' ' + MESES[d.getMonth()]
}

function faltam(d: string){
  const n = Math.ceil((new Date(d).getTime() - Date.now()) / 86400000)
  if(n <= 0) return 'hoje'
  if(n == 1) return '1 dia'
  return n + ' dias'
}

export default function Pedidos(){
  const router = useRouter()

  const [pedidos, setPedidos] = useState<any[]>([])
  const [filtro, setFiltro] = useState(0)
  const [busca, setBusca] = useState('')
  const [total, setTotal] = useState(0)
  const [cursor, setCursor] = useState<any>(null)
  const [carregando, setCarregando] = useState(true)
  const [atualizando, setAtualizando] = useState(false)
  const [maisCarregando, setMaisCarregando] = useState(false)
  const [erro, setErro] = useState('')
  const [aviso, setAviso] = useState('')
  const pedindo = useRef(false)
  const versao = useRef(0)
  const filtroAtual = useRef(0)
  const buscaAtual = useRef('')
  filtroAtual.current = filtro
  buscaAtual.current = busca

  function montar(qual: number, texto: string, depois: any){
    let url = '/orders?limit=10'
    if(FILTROS[qual].status) url += '&status=' + FILTROS[qual].status
    if(texto.trim()) url += '&q=' + encodeURIComponent(texto.trim())
    if(depois) url += '&cursor=' + depois
    return url
  }

  async function carregar(qual = filtro, texto = busca){
    const minha = versao.current + 1
    versao.current = minha
    pedindo.current = false
    setMaisCarregando(false)
    setErro('')
    try{
      const res = await chamar(montar(qual, texto, null))
      const dados = await lerResposta(res)
      if(minha != versao.current) return
      if(res.ok){
        setPedidos(dados.data || [])
        setCursor(dados.meta && dados.meta.hasMore ? dados.meta.nextCursor : null)
        setTotal(dados.meta && dados.meta.total != undefined ? dados.meta.total : (dados.data || []).length)
      }else{
        setErro(dados.detail || 'erro ao carregar os pedidos')
      }
    }catch(e){
      if(minha != versao.current) return
      setErro('Sem conexão. Confira a internet.')
    }
    setCarregando(false)
    setAtualizando(false)
  }

  async function carregarMais(){
    if(!cursor || pedindo.current) return
    const minha = versao.current
    pedindo.current = true
    setMaisCarregando(true)
    try{
      const res = await chamar(montar(filtro, busca, cursor))
      const dados = await lerResposta(res)
      if(minha != versao.current) return
      if(res.ok){
        setPedidos(lista => [...lista, ...(dados.data || []).filter((n: any)=> !lista.find(x => x.id == n.id))])
        setCursor(dados.meta && dados.meta.hasMore ? dados.meta.nextCursor : null)
      }else{
        setAviso(dados.detail || 'Não deu para carregar mais pedidos.')
      }
    }catch(e){
      if(minha != versao.current) return
      setAviso('Sem conexão. Role de novo para tentar.')
    }
    pedindo.current = false
    setMaisCarregando(false)
  }

  useFocusEffect(useCallback(()=>{
    carregar(filtroAtual.current, buscaAtual.current)
  },[]))

  function trocarFiltro(i: number){
    setFiltro(i)
    setAviso('')
    setCarregando(true)
    carregar(i, busca)
  }

  function buscar(){
    setCarregando(true)
    carregar(filtro, busca)
  }

  function acoes(p: any){
    const lista: any[] = [{texto: 'Ver detalhes', rota: '/pedidos/' + p.id}]
    if(p.status == 'AWAITING_MEETUP' && p.role == 'BUYER') lista.push({texto: 'Meu QR de entrega', icone: 'qr-code-outline', rota: '/entrega/' + p.id, cheio: true})
    if(p.status == 'AWAITING_MEETUP' && p.role == 'SELLER') lista.push({texto: 'Validar entrega', icone: 'qr-code-outline', rota: '/entrega/' + p.id, cheio: true})
    if(p.status == 'IN_CUSTODY' && p.role == 'BUYER') lista.push({texto: 'Solicitar garantia', icone: 'shield-outline', rota: '/garantia/' + p.id, cheio: true})
    if(p.status == 'DISPUTED' && p.disputeId) lista.push({texto: 'Ver disputa', icone: 'warning-outline', rota: '/disputa/' + p.disputeId, cheio: true})
    if(p.status == 'COMPLETED' && p.role == 'BUYER') lista.push({texto: 'Avaliar compra', emBreve: true})
    return lista
  }

  return (
    <View style={styles.container}>
      <View style={styles.topo}>
        <TouchableOpacity style={styles.botaoicone} onPress={()=> router.back()} accessibilityRole="button" accessibilityLabel="Voltar" hitSlop={8}>
          <Ionicons name="chevron-back" size={18} color={cores.branco}/>
        </TouchableOpacity>
        <Text style={styles.titulotopo}>Meus pedidos</Text>
        <View style={{width:40}}/>
      </View>

      <View style={styles.busca}>
        <Ionicons name="search-outline" size={18} color={cores.cinza}/>
        <TextInput
          style={styles.input}
          value={busca}
          onChangeText={setBusca}
          onSubmitEditing={buscar}
          returnKeyType="search"
          placeholder="Buscar por peça ou #pedido"
          placeholderTextColor={cores.placeholder}
          accessibilityLabel="Buscar por peça ou número do pedido"
        />
        {busca ? (
          <TouchableOpacity onPress={()=>{ setBusca(''); setCarregando(true); carregar(filtro, '') }} accessibilityRole="button" accessibilityLabel="Limpar busca" hitSlop={8}>
            <Ionicons name="close-circle" size={18} color={cores.cinza}/>
          </TouchableOpacity>
        ) : null}
      </View>

      <View>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.filtros} accessibilityRole="tablist">
          {FILTROS.map((f, i) => (
            <TouchableOpacity key={f.nome} style={[styles.filtro, filtro == i && styles.filtroativo]} onPress={()=> trocarFiltro(i)} accessibilityRole="tab" accessibilityState={{selected: filtro == i}} accessibilityLabel={f.nome}>
              <Text style={[styles.textofiltro, {color: filtro == i ? cores.fundo : cores.cinza}]}>{f.nome}</Text>
              {filtro == i && !carregando && !erro ? <View style={styles.contador}><Text style={styles.numero}>{total}</Text></View> : null}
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
          <TouchableOpacity style={styles.botao} onPress={()=>{ setCarregando(true); carregar() }} accessibilityRole="button">
            <Text style={styles.textobotao}>Tentar de novo</Text>
          </TouchableOpacity>
        </View>
      ) : (
        <FlatList
          testID="pedidos"
          data={pedidos}
          keyExtractor={(item)=> item.id}
          contentContainerStyle={{padding:24, gap:12, paddingBottom:60}}
          onEndReached={carregarMais}
          onEndReachedThreshold={0.4}
          refreshControl={<RefreshControl refreshing={atualizando} onRefresh={()=>{ setAtualizando(true); carregar() }} tintColor={cores.verde}/>}
          ListFooterComponent={maisCarregando ? <ActivityIndicator color={cores.verde}/> : undefined}
          ListEmptyComponent={
            <View style={styles.vazio}>
              <Ionicons name="bag-handle-outline" size={36} color={cores.cinza}/>
              <Text style={styles.textovazio}>{busca.trim() ? 'Nenhum pedido encontrado para essa busca.' : filtro == 0 ? 'Você ainda não tem pedidos.' : 'Nenhum pedido ' + FILTROS[filtro].nome.toLowerCase() + '.'}</Text>
            </View>
          }
          renderItem={({item})=>{
            const s = STATUS[item.status] || {texto: item.status, icone: 'ellipse-outline', cor: cores.cinza}
            return (
              <View style={[styles.card, item.status == 'AWAITING_MEETUP' && {borderColor:cores.verde}]}>
                <View style={styles.cabeca}>
                  <Text style={styles.caption}>#{item.code} · {quando(item.createdAt)}{item.role == 'SELLER' ? ' · Venda' : ''}</Text>
                  <View style={[styles.selo, {borderColor:s.cor}]}>
                    <Ionicons name={s.icone} size={13} color={s.cor}/>
                    <Text style={[styles.textoselo, {color:s.cor}]}>{s.texto}</Text>
                  </View>
                </View>

                <TouchableOpacity style={styles.linha} onPress={()=> router.push('/pedidos/' + item.id)} accessibilityRole="button" accessibilityLabel={'Pedido ' + item.code + ', ' + item.offerTitle + ', ' + s.texto + ', R$ ' + reais(item.amountCents)}>
                  <View style={styles.foto}>
                    <Ionicons name="hardware-chip-outline" size={20} color={cores.cinza}/>
                  </View>
                  <View style={{flex:1}}>
                    <Text style={styles.titulo} numberOfLines={1}>{item.offerTitle}</Text>
                    <Text style={styles.caption} numberOfLines={1}>{item.meetupPlace || 'Encontro a combinar'} · <Text style={{color: item.status == 'AWAITING_MEETUP' ? cores.verde : cores.branco}}>R$ {reais(item.amountCents)}</Text></Text>
                    {item.status == 'AWAITING_MEETUP' ? <Text style={styles.caption} numberOfLines={1}>Valor reservado · entra em custódia na entrega</Text> : null}
                    {item.status == 'IN_CUSTODY' && item.escrow && item.escrow.releasesAt ? <Text style={styles.caption} numberOfLines={1}>Valor em custódia · liberado em {faltam(item.escrow.releasesAt)}</Text> : null}
                  </View>
                </TouchableOpacity>

                <View style={styles.linha}>
                  {acoes(item).map(a => (
                    <TouchableOpacity
                      key={a.texto}
                      style={[styles.acao, a.cheio && styles.cheio, a.emBreve && styles.desligado]}
                      onPress={()=> a.rota ? router.push(a.rota) : null}
                      disabled={!!a.emBreve}
                      accessibilityRole="button"
                      accessibilityLabel={a.texto + (a.emBreve ? ', em breve' : '')}
                      accessibilityState={{disabled: !!a.emBreve}}
                    >
                      {a.icone ? <Ionicons name={a.icone} size={16} color={cores.fundo}/> : null}
                      <Text style={[styles.textoacao, a.cheio && {color:cores.fundo}]} numberOfLines={1}>{a.texto}{a.emBreve ? ' · em breve' : ''}</Text>
                    </TouchableOpacity>
                  ))}
                </View>
              </View>
            )
          }}
        />
      )}
    </View>
  )
}

const styles = StyleSheet.create({
  container:   {flex:1, backgroundColor:cores.fundo, paddingTop:42},
  topo:        {flexDirection:'row', alignItems:'center', justifyContent:'space-between', paddingHorizontal:24, paddingBottom:12},
  botaoicone:  {width:40, height:40, borderRadius:12, borderWidth:1, borderColor:cores.borda, alignItems:'center', justifyContent:'center'},
  titulotopo:  {fontFamily:fontes.titulo, fontSize:18, color:cores.branco},
  busca:       {flexDirection:'row', alignItems:'center', gap:8, marginHorizontal:24, paddingHorizontal:14, minHeight:48, borderRadius:12, borderWidth:1, borderColor:cores.borda, backgroundColor:cores.campo},
  input:       {flex:1, color:cores.branco, fontFamily:fontes.texto, fontSize:15},
  filtros:     {gap:8, paddingHorizontal:24, paddingTop:12},
  filtro:      {flexDirection:'row', alignItems:'center', gap:6, minHeight:40, paddingHorizontal:16, borderRadius:999, borderWidth:1, borderColor:cores.borda},
  filtroativo: {borderColor:cores.verde, backgroundColor:cores.verde},
  textofiltro: {fontFamily:fontes.textoForte, fontSize:14},
  contador:    {minWidth:20, height:20, paddingHorizontal:6, borderRadius:10, backgroundColor:cores.fundo, alignItems:'center', justifyContent:'center'},
  numero:      {fontFamily:fontes.textoForte, fontSize:11, color:cores.verde},
  aviso:       {fontFamily:fontes.textoMedio, fontSize:13, color:cores.vermelho, paddingHorizontal:24, paddingTop:12},
  card:        {padding:14, borderRadius:12, borderWidth:1, borderColor:cores.borda, backgroundColor:cores.card, gap:12},
  cabeca:      {flexDirection:'row', alignItems:'center', justifyContent:'space-between', gap:8},
  selo:        {flexDirection:'row', alignItems:'center', gap:4, paddingHorizontal:10, paddingVertical:4, borderRadius:999, borderWidth:1},
  textoselo:   {fontFamily:fontes.textoMedio, fontSize:11},
  linha:       {flexDirection:'row', alignItems:'center', gap:10},
  foto:        {width:44, height:44, borderRadius:10, borderWidth:1, borderColor:cores.borda, backgroundColor:cores.verdeFraco, alignItems:'center', justifyContent:'center'},
  titulo:      {fontFamily:fontes.textoForte, fontSize:15, color:cores.branco},
  caption:     {fontFamily:fontes.texto, fontSize:13, color:cores.cinza},
  acao:        {flex:1, flexDirection:'row', gap:6, height:44, paddingHorizontal:10, borderRadius:10, borderWidth:1, borderColor:cores.borda, alignItems:'center', justifyContent:'center'},
  cheio:       {backgroundColor:cores.verde, borderColor:cores.verde},
  textoacao:   {fontFamily:fontes.textoForte, fontSize:13, color:cores.branco},
  desligado:   {opacity:0.5},
  vazio:       {alignItems:'center', gap:12, marginTop:40, paddingHorizontal:24},
  textovazio:  {fontFamily:fontes.texto, fontSize:14, color:cores.cinza, textAlign:'center'},
  botao:       {height:48, paddingHorizontal:18, borderRadius:12, backgroundColor:cores.verde, alignItems:'center', justifyContent:'center'},
  textobotao:  {fontFamily:fontes.textoForte, fontSize:15, color:cores.fundo},
})

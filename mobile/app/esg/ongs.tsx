import { StyleSheet, Text, View, FlatList, TouchableOpacity, ActivityIndicator } from 'react-native'
import { useState, useCallback } from 'react'
import { useRouter, useFocusEffect } from 'expo-router'
import Ionicons from '@expo/vector-icons/Ionicons'
import { chamar, lerResposta } from '../../src/api'
import { cores, fontes } from '../../src/cores'

function dataCurta(data: string){
  const partes = String(data || '').split('-')
  if(partes.length < 3) return ''
  return partes[2] + '/' + partes[1] + '/' + partes[0]
}

function semRepetir(lista: any[]){
  const vistos: any = {}
  return lista.filter((x: any)=>{
    if(vistos[x.id]) return false
    vistos[x.id] = true
    return true
  })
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

export default function MuralOngs(){
  const router = useRouter()

  const [lista, setLista] = useState<any[]>([])
  const [cursor, setCursor] = useState<any>(null)
  const [carregando, setCarregando] = useState(true)
  const [maisCarregando, setMaisCarregando] = useState(false)
  const [erro, setErro] = useState('')

  async function carregar(){
    setCarregando(true)
    setErro('')
    try{
      const res = await chamar('/ong/requests')
      const dados = await lerResposta(res)
      if(res.ok){
        setLista(semRepetir(dados.data || []))
        setCursor(dados.meta ? dados.meta.nextCursor : null)
      }else if(res.status != 401){
        setErro(dados.detail || 'Não deu pra carregar o mural.')
      }
    }catch(e){
      setErro('Sem conexão. Confira a internet.')
    }
    setCarregando(false)
  }

  async function carregarMais(){
    if(!cursor || maisCarregando) return
    setMaisCarregando(true)
    try{
      const res = await chamar('/ong/requests?cursor=' + encodeURIComponent(cursor))
      const dados = await lerResposta(res)
      if(res.ok){
        setLista(l => semRepetir([...l, ...(dados.data || [])]))
        setCursor(dados.meta ? dados.meta.nextCursor : null)
      }else{
        alert(dados.detail || 'Não deu pra carregar mais pedidos.')
      }
    }catch(e){
      alert('Sem conexão. Confira a internet.')
    }
    setMaisCarregando(false)
  }

  useFocusEffect(useCallback(()=>{
    carregar()
  },[]))

  function cartao({item}: any){
    const pct = item.goal > 0 ? Math.min(100, (item.received / item.goal) * 100) : 0
    return (
      <TouchableOpacity style={styles.card} onPress={()=> router.push('/esg/doar/' + item.id)} accessibilityRole="button" accessibilityLabel={item.ong.name + ': ' + item.title + ', ' + item.received + ' de ' + item.goal + ' itens recebidos'}>
        <View style={{flexDirection:'row', alignItems:'center'}}>
          <View style={styles.tile}>
            <Ionicons name="people-outline" size={18} color={cores.verdeEsg}/>
          </View>
          <View style={{flex:1, marginLeft:10}}>
            <Text style={styles.nome}>{item.ong.name}</Text>
            <Text style={styles.verde}>{selo(item.ong)}</Text>
          </View>
        </View>
        <Text style={styles.titulocard}>{item.title}</Text>
        <View style={styles.chips}>
          {(item.categories || []).map((c: string)=> (
            <View key={c} style={styles.chip}><Text style={styles.textochip}>{c}</Text></View>
          ))}
        </View>
        <View style={[styles.linhaentre, {marginTop:8}]}>
          <Text style={styles.cinza}>Itens recebidos</Text>
          <Text style={styles.forte}>{item.received} de {item.goal}</Text>
        </View>
        <View style={styles.trilho}>
          <View style={[styles.preenchido, {width: pct + '%'}]}/>
        </View>
        <Text style={[styles.cinza, {marginTop:8}]}>Aberto até {dataCurta(item.openUntil)}</Text>
      </TouchableOpacity>
    )
  }

  return (
    <View style={styles.tela}>
      <View style={styles.topo}>
        <TouchableOpacity style={styles.botaoicone} onPress={()=> router.back()} accessibilityRole="button" accessibilityLabel="Voltar" hitSlop={8}>
          <Ionicons name="chevron-back" size={16} color={cores.branco}/>
        </TouchableOpacity>
        <Text style={styles.titulo} accessibilityRole="header">Pedidos de ONGs</Text>
        <View style={{width:32}}/>
      </View>

      {carregando && lista.length == 0 ? (
        <View style={styles.centro}><ActivityIndicator color={cores.verde} accessibilityLabel="Carregando"/></View>
      ) : erro && lista.length == 0 ? (
        <View style={styles.centro}>
          <Ionicons name="cloud-offline-outline" size={36} color={cores.cinza}/>
          <Text style={styles.textoerro}>{erro}</Text>
          <TouchableOpacity style={styles.botaotentar} onPress={carregar} accessibilityRole="button">
            <Text style={styles.textotentar}>Tentar de novo</Text>
          </TouchableOpacity>
        </View>
      ) : (
        <FlatList
          testID="ongs"
          data={lista}
          keyExtractor={(p)=> p.id}
          renderItem={cartao}
          contentContainerStyle={{paddingHorizontal:20, paddingBottom:32}}
          ListHeaderComponent={
            <View>
              <Text style={[styles.cinza, {fontSize:13, marginTop:16}]}>ONGs e escolas verificadas pedindo peças. Doe um item seu e acompanhe o impacto.</Text>
              {erro ? <Text style={styles.avisoerro} accessibilityLiveRegion="polite">Não deu para atualizar. Volte à tela para tentar de novo.</Text> : null}
            </View>
          }
          ListEmptyComponent={
            <View style={styles.centro}>
              <Ionicons name="heart-outline" size={32} color={cores.cinza}/>
              <Text style={styles.textoerro}>Nenhum pedido aberto agora. Volte mais tarde.</Text>
            </View>
          }
          ListFooterComponent={cursor ? (
            <TouchableOpacity style={[styles.botaotentar, {alignItems:'center'}]} onPress={carregarMais} disabled={maisCarregando} accessibilityRole="button" accessibilityLabel="Carregar mais pedidos">
              {maisCarregando ? <ActivityIndicator color={cores.verde}/> : <Text style={styles.textotentar}>Carregar mais pedidos</Text>}
            </TouchableOpacity>
          ) : undefined}
        />
      )}
    </View>
  )
}

const styles = StyleSheet.create({
  tela:         {flex:1, backgroundColor:cores.fundo},
  centro:       {alignItems:'center', justifyContent:'center', paddingVertical:48, paddingHorizontal:32},
  topo:         {flexDirection:'row', alignItems:'center', justifyContent:'space-between', paddingHorizontal:20, paddingTop:56},
  titulo:       {fontFamily:fontes.titulo, fontSize:18, color:cores.branco},
  botaoicone:   {width:32, height:32, borderWidth:1, borderColor:cores.borda, borderRadius:8, alignItems:'center', justifyContent:'center'},
  card:         {backgroundColor:cores.card, borderWidth:1, borderColor:cores.borda, borderRadius:12, padding:14, marginTop:14},
  tile:         {width:40, height:40, borderRadius:10, alignItems:'center', justifyContent:'center', backgroundColor:'rgba(168,239,196,0.12)'},
  nome:         {fontFamily:fontes.textoForte, fontSize:14, color:cores.branco},
  verde:        {fontFamily:fontes.textoMedio, fontSize:11, color:cores.verde, marginTop:2},
  titulocard:   {fontFamily:fontes.tituloMedio, fontSize:16, color:cores.branco, marginTop:12},
  chips:        {flexDirection:'row', flexWrap:'wrap', marginTop:8},
  chip:         {backgroundColor:cores.verdeForte, borderRadius:999, paddingHorizontal:10, paddingVertical:4, marginRight:6, marginBottom:6},
  textochip:    {fontFamily:fontes.textoMedio, fontSize:11, color:cores.verde},
  linhaentre:   {flexDirection:'row', alignItems:'center', justifyContent:'space-between'},
  cinza:        {fontFamily:fontes.textoMedio, fontSize:11, color:cores.cinza},
  forte:        {fontFamily:fontes.textoForte, fontSize:13, color:cores.branco},
  trilho:       {height:6, borderRadius:999, backgroundColor:cores.borda, marginTop:6, overflow:'hidden'},
  preenchido:   {height:6, borderRadius:999, backgroundColor:cores.verde},
  textoerro:    {fontFamily:fontes.texto, fontSize:14, color:cores.cinza, textAlign:'center', marginTop:12},
  botaotentar:  {borderWidth:1, borderColor:cores.borda, borderRadius:10, paddingHorizontal:18, height:44, justifyContent:'center', marginTop:16},
  textotentar:  {fontFamily:fontes.textoMedio, fontSize:14, color:cores.branco},
  avisoerro:    {fontFamily:fontes.textoMedio, fontSize:13, color:cores.vermelho, marginTop:8},
})

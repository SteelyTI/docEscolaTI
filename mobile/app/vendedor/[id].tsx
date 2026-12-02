import { StyleSheet, Text, View, TouchableOpacity, FlatList, ActivityIndicator } from 'react-native'
import { useState, useEffect } from 'react'
import { useRouter, useLocalSearchParams } from 'expo-router'
import Ionicons from '@expo/vector-icons/Ionicons'
import { reais } from '../../src/RascunhoContext'
import { chamar, lerResposta } from '../../src/api'
import { cores, fontes } from '../../src/cores'

const MESES = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez']

function desde(data: string){
  const d = new Date(data)
  if(isNaN(d.getTime())) return ''
  return MESES[d.getUTCMonth()] + '/' + d.getUTCFullYear()
}

export default function Vendedor(){
  const router = useRouter()
  const params = useLocalSearchParams()
  const id = Array.isArray(params.id) ? params.id[0] : params.id

  const [perfil, setPerfil] = useState<any>(null)
  const [anuncios, setAnuncios] = useState<any[]>([])
  const [carregando, setCarregando] = useState(true)
  const [erro, setErro] = useState('')

  async function carregar(){
    if(!id || !/^[A-Za-z0-9-]+$/.test(id)){
      setErro('Vendedor não encontrado.')
      setCarregando(false)
      return
    }
    setCarregando(true)
    setErro('')
    try{
      const res = await chamar('/users/' + id + '/profile')
      const dados = await lerResposta(res)
      const res2 = await chamar('/users/' + id + '/offers')
      const lista = await lerResposta(res2)
      const deles = res2.ok ? (lista.data || []) : []
      if(res.ok){
        setPerfil(dados)
        setAnuncios(deles)
      }else if(res.status == 404 && deles.length > 0){
        setPerfil({displayName: 'Vendedor', semPerfil: true})
        setAnuncios(deles)
      }else{
        setErro(res.status == 404 ? 'Vendedor não encontrado.' : (dados.detail || 'erro ao abrir o perfil'))
      }
    }catch(e){
      setErro('Sem conexão. Confira a internet.')
    }
    setCarregando(false)
  }

  useEffect(()=>{
    carregar()
  },[id])

  const topo = (
    <View style={styles.topo}>
      <TouchableOpacity style={styles.botaoicone} onPress={()=> router.back()} accessibilityRole="button" accessibilityLabel="Voltar" hitSlop={8}>
        <Ionicons name="chevron-back" size={18} color={cores.branco}/>
      </TouchableOpacity>
      <Text style={styles.titulotopo}>Perfil do vendedor</Text>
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
          <TouchableOpacity style={styles.botao} onPress={carregar} accessibilityRole="button">
            <Text style={styles.textobotao}>Tentar de novo</Text>
          </TouchableOpacity>
        </View>
      </View>
    )
  }

  const p = perfil
  const corScore = p.trustScore >= 70 ? cores.verde : cores.vermelho

  const cabecalho = (
    <View style={{gap:16, paddingBottom:8}}>
      <View style={styles.linha}>
        <View style={styles.avatar}>
          <Ionicons name="person-outline" size={30} color={cores.branco}/>
        </View>
        <View style={{flex:1, gap:4}}>
          <Text style={styles.nome}>{p.displayName}</Text>
          {p.region ? <Text style={styles.caption}>{p.region} · desde {desde(p.memberSince)}</Text> : null}
          {p.semPerfil ? null : p.verified ? (
            <View style={styles.linha}>
              <Ionicons name="shield-checkmark" size={14} color={cores.verde}/>
              <Text style={[styles.caption, {color:cores.verde}]}>Vendedor verificado</Text>
            </View>
          ) : (
            <Text style={styles.caption}>Ainda não verificado</Text>
          )}
        </View>
      </View>

      {p.reputation ? (
      <View style={styles.numeros}>
        <View style={styles.numero}>
          <Text style={[styles.valor, {color: corScore}]}>{p.trustScore == null ? '–' : p.trustScore + '%'}</Text>
          <Text style={styles.caption}>Trust Score</Text>
        </View>
        <View style={styles.numero}>
          <Text style={styles.valor}>{String(p.reputation.average).replace('.', ',')}</Text>
          <Text style={styles.caption}>{p.reputation.reviews} avaliações</Text>
        </View>
        <View style={styles.numero}>
          <Text style={styles.valor}>{p.reputation.deals}</Text>
          <Text style={styles.caption}>negociações</Text>
        </View>
      </View>
      ) : null}

      {p.esg ? (
        <View style={styles.esg}>
          <Ionicons name="leaf-outline" size={16} color={cores.verdeEsg}/>
          <Text style={[styles.caption, {color:cores.verdeEsg}]}>{String(p.esg.kgAvoided).replace('.', ',')} kg de lixo eletrônico evitados</Text>
        </View>
      ) : null}

      <Text style={styles.secao}>Anúncios ativos ({anuncios.length})</Text>
    </View>
  )

  return (
    <View style={styles.container}>
      {topo}
      <FlatList
        data={anuncios}
        keyExtractor={(item)=> item.id}
        contentContainerStyle={{padding:24, gap:10}}
        ListHeaderComponent={cabecalho}
        renderItem={({item})=>(
          <TouchableOpacity style={styles.item} onPress={()=> router.push('/detalhes/' + item.id)} accessibilityRole="button" accessibilityLabel={item.title + ', R$ ' + reais(item.priceCents)}>
            <View style={styles.icone}>
              <Ionicons name="hardware-chip-outline" size={20} color={cores.verde}/>
            </View>
            <Text style={[styles.titulo, {flex:1}]} numberOfLines={2}>{item.title}</Text>
            <Text style={styles.preco}>R$ {reais(item.priceCents)}</Text>
          </TouchableOpacity>
        )}
        ListEmptyComponent={<Text style={styles.textovazio}>Nenhum anúncio ativo agora.</Text>}
      />
    </View>
  )
}

const styles = StyleSheet.create({
  container:   {flex:1, backgroundColor:cores.fundo, paddingTop:42},
  topo:        {flexDirection:'row', alignItems:'center', justifyContent:'space-between', paddingHorizontal:24},
  botaoicone:  {width:40, height:40, borderRadius:12, borderWidth:1, borderColor:cores.borda, alignItems:'center', justifyContent:'center'},
  titulotopo:  {fontFamily:fontes.textoForte, fontSize:16, color:cores.branco},
  linha:       {flexDirection:'row', alignItems:'center', gap:6},
  avatar:      {width:72, height:72, borderRadius:36, borderWidth:2, borderColor:cores.verde, backgroundColor:cores.card, alignItems:'center', justifyContent:'center', marginRight:8},
  nome:        {fontFamily:fontes.titulo, fontSize:20, color:cores.branco},
  caption:     {fontFamily:fontes.textoMedio, fontSize:13, color:cores.cinza},
  numeros:     {flexDirection:'row', gap:10},
  numero:      {flex:1, padding:12, borderRadius:12, borderWidth:1, borderColor:cores.borda, backgroundColor:cores.card, alignItems:'center', gap:2},
  valor:       {fontFamily:fontes.titulo, fontSize:20, color:cores.branco},
  esg:         {flexDirection:'row', alignItems:'center', gap:8, padding:12, borderRadius:12, backgroundColor:cores.verdeMedio},
  secao:       {fontFamily:fontes.titulo, fontSize:18, color:cores.branco},
  item:        {flexDirection:'row', alignItems:'center', gap:12, padding:12, borderRadius:12, borderWidth:1, borderColor:cores.borda, backgroundColor:cores.card},
  icone:       {width:40, height:40, borderRadius:10, backgroundColor:cores.verdeFraco, alignItems:'center', justifyContent:'center'},
  titulo:      {fontFamily:fontes.textoForte, fontSize:14, color:cores.branco},
  preco:       {fontFamily:fontes.titulo, fontSize:16, color:cores.verde},
  vazio:       {alignItems:'center', gap:12, marginTop:60, paddingHorizontal:24},
  textovazio:  {fontFamily:fontes.texto, fontSize:14, color:cores.cinza, textAlign:'center'},
  botao:       {height:48, paddingHorizontal:18, borderRadius:12, backgroundColor:cores.verde, alignItems:'center', justifyContent:'center'},
  textobotao:  {fontFamily:fontes.textoForte, fontSize:15, color:cores.fundo},
})

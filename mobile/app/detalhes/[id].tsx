import { StyleSheet, Text, View, ScrollView, TouchableOpacity, ActivityIndicator, Image } from 'react-native'
import { useState, useEffect } from 'react'
import { useRouter, useLocalSearchParams } from 'expo-router'
import Ionicons from '@expo/vector-icons/Ionicons'
import { useSessao } from '../../src/SessaoContext'
import { reais, ESTADOS } from '../../src/RascunhoContext'
import { chamar, lerResposta } from '../../src/api'
import { cores, fontes } from '../../src/cores'

function km(n: number){
  return n.toFixed(1).replace('.', ',') + ' km'
}

export default function Detalhes(){
  const router = useRouter()
  const params = useLocalSearchParams()
  const {usuario} = useSessao()
  const id = Array.isArray(params.id) ? params.id[0] : params.id
  const idValido = !!id && /^[A-Za-z0-9-]+$/.test(id)

  const [anuncio, setAnuncio] = useState<any>(null)
  const [carregando, setCarregando] = useState(true)
  const [erro, setErro] = useState('')

  async function carregar(){
    if(!idValido){
      setErro('Esse anúncio não está mais disponível.')
      setCarregando(false)
      return
    }
    setCarregando(true)
    setErro('')
    try{
      const res = await chamar('/offers/' + id)
      const dados = await lerResposta(res)
      if(res.ok) setAnuncio(dados)
      else if(res.status == 404) setErro('Esse anúncio não está mais disponível.')
      else setErro(dados.detail || 'erro ao abrir o anúncio')
    }catch(e){
      setErro('Sem conexão. Confira a internet.')
    }
    setCarregando(false)
  }

  useEffect(()=>{
    carregar()
  },[id])

  function Topo(){
    return (
      <View style={styles.topo}>
        <TouchableOpacity style={styles.botaoicone} onPress={()=> router.back()} accessibilityRole="button" accessibilityLabel="Voltar" hitSlop={8}>
          <Ionicons name="chevron-back" size={18} color={cores.branco}/>
        </TouchableOpacity>
        <Text style={styles.titulotopo}>Detalhes do anúncio</Text>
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

  if(erro || !anuncio){
    return (
      <View style={styles.container}>
        <Topo/>
        <View style={styles.vazio}>
          <Ionicons name="alert-circle-outline" size={36} color={cores.cinza}/>
          <Text style={styles.textovazio} accessibilityLiveRegion="polite">{erro}</Text>
          {erro.startsWith('Sem conexão') ? (
            <TouchableOpacity style={styles.botao} onPress={carregar} accessibilityRole="button">
              <Text style={styles.textobotao}>Tentar de novo</Text>
            </TouchableOpacity>
          ) : (
            <TouchableOpacity style={styles.botao} onPress={()=> router.back()} accessibilityRole="button">
              <Text style={styles.textobotao}>Voltar</Text>
            </TouchableOpacity>
          )}
        </View>
      </View>
    )
  }

  const a = anuncio
  const vendedor = a.seller || {}
  const meu = usuario && vendedor.id == usuario.id
  const ativo = a.status == 'ATIVA'
  const estado = (ESTADOS.find(e => e.valor == a.operationalState) || {texto: a.operationalState}).texto
  const fotos = (a.photos || []).filter((f: any)=> typeof f == 'string' && f.startsWith('http'))
  let reputacao = vendedor.reviews ? String(vendedor.average).replace('.', ',') + ' (' + vendedor.reviews + ' avaliações)' : 'Sem avaliações ainda'
  if(vendedor.trustScore != null) reputacao = 'Trust Score ' + vendedor.trustScore + '% · ' + reputacao

  return (
    <View style={styles.container}>
      <Topo/>
      <ScrollView contentContainerStyle={{padding:24, gap:16, paddingBottom:40}}>
        {fotos.length > 0 ? (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{gap:8}}>
            {fotos.map((f: string, i: number)=>(
              <Image key={i} source={{uri: f}} style={[styles.foto, {width: fotos.length == 1 ? 327 : 260}]} accessibilityLabel={'Foto ' + (i + 1) + ' de ' + fotos.length}/>
            ))}
          </ScrollView>
        ) : (
          <View style={styles.foto}>
            <Ionicons name="hardware-chip-outline" size={56} color={cores.verde}/>
          </View>
        )}

        {!ativo ? (
          <View style={styles.aviso}>
            <Ionicons name="pause-circle-outline" size={16} color={cores.cinza}/>
            <Text style={[styles.caption, {flex:1}]}>{a.status == 'PAUSADA' ? 'Esse anúncio está pausado pelo vendedor.' : a.status == 'RESERVADA' ? 'Esse anúncio está reservado para outro comprador.' : 'Esse anúncio não está mais à venda.'} Dá para ver, mas não dá para negociar agora.</Text>
          </View>
        ) : null}

        <View style={{gap:6}}>
          <View style={styles.linha}>
            {a.inAuction ? <Text style={[styles.tag, {color:cores.verde, borderColor:cores.verde}]}>Leilão</Text> : null}
            {a.operationalState != 'FUNCIONA' ? <Text style={[styles.tag, {color:cores.verdeEsg, borderColor:cores.verdeEsg}]}>Reuso</Text> : null}
            <Text style={[styles.tag, {color:cores.cinza, borderColor:cores.borda}]}>{a.category}</Text>
          </View>
          <Text style={styles.titulo}>{a.title}</Text>
          <Text style={styles.preco}>R$ {reais(a.priceCents)}</Text>
          <View style={styles.linha}>
            <Ionicons name="location-outline" size={14} color={cores.cinza}/>
            <Text style={styles.caption}>{a.neighborhood}{a.distanceKm != null ? ' · ' + km(a.distanceKm) : ''}</Text>
          </View>
          <Text style={styles.caption}>O endereço exato só aparece depois que vocês combinarem o encontro.</Text>
        </View>

        <View style={styles.card}>
          <Text style={styles.rotulo}>Estado de conservação</Text>
          <Text style={styles.texto}>{estado}</Text>
          {a.specs && a.specs.length > 0 ? (
            <>
              <Text style={[styles.rotulo, {marginTop:8}]}>Especificações</Text>
              {a.specs.map((s: string, i: number) => (
                <View key={i} style={styles.linha}>
                  <Ionicons name="checkmark" size={14} color={cores.verde}/>
                  <Text style={styles.texto}>{s}</Text>
                </View>
              ))}
            </>
          ) : null}
        </View>

        {a.description ? (
          <View style={{gap:6}}>
            <Text style={styles.rotulo}>Descrição</Text>
            <Text style={styles.texto}>{a.description}</Text>
          </View>
        ) : null}

        <TouchableOpacity style={styles.card} onPress={()=> router.push('/vendedor/' + vendedor.id)} accessibilityRole="button" accessibilityLabel={'Ver perfil de ' + vendedor.displayName + ', ' + reputacao}>
          <View style={[styles.linha, {gap:12}]}>
            <View style={styles.avatar}>
              <Ionicons name="person-outline" size={22} color={cores.branco}/>
            </View>
            <View style={{flex:1, gap:2}}>
              <View style={styles.linha}>
                <Text style={styles.nome}>{vendedor.displayName}</Text>
                {vendedor.verified ? <Ionicons name="shield-checkmark" size={14} color={cores.verde}/> : null}
              </View>
              <Text style={styles.caption}>{reputacao}</Text>
            </View>
            <Ionicons name="chevron-forward" size={16} color={cores.cinza}/>
          </View>
        </TouchableOpacity>

        <View style={styles.seguranca}>
          <Ionicons name="shield-outline" size={16} color={cores.vermelho}/>
          <Text style={[styles.caption, {flex:1, color:cores.branco}]}>Pague só pelo app. Nunca mande PIX nem telefone pelo chat.</Text>
        </View>
      </ScrollView>

      <View style={styles.rodape}>
        {meu ? (
          <TouchableOpacity style={[styles.botao, {flex:1}]} onPress={()=> router.push('/anuncios/' + a.id)} accessibilityRole="button">
            <Text style={styles.textobotao}>Editar meu anúncio</Text>
          </TouchableOpacity>
        ) : a.inAuction ? (
          <TouchableOpacity style={[styles.botao, {flex:1}, !ativo && styles.desligado]} onPress={()=> router.push('/leilao/' + a.auctionId)} disabled={!ativo} accessibilityRole="button" accessibilityState={{disabled: !ativo}}>
            <Text style={styles.textobotao}>Ver leilão</Text>
          </TouchableOpacity>
        ) : (
          <>
            <TouchableOpacity style={[styles.botaosecundario, !ativo && styles.desligado]} onPress={()=> router.push('/conversa/nova?anuncio=' + a.id)} disabled={!ativo} accessibilityRole="button" accessibilityLabel="Conversar com o vendedor" accessibilityState={{disabled: !ativo}}>
              <Ionicons name="chatbubble-outline" size={18} color={cores.branco}/>
              <Text style={styles.textobranco}>Chat</Text>
            </TouchableOpacity>
            <TouchableOpacity style={[styles.botaosecundario, {flex:1, paddingHorizontal:8}, !ativo && styles.desligado]} onPress={()=> router.push('/proposta/' + a.id)} disabled={!ativo} accessibilityRole="button" accessibilityLabel="Fazer proposta" accessibilityState={{disabled: !ativo}}>
              <Text style={styles.textobranco} numberOfLines={1}>Proposta</Text>
            </TouchableOpacity>
            <TouchableOpacity style={[styles.botao, {flex:1}, !ativo && styles.desligado]} onPress={()=> router.push('/checkout/' + a.id)} disabled={!ativo} accessibilityRole="button" accessibilityLabel={'Comprar por R$ ' + reais(a.priceCents)} accessibilityState={{disabled: !ativo}}>
              <Text style={styles.textobotao}>Comprar</Text>
            </TouchableOpacity>
          </>
        )}
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  container:      {flex:1, backgroundColor:cores.fundo, paddingTop:42},
  topo:           {flexDirection:'row', alignItems:'center', justifyContent:'space-between', paddingHorizontal:24, paddingBottom:8},
  botaoicone:     {width:40, height:40, borderRadius:12, borderWidth:1, borderColor:cores.borda, alignItems:'center', justifyContent:'center'},
  titulotopo:     {fontFamily:fontes.textoForte, fontSize:16, color:cores.branco},
  foto:           {height:200, borderRadius:12, backgroundColor:cores.verdeFraco, borderWidth:1, borderColor:cores.borda, alignItems:'center', justifyContent:'center'},
  aviso:          {flexDirection:'row', alignItems:'center', gap:8, padding:12, borderRadius:12, backgroundColor:cores.cinzaFraco},
  linha:          {flexDirection:'row', alignItems:'center', gap:6},
  tag:            {fontFamily:fontes.textoMedio, fontSize:11, paddingHorizontal:8, paddingVertical:2, borderRadius:999, borderWidth:1},
  titulo:         {fontFamily:fontes.titulo, fontSize:24, color:cores.branco},
  preco:          {fontFamily:fontes.titulo, fontSize:24, color:cores.verde},
  caption:        {fontFamily:fontes.textoMedio, fontSize:13, color:cores.cinza},
  card:           {padding:14, borderRadius:12, borderWidth:1, borderColor:cores.borda, backgroundColor:cores.card, gap:6},
  rotulo:         {fontFamily:fontes.textoForte, fontSize:14, color:cores.branco},
  texto:          {fontFamily:fontes.texto, fontSize:14, lineHeight:20, color:cores.branco},
  avatar:         {width:44, height:44, borderRadius:22, backgroundColor:cores.borda, alignItems:'center', justifyContent:'center'},
  nome:           {fontFamily:fontes.textoForte, fontSize:15, color:cores.branco},
  seguranca:      {flexDirection:'row', alignItems:'center', gap:8, padding:12, borderRadius:12, borderWidth:1, borderColor:cores.vermelho, backgroundColor:cores.vermelhoFraco},
  rodape:         {flexDirection:'row', gap:10, paddingHorizontal:24, paddingTop:12, paddingBottom:34, borderTopWidth:1, borderTopColor:cores.borda, backgroundColor:cores.fundo},
  botao:          {height:52, paddingHorizontal:18, borderRadius:12, backgroundColor:cores.verde, alignItems:'center', justifyContent:'center'},
  textobotao:     {fontFamily:fontes.textoForte, fontSize:15, color:cores.fundo},
  botaosecundario:{flexDirection:'row', gap:8, height:52, paddingHorizontal:18, borderRadius:12, borderWidth:1, borderColor:cores.borda, alignItems:'center', justifyContent:'center'},
  textobranco:    {fontFamily:fontes.textoForte, fontSize:15, color:cores.branco},
  desligado:      {opacity:0.4},
  vazio:          {alignItems:'center', gap:12, marginTop:60, paddingHorizontal:24},
  textovazio:     {fontFamily:fontes.texto, fontSize:14, color:cores.cinza, textAlign:'center'},
  favorito:       {width:40, height:40, alignItems:'center', justifyContent:'center'},
})

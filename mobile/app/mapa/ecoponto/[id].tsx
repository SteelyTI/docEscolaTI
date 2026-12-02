import { StyleSheet, Text, View, TouchableOpacity, ScrollView, ActivityIndicator, Linking } from 'react-native'
import { useState, useEffect } from 'react'
import { useRouter, useLocalSearchParams } from 'expo-router'
import Ionicons from '@expo/vector-icons/Ionicons'
import * as Clipboard from 'expo-clipboard'
import { linkRota } from '../../../src/mapa'
import { buscarEcopontos } from '../ecopontos'
import { cores, fontes } from '../../../src/cores'

const NOMES: any = {ECOPONTO: 'Ecoponto oficial', PARCEIRO: 'Parceiro de logística reversa', ONG: 'ONG com pedido de doação'}

export default function Ecoponto(){
  const router = useRouter()
  const params: any = useLocalSearchParams()
  const id = Array.isArray(params.id) ? params.id[0] : params.id

  const [ponto, setPonto] = useState<any>(null)
  const [carregando, setCarregando] = useState(true)
  const [erro, setErro] = useState('')
  const [tentativa, setTentativa] = useState(0)
  const [copiado, setCopiado] = useState(false)
  const [avisoCopiar, setAvisoCopiar] = useState('')
  const [avisoRota, setAvisoRota] = useState('')

  useEffect(()=>{
    let ativo = true
    async function carregar(){
      setCarregando(true)
      setErro('')
      if(!id || !/^[A-Za-z0-9-]+$/.test(id)){
        setErro('Ponto de coleta não encontrado.')
        setCarregando(false)
        return
      }
      try{
        const r = await buscarEcopontos()
        if(!ativo) return
        if(r.erro){
          setErro(r.erro)
        }else{
          const achado = r.lista.find((p: any)=> p.id == id)
          if(achado) setPonto(achado)
          else setErro('Esse ponto saiu da base ou foi desativado.')
        }
      }catch(e){
        if(ativo) setErro('Sem conexão. Confira a internet.')
      }
      if(ativo) setCarregando(false)
    }
    carregar()
    return ()=>{ ativo = false }
  }, [id, tentativa])

  useEffect(()=>{
    if(!copiado) return
    const t = setTimeout(()=> setCopiado(false), 2500)
    return ()=> clearTimeout(t)
  }, [copiado])

  async function copiar(){
    setAvisoCopiar('')
    try{
      await Clipboard.setStringAsync(ponto.address)
      setCopiado(true)
    }catch(e){
      setCopiado(false)
      setAvisoCopiar('Não deu para copiar o endereço.')
    }
  }

  function rota(){
    setAvisoRota('')
    const url = linkRota(ponto)
    if(!url){
      setAvisoRota('Esse ponto está sem coordenadas para a rota.')
      return
    }
    Linking.openURL(url).catch(()=> setAvisoRota('Não deu para abrir o app de mapas.'))
  }

  const topo = (
    <View style={styles.topo}>
      <TouchableOpacity style={styles.botaoicone} onPress={()=> router.back()} accessibilityRole="button" accessibilityLabel="Voltar" hitSlop={8}>
        <Ionicons name="chevron-back" size={16} color={cores.branco}/>
      </TouchableOpacity>
      <Text style={styles.titulotopo}>Ponto de coleta</Text>
      <View style={{width:32}}/>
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

  if(erro || !ponto){
    return (
      <View style={styles.container}>
        {topo}
        <View style={styles.vazio}>
          <Ionicons name="alert-circle-outline" size={36} color={cores.cinza}/>
          <Text style={styles.textovazio} accessibilityLiveRegion="polite">{erro}</Text>
          <TouchableOpacity style={styles.botao} onPress={()=> setTentativa(t => t + 1)} accessibilityRole="button">
            <Text style={styles.textobotao}>Tentar de novo</Text>
          </TouchableOpacity>
          <TouchableOpacity style={styles.botaosecundario} onPress={()=> router.back()} accessibilityRole="button" accessibilityLabel="Voltar para os ecopontos">
            <Text style={styles.textobranco}>Voltar para os ecopontos</Text>
          </TouchableOpacity>
        </View>
      </View>
    )
  }

  return (
    <View style={styles.container}>
      {topo}
      <ScrollView contentContainerStyle={{paddingHorizontal:24, paddingBottom:24, gap:14}}>
        <View style={{gap:4}}>
          <Text style={styles.nome}>{ponto.name}</Text>
          <Text style={styles.caption}>{NOMES[ponto.type] || ponto.type}{ponto.responsibleEntity ? ' · ' + ponto.responsibleEntity : ''}</Text>
        </View>

        <View style={styles.card}>
          <View style={styles.linha}>
            <Ionicons name="location-outline" size={16} color={cores.verde}/>
            <Text style={[styles.texto, {flex:1}]}>{ponto.address}{ponto.city ? ' · ' + ponto.city + (ponto.state ? '/' + ponto.state : '') : ''}</Text>
            <TouchableOpacity onPress={copiar} accessibilityRole="button" accessibilityLabel="Copiar endereço" hitSlop={10}>
              <Ionicons name="copy-outline" size={16} color={cores.verde}/>
            </TouchableOpacity>
          </View>
          {copiado ? <Text style={styles.aviso} accessibilityLiveRegion="polite">Endereço copiado</Text> : null}
          {avisoCopiar ? <Text style={styles.erro} accessibilityLiveRegion="polite">{avisoCopiar}</Text> : null}
          <View style={styles.linha}>
            <Ionicons name="time-outline" size={16} color={cores.verde}/>
            <Text style={[styles.texto, {flex:1}]}>{ponto.openingHours || 'Horário não informado'}</Text>
          </View>
          {ponto.contactInfo ? (
            <View style={styles.linha}>
              <Ionicons name="call-outline" size={16} color={cores.verde}/>
              <Text style={[styles.texto, {flex:1}]}>{ponto.contactInfo}</Text>
            </View>
          ) : null}
          {ponto.mailIn ? (
            <View style={styles.linha}>
              <Ionicons name="mail-outline" size={16} color={cores.verde}/>
              <Text style={[styles.texto, {flex:1}]}>Envio gratuito pelos Correios</Text>
            </View>
          ) : null}
        </View>

        <Text style={styles.secao}>Como preparar</Text>
        <View style={{gap:8}}>
          {(ponto.preparation || []).map((p: string)=> (
            <View key={p} style={styles.linha}>
              <Ionicons name="checkmark-circle-outline" size={16} color={cores.verdeEsg}/>
              <Text style={[styles.texto, {flex:1}]}>{p}</Text>
            </View>
          ))}
        </View>

        <Text style={styles.secao}>O que recebe</Text>
        <View style={[styles.linha, {flexWrap:'wrap', gap:8}]}>
          {(ponto.acceptedItems || []).map((i: string)=> (
            <View key={i} style={styles.tag}><Text style={styles.textotag}>{i}</Text></View>
          ))}
        </View>

        <View style={styles.info}>
          <Ionicons name="leaf-outline" size={16} color={cores.verdeEsg}/>
          <Text style={styles.small}>O Steely ainda não registra o descarte em ecoponto. Levar a peça ajuda o planeta, mas por enquanto não dá moedas nem entra no seu impacto ESG.</Text>
        </View>
        {avisoRota ? <Text style={styles.erro} accessibilityLiveRegion="polite">{avisoRota}</Text> : null}
      </ScrollView>

      <View style={styles.rodape}>
        <TouchableOpacity style={[styles.botao, {flex:1, flexDirection:'row', gap:8}]} onPress={rota} accessibilityRole="button" accessibilityLabel={'Ver rota até ' + ponto.name}>
          <Ionicons name="navigate-outline" size={18} color={cores.fundo}/>
          <Text style={styles.textobotao}>Ver rota</Text>
        </TouchableOpacity>
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  container:      {flex:1, backgroundColor:cores.fundo, paddingTop:42},
  topo:           {flexDirection:'row', alignItems:'center', justifyContent:'space-between', paddingHorizontal:24, paddingBottom:12},
  botaoicone:     {width:32, height:32, borderRadius:10, borderWidth:1, borderColor:cores.borda, backgroundColor:cores.campo, alignItems:'center', justifyContent:'center'},
  titulotopo:     {fontFamily:fontes.titulo, fontSize:18, color:cores.branco},
  nome:           {fontFamily:fontes.titulo, fontSize:24, color:cores.branco},
  secao:          {fontFamily:fontes.titulo, fontSize:16, color:cores.branco, marginTop:4},
  card:           {gap:12, padding:14, borderRadius:12, borderWidth:1, borderColor:cores.borda, backgroundColor:cores.card},
  linha:          {flexDirection:'row', alignItems:'center', gap:10},
  texto:          {fontFamily:fontes.texto, fontSize:14, color:cores.branco},
  caption:        {fontFamily:fontes.texto, fontSize:13, color:cores.cinza},
  aviso:          {fontFamily:fontes.texto, fontSize:13, color:cores.verdeEsg},
  erro:           {fontFamily:fontes.texto, fontSize:13, color:cores.vermelho},
  tag:            {height:26, paddingHorizontal:10, borderRadius:999, backgroundColor:cores.cinzaFraco, alignItems:'center', justifyContent:'center'},
  textotag:       {fontFamily:fontes.textoMedio, fontSize:12, color:cores.branco},
  info:           {flexDirection:'row', gap:10, padding:12, borderRadius:12, borderWidth:1, borderColor:cores.verdeForte, backgroundColor:cores.verdeMedio},
  small:          {flex:1, fontFamily:fontes.texto, fontSize:13, color:cores.verdeEsg},
  vazio:          {alignItems:'center', gap:12, marginTop:40, paddingHorizontal:24},
  textovazio:     {fontFamily:fontes.texto, fontSize:14, color:cores.cinza, textAlign:'center'},
  rodape:         {flexDirection:'row', gap:10, paddingHorizontal:24, paddingTop:12, paddingBottom:28, borderTopWidth:1, borderTopColor:cores.borda, backgroundColor:cores.fundo},
  botao:          {height:48, paddingHorizontal:18, borderRadius:12, backgroundColor:cores.verde, alignItems:'center', justifyContent:'center'},
  textobotao:     {fontFamily:fontes.textoForte, fontSize:15, color:cores.fundo},
  botaosecundario:{height:48, paddingHorizontal:18, borderRadius:12, borderWidth:1, borderColor:cores.borda, alignItems:'center', justifyContent:'center'},
  textobranco:    {fontFamily:fontes.textoForte, fontSize:15, color:cores.branco},
})

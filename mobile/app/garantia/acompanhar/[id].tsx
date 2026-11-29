import { StyleSheet, Text, View, ScrollView, TouchableOpacity, ActivityIndicator, RefreshControl } from 'react-native'
import { useState, useEffect } from 'react'
import { useRouter, useLocalSearchParams } from 'expo-router'
import Ionicons from '@expo/vector-icons/Ionicons'
import { chamar, lerResposta } from '../../../src/api'
import { reais } from '../../../src/RascunhoContext'
import { duracaoTexto } from '../../../src/video'
import { cores, fontes } from '../../../src/cores'

const SITUACOES: any = {
  AGUARDANDO_VENDEDOR: 'Aguardando vendedor',
  ACEITA: 'Aceita pelo vendedor',
  RECUSADA: 'Recusada pelo vendedor',
  DEFERIDA_REVELIA: 'Deferida por revelia',
  EM_DISPUTA: 'Em disputa',
  ESTORNADA: 'Estornada',
}

function dois(n: number){
  return String(n).padStart(2, '0')
}

function diaMes(iso: string){
  const d = new Date(iso)
  return dois(d.getDate()) + '/' + dois(d.getMonth() + 1)
}

function diaHora(iso: string){
  const d = new Date(iso)
  return diaMes(iso) + ' · ' + dois(d.getHours()) + ':' + dois(d.getMinutes())
}

function subtitulo(p: any){
  if(p.at) return diaHora(p.at) + (p.hint ? ' · ' + p.hint : '')
  if(p.deadline) return 'Aguardando · prazo até ' + diaMes(p.deadline)
  return p.hint
}

export default function AcompanharGarantia(){
  const router = useRouter()
  const params = useLocalSearchParams()
  const id = Array.isArray(params.id) ? params.id[0] : params.id

  const [garantia, setGarantia] = useState<any>(null)
  const [carregando, setCarregando] = useState(true)
  const [atualizando, setAtualizando] = useState(false)
  const [erro, setErro] = useState('')

  async function carregar(){
    if(!id || !/^[A-Za-z0-9-]+$/.test(id)){
      setErro('Protocolo não encontrado.')
      setCarregando(false)
      return
    }
    try{
      const res = await chamar('/returns/' + id)
      const dados = await lerResposta(res)
      if(res.ok){
        setGarantia(dados)
        setErro('')
      }else setErro(res.status == 404 ? 'Esse protocolo não existe ou não é seu.' : (dados.detail || 'Não deu para abrir o protocolo.'))
    }catch(e){
      setErro('Sem conexão. Confira a internet.')
    }
    setCarregando(false)
    setAtualizando(false)
  }

  useEffect(()=>{
    carregar()
  },[id])

  const topo = (
    <View style={styles.topo}>
      <TouchableOpacity style={styles.botaoicone} onPress={()=> router.back()} accessibilityRole="button" accessibilityLabel="Voltar" hitSlop={8}>
        <Ionicons name="chevron-back" size={18} color={cores.branco}/>
      </TouchableOpacity>
      <Text style={styles.titulotopo} accessibilityRole="header">Acompanhar garantia</Text>
      <View style={{width:40}}/>
    </View>
  )

  if(carregando){
    return (
      <View style={styles.container}>
        {topo}
        <ActivityIndicator color={cores.verde} style={{marginTop:40}} accessibilityLabel="Carregando"/>
      </View>
    )
  }

  if(!garantia){
    return (
      <View style={styles.container}>
        {topo}
        <View style={styles.vazio}>
          <Ionicons name="alert-circle-outline" size={32} color={cores.cinza}/>
          <Text style={styles.textovazio} accessibilityLiveRegion="polite">{erro}</Text>
          <TouchableOpacity style={styles.botao} onPress={()=>{ setCarregando(true); carregar() }} accessibilityRole="button">
            <Text style={styles.textobotao}>Tentar de novo</Text>
          </TouchableOpacity>
        </View>
      </View>
    )
  }

  const g = garantia
  const aguardando = g.status == 'AGUARDANDO_VENDEDOR'

  let aviso = {titulo: 'O vendedor tem até ' + diaMes(g.sellerDeadline) + ' para responder', texto: 'Sem resposta em 3 dias, a devolução é deferida a você.', icone: 'warning-outline'}
  if(g.status == 'DEFERIDA_REVELIA') aviso = {titulo: 'Devolução deferida a você', texto: 'O vendedor não respondeu em 3 dias. Devolva o item no ponto seguro para receber o estorno.', icone: 'checkmark-circle-outline'}
  if(g.status == 'ACEITA') aviso = {titulo: 'O vendedor aceitou a devolução', texto: 'Devolva o item no ponto seguro para receber o estorno.', icone: 'checkmark-circle-outline'}
  if(g.status == 'RECUSADA') aviso = {titulo: 'O vendedor recusou a devolução', texto: 'Abra uma disputa: um moderador analisa as evidências.', icone: 'alert-circle-outline'}
  if(g.status == 'EM_DISPUTA') aviso = {titulo: 'A garantia virou disputa', texto: 'Um moderador está analisando o caso.', icone: 'information-circle-outline'}

  return (
    <View style={styles.container}>
      {topo}
      <ScrollView testID="garantia" contentContainerStyle={{padding:24, gap:16, paddingBottom:40}} refreshControl={<RefreshControl refreshing={atualizando} onRefresh={()=>{ setAtualizando(true); carregar() }} tintColor={cores.verde}/>}>
        {erro ? <Text style={styles.avisoerro} accessibilityLiveRegion="polite">Não deu para atualizar. Puxe para tentar de novo.</Text> : null}
        <View style={styles.card}>
          <View style={styles.linhaentre}>
            <Text style={styles.caption}>Protocolo {g.protocol}</Text>
            <View style={styles.selo}>
              <Text style={styles.textoselo}>{SITUACOES[g.status] || g.status}</Text>
            </View>
          </View>
          <Text style={styles.titulogrande} numberOfLines={2}>{g.order.title}</Text>
          <Text style={styles.caption}>Pedido nº {g.order.code} · aberta em {diaMes(g.createdAt)}, {diaHora(g.createdAt).split(' · ')[1]}</Text>
        </View>

        <View style={styles.prazo} accessibilityLiveRegion="polite">
          <Ionicons name={aviso.icone as any} size={20} color={cores.verde}/>
          <View style={{flex:1}}>
            <Text style={styles.titulo}>{aviso.titulo}</Text>
            <Text style={styles.caption}>{aviso.texto}</Text>
          </View>
        </View>

        <View style={styles.card}>
          {g.timeline.map((p: any, i: number)=>{
            const ultimo = i == g.timeline.length - 1
            return (
              <View key={p.key} style={styles.passo} accessible accessibilityLabel={p.title + ', ' + (p.status == 'FEITO' ? 'concluído' : p.status == 'ATUAL' ? 'em andamento' : 'pendente')}>
                <View style={{alignItems:'center'}}>
                  {p.status == 'FEITO' ? (
                    <View style={styles.bolafeita}><Ionicons name="checkmark" size={14} color={cores.fundo}/></View>
                  ) : p.status == 'ATUAL' ? (
                    <View style={styles.bolaatual}><View style={styles.miolo}/></View>
                  ) : (
                    <View style={styles.bolavazia}/>
                  )}
                  {!ultimo ? <View style={[styles.traco, {backgroundColor: p.status == 'FEITO' ? cores.verde : cores.borda}]}/> : null}
                </View>
                <View style={{flex:1, paddingBottom: ultimo ? 0 : 14}}>
                  <Text style={[styles.titulo, p.status == 'PENDENTE' && {color:cores.cinza}]}>{p.title}</Text>
                  <Text style={styles.caption}>{subtitulo(p)}</Text>
                </View>
              </View>
            )
          })}
        </View>

        <View style={styles.retido}>
          <Ionicons name="lock-closed-outline" size={20} color={cores.verde}/>
          <Text style={[styles.caption, {flex:1}]}><Text style={{color:cores.verde}}>R$ {reais(g.heldAmountCents)}</Text> {aguardando || g.status == 'RECUSADA' || g.status == 'EM_DISPUTA' ? 'seguem retidos. O repasse ao vendedor está bloqueado.' : 'seguem retidos até o estorno.'}</Text>
        </View>

        <View style={{gap:8}}>
          <Text style={styles.caption}>Evidências enviadas</Text>
          <View style={styles.chips}>
            {g.evidences.map((e: any)=> (
              <View key={e.id} style={styles.chip}>
                <Text style={styles.textochip}>{e.kind == 'VIDEO' && e.durationMs ? e.label + ' · ' + duracaoTexto(e.durationMs) : e.label}</Text>
              </View>
            ))}
          </View>
        </View>

        {g.status == 'RECUSADA' ? (
          <TouchableOpacity style={styles.botaosecundario} onPress={()=> router.push('/disputa/abrir/' + g.order.id)} accessibilityRole="button">
            <Text style={styles.textobranco}>Abrir disputa</Text>
          </TouchableOpacity>
        ) : null}
        {g.disputeId ? (
          <TouchableOpacity style={styles.botaosecundario} onPress={()=> router.push('/disputa/' + g.disputeId)} accessibilityRole="button">
            <Text style={styles.textobranco}>Ver disputa</Text>
          </TouchableOpacity>
        ) : null}
      </ScrollView>

      <View style={styles.rodape}>
        <TouchableOpacity style={styles.botaosecundario} onPress={()=> router.push('/pedidos/' + g.order.id)} accessibilityRole="button">
          <Text style={styles.textobranco}>Ver pedido</Text>
        </TouchableOpacity>
        <TouchableOpacity style={[styles.botao, {flex:1, flexDirection:'row', gap:8}]} onPress={()=> router.push('/chat')} accessibilityRole="button" accessibilityLabel="Falar com o vendedor">
          <Ionicons name="chatbubble-outline" size={18} color={cores.fundo}/>
          <Text style={styles.textobotao}>Falar com o vendedor</Text>
        </TouchableOpacity>
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  container:      {flex:1, backgroundColor:cores.fundo, paddingTop:42},
  topo:           {flexDirection:'row', alignItems:'center', justifyContent:'space-between', paddingHorizontal:24, paddingBottom:8},
  botaoicone:     {width:40, height:40, borderRadius:12, borderWidth:1, borderColor:cores.borda, alignItems:'center', justifyContent:'center'},
  titulotopo:     {fontFamily:fontes.titulo, fontSize:18, color:cores.branco},
  card:           {gap:6, padding:14, borderRadius:12, borderWidth:1, borderColor:cores.borda, backgroundColor:cores.card},
  linhaentre:     {flexDirection:'row', alignItems:'center', justifyContent:'space-between', gap:8},
  selo:           {paddingHorizontal:10, paddingVertical:4, borderRadius:999, backgroundColor:cores.verdeForte},
  textoselo:      {fontFamily:fontes.textoMedio, fontSize:11, color:cores.verde},
  titulogrande:   {fontFamily:fontes.titulo, fontSize:16, color:cores.branco},
  titulo:         {fontFamily:fontes.textoForte, fontSize:15, color:cores.branco},
  caption:        {fontFamily:fontes.texto, fontSize:13, color:cores.cinza},
  prazo:          {flexDirection:'row', gap:12, padding:14, borderRadius:12, borderWidth:1, borderColor:cores.verdeForte, backgroundColor:cores.verdeFraco},
  passo:          {flexDirection:'row', gap:12},
  bolafeita:      {width:22, height:22, borderRadius:11, backgroundColor:cores.verde, alignItems:'center', justifyContent:'center'},
  bolaatual:      {width:22, height:22, borderRadius:11, borderWidth:2, borderColor:cores.verde, alignItems:'center', justifyContent:'center'},
  miolo:          {width:10, height:10, borderRadius:5, backgroundColor:cores.verde},
  bolavazia:      {width:22, height:22, borderRadius:11, borderWidth:2, borderColor:cores.borda},
  traco:          {width:2, flex:1, minHeight:20},
  retido:         {flexDirection:'row', alignItems:'center', gap:12, padding:14, borderRadius:12, borderWidth:1, borderColor:cores.borda, backgroundColor:cores.cinzaFraco},
  chips:          {flexDirection:'row', flexWrap:'wrap', gap:8},
  chip:           {paddingHorizontal:12, paddingVertical:8, borderRadius:999, backgroundColor:cores.verdeForte},
  textochip:      {fontFamily:fontes.textoMedio, fontSize:13, color:cores.verde},
  rodape:         {flexDirection:'row', gap:10, paddingHorizontal:24, paddingTop:12, paddingBottom:34, borderTopWidth:1, borderTopColor:cores.borda, backgroundColor:cores.fundo},
  botao:          {height:52, paddingHorizontal:18, borderRadius:12, backgroundColor:cores.verde, alignItems:'center', justifyContent:'center'},
  textobotao:     {fontFamily:fontes.textoForte, fontSize:15, color:cores.fundo},
  botaosecundario:{height:52, paddingHorizontal:18, borderRadius:12, borderWidth:1, borderColor:cores.borda, alignItems:'center', justifyContent:'center'},
  textobranco:    {fontFamily:fontes.textoForte, fontSize:15, color:cores.branco},
  vazio:          {alignItems:'center', gap:12, marginTop:60, paddingHorizontal:24},
  textovazio:     {fontFamily:fontes.texto, fontSize:14, color:cores.cinza, textAlign:'center'},
  avisoerro:      {fontFamily:fontes.textoMedio, fontSize:13, color:cores.vermelho},
})

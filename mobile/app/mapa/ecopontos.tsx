import { StyleSheet, Text, View, TouchableOpacity, FlatList, ActivityIndicator, ScrollView, Linking } from 'react-native'
import { useState, useEffect, useRef } from 'react'
import NetInfo from '@react-native-community/netinfo'
import { useRouter, useLocalSearchParams } from 'expo-router'
import Ionicons from '@expo/vector-icons/Ionicons'
import MapView, { Marker, Circle } from 'react-native-maps'
import { pegarLocalizacao, salvarCache, lerCache, distanciaKm, dataCache, km, regiaoMapa, linkRota, nomeDoLocal, RAIOS } from '../../src/mapa'
import { chamar, lerResposta } from '../../src/api'
import CampoLugar from '../../src/CampoLugar'
import { cores, fontes } from '../../src/cores'

const TIPOS = [
  {valor: '', texto: 'Todos'},
  {valor: 'ECOPONTO', texto: 'Ecopontos'},
  {valor: 'PARCEIRO', texto: 'Parceiros'},
  {valor: 'ONG', texto: 'ONGs'},
]

const ITENS: any = {
  'Placa de vídeo': {tag: 'Placas', nome: 'placas de vídeo'},
  'Placa-mãe': {tag: 'Placas', nome: 'placas-mãe'},
  'Processador': {tag: 'Processadores', nome: 'processadores'},
  'Memória RAM': {tag: 'Memórias', nome: 'memórias'},
  'Fonte': {tag: 'Fontes', nome: 'fontes'},
  'Gabinete': {tag: 'Gabinetes', nome: 'gabinetes'},
  'Armazenamento': {tag: 'HDs e SSDs', nome: 'HDs e SSDs'},
}

function semAcento(texto: string){
  return String(texto || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim()
}

function situacao(p: any){
  if(p.mailIn) return 'Envio gratuito pelos Correios'
  return p.openingHours || 'Horário não informado'
}

export function paraPonto(e: any){
  return {
    id: String(e.id),
    name: e.name,
    type: e.ecopontoType || 'ECOPONTO',
    responsibleEntity: e.responsibleEntity || '',
    address: e.address || '',
    city: e.city || '',
    state: e.state || '',
    lat: Number(e.latitude),
    lng: Number(e.longitude),
    openingHours: e.openingHours || '',
    contactInfo: e.contactInfo || '',
    mailIn: !!e.mailIn,
    acceptedItems: Array.isArray(e.acceptedMaterials) ? e.acceptedMaterials : [],
    preparation: Array.isArray(e.preparation) ? e.preparation : [],
  }
}

export async function buscarEcopontos(): Promise<any>{
  let semRede = false
  try{
    const rede = await NetInfo.fetch()
    semRede = rede.isConnected == false || rede.isInternetReachable == false
  }catch(e){
    semRede = false
  }
  let erro = 'Sem conexão e nada salvo no aparelho. Confira a internet.'
  if(!semRede){
    try{
      const res = await chamar('/ong/ecopontos')
      const dados = await lerResposta(res)
      if(res.ok && Array.isArray(dados)){
        const lista = dados.map(paraPonto)
        await salvarCache('ecopontos', lista).catch(()=> null)
        return {lista: lista, offline: false}
      }
      if(res.ok) erro = 'O servidor mandou uma resposta inesperada. Tente de novo.'
      else if(res.status < 500) return {erro: dados.detail || 'erro ao carregar os pontos', status: res.status}
      else erro = dados.detail || 'erro ao carregar os pontos'
    }catch(e){
      erro = 'Sem conexão e nada salvo no aparelho. Confira a internet.'
    }
  }
  const salvo = await lerCache('ecopontos').catch(()=> null)
  if(salvo) return {lista: salvo.lista, offline: true, salvoEm: salvo.salvoEm}
  return {erro: erro}
}

export default function Ecopontos(){
  const router = useRouter()
  const params: any = useLocalSearchParams()
  const categoria = Array.isArray(params.category) ? params.category[0] : params.category
  const item = typeof categoria == 'string' && Object.prototype.hasOwnProperty.call(ITENS, categoria) ? ITENS[categoria] : null
  const mapa = useRef<any>(null)

  const [local, setLocal] = useState<any>(null)
  const [raio, setRaio] = useState(10)
  const [tipo, setTipo] = useState('')
  const [todos, setTodos] = useState<any[]>([])
  const [selecionado, setSelecionado] = useState('')
  const [carregando, setCarregando] = useState(true)
  const [erro, setErro] = useState('')
  const [aviso, setAviso] = useState('')
  const [salvoEm, setSalvoEm] = useState<any>(null)
  const [tentativa, setTentativa] = useState(0)

  useEffect(()=>{
    let ativo = true
    pegarLocalizacao().then(l => { if(ativo) setLocal(l) })
    return ()=>{ ativo = false }
  }, [])

  useEffect(()=>{
    if(!local) return
    let ativo = true
    async function carregar(){
      setCarregando(true)
      setErro('')
      try{
        const r = await buscarEcopontos()
        if(!ativo) return
        if(r.erro){
          setErro(r.erro)
          setTodos([])
        }else{
          setTodos(r.lista)
          setSalvoEm(r.offline ? r.salvoEm : null)
        }
      }catch(e){
        if(ativo){
          setErro('Não deu para carregar os pontos. Tente de novo.')
          setTodos([])
        }
      }finally{
        if(ativo) setCarregando(false)
      }
    }
    carregar()
    return ()=>{ ativo = false }
  }, [local != null, tentativa])

  useEffect(()=>{
    if(local && mapa.current) mapa.current.animateToRegion(regiaoMapa(local.lat, local.lng, raio), 400)
  }, [local, raio])

  const lista = local ? todos
    .map(p => ({...p, distanceKm: distanciaKm(local.lat, local.lng, p.lat, p.lng)}))
    .filter(p => Number.isFinite(p.distanceKm) && p.distanceKm <= raio && (!tipo || p.type == tipo) && (!item || (p.acceptedItems || []).some((a: string)=> semAcento(a) == semAcento(item.tag))))
    .sort((a, b)=> (a.mailIn ? 1 : 0) - (b.mailIn ? 1 : 0) || a.distanceKm - b.distanceKm) : []

  const escolhido = lista.find(x => x.id == selecionado) || lista[0]
  const marcado = escolhido ? escolhido.id : ''

  function escolher(p: any){
    setSelecionado(p.id)
    if(mapa.current) mapa.current.animateToRegion({latitude: p.lat, longitude: p.lng, latitudeDelta: 0.03, longitudeDelta: 0.03}, 400)
  }

  function verTodos(){
    if(!mapa.current || lista.length == 0) return
    mapa.current.fitToCoordinates(lista.map(p => ({latitude: p.lat, longitude: p.lng})), {edgePadding: {top: 30, right: 30, bottom: 30, left: 30}, animated: true})
  }

  function centralizar(){
    if(mapa.current && local) mapa.current.animateToRegion(regiaoMapa(local.lat, local.lng, raio), 400)
  }

  function abrirRota(){
    const p = escolhido
    if(!p) return
    setAviso('')
    const url = linkRota(p)
    if(!url){
      setAviso('Esse ponto está sem coordenadas para a rota.')
      return
    }
    Linking.openURL(url).catch(()=> setAviso('Não deu para abrir o app de mapas.'))
  }

  const proximoRaio = RAIOS.find(r => r > raio)
  let resumo = lista.length + (lista.length == 1 ? ' ponto no raio' : ' pontos no raio')
  if(item) resumo = lista.length + (lista.length == 1 ? ' ponto aceita ' : ' pontos aceitam ') + item.nome

  const topo = (
    <View style={styles.topo}>
      <TouchableOpacity style={styles.botaoicone} onPress={()=> router.back()} accessibilityRole="button" accessibilityLabel="Voltar" hitSlop={8}>
        <Ionicons name="chevron-back" size={16} color={cores.branco}/>
      </TouchableOpacity>
      <Text style={styles.titulotopo}>Ecopontos</Text>
      <TouchableOpacity style={styles.botaoicone} onPress={()=> setTentativa(t => t + 1)} accessibilityRole="button" accessibilityLabel="Atualizar pontos" hitSlop={8}>
        <Ionicons name="refresh-outline" size={16} color={cores.branco}/>
      </TouchableOpacity>
    </View>
  )

  const cabecalho = (
    <View style={{gap:12}}>
      {item ? (
        <View style={styles.linha}>
          <View style={styles.tile}>
            <Ionicons name="hardware-chip-outline" size={20} color={cores.cinza}/>
          </View>
          <View style={{flex:1, gap:2}}>
            <Text style={styles.rotulo}>{categoria}</Text>
            <Text style={styles.caption}>Anúncio encerrado sem venda · destino: reciclagem</Text>
          </View>
        </View>
      ) : null}

      {local && local.aproximada ? <Text style={styles.aviso} accessibilityLiveRegion="polite">Sem localização. Usando o centro de Maringá até você digitar um lugar.</Text> : null}
      {local && local.manual ? <Text style={styles.aviso} accessibilityLiveRegion="polite">Sem GPS. Usando {local.nome}.</Text> : null}
      {local && local.motivo ? <CampoLugar aoAchar={setLocal}/> : null}
      {salvoEm ? <Text style={styles.aviso} accessibilityLiveRegion="polite">Mostrando dados salvos de {dataCache(salvoEm)}</Text> : null}

      <View style={styles.mapa}>
        {local ? (
          <MapView ref={mapa} testID="mapa" style={{flex:1}} initialRegion={regiaoMapa(local.lat, local.lng, raio)} showsPointsOfInterests={false} toolbarEnabled={false}>
            <Circle center={{latitude: local.lat, longitude: local.lng}} radius={raio * 1000} strokeColor="rgba(29,219,106,0.45)" fillColor="rgba(29,219,106,0.04)"/>
            <Marker coordinate={{latitude: local.lat, longitude: local.lng}} title={nomeDoLocal(local)} pinColor={cores.verde}/>
            {lista.map((p, i)=> (
              <Marker key={p.id + (p.id == marcado ? '-sel' : '')} coordinate={{latitude: p.lat, longitude: p.lng}} title={p.name} description={km(p.distanceKm)} onPress={()=> escolher(p)} tracksViewChanges={false}>
                <View style={[styles.pino, p.id == marcado && styles.pinosel]}>
                  <Text style={[styles.numeropino, p.id == marcado && {color:cores.fundo}]}>{i + 1}</Text>
                </View>
              </Marker>
            ))}
          </MapView>
        ) : (
          <ActivityIndicator color={cores.verde} style={{marginTop:80}}/>
        )}
        <TouchableOpacity style={[styles.mapctl, {top:8}]} onPress={centralizar} accessibilityRole="button" accessibilityLabel="Centralizar no meu local">
          <Ionicons name="locate-outline" size={16} color={cores.branco}/>
        </TouchableOpacity>
        <TouchableOpacity style={[styles.mapctl, {top:44}]} onPress={verTodos} accessibilityRole="button" accessibilityLabel="Ver todos os pontos">
          <Ionicons name="expand-outline" size={16} color={cores.branco}/>
        </TouchableOpacity>
      </View>

      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
        {RAIOS.map(r => (
          <TouchableOpacity key={r} style={[styles.chip, raio == r && styles.chipon]} onPress={()=> setRaio(r)} accessibilityRole="button" accessibilityLabel={'Raio ' + r + ' km'} accessibilityState={{selected: raio == r}}>
            <Text style={[styles.textochip, raio == r && {color:cores.verde}]}>{r} km</Text>
          </TouchableOpacity>
        ))}
      </ScrollView>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
        {TIPOS.map(t => (
          <TouchableOpacity key={t.valor} style={[styles.chip, tipo == t.valor && styles.chipon]} onPress={()=> setTipo(t.valor)} accessibilityRole="button" accessibilityLabel={'Tipo ' + t.texto} accessibilityState={{selected: tipo == t.valor}}>
            <Text style={[styles.textochip, tipo == t.valor && {color:cores.verde}]}>{t.texto}</Text>
          </TouchableOpacity>
        ))}
      </ScrollView>

      {!carregando && !erro ? (
        <View style={styles.entre}>
          <Text style={styles.rotulo}>{resumo}</Text>
          <Text style={styles.caption}>raio de {raio} km</Text>
        </View>
      ) : null}
    </View>
  )

  return (
    <View style={styles.container}>
      {topo}
      <FlatList
        testID="ecopontos"
        keyboardShouldPersistTaps="handled"
        data={carregando || erro ? [] : lista}
        keyExtractor={(p)=> p.id}
        contentContainerStyle={{paddingHorizontal:24, paddingBottom:24, gap:10}}
        ListHeaderComponent={cabecalho}
        renderItem={({item: p, index})=> (
          <View style={[styles.opt, p.id == marcado && styles.optsel]}>
            <TouchableOpacity style={styles.optconteudo} onPress={()=> escolher(p)} accessibilityRole="button" accessibilityLabel={p.name + ', ' + km(p.distanceKm) + ', ' + situacao(p).toLowerCase()} accessibilityState={{selected: p.id == marcado}}>
              <View style={[styles.pino, p.id == marcado && styles.pinosel, {width:26, height:26}]}>
                <Text style={[styles.numeropino, p.id == marcado && {color:cores.fundo}]}>{index + 1}</Text>
              </View>
              <View style={{flex:1, gap:4}}>
                <Text style={styles.rotulo}>{p.name}</Text>
                <View style={[styles.linha, {gap:6}]}>
                  <Ionicons name={p.mailIn ? 'mail-outline' : 'navigate-outline'} size={13} color={cores.cinza}/>
                  {p.mailIn ? (
                    <Text style={styles.caption}>Envio gratuito pelos Correios</Text>
                  ) : (
                    <Text style={styles.caption}>{km(p.distanceKm)} · {situacao(p)}</Text>
                  )}
                </View>
                <View style={[styles.linha, {gap:6, flexWrap:'wrap'}]}>
                  {(p.acceptedItems || []).map((a: string)=> (
                    <View key={a} style={styles.tag}><Text style={styles.textotag}>{a}</Text></View>
                  ))}
                </View>
              </View>
            </TouchableOpacity>
            <TouchableOpacity style={styles.detalhe} onPress={()=> router.push('/mapa/ecoponto/' + p.id)} accessibilityRole="button" accessibilityLabel={'Ver detalhes de ' + p.name}>
              <Ionicons name="chevron-forward" size={16} color={cores.cinza}/>
            </TouchableOpacity>
          </View>
        )}
        ListEmptyComponent={
          carregando ? (
            <ActivityIndicator color={cores.verde} style={{marginTop:24}}/>
          ) : erro ? (
            <View style={styles.vazio}>
              <Text style={styles.textovazio} accessibilityLiveRegion="polite">{erro}</Text>
              <TouchableOpacity style={styles.botao} onPress={()=> setTentativa(t => t + 1)} accessibilityRole="button">
                <Text style={styles.textobotao}>Tentar de novo</Text>
              </TouchableOpacity>
            </View>
          ) : (
            <View style={styles.vazio}>
              <Ionicons name="leaf-outline" size={36} color={cores.cinza}/>
              <Text style={styles.textovazio}>{item ? 'Nenhum ponto aceita esse item em até ' + raio + ' km.' : 'Nenhum ponto em até ' + raio + ' km.'}</Text>
              {proximoRaio ? (
                <TouchableOpacity style={styles.botao} onPress={()=> setRaio(proximoRaio)} accessibilityRole="button">
                  <Text style={styles.textobotao}>Aumentar o raio para {proximoRaio} km</Text>
                </TouchableOpacity>
              ) : (
                <Text style={styles.caption}>Veja os programas de coleta por correspondência dos fabricantes.</Text>
              )}
            </View>
          )
        }
        ListFooterComponent={
          <View style={styles.info}>
            <Ionicons name="leaf-outline" size={16} color={cores.verdeEsg}/>
            <Text style={styles.small}>Antes de levar, retire pilhas e baterias. O descarte em ecoponto ainda não é registrado no app e não conta no seu impacto ESG.</Text>
          </View>
        }
      />

      {aviso ? <Text style={styles.erro} accessibilityLiveRegion="polite">{aviso}</Text> : null}
      <View style={styles.rodape}>
        <TouchableOpacity style={styles.botaosecundario} onPress={()=> setTipo('ONG')} accessibilityRole="button" accessibilityLabel="Doar a uma ONG">
          <Text style={styles.textobranco}>Doar a uma ONG</Text>
        </TouchableOpacity>
        <TouchableOpacity style={[styles.botao, {flex:1, flexDirection:'row', gap:8}, !escolhido && {opacity:0.5}]} onPress={abrirRota} disabled={!escolhido} accessibilityRole="button" accessibilityLabel={escolhido ? 'Ver rota até ' + escolhido.name : 'Ver rota'} accessibilityState={{disabled: !escolhido}}>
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
  linha:          {flexDirection:'row', alignItems:'center', gap:10},
  entre:          {flexDirection:'row', alignItems:'center', justifyContent:'space-between', gap:8},
  tile:           {width:40, height:40, borderRadius:10, backgroundColor:cores.borda, alignItems:'center', justifyContent:'center'},
  rotulo:         {fontFamily:fontes.textoForte, fontSize:14, color:cores.branco},
  caption:        {fontFamily:fontes.texto, fontSize:13, color:cores.cinza},
  aviso:          {fontFamily:fontes.texto, fontSize:13, color:cores.verdeEsg},
  mapa:           {height:196, borderRadius:12, borderWidth:1, borderColor:cores.borda, backgroundColor:cores.card, overflow:'hidden'},
  mapctl:         {position:'absolute', right:8, width:30, height:30, borderRadius:8, borderWidth:1, borderColor:cores.borda, backgroundColor:cores.fundoFoto, alignItems:'center', justifyContent:'center'},
  pino:           {width:26, height:26, borderRadius:13, borderWidth:2, borderColor:cores.verde, backgroundColor:cores.fundo, alignItems:'center', justifyContent:'center'},
  pinosel:        {width:32, height:32, borderRadius:16, borderColor:cores.fundo, backgroundColor:cores.verde},
  numeropino:     {fontFamily:fontes.textoForte, fontSize:11, color:cores.verde},
  chips:          {gap:8},
  chip:           {minHeight:44, paddingHorizontal:14, borderRadius:999, borderWidth:1, borderColor:cores.borda, backgroundColor:cores.campo, alignItems:'center', justifyContent:'center'},
  chipon:         {borderColor:cores.verde, backgroundColor:cores.verdeFraco},
  textochip:      {fontFamily:fontes.textoMedio, fontSize:13, color:cores.branco},
  opt:            {flexDirection:'row', alignItems:'center', borderRadius:12, borderWidth:1, borderColor:cores.borda, backgroundColor:cores.card},
  optsel:         {borderColor:cores.verde, backgroundColor:cores.verdeFraco},
  optconteudo:    {flex:1, flexDirection:'row', gap:12, padding:14},
  detalhe:        {width:44, alignSelf:'stretch', alignItems:'center', justifyContent:'center'},
  erro:           {fontFamily:fontes.texto, fontSize:13, color:cores.vermelho, paddingHorizontal:24, paddingTop:8},
  tag:            {height:22, paddingHorizontal:8, borderRadius:999, backgroundColor:cores.cinzaFraco, alignItems:'center', justifyContent:'center'},
  textotag:       {fontFamily:fontes.textoMedio, fontSize:11, color:cores.branco},
  info:           {flexDirection:'row', gap:10, padding:12, marginTop:4, borderRadius:12, borderWidth:1, borderColor:cores.verdeForte, backgroundColor:cores.verdeMedio},
  small:          {flex:1, fontFamily:fontes.texto, fontSize:13, color:cores.verdeEsg},
  vazio:          {alignItems:'center', gap:12, marginTop:24},
  textovazio:     {fontFamily:fontes.texto, fontSize:14, color:cores.cinza, textAlign:'center'},
  rodape:         {flexDirection:'row', gap:10, paddingHorizontal:24, paddingTop:12, paddingBottom:28, borderTopWidth:1, borderTopColor:cores.borda, backgroundColor:cores.fundo},
  botao:          {height:48, paddingHorizontal:18, borderRadius:12, backgroundColor:cores.verde, alignItems:'center', justifyContent:'center'},
  textobotao:     {fontFamily:fontes.textoForte, fontSize:15, color:cores.fundo},
  botaosecundario:{height:48, paddingHorizontal:18, borderRadius:12, borderWidth:1, borderColor:cores.borda, alignItems:'center', justifyContent:'center'},
  textobranco:    {fontFamily:fontes.textoForte, fontSize:15, color:cores.branco},
})

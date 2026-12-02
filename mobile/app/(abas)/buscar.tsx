import { StyleSheet, Text, View, ScrollView, TouchableOpacity, TextInput, FlatList, Modal, ActivityIndicator, KeyboardAvoidingView, Platform, Image } from 'react-native'
import { useState, useRef, useEffect } from 'react'
import { useRouter } from 'expo-router'
import Ionicons from '@expo/vector-icons/Ionicons'
import { reais, paraCentavos, CATEGORIAS, ESTADOS } from '../../src/RascunhoContext'
import { chamar, lerResposta } from '../../src/api'
import { cores, fontes } from '../../src/cores'
import { localSemPedir } from '../../src/mapa'
import CampoLugar from '../../src/CampoLugar'

const ICONES: any = {
  'Placa-mãe': 'grid-outline',
  'Processador': 'hardware-chip-outline',
  'Memória RAM': 'albums-outline',
  'Placa de vídeo': 'tv-outline',
  'Fonte': 'flash-outline',
  'Gabinete': 'cube-outline',
  'Armazenamento': 'save-outline',
  'Cooler': 'snow-outline',
  'Ventoinha': 'sync-outline',
  'Outros': 'ellipsis-horizontal-outline',
}

const RAIOS = [5, 10, 25, 50, 100]

const ORDENS = [
  {valor: 'distance', texto: 'Mais próximos'},
  {valor: 'price_asc', texto: 'Menor preço'},
  {valor: 'price_desc', texto: 'Maior preço'},
]

const semFiltro = {categoria: '', estado: '', min: null as any, max: null as any, raio: 25}

function km(n: number){
  if(n == null) return ''
  return n.toFixed(1).replace('.', ',') + ' km'
}

export default function Buscar(){
  const router = useRouter()

  const [termo, setTermo] = useState('')
  const [filtros, setFiltros] = useState<any>(semFiltro)
  const [ordem, setOrdem] = useState('distance')
  const [lista, setLista] = useState<any[]>([])
  const [cursor, setCursor] = useState<any>(null)
  const [buscou, setBuscou] = useState(false)
  const [carregando, setCarregando] = useState(false)
  const [carregandoMais, setCarregandoMais] = useState(false)
  const [erro, setErro] = useState('')
  const [aviso, setAviso] = useState('')

  const [modal, setModal] = useState(false)
  const [rascunho, setRascunho] = useState<any>(semFiltro)
  const [minTexto, setMinTexto] = useState('')
  const [maxTexto, setMaxTexto] = useState('')
  const pedido = useRef(0)
  const buscandoMais = useRef(false)
  const [origem, setOrigem] = useState<any>(null)

  useEffect(()=>{
    let ativo = true
    localSemPedir().then(l => { if(ativo && l) setOrigem(l) })
    return ()=>{ ativo = false }
  }, [])

  async function pesquisar(f = filtros, t = termo, o = ordem, proximo: any = null){
    let caminho = '/offers/search?limit=20&sort=' + o + '&radiusKm=' + f.raio
    if(t.trim()) caminho += '&q=' + encodeURIComponent(t.trim())
    if(f.categoria) caminho += '&category=' + encodeURIComponent(f.categoria)
    if(f.estado) caminho += '&condition=' + f.estado
    if(f.min) caminho += '&minPriceCents=' + f.min
    if(f.max) caminho += '&maxPriceCents=' + f.max
    if(origem) caminho += '&lat=' + origem.lat + '&lng=' + origem.lng + '&lon=' + origem.lng
    if(proximo) caminho += '&cursor=' + proximo

    if(proximo){
      if(buscandoMais.current) return
      buscandoMais.current = true
      setCarregandoMais(true)
    }else{
      setCarregando(true)
      setErro('')
    }
    const meu = proximo ? pedido.current : ++pedido.current
    try{
      const res = await chamar(caminho)
      const dados = await lerResposta(res)
      if(meu != pedido.current){
        buscandoMais.current = false
        return
      }
      if(res.ok){
        if(proximo) setLista(l => [...l, ...(dados.data || [])])
        else setLista(dados.data || [])
        setCursor(dados.meta && dados.meta.hasMore ? dados.meta.nextCursor : null)
        setBuscou(true)
      }else if(proximo){
        setAviso('Não deu para carregar mais resultados.')
      }else{
        setErro(dados.detail || 'erro na busca, tente de novo')
      }
    }catch(e){
      if(meu != pedido.current){
        buscandoMais.current = false
        return
      }
      if(proximo) setAviso('Sem conexão. Não deu para carregar mais.')
      else setErro('Sem conexão. Confira a internet.')
    }
    buscandoMais.current = false
    setCarregando(false)
    setCarregandoMais(false)
  }

  function escolherCategoria(c: string){
    const novo = {...filtros, categoria: c}
    setFiltros(novo)
    pesquisar(novo)
  }

  function limparTermo(){
    setTermo('')
    if(buscou) pesquisar(filtros, '')
  }

  function trocarOrdem(){
    const i = ORDENS.findIndex(x => x.valor == ordem)
    const nova = ORDENS[(i + 1) % ORDENS.length].valor
    setOrdem(nova)
    pesquisar(filtros, termo, nova)
  }

  function tirarFiltro(campo: string){
    let novo = {...filtros}
    if(campo == 'preco'){ novo.min = null; novo.max = null }
    else if(campo == 'raio') novo.raio = 25
    else novo[campo] = ''
    setFiltros(novo)
    if(buscou || termo.trim()) pesquisar(novo)
  }

  function abrirFiltros(){
    setRascunho(filtros)
    setMinTexto(filtros.min ? reais(filtros.min) : '')
    setMaxTexto(filtros.max ? reais(filtros.max) : '')
    setModal(true)
  }

  function aplicar(){
    let min = paraCentavos(minTexto)
    let max = paraCentavos(maxTexto)
    setAviso('')
    if(min && max && min > max){
      const troca = min
      min = max
      max = troca
      setAviso('O preço mínimo estava maior que o máximo, então trocamos os dois.')
    }
    const novo = {...rascunho, min: min, max: max}
    setFiltros(novo)
    setModal(false)
    pesquisar(novo)
  }

  function aumentarRaio(){
    const proximo = RAIOS.find(r => r > filtros.raio)
    if(!proximo) return
    const novo = {...filtros, raio: proximo}
    setFiltros(novo)
    pesquisar(novo)
  }

  let qtdFiltros = 0
  if(filtros.categoria) qtdFiltros++
  if(filtros.estado) qtdFiltros++
  if(filtros.min || filtros.max) qtdFiltros++
  if(filtros.raio != 25) qtdFiltros++

  let textoPreco = ''
  if(filtros.min && filtros.max) textoPreco = 'R$ ' + reais(filtros.min) + ' a ' + reais(filtros.max)
  else if(filtros.max) textoPreco = 'Até R$ ' + reais(filtros.max)
  else if(filtros.min) textoPreco = 'A partir de R$ ' + reais(filtros.min)

  const nomeEstado = filtros.estado ? (ESTADOS.find(e => e.valor == filtros.estado) || {texto: filtros.estado}).texto : ''
  const proximoRaio = RAIOS.find(r => r > filtros.raio)

  function ChipFiltro({texto, campo}: {texto: string, campo: string}){
    return (
      <TouchableOpacity style={styles.chipativo} onPress={()=> tirarFiltro(campo)} accessibilityRole="button" accessibilityLabel={'Tirar filtro: ' + texto}>
        <Text style={styles.textochipativo}>{texto}</Text>
        <Ionicons name="close" size={14} color={cores.verde}/>
      </TouchableOpacity>
    )
  }

  function temFoto(url: any){
    return typeof url == 'string' && url.startsWith('http')
  }

  function Resultado({a}: {a: any}){
    return (
      <TouchableOpacity style={styles.item} onPress={()=> router.push('/detalhes/' + a.id)} accessibilityRole="button" accessibilityLabel={a.title + ', R$ ' + reais(a.priceCents) + ', a ' + km(a.distanceKm)}>
        {temFoto(a.coverUrl)
          ? <Image source={{uri: a.coverUrl}} style={styles.icone} accessibilityIgnoresInvertColors/>
          : <View style={styles.icone}>
              <Ionicons name={ICONES[a.category] || 'hardware-chip-outline'} size={22} color={cores.verde}/>
            </View>}
        <View style={{flex:1, gap:4}}>
          <Text style={styles.titulo} numberOfLines={2}>{a.title}</Text>
          <Text style={styles.caption}>{a.distanceKm != null ? km(a.distanceKm) + ' · ' : ''}{a.neighborhood}</Text>
          {a.operationalState != 'FUNCIONA' ? <Text style={[styles.caption, {color:cores.verdeEsg}]}>Reuso</Text> : null}
        </View>
        <Text style={styles.preco}>R$ {reais(a.priceCents)}</Text>
      </TouchableOpacity>
    )
  }

  return (
    <View style={styles.container}>
      <View style={styles.linhatitulo}>
        <Text style={styles.titulotela}>Buscar</Text>
        <TouchableOpacity style={styles.vermapa} onPress={()=> router.push('/mapa')} accessibilityRole="button" accessibilityLabel="Ver no mapa">
          <Ionicons name="map-outline" size={16} color={cores.verde}/>
          <Text style={styles.textoordem}>Ver no mapa</Text>
        </TouchableOpacity>
      </View>

      <View style={styles.busca}>
        <Ionicons name="search-outline" size={18} color={cores.cinza}/>
        <TextInput
          style={styles.input}
          value={termo}
          onChangeText={setTermo}
          onSubmitEditing={(e)=> pesquisar(filtros, e.nativeEvent.text)}
          placeholder="Buscar peças e componentes"
          placeholderTextColor={cores.placeholder}
          returnKeyType="search"
          accessibilityLabel="Buscar peças e componentes"
        />
        {termo ? (
          <TouchableOpacity onPress={limparTermo} accessibilityRole="button" accessibilityLabel="Limpar busca" hitSlop={10}>
            <Ionicons name="close-circle" size={18} color={cores.cinza}/>
          </TouchableOpacity>
        ) : null}
      </View>

      <View>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
          <TouchableOpacity style={[styles.chip, qtdFiltros > 0 && {borderColor:cores.verde, backgroundColor:cores.verdeFraco}]} onPress={abrirFiltros} accessibilityRole="button" accessibilityLabel={'Filtros' + (qtdFiltros > 0 ? ', ' + qtdFiltros + ' ativos' : '')}>
            <Ionicons name="options-outline" size={14} color={qtdFiltros > 0 ? cores.verde : cores.branco}/>
            <Text style={[styles.textochip, {color: qtdFiltros > 0 ? cores.verde : cores.branco}]}>Filtros{qtdFiltros > 0 ? ' ' + qtdFiltros : ''}</Text>
          </TouchableOpacity>
          {filtros.categoria ? <ChipFiltro texto={filtros.categoria} campo="categoria"/> : null}
          {nomeEstado ? <ChipFiltro texto={nomeEstado} campo="estado"/> : null}
          {textoPreco ? <ChipFiltro texto={textoPreco} campo="preco"/> : null}
          {filtros.raio != 25 ? <ChipFiltro texto={'Raio ' + filtros.raio + ' km'} campo="raio"/> : null}
        </ScrollView>
      </View>

      {aviso ? <Text style={styles.aviso} accessibilityLiveRegion="polite">{aviso}</Text> : null}

      {carregando ? (
        <ActivityIndicator color={cores.verde} style={{marginTop:40}}/>
      ) : erro ? (
        <View style={styles.vazio}>
          <Text style={styles.textovazio} accessibilityLiveRegion="polite">{erro}</Text>
          <TouchableOpacity style={styles.botao} onPress={()=> pesquisar()} accessibilityRole="button">
            <Text style={styles.textobotao}>Tentar de novo</Text>
          </TouchableOpacity>
        </View>
      ) : !buscou ? (
        <ScrollView contentContainerStyle={{paddingHorizontal:24, paddingBottom:24}}>
          <Text style={styles.secao}>Categorias</Text>
          <View style={styles.grade}>
            {CATEGORIAS.map(c => (
              <TouchableOpacity key={c} style={styles.categoria} onPress={()=> escolherCategoria(c)} accessibilityRole="button" accessibilityLabel={'Ver ' + c}>
                <Ionicons name={ICONES[c]} size={26} color={cores.verde}/>
                <Text style={styles.textocategoria}>{c}</Text>
              </TouchableOpacity>
            ))}
          </View>
        </ScrollView>
      ) : (
        <FlatList
          testID="resultados"
          data={lista}
          keyExtractor={(item)=> item.id}
          renderItem={({item})=> <Resultado a={item}/>}
          contentContainerStyle={{paddingBottom:24, gap:10}}
          onEndReached={()=>{ if(cursor && !carregandoMais) pesquisar(filtros, termo, ordem, cursor) }}
          onEndReachedThreshold={0.3}
          ListHeaderComponent={
            lista.length > 0 ? (
              <View style={styles.topolista}>
                <Text style={styles.caption}>{lista.length}{cursor ? '+' : ''} {lista.length == 1 && !cursor ? 'resultado' : 'resultados'} em até {filtros.raio} km</Text>
                <TouchableOpacity style={styles.ordem} onPress={trocarOrdem} accessibilityRole="button" accessibilityLabel={'Ordenar: ' + ORDENS.find(x => x.valor == ordem)!.texto}>
                  <Text style={styles.textoordem}>{ORDENS.find(x => x.valor == ordem)!.texto}</Text>
                  <Ionicons name="chevron-down" size={14} color={cores.verde}/>
                </TouchableOpacity>
              </View>
            ) : <View/>
          }
          ListFooterComponent={carregandoMais ? <ActivityIndicator color={cores.verde} style={{marginVertical:16}}/> : <View/>}
          ListEmptyComponent={
            <View style={styles.vazio}>
              <Ionicons name="search-outline" size={36} color={cores.cinza}/>
              <Text style={styles.textovazio}>Nenhum resultado em até {filtros.raio} km.</Text>
              {proximoRaio ? (
                <TouchableOpacity style={styles.botao} onPress={aumentarRaio} accessibilityRole="button">
                  <Text style={styles.textobotao}>Aumentar o raio para {proximoRaio} km</Text>
                </TouchableOpacity>
              ) : (
                <Text style={styles.caption}>Tente outras palavras ou tire alguns filtros.</Text>
              )}
            </View>
          }
        />
      )}

      <Modal visible={modal} transparent animationType="slide" onRequestClose={()=> setModal(false)}>
        <KeyboardAvoidingView style={styles.fundomodal} behavior={Platform.OS == 'ios' ? 'padding' : undefined}>
          <View style={styles.caixamodal}>
            <ScrollView contentContainerStyle={{gap:12}} keyboardShouldPersistTaps="handled">
              <Text style={styles.titulomodal}>Busca avançada</Text>

              <Text style={styles.rotulo}>Categoria</Text>
              <View style={styles.linhaquebra}>
                {CATEGORIAS.map(c => (
                  <TouchableOpacity key={c} style={[styles.chip, rascunho.categoria == c && {borderColor:cores.verde, backgroundColor:cores.verdeFraco}]} onPress={()=> setRascunho({...rascunho, categoria: rascunho.categoria == c ? '' : c})} accessibilityRole="button" accessibilityLabel={'Categoria ' + c} accessibilityState={{selected: rascunho.categoria == c}}>
                    <Text style={[styles.textochip, {color: rascunho.categoria == c ? cores.verde : cores.branco}]}>{c}</Text>
                  </TouchableOpacity>
                ))}
              </View>

              <Text style={styles.rotulo}>Estado</Text>
              <View style={styles.linhaquebra}>
                {ESTADOS.map(e => (
                  <TouchableOpacity key={e.valor} style={[styles.chip, rascunho.estado == e.valor && {borderColor:cores.verde, backgroundColor:cores.verdeFraco}]} onPress={()=> setRascunho({...rascunho, estado: rascunho.estado == e.valor ? '' : e.valor})} accessibilityRole="button" accessibilityLabel={'Estado ' + e.texto} accessibilityState={{selected: rascunho.estado == e.valor}}>
                    <Text style={[styles.textochip, {color: rascunho.estado == e.valor ? cores.verde : cores.branco}]}>{e.texto}</Text>
                  </TouchableOpacity>
                ))}
              </View>

              <Text style={styles.rotulo}>Preço (R$)</Text>
              <View style={[styles.linha, {gap:10}]}>
                <TextInput style={[styles.campo, {flex:1}]} value={minTexto} onChangeText={setMinTexto} keyboardType="decimal-pad" placeholder="Mínimo" placeholderTextColor={cores.placeholder} accessibilityLabel="Preço mínimo"/>
                <TextInput style={[styles.campo, {flex:1}]} value={maxTexto} onChangeText={setMaxTexto} keyboardType="decimal-pad" placeholder="Máximo" placeholderTextColor={cores.placeholder} accessibilityLabel="Preço máximo"/>
              </View>

              <Text style={styles.rotulo}>Raio de distância</Text>
              <View style={styles.linhaquebra}>
                {RAIOS.map(r => (
                  <TouchableOpacity key={r} style={[styles.chip, rascunho.raio == r && {borderColor:cores.verde, backgroundColor:cores.verdeFraco}]} onPress={()=> setRascunho({...rascunho, raio: r})} accessibilityRole="button" accessibilityLabel={'Raio ' + r + ' km'} accessibilityState={{selected: rascunho.raio == r}}>
                    <Text style={[styles.textochip, {color: rascunho.raio == r ? cores.verde : cores.branco}]}>{r} km</Text>
                  </TouchableOpacity>
                ))}
              </View>
              <Text style={styles.caption}>A distância é calculada a partir do bairro, nunca do endereço exato.</Text>
              <Text style={styles.caption} accessibilityLiveRegion="polite">Distância a partir de: <Text style={{color:cores.branco}}>{origem ? (origem.manual ? origem.nome : 'sua localização') : 'centro de Maringá (sem GPS)'}</Text></Text>
              {!origem || origem.manual ? <CampoLugar aoAchar={setOrigem}/> : null}
            </ScrollView>

            <View style={[styles.linha, {gap:10, marginTop:8}]}>
              <TouchableOpacity style={styles.botaosecundario} onPress={()=>{ setRascunho(semFiltro); setMinTexto(''); setMaxTexto('') }} accessibilityRole="button">
                <Text style={styles.textobranco}>Limpar</Text>
              </TouchableOpacity>
              <TouchableOpacity style={[styles.botao, {flex:1}]} onPress={aplicar} accessibilityRole="button">
                <Text style={styles.textobotao}>Aplicar filtros</Text>
              </TouchableOpacity>
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>
    </View>
  )
}

const styles = StyleSheet.create({
  container:      {flex:1, backgroundColor:cores.fundo, paddingTop:42},
  titulotela:     {fontFamily:fontes.titulo, fontSize:24, color:cores.branco},
  linhatitulo:    {flexDirection:'row', alignItems:'center', justifyContent:'space-between', paddingHorizontal:24, marginBottom:14},
  vermapa:        {flexDirection:'row', alignItems:'center', gap:6, minHeight:44},
  busca:          {flexDirection:'row', alignItems:'center', gap:10, minHeight:49, marginHorizontal:24, paddingHorizontal:16, borderRadius:12, borderWidth:1, borderColor:cores.borda, backgroundColor:cores.campo},
  input:          {flex:1, fontFamily:fontes.texto, fontSize:15, color:cores.branco},
  chips:          {gap:8, paddingHorizontal:24, paddingVertical:14},
  chip:           {flexDirection:'row', alignItems:'center', gap:6, minHeight:44, paddingHorizontal:14, borderRadius:999, borderWidth:1, borderColor:cores.borda, backgroundColor:cores.campo},
  textochip:      {fontFamily:fontes.textoMedio, fontSize:13},
  chipativo:      {flexDirection:'row', alignItems:'center', gap:6, minHeight:44, paddingHorizontal:14, borderRadius:999, borderWidth:1, borderColor:cores.verde, backgroundColor:cores.verdeFraco},
  textochipativo: {fontFamily:fontes.textoMedio, fontSize:13, color:cores.verde},
  aviso:          {fontFamily:fontes.texto, fontSize:13, color:cores.verdeEsg, paddingHorizontal:24, marginBottom:10},
  secao:          {fontFamily:fontes.titulo, fontSize:18, color:cores.branco, marginBottom:12},
  grade:          {flexDirection:'row', flexWrap:'wrap', gap:10},
  categoria:      {width:'47%', minHeight:90, padding:14, borderRadius:12, borderWidth:1, borderColor:cores.borda, backgroundColor:cores.card, gap:8, justifyContent:'center'},
  textocategoria: {fontFamily:fontes.textoForte, fontSize:14, color:cores.branco},
  topolista:      {flexDirection:'row', alignItems:'center', justifyContent:'space-between', paddingHorizontal:24},
  ordem:          {flexDirection:'row', alignItems:'center', gap:4, minHeight:44},
  textoordem:     {fontFamily:fontes.textoMedio, fontSize:13, color:cores.verde},
  item:           {flexDirection:'row', alignItems:'center', gap:12, marginHorizontal:24, padding:12, borderRadius:12, borderWidth:1, borderColor:cores.borda, backgroundColor:cores.card},
  icone:          {width:48, height:48, borderRadius:10, backgroundColor:cores.verdeFraco, alignItems:'center', justifyContent:'center'},
  titulo:         {fontFamily:fontes.textoForte, fontSize:14, color:cores.branco},
  caption:        {fontFamily:fontes.textoMedio, fontSize:11, color:cores.cinza},
  preco:          {fontFamily:fontes.titulo, fontSize:16, color:cores.verde},
  vazio:          {alignItems:'center', gap:12, marginTop:40, paddingHorizontal:24},
  textovazio:     {fontFamily:fontes.texto, fontSize:14, color:cores.cinza, textAlign:'center'},
  botao:          {height:48, paddingHorizontal:18, borderRadius:12, backgroundColor:cores.verde, alignItems:'center', justifyContent:'center'},
  textobotao:     {fontFamily:fontes.textoForte, fontSize:15, color:cores.fundo},
  botaosecundario:{height:48, paddingHorizontal:18, borderRadius:12, borderWidth:1, borderColor:cores.borda, alignItems:'center', justifyContent:'center'},
  textobranco:    {fontFamily:fontes.textoForte, fontSize:15, color:cores.branco},
  fundomodal:     {flex:1, backgroundColor:cores.fundoModal, justifyContent:'flex-end'},
  caixamodal:     {maxHeight:'88%', backgroundColor:cores.card, padding:20, borderTopLeftRadius:18, borderTopRightRadius:18},
  titulomodal:    {fontFamily:fontes.titulo, fontSize:18, color:cores.branco},
  rotulo:         {fontFamily:fontes.textoForte, fontSize:13, color:cores.branco},
  linha:          {flexDirection:'row', alignItems:'center'},
  linhaquebra:    {flexDirection:'row', flexWrap:'wrap', gap:8},
  campo:          {minHeight:49, paddingHorizontal:16, borderRadius:12, borderWidth:1, borderColor:cores.borda, backgroundColor:cores.campo, color:cores.branco, fontFamily:fontes.texto, fontSize:15},
  salvar:         {fontFamily:fontes.textoMedio, fontSize:13, color:cores.verde},
})

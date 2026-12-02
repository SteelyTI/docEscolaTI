import { StyleSheet, Text, View, TouchableOpacity, ScrollView, FlatList, ActivityIndicator, Switch } from 'react-native'
import { useState, useEffect, useRef } from 'react'
import { useRouter } from 'expo-router'
import Ionicons from '@expo/vector-icons/Ionicons'
import MapView, { Marker, Circle } from 'react-native-maps'
import { pegarLocalizacao, buscarPontos, contextoCache, dataCache, km, regiaoMapa, pontosNoMapa, nomeDoLocal, RAIOS } from '../../src/mapa'
import CampoLugar from '../../src/CampoLugar'
import { reais } from '../../src/RascunhoContext'
import { cores, fontes } from '../../src/cores'

function porBairro(lista: any[]){
  const grupos: any = {}
  lista.forEach(o => {
    if(!grupos[o.neighborhood]) grupos[o.neighborhood] = {neighborhood: o.neighborhood, count: 0, lat: 0, lng: 0}
    const g = grupos[o.neighborhood]
    g.count++
    g.lat += o.lat
    g.lng += o.lng
  })
  return Object.values(grupos).map((g: any) => ({...g, lat: g.lat / g.count, lng: g.lng / g.count})).sort((a: any, b: any)=> b.count - a.count)
}

export default function MapaLocalizacao(){
  const router = useRouter()
  const mapa = useRef<any>(null)

  const [local, setLocal] = useState<any>(null)
  const [raio, setRaio] = useState(10)
  const [ofertas, setOfertas] = useState<any[]>([])
  const [pontos, setPontos] = useState<any[]>([])
  const [mostrarPontos, setMostrarPontos] = useState(false)
  const [erroPontos, setErroPontos] = useState('')
  const [verLista, setVerLista] = useState(false)
  const [carregando, setCarregando] = useState(true)
  const [erro, setErro] = useState('')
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
        const r = await buscarPontos('/offers/map?lat=' + local.lat + '&lng=' + local.lng + '&radiusKm=' + raio + '&limit=50', 'ofertas', contextoCache(local.lat, local.lng, raio))
        if(!ativo) return
        if(r.erro){
          setErro(r.erro)
          setOfertas([])
        }else{
          setOfertas(r.offline ? r.lista.filter((o: any) => o.distanceKm <= raio) : r.lista)
          setSalvoEm(r.offline ? r.salvoEm : null)
        }
      }catch(e){
        if(ativo){
          setErro('Não deu para carregar o mapa. Tente de novo.')
          setOfertas([])
        }
      }finally{
        if(ativo) setCarregando(false)
      }
    }
    carregar()
    if(mapa.current) mapa.current.animateToRegion(regiaoMapa(local.lat, local.lng, raio), 400)
    return ()=>{ ativo = false }
  }, [local, raio, tentativa])

  useEffect(()=>{
    if(!local || !mostrarPontos) return
    let ativo = true
    setErroPontos('')
    buscarPontos('/safe-points', 'pontos').then(async r => {
      if(!ativo) return
      if(r.erro){
        setPontos([])
        setErroPontos('Não deu para carregar os pontos seguros agora.')
        return
      }
      const lista = await pontosNoMapa(r.lista, local)
      if(ativo) setPontos(lista.filter((p: any) => p.distanceKm <= raio))
    }).catch(()=>{
      if(!ativo) return
      setPontos([])
      setErroPontos('Não deu para carregar os pontos seguros agora.')
    })
    return ()=>{ ativo = false }
  }, [local, raio, mostrarPontos, tentativa])

  function limpar(){
    setRaio(10)
    setMostrarPontos(false)
    setVerLista(false)
  }

  const bairros = porBairro(ofertas)
  const proximoRaio = RAIOS.find(r => r > raio)
  const textoRegiao = local ? (local.manual ? local.nome : local.aproximada ? 'Centro de Maringá – PR' : 'Perto de você · Maringá – PR') : 'Procurando sua localização...'

  return (
    <View style={styles.container}>
      <View style={styles.topo}>
        <TouchableOpacity style={styles.botaoicone} onPress={()=> router.back()} accessibilityRole="button" accessibilityLabel="Voltar" hitSlop={8}>
          <Ionicons name="chevron-back" size={16} color={cores.branco}/>
        </TouchableOpacity>
        <Text style={styles.titulotopo}>Filtro por localização</Text>
        <TouchableOpacity onPress={limpar} accessibilityRole="button" accessibilityLabel="Limpar filtro" hitSlop={10}>
          <Text style={styles.limpar}>Limpar</Text>
        </TouchableOpacity>
      </View>

      <ScrollView contentContainerStyle={{paddingHorizontal:24, paddingBottom:24, gap:12}} keyboardShouldPersistTaps="handled">
        <View style={styles.busca}>
          <Ionicons name="location-outline" size={18} color={cores.verde}/>
          <Text style={styles.textobusca}>{textoRegiao}</Text>
          <TouchableOpacity style={styles.filtro} onPress={()=> setTentativa(t => t + 1)} accessibilityRole="button" accessibilityLabel="Atualizar mapa">
            <Ionicons name="refresh-outline" size={16} color={cores.verde}/>
          </TouchableOpacity>
        </View>

        {local && local.aproximada ? <Text style={styles.aviso} accessibilityLiveRegion="polite">Sem localização. Usando o centro de Maringá até você digitar um lugar.</Text> : null}
        {local && local.manual ? <Text style={styles.aviso} accessibilityLiveRegion="polite">Sem GPS. Usando {local.nome}.</Text> : null}
        {local && local.motivo ? <CampoLugar aoAchar={setLocal}/> : null}
        {salvoEm ? <Text style={styles.aviso} accessibilityLiveRegion="polite">Mostrando dados salvos de {dataCache(salvoEm)}</Text> : null}

        {verLista ? (
          <FlatList
            testID="resultados"
            scrollEnabled={false}
            data={ofertas}
            keyExtractor={(o)=> o.id}
            contentContainerStyle={{gap:10}}
            renderItem={({item: o})=> (
              <TouchableOpacity style={styles.item} onPress={()=> router.push('/detalhes/' + o.id)} accessibilityRole="button" accessibilityLabel={o.title + ', R$ ' + reais(o.priceCents) + ', ' + o.neighborhood + ', cerca de ' + km(o.distanceKm)}>
                <View style={{flex:1, gap:4}}>
                  <Text style={styles.rotulo} numberOfLines={2}>{o.title}</Text>
                  <Text style={styles.caption}>{o.neighborhood} · cerca de {km(o.distanceKm)}</Text>
                </View>
                <Text style={styles.preco}>R$ {reais(o.priceCents)}</Text>
              </TouchableOpacity>
            )}
          />
        ) : (
          <View style={styles.mapa}>
            {local ? (
              <MapView ref={mapa} testID="mapa" style={{flex:1}} initialRegion={regiaoMapa(local.lat, local.lng, raio)} showsPointsOfInterests={false} toolbarEnabled={false}>
                <Circle center={{latitude: local.lat, longitude: local.lng}} radius={raio * 1000} strokeColor={cores.verde} fillColor="rgba(29,219,106,0.08)"/>
                <Marker coordinate={{latitude: local.lat, longitude: local.lng}} title={nomeDoLocal(local)} pinColor={cores.verde}/>
                {bairros.map((b: any, i: number)=> (
                  <Marker key={b.neighborhood} coordinate={{latitude: b.lat, longitude: b.lng}} title={b.neighborhood + ' · ' + b.count} tracksViewChanges={false}>
                    {i < 3 ? (
                      <View style={styles.bolha}><Text style={styles.textobolha}>{b.neighborhood} · {b.count}</Text></View>
                    ) : (
                      <View style={styles.bolinha}><Text style={styles.textobolha}>{b.count}</Text></View>
                    )}
                  </Marker>
                ))}
                {mostrarPontos ? pontos.map(p => (
                  <Marker key={p.id} coordinate={{latitude: p.lat, longitude: p.lng}} title={p.name} description="Ponto seguro" tracksViewChanges={false}>
                    <View style={styles.seguro}><Ionicons name="shield-checkmark-outline" size={14} color={cores.fundo}/></View>
                  </Marker>
                )) : null}
              </MapView>
            ) : (
              <ActivityIndicator color={cores.verde} style={{marginTop:80}}/>
            )}
            {!carregando && !erro ? (
              <View style={styles.contador}>
                <Ionicons name="pricetag-outline" size={13} color={cores.verde}/>
                <Text style={[styles.caption, {color:cores.verde}]}>{ofertas.length == 1 ? '1 anúncio no raio' : ofertas.length + ' anúncios no raio'}</Text>
              </View>
            ) : null}
          </View>
        )}

        {carregando && local ? <ActivityIndicator color={cores.verde}/> : null}

        {erro ? (
          <View style={styles.vazio}>
            <Text style={styles.textovazio} accessibilityLiveRegion="polite">{erro}</Text>
            <TouchableOpacity style={styles.botao} onPress={()=> setTentativa(t => t + 1)} accessibilityRole="button">
              <Text style={styles.textobotao}>Tentar de novo</Text>
            </TouchableOpacity>
          </View>
        ) : !carregando && ofertas.length == 0 ? (
          <View style={styles.vazio}>
            <Text style={styles.textovazio}>Nenhum anúncio em até {raio} km.</Text>
            {proximoRaio ? (
              <TouchableOpacity style={styles.botao} onPress={()=> setRaio(proximoRaio)} accessibilityRole="button">
                <Text style={styles.textobotao}>Aumentar o raio para {proximoRaio} km</Text>
              </TouchableOpacity>
            ) : null}
          </View>
        ) : null}

        <View style={{gap:8}}>
          <View style={styles.entre}>
            <Text style={styles.rotulo}>Raio de distância</Text>
            <Text style={styles.valor}>Até {raio} km</Text>
          </View>
          <View style={styles.trilho}>
            <View style={[styles.preenchido, {width: (RAIOS.indexOf(raio) + 1) / RAIOS.length * 100 + '%'}]}/>
          </View>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{gap:8, marginTop:2}}>
            {RAIOS.map(r => (
              <TouchableOpacity key={r} style={[styles.chip, raio == r && styles.chipon]} onPress={()=> setRaio(r)} accessibilityRole="button" accessibilityLabel={'Raio ' + r + ' km'} accessibilityState={{selected: raio == r}}>
                <Text style={[styles.textochip, raio == r && {color:cores.verde}]}>{r} km</Text>
              </TouchableOpacity>
            ))}
          </ScrollView>
        </View>

        <View style={[styles.opt, mostrarPontos && styles.optsel]}>
          <View style={styles.tile}>
            <Ionicons name="shield-checkmark-outline" size={18} color={cores.verde}/>
          </View>
          <View style={{flex:1, gap:2}}>
            <Text style={styles.rotulo}>Pontos seguros e Ecopontos</Text>
            <Text style={[styles.caption, mostrarPontos && !!erroPontos && {color:cores.vermelho}]} accessibilityLiveRegion="polite">{mostrarPontos ? (erroPontos || pontos.length + ' locais homologados para teste presencial') : 'Shoppings, delegacias e praças com câmera'}</Text>
          </View>
          <Switch value={mostrarPontos} onValueChange={setMostrarPontos} trackColor={{false: cores.borda, true: cores.verde}} thumbColor={cores.branco} accessibilityLabel="Mostrar pontos seguros e ecopontos"/>
        </View>

        {mostrarPontos ? (
          <TouchableOpacity style={styles.botaosecundario} onPress={()=> router.push('/mapa/ecopontos')} accessibilityRole="button" accessibilityLabel="Ver ecopontos">
            <Text style={styles.textobranco}>Ver ecopontos</Text>
          </TouchableOpacity>
        ) : null}

        <View style={styles.info}>
          <Ionicons name="lock-closed-outline" size={16} color={cores.cinza}/>
          <Text style={styles.small}>Por segurança, o mapa exibe apenas o bairro aproximado. O local exato é combinado após a reserva.</Text>
        </View>
      </ScrollView>

      <View style={styles.rodape}>
        <TouchableOpacity style={styles.botaosecundario} onPress={()=> router.back()} accessibilityRole="button" accessibilityLabel="Voltar para a busca">
          <Text style={styles.textobranco}>Voltar</Text>
        </TouchableOpacity>
        <TouchableOpacity style={[styles.botao, {flex:1, flexDirection:'row', gap:8}]} onPress={()=> setVerLista(v => !v)} accessibilityRole="button" accessibilityLabel={verLista ? 'Ver no mapa' : 'Ver ' + ofertas.length + ' resultados'}>
          <Ionicons name={verLista ? 'map-outline' : 'list-outline'} size={18} color={cores.fundo}/>
          <Text style={styles.textobotao}>{verLista ? 'Ver no mapa' : 'Ver ' + ofertas.length + ' resultados'}</Text>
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
  limpar:         {fontFamily:fontes.textoForte, fontSize:14, color:cores.verde},
  busca:          {flexDirection:'row', alignItems:'center', gap:10, height:44, paddingLeft:14, paddingRight:6, borderRadius:12, borderWidth:1, borderColor:cores.borda, backgroundColor:cores.campo},
  textobusca:     {flex:1, fontFamily:fontes.texto, fontSize:14, color:cores.branco},
  filtro:         {width:36, height:36, borderRadius:8, backgroundColor:cores.verdeForte, alignItems:'center', justifyContent:'center'},
  aviso:          {fontFamily:fontes.texto, fontSize:13, color:cores.verdeEsg},
  mapa:           {height:210, borderRadius:12, borderWidth:1, borderColor:cores.borda, backgroundColor:cores.fundo, overflow:'hidden'},
  bolha:          {height:24, paddingHorizontal:8, borderRadius:999, borderWidth:1, borderColor:cores.borda, backgroundColor:cores.card, alignItems:'center', justifyContent:'center'},
  bolinha:        {width:24, height:24, borderRadius:12, borderWidth:1, borderColor:cores.borda, backgroundColor:cores.card, alignItems:'center', justifyContent:'center'},
  textobolha:     {fontFamily:fontes.textoMedio, fontSize:11, color:cores.branco},
  seguro:         {width:24, height:24, borderRadius:12, borderWidth:2, borderColor:cores.fundo, backgroundColor:cores.verdeEsg, alignItems:'center', justifyContent:'center'},
  contador:       {position:'absolute', right:10, bottom:10, flexDirection:'row', alignItems:'center', gap:4, height:26, paddingHorizontal:10, borderRadius:999, borderWidth:1, borderColor:cores.borda, backgroundColor:cores.fundoFoto},
  entre:          {flexDirection:'row', alignItems:'center', justifyContent:'space-between'},
  rotulo:         {fontFamily:fontes.textoForte, fontSize:14, color:cores.branco},
  valor:          {fontFamily:fontes.titulo, fontSize:15, color:cores.verde},
  trilho:         {height:6, borderRadius:999, backgroundColor:cores.borda},
  preenchido:     {height:6, borderRadius:999, backgroundColor:cores.verde},
  chip:           {minHeight:44, paddingHorizontal:14, borderRadius:999, borderWidth:1, borderColor:cores.borda, backgroundColor:cores.campo, alignItems:'center', justifyContent:'center'},
  chipon:         {borderColor:cores.verde, backgroundColor:cores.verdeFraco},
  textochip:      {fontFamily:fontes.textoMedio, fontSize:13, color:cores.branco},
  opt:            {flexDirection:'row', alignItems:'center', gap:12, paddingVertical:11, paddingHorizontal:14, borderRadius:12, borderWidth:1, borderColor:cores.borda, backgroundColor:cores.card},
  optsel:         {borderColor:cores.verde, backgroundColor:cores.verdeFraco},
  tile:           {width:36, height:36, borderRadius:10, backgroundColor:cores.verdeForte, alignItems:'center', justifyContent:'center'},
  caption:        {fontFamily:fontes.texto, fontSize:13, color:cores.cinza},
  info:           {flexDirection:'row', gap:10, padding:12, borderRadius:12, borderWidth:1, borderColor:cores.borda, backgroundColor:cores.campo},
  small:          {flex:1, fontFamily:fontes.texto, fontSize:13, color:cores.cinza},
  item:           {flexDirection:'row', alignItems:'center', gap:12, padding:12, borderRadius:12, borderWidth:1, borderColor:cores.borda, backgroundColor:cores.card},
  preco:          {fontFamily:fontes.titulo, fontSize:16, color:cores.verde},
  vazio:          {alignItems:'center', gap:12, marginTop:8},
  textovazio:     {fontFamily:fontes.texto, fontSize:14, color:cores.cinza, textAlign:'center'},
  rodape:         {flexDirection:'row', gap:10, paddingHorizontal:24, paddingTop:12, paddingBottom:28, borderTopWidth:1, borderTopColor:cores.borda, backgroundColor:cores.fundo},
  botao:          {height:48, paddingHorizontal:18, borderRadius:12, backgroundColor:cores.verde, alignItems:'center', justifyContent:'center'},
  textobotao:     {fontFamily:fontes.textoForte, fontSize:15, color:cores.fundo},
  botaosecundario:{height:48, paddingHorizontal:18, borderRadius:12, borderWidth:1, borderColor:cores.borda, alignItems:'center', justifyContent:'center'},
  textobranco:    {fontFamily:fontes.textoForte, fontSize:15, color:cores.branco},
})

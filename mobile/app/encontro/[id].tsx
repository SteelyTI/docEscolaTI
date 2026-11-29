import { StyleSheet, Text, View, ScrollView, TouchableOpacity, ActivityIndicator, Linking } from 'react-native'
import { useState, useEffect, useRef } from 'react'
import { useRouter, useLocalSearchParams } from 'expo-router'
import Ionicons from '@expo/vector-icons/Ionicons'
import MapView, { Marker, Polyline } from 'react-native-maps'
import * as Clipboard from 'expo-clipboard'
import { chamar, lerResposta } from '../../src/api'
import { pegarLocalizacao } from '../../src/mapa'
import { enviarFila } from '../../src/sincronizar'
import { cores, fontes } from '../../src/cores'
import { statusEncontro, arredondar, horaCurta, diaCurto, linkMaps, tempoTexto, distanciaTexto, salvarEncontro, lerEncontro, salvarRota, lerRota, esquecerEncontro, enfileirarCheckIn, checkInPendente, novaChave, MODOS, CENTRO_MARINGA } from '../../src/encontro'

const MOTIVOS = ['Não vou conseguir ir', 'Combinamos outro horário', 'Desisti da negociação']

const AVISOS_GPS: any = {
  negado: 'Sem permissão de localização. A rota sai do centro de Maringá.',
  tempo: 'O GPS demorou para responder. A rota sai do centro de Maringá.',
  erro: 'Não deu para pegar sua localização. A rota sai do centro de Maringá.',
}

export default function Encontro(){
  const router = useRouter()
  const params = useLocalSearchParams()
  const id = Array.isArray(params.id) ? params.id[0] : params.id

  const [encontro, setEncontro] = useState<any>(null)
  const [rota, setRota] = useState<any>(null)
  const [origem, setOrigem] = useState<any>(null)
  const [modo, setModo] = useState('DRIVE')
  const [carregando, setCarregando] = useState(true)
  const [calculando, setCalculando] = useState(false)
  const [erro, setErro] = useState('')
  const [offline, setOffline] = useState<any>(null)
  const [avisoRota, setAvisoRota] = useState('')
  const [avisoCentro, setAvisoCentro] = useState('')
  const [aviso, setAviso] = useState('')
  const [ok, setOk] = useState('')
  const [agora, setAgora] = useState(Date.now())
  const [cancelando, setCancelando] = useState(false)
  const [motivo, setMotivo] = useState('')
  const [enviando, setEnviando] = useState(false)
  const mapa = useRef<any>(null)
  const montado = useRef(true)
  const chaveCheckIn = useRef('')

  useEffect(()=>{
    montado.current = true
    return ()=>{ montado.current = false }
  },[])

  useEffect(()=>{
    const t = setInterval(()=> setAgora(Date.now()), 30000)
    return ()=> clearInterval(t)
  },[])

  async function pegarOrigem(){
    const l: any = await pegarLocalizacao()
    if(l.aproximada) return {latitude: arredondar(CENTRO_MARINGA.latitude), longitude: arredondar(CENTRO_MARINGA.longitude), nome: CENTRO_MARINGA.nome, gps: false, motivo: l.motivo || 'erro'}
    return {latitude: l.lat, longitude: l.lng, nome: 'Sua localização', gps: true}
  }

  async function calcular(m: any, novoModo: string, deOnde: any){
    setCalculando(true)
    setAvisoRota('')
    let res: any = null
    let dados: any = null
    try{
      res = await chamar('/meetups/' + m.id + '/route', {method: 'POST', body: JSON.stringify({originLat: deOnde.latitude, originLng: deOnde.longitude, mode: novoModo})})
      dados = await lerResposta(res)
    }catch(e){
      const salva = await lerRota(m.id).catch(()=> null)
      if(!montado.current) return
      if(salva){
        setRota(salva)
        setModo(salva.modo || 'DRIVE')
        setAvisoRota('Sem conexão. Mostrando a rota salva às ' + horaCurta(salva.salvoEm) + '.')
      }else{
        setAvisoRota('Sem conexão para calcular a rota.')
      }
      setCalculando(false)
      return
    }
    if(!montado.current) return
    if(res.ok){
      setModo(novoModo)
      setRota(dados)
      await salvarRota(m.id, dados, deOnde, novoModo).catch(()=>{})
      if(mapa.current && dados.polyline && dados.polyline.length > 0){
        mapa.current.fitToCoordinates(dados.polyline.map((p: any)=> ({latitude: p.lat, longitude: p.lng})), {edgePadding: {top: 30, right: 30, bottom: 30, left: 30}, animated: true})
      }
    }else{
      setAvisoRota(dados.detail || 'Não deu para calcular a rota.')
    }
    if(montado.current) setCalculando(false)
  }

  async function abrir(){
    setErro('')
    setOffline(null)
    if(!id || !/^[A-Za-z0-9-]+$/.test(id)){
      setErro('Encontro não encontrado.')
      setCarregando(false)
      return
    }
    const pendente: any = await checkInPendente(id).catch(()=> null)
    if(pendente){
      chaveCheckIn.current = pendente.idempotency_key
      await enviarFila().catch(()=>{})
    }
    let m: any = null
    try{
      const res = await chamar('/meetups/' + id)
      const dados = await lerResposta(res)
      if(!montado.current) return
      if(!res.ok){
        setErro(dados.detail || 'Não deu para abrir o encontro.')
        setCarregando(false)
        return
      }
      m = dados
      if(statusEncontro(m).ativo) await salvarEncontro(m).catch(()=>{})
      else await esquecerEncontro(m.id).catch(()=>{})
    }catch(e){
      const cache = await lerEncontro(id).catch(()=> null)
      if(!montado.current) return
      if(!cache){
        setErro('Sem conexão e nada salvo deste encontro.')
        setCarregando(false)
        return
      }
      m = cache.encontro
      setOffline(cache.salvoEm)
      const salva = await lerRota(id).catch(()=> null)
      if(!montado.current) return
      setEncontro(m)
      if(salva){
        setRota(salva)
        setModo(salva.modo || 'DRIVE')
        setOrigem(salva.origem)
        if(salva.origem && !salva.origem.gps) setAvisoCentro('A rota salva sai do centro de Maringá, não da sua localização.')
      }
      setCarregando(false)
      return
    }
    setEncontro(m)
    setCarregando(false)
    if(statusEncontro(m).ativo){
      const deOnde = await pegarOrigem()
      if(!montado.current) return
      setOrigem(deOnde)
      setAvisoCentro(deOnde.gps ? '' : AVISOS_GPS[deOnde.motivo] || AVISOS_GPS.erro)
      await calcular(m, modo, deOnde)
    }
  }

  useEffect(()=>{
    abrir()
  },[id])

  function trocarModo(novo: string){
    if(novo == modo || calculando || !encontro || !origem || offline) return
    calcular(encontro, novo, origem)
  }

  function recalcular(){
    if(calculando || !encontro || !origem || offline) return
    calcular(encontro, modo, origem)
  }

  async function abrirMaps(){
    const p = encontro.safePoint
    const url = p ? linkMaps(p.latitude, p.longitude) : null
    if(!url){
      setAviso('O ponto de encontro está sem coordenadas.')
      return
    }
    try{
      await Linking.openURL(url)
    }catch(e){
      setAviso('Não deu para abrir o app de mapas.')
    }
  }

  async function copiar(){
    try{
      await Clipboard.setStringAsync(encontro.safePoint.address)
      setOk('Endereço copiado')
    }catch(e){
      setAviso('Não deu para copiar o endereço.')
    }
  }

  async function chegar(){
    if(enviando) return
    setEnviando(true)
    setAviso('')
    setOk('')
    if(!chaveCheckIn.current) chaveCheckIn.current = novaChave()
    try{
      const res = await chamar('/meetups/' + encontro.id + '/check-in', {method: 'POST', headers: {'Idempotency-Key': chaveCheckIn.current}, body: JSON.stringify({checkedInAt: new Date().toISOString()})})
      const dados = await lerResposta(res)
      if(!montado.current) return
      if(res.ok){
        setEncontro(dados)
        await salvarEncontro(dados).catch(()=>{})
        setOk('Check-in feito. Avisamos o vendedor.')
      }else{
        setAviso(dados.detail || 'Não deu para fazer o check-in.')
      }
    }catch(e){
      try{
        chaveCheckIn.current = await enfileirarCheckIn(encontro.id, chaveCheckIn.current)
        if(montado.current) setAviso('Sem internet. O check-in fica salvo e vai quando a conexão voltar.')
      }catch(x){
        if(montado.current) setAviso('Sem internet e não deu para guardar o check-in. Tente de novo.')
      }
    }
    if(montado.current) setEnviando(false)
  }

  async function cancelar(){
    if(!motivo || enviando) return
    setEnviando(true)
    setAviso('')
    try{
      const res = await chamar('/meetups/' + encontro.id + '/cancel', {method: 'POST', body: JSON.stringify({reason: motivo})})
      const dados = await lerResposta(res)
      if(!montado.current) return
      if(res.ok){
        await esquecerEncontro(encontro.id).catch(()=>{})
        setEncontro(dados)
        setRota(null)
        setCancelando(false)
      }else{
        setAviso(dados.detail || 'Não deu para cancelar.')
      }
    }catch(e){
      if(montado.current) setAviso('Sem conexão. O cancelamento precisa de internet.')
    }
    if(montado.current) setEnviando(false)
  }

  const topo = (
    <View style={styles.topo}>
      <TouchableOpacity style={styles.botaoicone} onPress={()=> router.back()} accessibilityRole="button" accessibilityLabel="Voltar" hitSlop={8}>
        <Ionicons name="chevron-back" size={18} color={cores.branco}/>
      </TouchableOpacity>
      <Text style={styles.titulotopo}>Encontro</Text>
      <View style={{width:40}}/>
    </View>
  )

  if(carregando){
    return (
      <View style={styles.container}>
        {topo}
        <ActivityIndicator color={cores.verde} style={{marginTop:40}} accessibilityLabel="Carregando encontro"/>
      </View>
    )
  }

  if(erro || !encontro){
    return (
      <View style={styles.container}>
        {topo}
        <View style={styles.vazio}>
          <Text style={styles.textovazio} accessibilityLiveRegion="polite">{erro || 'Encontro não encontrado.'}</Text>
          <TouchableOpacity style={styles.botaoprincipal} onPress={()=>{ setCarregando(true); abrir() }} accessibilityRole="button" accessibilityLabel="Tentar de novo">
            <Text style={styles.textoprincipal}>Tentar de novo</Text>
          </TouchableOpacity>
        </View>
      </View>
    )
  }

  const situacao = statusEncontro(encontro, agora)
  const ponto = encontro.safePoint
  const souComprador = encontro.role != 'SELLER'
  const jaCheguei = encontro.checkIns && encontro.checkIns[souComprador ? 'buyer' : 'seller']
  const outroChegou = encontro.checkIns && encontro.checkIns[souComprador ? 'seller' : 'buyer']
  const linhaRota = rota && rota.polyline ? rota.polyline.map((p: any)=> ({latitude: p.lat, longitude: p.lng})) : []
  const corTag = situacao.ativo ? cores.verde : situacao.chave == 'CONCLUIDO' ? cores.verde : cores.vermelho
  const quando = diaCurto(encontro.scheduledAt) + ', ' + horaCurta(encontro.scheduledAt)

  const passos = [
    {feito: true, titulo: 'Encontro agendado', texto: ponto.name, hora: diaCurto(encontro.createdAt) + ', ' + horaCurta(encontro.createdAt), icone: 'calendar-outline'},
    {feito: situacao.chave != 'AGENDADO' && situacao.ativo, titulo: 'Janela do encontro', texto: quando + ' · tolerância de ' + encontro.toleranceMinutes + ' min', hora: '', icone: 'time-outline'},
    {feito: !!jaCheguei, titulo: jaCheguei ? 'Você chegou ao ponto' : 'Check-in no ponto', texto: jaCheguei ? 'Check-in às ' + horaCurta(jaCheguei) : outroChegou ? encontro.counterpart.displayName + ' já chegou' : 'Toque em Cheguei quando estiver no local', hora: '', icone: 'location-outline'},
    {feito: situacao.chave == 'CONCLUIDO', titulo: 'Conferência e liberação do valor', texto: 'Aguardando validação de QR Code na retirada', hora: '', icone: 'lock-closed-outline'},
  ]

  return (
    <View style={styles.container}>
      {topo}
      <ScrollView contentContainerStyle={styles.conteudo}>
        {offline ? (
          <View style={styles.alerta}>
            <Ionicons name="cloud-offline-outline" size={16} color={cores.vermelho}/>
            <Text style={[styles.caption, {flex:1, color:cores.branco}]} accessibilityLiveRegion="polite">Sem conexão. Dados salvos de {horaCurta(offline)}.</Text>
          </View>
        ) : null}

        <View style={styles.card}>
          <View style={styles.entre}>
            <Text style={styles.caption}>PEDIDO #{encontro.orderCode}</Text>
            <View style={[styles.tag, {borderColor:corTag}]}>
              <Text style={[styles.textotag, {color:corTag}]}>{situacao.texto}</Text>
            </View>
          </View>
          <Text style={styles.h3}>{situacao.chave == 'CANCELADO' ? 'Encontro cancelado' : 'Encontro no ' + ponto.shortName}</Text>
          <Text style={styles.caption}>{quando} · com {encontro.counterpart.displayName}</Text>
          {ponto.address ? (
            <View style={styles.entre}>
              <Text style={[styles.small, {flex:1}]} numberOfLines={2}>Endereço: <Text style={{color:cores.branco}}>{ponto.address}</Text></Text>
              <TouchableOpacity onPress={copiar} accessibilityRole="button" accessibilityLabel="Copiar endereço" hitSlop={8}>
                <Text style={styles.link}>Copiar</Text>
              </TouchableOpacity>
            </View>
          ) : null}
        </View>

        {situacao.ativo ? (
          <>
            <View style={[styles.card, styles.trajeto]}>
              <View style={{gap:2}}>
                <Text style={styles.caption}>ORIGEM</Text>
                <Text style={styles.labels}>{origem ? origem.nome : encontro.originNeighborhood}</Text>
              </View>
              <View style={styles.trilho}>
                <View style={styles.barra}/>
                <View style={styles.bolinha}>
                  <Ionicons name="location-outline" size={14} color={cores.verde}/>
                </View>
                <View style={styles.barra}/>
              </View>
              <View style={{gap:2, alignItems:'flex-end'}}>
                <Text style={styles.caption}>DESTINO</Text>
                <Text style={[styles.labels, {color:cores.verde}]}>{ponto.shortName}</Text>
              </View>
            </View>

            <View style={styles.mapa}>
              <MapView ref={mapa} style={{flex:1}} initialRegion={{latitude: ponto.latitude, longitude: ponto.longitude, latitudeDelta: 0.05, longitudeDelta: 0.05}} accessibilityLabel={'Mapa até ' + ponto.name}>
                <Marker coordinate={{latitude: ponto.latitude, longitude: ponto.longitude}} title={ponto.name} pinColor={cores.verde}/>
                {origem ? <Marker coordinate={{latitude: origem.latitude, longitude: origem.longitude}} title={origem.nome}/> : null}
                {linhaRota.length > 1 ? <Polyline testID="rota" coordinates={linhaRota} strokeColor={cores.verde} strokeWidth={4}/> : null}
              </MapView>
            </View>

            <View style={styles.linha}>
              {MODOS.map(m =>{
                const sel = modo == m.chave
                return (
                  <TouchableOpacity key={m.chave} style={[styles.chip, sel && styles.chipativo]} onPress={()=> trocarModo(m.chave)} disabled={calculando || !!offline} accessibilityRole="radio" accessibilityLabel={m.texto} accessibilityState={{checked: sel, disabled: calculando || !!offline}}>
                    <Ionicons name={m.icone as any} size={16} color={sel ? cores.verde : cores.branco}/>
                    <Text style={[styles.textochip, sel && {color:cores.verde}]}>{m.texto}</Text>
                  </TouchableOpacity>
                )
              })}
            </View>

            <View style={styles.entre}>
              {calculando ? <ActivityIndicator color={cores.verde} accessibilityLabel="Calculando rota"/> : (
                <Text style={styles.labels}>{rota ? tempoTexto(rota.durationSeconds) + ' · ' + distanciaTexto(rota.distanceMeters) : 'Rota indisponível'}</Text>
              )}
              <TouchableOpacity style={styles.botaopequeno} onPress={abrirMaps} accessibilityRole="button" accessibilityLabel="Abrir no Maps">
                <Ionicons name="navigate-outline" size={16} color={cores.verde}/>
                <Text style={styles.textopequeno}>Abrir no Maps</Text>
              </TouchableOpacity>
            </View>
            {!calculando && !rota && !offline ? (
              <TouchableOpacity style={styles.botaopequeno} onPress={recalcular} accessibilityRole="button" accessibilityLabel="Calcular a rota de novo">
                <Ionicons name="refresh-outline" size={16} color={cores.verde}/>
                <Text style={styles.textopequeno}>Calcular de novo</Text>
              </TouchableOpacity>
            ) : null}
            {avisoCentro ? <Text style={styles.small} accessibilityLiveRegion="polite">{avisoCentro}</Text> : null}
            {avisoRota ? <Text style={styles.small} accessibilityLiveRegion="polite">{avisoRota}</Text> : null}
          </>
        ) : null}

        <View style={[styles.card, {gap:12}]}>
          {passos.map((p, i)=> (
            <View key={i} style={styles.passo}>
              <View style={[styles.icone, {backgroundColor: p.feito ? cores.verdeForte : cores.cinzaFraco}]}>
                <Ionicons name={(p.feito ? 'checkmark' : p.icone) as any} size={16} color={p.feito ? cores.verde : cores.cinza}/>
              </View>
              <View style={{flex:1, gap:2}}>
                <View style={styles.entre}>
                  <Text style={[styles.labels, !p.feito && {color:cores.cinza}]}>{p.titulo}</Text>
                  {p.hora ? <Text style={styles.caption}>{p.hora}</Text> : null}
                </View>
                <Text style={styles.caption}>{p.texto}</Text>
              </View>
            </View>
          ))}
        </View>

        {situacao.chave == 'CANCELADO' ? (
          <View style={{gap:10}}>
            {encontro.cancellation && encontro.cancellation.late ? <Text style={styles.small}>Cancelado com menos de 24 h: ficou registrado como cancelamento tardio.</Text> : null}
            <TouchableOpacity style={styles.botaoprincipal} onPress={()=> router.push('/encontro/agendar/' + encontro.orderId)} accessibilityRole="button" accessibilityLabel="Reagendar">
              <Text style={styles.textoprincipal}>Reagendar</Text>
            </TouchableOpacity>
          </View>
        ) : null}

        {situacao.ativo && !offline && !cancelando ? (
          <TouchableOpacity style={styles.cancelar} onPress={()=>{ setCancelando(true); setMotivo('') }} accessibilityRole="button" accessibilityLabel="Cancelar encontro">
            <Text style={styles.textocancelar}>Cancelar encontro</Text>
          </TouchableOpacity>
        ) : null}

        {cancelando ? (
          <View style={[styles.card, {borderColor:cores.vermelho}]}>
            <Text style={styles.labels}>Por que você vai cancelar?</Text>
            <Text style={styles.small}>Cancelar com menos de 24 h do horário conta como cancelamento tardio e pesa na sua reputação.</Text>
            {MOTIVOS.map(m =>(
              <TouchableOpacity key={m} style={[styles.opcao, motivo == m && styles.opcaosel]} onPress={()=> setMotivo(m)} accessibilityRole="radio" accessibilityLabel={m} accessibilityState={{checked: motivo == m}}>
                <Text style={styles.labels}>{m}</Text>
              </TouchableOpacity>
            ))}
            <View style={styles.linha}>
              <TouchableOpacity style={[styles.botaosecundario, {flex:1}]} onPress={()=> setCancelando(false)} accessibilityRole="button" accessibilityLabel="Manter encontro">
                <Text style={styles.textosecundario}>Manter</Text>
              </TouchableOpacity>
              <TouchableOpacity style={[styles.botaoperigo, {flex:1}, (!motivo || enviando) && {opacity:0.4}]} onPress={cancelar} disabled={!motivo || enviando} accessibilityRole="button" accessibilityLabel="Confirmar cancelamento" accessibilityState={{disabled: !motivo || enviando}}>
                <Text style={styles.textoprincipal}>Cancelar</Text>
              </TouchableOpacity>
            </View>
          </View>
        ) : null}

        {ok ? <Text style={styles.ok} accessibilityLiveRegion="polite">{ok}</Text> : null}
        {aviso ? <Text style={styles.aviso} accessibilityLiveRegion="polite">{aviso}</Text> : null}
      </ScrollView>

      {situacao.ativo && !situacao.podeChegar && !jaCheguei ? <Text style={styles.dica}>O check-in libera {encontro.toleranceMinutes} min antes do horário.</Text> : null}
      <View style={styles.rodape}>
        <TouchableOpacity style={styles.botaosecundario} onPress={()=> router.push('/conversa/' + encontro.chatId)} accessibilityRole="button" accessibilityLabel="Abrir chat">
          <Ionicons name="chatbubble-outline" size={18} color={cores.branco}/>
          <Text style={styles.textosecundario}>Chat</Text>
        </TouchableOpacity>
        {situacao.ativo ? (
          <TouchableOpacity style={[styles.botaoprincipal, {flex:1}, (!situacao.podeChegar || jaCheguei || enviando) && {opacity:0.4}]} onPress={chegar} disabled={!situacao.podeChegar || !!jaCheguei || enviando} accessibilityRole="button" accessibilityLabel="Cheguei" accessibilityState={{disabled: !situacao.podeChegar || !!jaCheguei || enviando, busy: enviando}}>
            <Ionicons name="location" size={18} color={cores.fundo}/>
            <Text style={styles.textoprincipal}>Cheguei</Text>
          </TouchableOpacity>
        ) : null}
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  container:      {flex:1, backgroundColor:cores.fundo, paddingTop:42},
  topo:           {flexDirection:'row', alignItems:'center', justifyContent:'space-between', paddingHorizontal:24, paddingBottom:12},
  botaoicone:     {width:40, height:40, borderRadius:12, borderWidth:1, borderColor:cores.borda, alignItems:'center', justifyContent:'center'},
  titulotopo:     {fontFamily:fontes.titulo, fontSize:20, color:cores.branco},
  conteudo:       {paddingHorizontal:24, paddingBottom:24, gap:12},
  card:           {padding:14, gap:8, borderRadius:14, borderWidth:1, borderColor:cores.borda, backgroundColor:cores.card},
  entre:          {flexDirection:'row', alignItems:'center', justifyContent:'space-between', gap:8},
  tag:            {paddingHorizontal:10, paddingVertical:4, borderRadius:999, borderWidth:1, backgroundColor:cores.verdeFraco},
  textotag:       {fontFamily:fontes.textoForte, fontSize:13},
  h3:             {fontFamily:fontes.titulo, fontSize:18, color:cores.branco},
  caption:        {fontFamily:fontes.texto, fontSize:13, color:cores.cinza},
  small:          {fontFamily:fontes.texto, fontSize:13, lineHeight:19, color:cores.cinza},
  labels:         {fontFamily:fontes.textoForte, fontSize:14, color:cores.branco},
  link:           {fontFamily:fontes.textoForte, fontSize:14, color:cores.verde},
  trajeto:        {flexDirection:'row', alignItems:'center', justifyContent:'space-between', backgroundColor:cores.fundo},
  trilho:         {flex:1, flexDirection:'row', alignItems:'center', gap:4, paddingHorizontal:12},
  barra:          {flex:1, height:3, borderRadius:999, backgroundColor:cores.verde},
  bolinha:        {width:26, height:26, borderRadius:999, backgroundColor:cores.verdeForte, alignItems:'center', justifyContent:'center'},
  mapa:           {height:220, borderRadius:14, overflow:'hidden', borderWidth:1, borderColor:cores.borda},
  linha:          {flexDirection:'row', gap:8},
  chip:           {flex:1, minHeight:44, flexDirection:'row', gap:6, borderRadius:999, borderWidth:1, borderColor:cores.borda, backgroundColor:cores.campo, alignItems:'center', justifyContent:'center'},
  chipativo:      {borderColor:cores.verde, backgroundColor:cores.verdeFraco},
  textochip:      {fontFamily:fontes.textoMedio, fontSize:13, color:cores.branco},
  passo:          {flexDirection:'row', alignItems:'flex-start', gap:12},
  icone:          {width:32, height:32, borderRadius:999, alignItems:'center', justifyContent:'center'},
  opcao:          {minHeight:48, padding:12, borderRadius:12, borderWidth:1, borderColor:cores.borda, backgroundColor:cores.campo, justifyContent:'center'},
  opcaosel:       {borderColor:cores.verde, backgroundColor:cores.verdeFraco},
  alerta:         {flexDirection:'row', alignItems:'center', gap:10, padding:12, borderRadius:12, borderWidth:1, borderColor:cores.vermelho, backgroundColor:cores.vermelhoFraco},
  cancelar:       {minHeight:44, alignItems:'center', justifyContent:'center'},
  textocancelar:  {fontFamily:fontes.textoForte, fontSize:14, color:cores.vermelho},
  ok:             {fontFamily:fontes.textoMedio, fontSize:13, color:cores.verde},
  aviso:          {fontFamily:fontes.textoMedio, fontSize:13, color:cores.vermelho},
  dica:           {fontFamily:fontes.texto, fontSize:13, color:cores.cinza, textAlign:'center', paddingVertical:8, borderTopWidth:1, borderTopColor:cores.borda},
  botaopequeno:   {height:44, flexDirection:'row', gap:6, paddingHorizontal:14, borderRadius:10, borderWidth:1, borderColor:cores.verde, alignItems:'center', justifyContent:'center'},
  textopequeno:   {fontFamily:fontes.textoForte, fontSize:13, color:cores.verde},
  rodape:         {flexDirection:'row', gap:12, paddingHorizontal:24, paddingTop:12, paddingBottom:34, borderTopWidth:1, borderTopColor:cores.borda},
  botaosecundario:{height:52, flexDirection:'row', gap:8, paddingHorizontal:20, borderRadius:12, borderWidth:1, borderColor:cores.borda, backgroundColor:cores.card, alignItems:'center', justifyContent:'center'},
  textosecundario:{fontFamily:fontes.textoForte, fontSize:15, color:cores.branco},
  botaoprincipal: {height:52, flexDirection:'row', gap:8, paddingHorizontal:18, borderRadius:12, backgroundColor:cores.verde, alignItems:'center', justifyContent:'center'},
  botaoperigo:    {height:52, paddingHorizontal:18, borderRadius:12, backgroundColor:cores.vermelho, alignItems:'center', justifyContent:'center'},
  textoprincipal: {fontFamily:fontes.textoForte, fontSize:15, color:cores.fundo},
  vazio:          {alignItems:'center', gap:12, marginTop:60, paddingHorizontal:24},
  textovazio:     {fontFamily:fontes.texto, fontSize:14, color:cores.cinza, textAlign:'center'},
})

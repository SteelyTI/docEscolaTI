import { StyleSheet, Text, View, ScrollView, TouchableOpacity, ActivityIndicator, Linking, Switch } from 'react-native'
import { useState, useEffect, useRef } from 'react'
import { useRouter, useLocalSearchParams } from 'expo-router'
import Ionicons from '@expo/vector-icons/Ionicons'
import MapView, { Marker, Polyline } from 'react-native-maps'
import * as Clipboard from 'expo-clipboard'
import { chamar, lerResposta } from '../../src/api'
import { pegarLocalizacao, posicaoDoLugar } from '../../src/mapa'
import { enviarFila } from '../../src/sincronizar'
import { useSessao } from '../../src/SessaoContext'
import CampoLugar from '../../src/CampoLugar'
import { cores, fontes } from '../../src/cores'
import { statusEncontro, arredondar, horaCurta, diaCurto, linkMaps, tempoTexto, distanciaTexto, salvarEncontro, lerEncontro, salvarRota, lerRota, esquecerEncontro, enfileirarCheckIn, checkInPendente, novaChave, montarEncontro, acharConversa, juntarConversa, MODOS, CENTRO_MARINGA, TOLERANCIA_MINUTOS, AVISOS_ENCONTRO } from '../../src/encontro'

const AVISOS_GPS: any = {
  negado: 'Sem permissão de localização. Digite seu CEP, cidade ou endereço; até lá a rota sai do centro de Maringá.',
  tempo: 'O GPS demorou para responder. Digite seu CEP, cidade ou endereço; até lá a rota sai do centro de Maringá.',
  erro: 'Não deu para pegar sua localização. Digite seu CEP, cidade ou endereço; até lá a rota sai do centro de Maringá.',
}

function nomeCurto(nome: string){
  const partes = String(nome || '').split('·')
  return partes[partes.length - 1].trim()
}

function avisoOrigem(o: any){
  if(!o || o.gps) return ''
  if(o.manual) return 'Sem GPS. A rota sai de ' + o.nome + ', o lugar que você digitou.'
  return AVISOS_GPS[o.motivo] || AVISOS_GPS.erro
}

export default function Encontro(){
  const router = useRouter()
  const params = useLocalSearchParams()
  const id = Array.isArray(params.id) ? params.id[0] : params.id
  const pedidoId = Array.isArray(params.pedido) ? params.pedido[0] : params.pedido
  const sessao: any = useSessao()
  const usuario = sessao ? sessao.usuario : null
  const eu = usuario ? usuario.id : ''

  const [encontro, setEncontro] = useState<any>(null)
  const [destino, setDestino] = useState<any>(null)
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
  const [aceitaRisco, setAceitaRisco] = useState(false)
  const [enviando, setEnviando] = useState(false)
  const mapa = useRef<any>(null)
  const montado = useRef(true)
  const chaveCheckIn = useRef('')
  const chaveCancelar = useRef('')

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
    if(l.manual) return {latitude: l.lat, longitude: l.lng, nome: l.nome, gps: false, manual: true, motivo: l.motivo}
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

  async function lerPedido(pid: string){
    const res = await chamar('/orders/' + pid)
    const dados = await lerResposta(res)
    return {res: res, dados: dados}
  }

  async function procurarNosPedidos(){
    for(const papel of ['VENDEDOR', 'COMPRADOR']){
      const res = await chamar('/orders?role=' + papel + '&status=AWAITING_MEETUP&limit=100')
      const dados = await lerResposta(res)
      if(!res.ok) continue
      const achado = (dados.data || []).find((p: any)=> p.meetup && p.meetup.id == id)
      if(achado) return achado
    }
    return null
  }

  async function buscarEncontro(){
    if(pedidoId){
      const r = await lerPedido(pedidoId)
      if(!r.res.ok) return {erro: r.dados.detail || 'Não deu para abrir o encontro.'}
      const m = r.dados.meetup
      if(!m || m.id != id) return {erro: 'Encontro não encontrado.'}
      return {encontro: montarEncontro(m, r.dados, usuario)}
    }
    const res = await chamar('/meetups/' + id)
    const dados = await lerResposta(res)
    if(res.status == 404){
      const achado = await procurarNosPedidos()
      if(!achado) return {erro: 'Encontro não encontrado.'}
      return {encontro: montarEncontro(achado.meetup, achado, usuario)}
    }
    if(!res.ok) return {erro: dados.detail || 'Não deu para abrir o encontro.'}
    let pedido: any = null
    try{
      const r = await lerPedido(dados.orderId)
      if(r.res.ok) pedido = r.dados
    }catch(e){
    }
    return {encontro: montarEncontro(dados, pedido, usuario)}
  }

  async function comConversa(m: any){
    if(!m.offerId || (m.counterpartName && m.chatId)) return m
    try{
      const res = await chamar('/chats?limit=100')
      const dados = await lerResposta(res)
      if(!res.ok) return m
      return juntarConversa(m, acharConversa(dados.data, m))
    }catch(e){
      return m
    }
  }

  async function guardar(m: any){
    if(statusEncontro(m).ativo){
      if(m.role) await salvarEncontro(m).catch(()=>{})
    }
    else await esquecerEncontro(m.id).catch(()=>{})
  }

  async function abrir(){
    setErro('')
    setOffline(null)
    if(!id || !/^[A-Za-z0-9-]+$/.test(id) || (pedidoId && !/^[A-Za-z0-9-]+$/.test(pedidoId))){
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
      const r: any = await buscarEncontro()
      if(!montado.current) return
      if(r.erro){
        setErro(r.erro)
        setCarregando(false)
        return
      }
      m = await comConversa(r.encontro)
      if(!montado.current) return
      await guardar(m)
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
      const pos = await posicaoDoLugar(m.safePointId, m.placeAddress)
      if(!montado.current) return
      setEncontro(m)
      setDestino(pos)
      if(salva){
        setRota(salva)
        setModo(salva.modo || 'DRIVE')
        setOrigem(salva.origem)
        if(salva.origem && !salva.origem.gps) setAvisoCentro(salva.origem.manual ? 'A rota salva sai de ' + salva.origem.nome + ', não da sua localização.' : 'A rota salva sai do centro de Maringá, não da sua localização.')
      }
      setCarregando(false)
      return
    }
    const pos = await posicaoDoLugar(m.safePointId, m.placeAddress)
    if(!montado.current) return
    setEncontro(m)
    setDestino(pos)
    setCarregando(false)
    if(statusEncontro(m).ativo){
      const deOnde = await pegarOrigem()
      if(!montado.current) return
      setOrigem(deOnde)
      setAvisoCentro(avisoOrigem(deOnde))
      await calcular(m, modo, deOnde)
    }
  }

  useEffect(()=>{
    abrir()
  },[id, pedidoId, eu])

  function trocarModo(novo: string){
    if(novo == modo || calculando || !encontro || !origem || offline) return
    calcular(encontro, novo, origem)
  }

  function recalcular(){
    if(calculando || !encontro || !origem || offline) return
    calcular(encontro, modo, origem)
  }

  function usarLugar(l: any){
    const deOnde = {latitude: l.lat, longitude: l.lng, nome: l.nome, gps: false, manual: true, motivo: origem ? origem.motivo : 'negado'}
    setOrigem(deOnde)
    setAvisoCentro(avisoOrigem(deOnde))
    if(encontro && !offline) calcular(encontro, modo, deOnde)
  }

  async function abrirMaps(){
    const url = destino ? linkMaps(destino.lat, destino.lng) : null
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
      await Clipboard.setStringAsync(encontro.placeAddress)
      setOk('Endereço copiado')
    }catch(e){
      setAviso('Não deu para copiar o endereço.')
    }
  }

  function atualizar(dados: any){
    const novo = {...encontro, ...dados}
    setEncontro(novo)
    return novo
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
        const novo = atualizar(dados)
        if(novo.role) await salvarEncontro(novo).catch(()=>{})
        setOk('Check-in feito. Avisamos ' + (encontro.role == 'SELLER' ? 'o comprador.' : encontro.role == 'BUYER' ? 'o vendedor.' : 'a outra parte.'))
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

  async function confirmarEncontro(){
    if(enviando) return
    setEnviando(true)
    setAviso('')
    setOk('')
    try{
      const corpo = encontro.safePointId ? {} : {acceptUnsafePlace: aceitaRisco}
      const res = await chamar('/meetups/' + encontro.id + '/confirm', {method: 'POST', body: JSON.stringify(corpo)})
      const dados = await lerResposta(res)
      if(!montado.current) return
      if(res.ok){
        const novo = atualizar(dados)
        if(novo.role) await salvarEncontro(novo).catch(()=>{})
        setOk('Encontro confirmado. Avisamos o comprador.')
      }else{
        setAviso(AVISOS_ENCONTRO[dados.code] || dados.detail || 'Não deu para confirmar.')
      }
    }catch(e){
      if(montado.current) setAviso('Sem conexão. A confirmação precisa de internet.')
    }
    if(montado.current) setEnviando(false)
  }

  async function jaCancelado(){
    try{
      const r = await lerPedido(encontro.orderId)
      const m = r.res.ok ? r.dados.meetup : null
      if(!montado.current || !m || m.id != encontro.id || m.status != 'CANCELADO') return false
      atualizar(m)
      return true
    }catch(e){
      return false
    }
  }

  async function cancelar(){
    if(enviando) return
    setEnviando(true)
    setAviso('')
    if(!chaveCancelar.current) chaveCancelar.current = novaChave()
    try{
      const res = await chamar('/meetups/' + encontro.id + '/cancel', {method: 'POST', headers: {'Idempotency-Key': chaveCancelar.current}})
      const dados = await lerResposta(res)
      if(!montado.current) return
      if(res.ok){
        await esquecerEncontro(encontro.id).catch(()=>{})
        atualizar(dados)
        setRota(null)
        setCancelando(false)
        chaveCancelar.current = ''
      }else if(res.status == 409 && await jaCancelado()){
        await esquecerEncontro(encontro.id).catch(()=>{})
        setRota(null)
        setCancelando(false)
        chaveCancelar.current = ''
      }else{
        if(res.status < 500) chaveCancelar.current = ''
        if(montado.current) setAviso(AVISOS_ENCONTRO[dados.code] || dados.detail || 'Não deu para cancelar.')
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
  const tolerancia = encontro.toleranceMinutes || TOLERANCIA_MINUTOS
  const souVendedor = encontro.role == 'SELLER'
  const souComprador = encontro.role == 'BUYER'
  const outro = encontro.counterpartName || (souVendedor ? 'o comprador' : souComprador ? 'o vendedor' : 'a outra parte')
  const pendente = situacao.chave == 'PENDENTE'
  const checkIns = encontro.checkIns || {}
  const jaCheguei = souVendedor ? checkIns.seller : souComprador ? checkIns.buyer : null
  const outroChegou = souVendedor ? checkIns.buyer : souComprador ? checkIns.seller : null
  const linhaRota = rota && rota.polyline ? rota.polyline.map((p: any)=> ({latitude: p.lat, longitude: p.lng})) : []
  const corTag = situacao.ativo || situacao.chave == 'CONCLUIDO' ? cores.verde : cores.vermelho
  const quando = diaCurto(encontro.scheduledAt) + ', ' + horaCurta(encontro.scheduledAt)
  const curto = nomeCurto(encontro.placeName)
  const centro = destino || (origem ? {lat: origem.latitude, lng: origem.longitude} : {lat: CENTRO_MARINGA.latitude, lng: CENTRO_MARINGA.longitude})
  const prazo = encontro.confirmBy ? diaCurto(encontro.confirmBy) + ', ' + horaCurta(encontro.confirmBy) : ''
  const podeConfirmar = !!encontro.safePointId || aceitaRisco

  const passos = [
    {feito: true, titulo: 'Encontro solicitado', texto: encontro.placeName, icone: 'calendar-outline'},
    {feito: situacao.confirmado || situacao.chave == 'CONCLUIDO', titulo: situacao.confirmado ? 'Vendedor confirmou' : 'Confirmação do vendedor', texto: pendente ? 'Prazo para responder: ' + prazo : situacao.chave == 'EXPIRADO' ? 'O vendedor não respondeu no prazo' : 'Encontro confirmado', icone: 'checkmark-done-outline'},
    {feito: situacao.chave == 'EM_ANDAMENTO', titulo: 'Janela do encontro', texto: quando + ' · tolerância de ' + tolerancia + ' min', icone: 'time-outline'},
    {feito: !!jaCheguei, titulo: jaCheguei ? 'Você chegou ao ponto' : 'Check-in no ponto', texto: jaCheguei ? 'Check-in às ' + horaCurta(jaCheguei) : outroChegou ? outro + ' já chegou' : 'Toque em Cheguei quando estiver no local', icone: 'location-outline'},
    {feito: situacao.chave == 'CONCLUIDO', titulo: 'Conferência e liberação do valor', texto: 'Aguardando validação de QR Code na retirada', icone: 'lock-closed-outline'},
  ]

  return (
    <View style={styles.container}>
      {topo}
      <ScrollView contentContainerStyle={styles.conteudo} keyboardShouldPersistTaps="handled">
        {offline ? (
          <View style={styles.alerta}>
            <Ionicons name="cloud-offline-outline" size={16} color={cores.vermelho}/>
            <Text style={[styles.caption, {flex:1, color:cores.branco}]} accessibilityLiveRegion="polite">Sem conexão. Dados salvos de {horaCurta(offline)}.</Text>
          </View>
        ) : null}

        <View style={styles.card}>
          <View style={styles.entre}>
            <Text style={styles.caption}>{encontro.orderCode ? 'PEDIDO #' + encontro.orderCode : 'ENCONTRO'}</Text>
            <View style={[styles.tag, {borderColor:corTag}]}>
              <Text style={[styles.textotag, {color:corTag}]}>{situacao.texto}</Text>
            </View>
          </View>
          <Text style={styles.h3}>{situacao.chave == 'CANCELADO' ? 'Encontro cancelado' : 'Encontro no ' + curto}</Text>
          <Text style={styles.caption}>{quando}{encontro.counterpartName ? ' · com ' + encontro.counterpartName : ''}</Text>
          {encontro.placeAddress ? (
            <View style={styles.entre}>
              <Text style={[styles.small, {flex:1}]} numberOfLines={2}>Endereço: <Text style={{color:cores.branco}}>{encontro.placeAddress}</Text></Text>
              <TouchableOpacity onPress={copiar} accessibilityRole="button" accessibilityLabel="Copiar endereço" hitSlop={8}>
                <Text style={styles.link}>Copiar</Text>
              </TouchableOpacity>
            </View>
          ) : null}
          {!encontro.safePointId ? <Text style={[styles.small, {color:cores.vermelho}]}>Local fora dos pontos seguros do Steely.</Text> : null}
          {encontro.notes ? <Text style={styles.small}>Observação: <Text style={{color:cores.branco}}>{encontro.notes}</Text></Text> : null}
        </View>

        {pendente && souComprador ? (
          <View style={styles.info}>
            <Ionicons name="hourglass-outline" size={16} color={cores.verde}/>
            <Text style={[styles.small, {flex:1}]} accessibilityLiveRegion="polite">Aguardando {outro} confirmar até {prazo}. O QR Code da entrega só sai depois da confirmação.</Text>
          </View>
        ) : null}

        {pendente && souVendedor && !offline ? (
          <View style={[styles.card, {borderColor:cores.verde}]}>
            <Text style={styles.labels}>{encontro.counterpartName || 'O comprador'} pediu este encontro</Text>
            <Text style={styles.small}>Confirme até {prazo}. Sem resposta, o pedido de encontro expira.</Text>
            {!encontro.safePointId ? (
              <View style={styles.entre}>
                <Text style={[styles.small, {flex:1}]}>Entendo que esse local não é um ponto seguro e aceito o risco.</Text>
                <Switch value={aceitaRisco} onValueChange={setAceitaRisco} trackColor={{false: cores.borda, true: cores.vermelho}} thumbColor={cores.branco} accessibilityLabel="Aceito o risco do local fora dos pontos seguros"/>
              </View>
            ) : null}
            <TouchableOpacity style={[styles.botaoprincipal, (!podeConfirmar || enviando) && {opacity:0.4}]} onPress={confirmarEncontro} disabled={!podeConfirmar || enviando} accessibilityRole="button" accessibilityLabel="Confirmar encontro" accessibilityState={{disabled: !podeConfirmar || enviando, busy: enviando}}>
              <Ionicons name="checkmark-outline" size={18} color={cores.fundo}/>
              <Text style={styles.textoprincipal}>Confirmar encontro</Text>
            </TouchableOpacity>
          </View>
        ) : null}

        {situacao.ativo ? (
          <>
            <View style={[styles.card, styles.trajeto]}>
              <View style={{gap:2, flexShrink:1}}>
                <Text style={styles.caption}>ORIGEM</Text>
                <Text style={styles.labels} numberOfLines={1}>{origem ? origem.nome : 'Sua localização'}</Text>
              </View>
              <View style={styles.trilho}>
                <View style={styles.barra}/>
                <View style={styles.bolinha}>
                  <Ionicons name="location-outline" size={14} color={cores.verde}/>
                </View>
                <View style={styles.barra}/>
              </View>
              <View style={{gap:2, alignItems:'flex-end', flexShrink:1}}>
                <Text style={styles.caption}>DESTINO</Text>
                <Text style={[styles.labels, {color:cores.verde}]} numberOfLines={1}>{curto}</Text>
              </View>
            </View>

            <View style={styles.mapa}>
              <MapView ref={mapa} style={{flex:1}} initialRegion={{latitude: centro.lat, longitude: centro.lng, latitudeDelta: 0.05, longitudeDelta: 0.05}} accessibilityLabel={'Mapa até ' + encontro.placeName}>
                {destino ? <Marker coordinate={{latitude: destino.lat, longitude: destino.lng}} title={encontro.placeName} pinColor={cores.verde}/> : null}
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
              {calculando || (!origem && !offline) ? <ActivityIndicator color={cores.verde} accessibilityLabel="Calculando rota"/> : (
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
            {origem && !origem.gps && !offline ? <CampoLugar aoAchar={usarLugar} titulo="De onde você sai? Digite seu CEP, cidade ou endereço"/> : null}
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
                <Text style={[styles.labels, !p.feito && {color:cores.cinza}]}>{p.titulo}</Text>
                <Text style={styles.caption}>{p.texto}</Text>
              </View>
            </View>
          ))}
        </View>

        {(situacao.chave == 'CANCELADO' || situacao.chave == 'EXPIRADO') && souComprador ? (
          <TouchableOpacity style={styles.botaoprincipal} onPress={()=> router.push('/encontro/agendar/' + encontro.orderId)} accessibilityRole="button" accessibilityLabel="Reagendar">
            <Text style={styles.textoprincipal}>Reagendar</Text>
          </TouchableOpacity>
        ) : null}

        {situacao.ativo && !offline && !cancelando ? (
          <TouchableOpacity style={styles.cancelar} onPress={()=> setCancelando(true)} accessibilityRole="button" accessibilityLabel={pendente && souVendedor ? 'Recusar encontro' : 'Cancelar encontro'}>
            <Text style={styles.textocancelar}>{pendente && souVendedor ? 'Recusar encontro' : 'Cancelar encontro'}</Text>
          </TouchableOpacity>
        ) : null}

        {cancelando ? (
          <View style={[styles.card, {borderColor:cores.vermelho}]}>
            <Text style={styles.labels}>{pendente && souVendedor ? 'Recusar este encontro?' : 'Cancelar este encontro?'}</Text>
            <Text style={styles.small}>Avisamos {outro}. Cancelar com menos de 24 h do horário conta como cancelamento tardio e pesa na sua reputação.</Text>
            <View style={styles.linha}>
              <TouchableOpacity style={[styles.botaosecundario, {flex:1}]} onPress={()=> setCancelando(false)} accessibilityRole="button" accessibilityLabel="Manter encontro">
                <Text style={styles.textosecundario}>Manter</Text>
              </TouchableOpacity>
              <TouchableOpacity style={[styles.botaoperigo, {flex:1}, enviando && {opacity:0.4}]} onPress={cancelar} disabled={enviando} accessibilityRole="button" accessibilityLabel="Confirmar cancelamento" accessibilityState={{disabled: enviando, busy: enviando}}>
                <Text style={styles.textoprincipal}>{pendente && souVendedor ? 'Recusar' : 'Cancelar'}</Text>
              </TouchableOpacity>
            </View>
          </View>
        ) : null}

        {ok ? <Text style={styles.ok} accessibilityLiveRegion="polite">{ok}</Text> : null}
        {aviso ? <Text style={styles.aviso} accessibilityLiveRegion="polite">{aviso}</Text> : null}
      </ScrollView>

      {situacao.confirmado && !situacao.podeChegar && !jaCheguei ? <Text style={styles.dica}>O check-in libera {tolerancia} min antes do horário.</Text> : null}
      <View style={styles.rodape}>
        {encontro.chatId || (souComprador && encontro.offerId) ? (
          <TouchableOpacity style={styles.botaosecundario} onPress={()=> router.push(encontro.chatId ? '/conversa/' + encontro.chatId : '/conversa/nova?anuncio=' + encontro.offerId)} accessibilityRole="button" accessibilityLabel="Abrir chat">
            <Ionicons name="chatbubble-outline" size={18} color={cores.branco}/>
            <Text style={styles.textosecundario}>Chat</Text>
          </TouchableOpacity>
        ) : null}
        {situacao.confirmado ? (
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
  info:           {flexDirection:'row', alignItems:'center', gap:10, padding:12, borderRadius:12, borderWidth:1, borderColor:cores.verdeForte, backgroundColor:cores.verdeFraco},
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

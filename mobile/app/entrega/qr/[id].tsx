import { StyleSheet, Text, View, ScrollView, TouchableOpacity, ActivityIndicator } from 'react-native'
import { useState, useEffect, useRef } from 'react'
import { useRouter, useLocalSearchParams } from 'expo-router'
import Ionicons from '@expo/vector-icons/Ionicons'
import QRCode from 'react-native-qrcode-svg'
import { usePreventScreenCapture } from 'expo-screen-capture'
import { useKeepAwake } from 'expo-keep-awake'
import { buscarMeuQr } from '../../../src/entrega'
import { cores, fontes } from '../../../src/cores'

function relogio(ms: number){
  if(ms < 0) ms = 0
  const s = Math.floor(ms / 1000)
  if(s >= 3600) return Math.floor(s / 3600) + ' h ' + String(Math.floor(s % 3600 / 60)).padStart(2, '0') + ' min'
  return String(Math.floor(s / 60)).padStart(2, '0') + ':' + String(s % 60).padStart(2, '0')
}

function pinBonito(pin: string){
  if(!pin) return ''
  return pin.slice(0, 3) + ' · ' + pin.slice(3)
}

function hora(iso: string){
  const d = new Date(iso)
  return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0')
}

function Contagem({expiraEm, valeDe, aoExpirar}: any){
  const [agora, setAgora] = useState(Date.now())
  const restante = new Date(expiraEm).getTime() - agora
  const antes = valeDe && new Date(valeDe).getTime() > agora

  useEffect(()=>{
    const t = setInterval(()=> setAgora(Date.now()), 1000)
    return ()=> clearInterval(t)
  },[expiraEm])

  useEffect(()=>{
    if(restante <= 0) aoExpirar()
  },[restante <= 0])

  if(restante <= 0) return null
  return (
    <View style={styles.linha}>
      <Ionicons name="time-outline" size={16} color={cores.verde}/>
      <Text style={styles.contagem}>{antes ? 'Vale das ' + hora(valeDe) + ' às ' + hora(expiraEm) : 'Vale por ' + relogio(restante)}</Text>
    </View>
  )
}

export default function MeuQr(){
  usePreventScreenCapture()
  useKeepAwake()
  const router = useRouter()
  const params = useLocalSearchParams()
  const id = (Array.isArray(params.id) ? params.id[0] : params.id) || ''

  const [qr, setQr] = useState<any>(null)
  const [carregando, setCarregando] = useState(true)
  const [gerando, setGerando] = useState(false)
  const [erro, setErro] = useState('')
  const [expirou, setExpirou] = useState(false)
  const renovou = useRef('')
  const montado = useRef(true)

  async function carregar(){
    setErro('')
    if(!id || !/^[A-Za-z0-9-]+$/.test(id)){
      setErro('Pedido não encontrado.')
      setCarregando(false)
      return
    }
    setGerando(true)
    try{
      const dados = await buscarMeuQr(id)
      if(montado.current){
        setQr(dados)
        setExpirou(new Date(dados.expiresAt).getTime() <= Date.now())
      }
    }catch(e: any){
      if(montado.current) setErro(e.message || 'Não deu para gerar o QR de entrega.')
    }
    if(montado.current){
      setGerando(false)
      setCarregando(false)
    }
  }

  useEffect(()=>{
    montado.current = true
    carregar()
    return ()=>{ montado.current = false }
  },[id])

  useEffect(()=>{
    if(!qr || !expirou || qr.offline || gerando) return
    if(renovou.current == qr.jti) return
    renovou.current = qr.jti
    carregar()
  },[expirou, qr && qr.jti])

  const topo = (
    <View style={styles.topo}>
      <TouchableOpacity style={styles.botaoicone} onPress={()=> router.back()} accessibilityRole="button" accessibilityLabel="Voltar" hitSlop={8}>
        <Ionicons name="chevron-back" size={18} color={cores.branco}/>
      </TouchableOpacity>
      <Text style={styles.titulotopo}>Meu QR de entrega</Text>
      <View style={{width:40}}/>
    </View>
  )

  if(carregando){
    return (
      <View style={styles.container}>
        {topo}
        <ActivityIndicator color={cores.verde} style={{marginTop:40}} accessibilityLabel="Gerando o QR de entrega"/>
      </View>
    )
  }

  if(erro && !qr){
    return (
      <View style={styles.container}>
        {topo}
        <View style={styles.vazio}>
          <Ionicons name="qr-code-outline" size={36} color={cores.cinza}/>
          <Text style={styles.textovazio} accessibilityLiveRegion="polite">{erro}</Text>
          <TouchableOpacity style={styles.botao} onPress={()=>{ setCarregando(true); carregar() }} accessibilityRole="button">
            <Text style={styles.textobotao}>Tentar de novo</Text>
          </TouchableOpacity>
        </View>
      </View>
    )
  }

  return (
    <View style={styles.container}>
      {topo}
      <ScrollView contentContainerStyle={{padding:24, paddingTop:8, gap:14, paddingBottom:40}}>
        <View style={[styles.card, {alignItems:'center', gap:12}]}>
          <Text style={styles.etapa}>MOSTRE PARA O VENDEDOR LER</Text>
          <View style={[styles.moldura, expirou && {opacity:0.25}]} accessible accessibilityRole="image" accessibilityLabel={expirou ? 'QR Code de entrega expirado' : 'QR Code de entrega'} accessibilityHint={qr.pin ? 'Se a câmera do vendedor não ler, diga o token presencial que aparece mais abaixo.' : 'Se a câmera do vendedor não ler, use o token presencial, que só funciona com internet.'}>
            <QRCode value={qr.token} size={220} backgroundColor={cores.branco} color={cores.fundoEscuro} ecl="M"/>
          </View>
          {expirou ? (
            <Text style={styles.erro} accessibilityLiveRegion="polite">QR expirado. Gere um novo para o vendedor ler.</Text>
          ) : (
            <Contagem key={qr.jti} expiraEm={qr.expiresAt} valeDe={qr.validFrom} aoExpirar={()=> setExpirou(true)}/>
          )}
        </View>

        {qr.offline ? (
          <View style={styles.aviso}>
            <Ionicons name="cloud-offline-outline" size={16} color={cores.cinza}/>
            <Text style={[styles.caption, {flex:1}]}>Sem internet. Mostrando o último QR guardado no aparelho.</Text>
          </View>
        ) : null}

        {erro ? <Text style={styles.erro} accessibilityLiveRegion="polite">{erro}</Text> : null}

        {qr.aviso ? <Text style={styles.erro}>{qr.aviso}</Text> : null}

        <View style={styles.info}>
          <Ionicons name="sunny-outline" size={18} color={cores.verde}/>
          <Text style={[styles.caption, {flex:1}]}>Aumente o brilho da tela para o vendedor ler mais rápido.</Text>
        </View>

        <View style={[styles.info, {borderColor:cores.vermelho, backgroundColor:cores.vermelhoFraco}]}>
          <Ionicons name="shield-outline" size={18} color={cores.vermelho}/>
          <Text style={[styles.caption, {flex:1, color:cores.branco}]}>Não mande print nem foto deste QR. Ele confirma a entrega e só deve ser mostrado depois de testar o item.</Text>
        </View>

        {qr.pin ? (
          <View style={styles.card}>
            <Text style={styles.caption}>TOKEN PRESENCIAL</Text>
            <Text style={styles.pin}>{pinBonito(qr.pin)}</Text>
            <Text style={styles.caption}>Se a câmera do vendedor não ler, diga esse token. Ele só funciona com internet.</Text>
          </View>
        ) : null}

        <View style={styles.info}>
          <Ionicons name="lock-closed-outline" size={18} color={cores.verde}/>
          <Text style={[styles.caption, {flex:1}]}>Depois da leitura o valor fica em custódia por 7 dias a partir da confirmação. Se tiver defeito, abra uma disputa nesse prazo.</Text>
        </View>
      </ScrollView>

      <View style={styles.rodape}>
        <TouchableOpacity style={styles.botaosecundario} onPress={()=> router.push('/disputa/abrir/' + id)} accessibilityRole="button">
          <Text style={styles.textobranco}>Abrir disputa</Text>
        </TouchableOpacity>
        <TouchableOpacity style={[styles.botao, {flex:1}, gerando && {opacity:0.4}]} onPress={carregar} disabled={gerando} accessibilityRole="button" accessibilityLabel="Gerar novo QR" accessibilityState={{disabled: gerando, busy: gerando}}>
          {gerando ? <ActivityIndicator color={cores.fundo}/> : <Text style={styles.textobotao}>Gerar novo QR</Text>}
        </TouchableOpacity>
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  container:      {flex:1, backgroundColor:cores.fundo, paddingTop:42},
  topo:           {flexDirection:'row', alignItems:'center', justifyContent:'space-between', paddingHorizontal:24, paddingBottom:8},
  botaoicone:     {width:40, height:40, borderRadius:12, borderWidth:1, borderColor:cores.borda, alignItems:'center', justifyContent:'center'},
  titulotopo:     {fontFamily:fontes.textoForte, fontSize:16, color:cores.branco},
  card:           {padding:14, gap:4, borderRadius:12, borderWidth:1, borderColor:cores.borda, backgroundColor:cores.card},
  etapa:          {fontFamily:fontes.textoMedio, fontSize:11, color:cores.verde, letterSpacing:0.6},
  moldura:        {padding:14, borderRadius:16, backgroundColor:cores.branco},
  contagem:       {fontFamily:fontes.titulo, fontSize:18, color:cores.verde},
  pin:            {fontFamily:fontes.titulo, fontSize:24, color:cores.verde},
  caption:        {fontFamily:fontes.texto, fontSize:13, color:cores.cinza},
  linha:          {flexDirection:'row', alignItems:'center', gap:8},
  info:           {flexDirection:'row', alignItems:'center', gap:10, padding:12, borderRadius:12, borderWidth:1, borderColor:cores.borda, backgroundColor:cores.card},
  aviso:          {flexDirection:'row', alignItems:'center', gap:8, padding:12, borderRadius:12, backgroundColor:cores.cinzaFraco},
  erro:           {fontFamily:fontes.textoMedio, fontSize:13, color:cores.vermelho},
  rodape:         {flexDirection:'row', gap:10, paddingHorizontal:24, paddingTop:12, paddingBottom:34, borderTopWidth:1, borderTopColor:cores.borda, backgroundColor:cores.fundo},
  botao:          {height:52, paddingHorizontal:18, borderRadius:12, backgroundColor:cores.verde, alignItems:'center', justifyContent:'center'},
  textobotao:     {fontFamily:fontes.textoForte, fontSize:15, color:cores.fundo},
  botaosecundario:{height:52, paddingHorizontal:18, borderRadius:12, borderWidth:1, borderColor:cores.borda, alignItems:'center', justifyContent:'center'},
  textobranco:    {fontFamily:fontes.textoForte, fontSize:15, color:cores.branco},
  vazio:          {alignItems:'center', gap:12, marginTop:60, paddingHorizontal:24},
  textovazio:     {fontFamily:fontes.texto, fontSize:14, color:cores.cinza, textAlign:'center'},
})

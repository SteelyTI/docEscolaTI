import { StyleSheet, Text, View, ScrollView, TouchableOpacity, ActivityIndicator } from 'react-native'
import { useState, useEffect, useRef } from 'react'
import { useRouter, useLocalSearchParams } from 'expo-router'
import Ionicons from '@expo/vector-icons/Ionicons'
import { chamar, lerResposta } from '../../../src/api'
import { cores, fontes } from '../../../src/cores'
import { diaCurto, salvarEncontro, novaChave, TOLERANCIA_MINUTOS } from '../../../src/encontro'

function chaveVencida(res: any, dados: any){
  if(res.status < 400 || res.status >= 500) return false
  if(res.status == 408 || res.status == 429) return false
  if(res.status == 409 && dados.code == 'IDEMPOTENCY_IN_PROGRESS') return false
  return true
}

function dataLocal(texto: string){
  const p = texto.split('-').map(Number)
  return new Date(p[0], p[1] - 1, p[2])
}

export default function Agendar(){
  const router = useRouter()
  const params = useLocalSearchParams()
  const id = Array.isArray(params.id) ? params.id[0] : params.id

  const [info, setInfo] = useState<any>(null)
  const [tolerancia, setTolerancia] = useState(TOLERANCIA_MINUTOS)
  const [dia, setDia] = useState('')
  const [ponto, setPonto] = useState('')
  const [horario, setHorario] = useState('')
  const [carregando, setCarregando] = useState(true)
  const [buscandoDia, setBuscandoDia] = useState(false)
  const [enviando, setEnviando] = useState(false)
  const [erro, setErro] = useState('')
  const [aviso, setAviso] = useState('')
  const [existente, setExistente] = useState('')
  const chave = useRef('')
  const montado = useRef(true)
  const pedido = useRef(0)

  useEffect(()=>{
    montado.current = true
    return ()=>{ montado.current = false }
  },[])

  async function buscar(data = ''){
    const meu = ++pedido.current
    const res = await chamar('/orders/' + id + '/meetup-slots' + (data ? '?date=' + data : ''))
    const dados = await lerResposta(res)
    if(!montado.current || meu != pedido.current) return null
    if(!res.ok) throw new Error(dados.detail || 'Não deu para carregar os horários.')
    const d = dados.data || {}
    setInfo(d)
    setDia(d.date)
    if(dados.meta && dados.meta.toleranceMinutes) setTolerancia(dados.meta.toleranceMinutes)
    return d
  }

  async function abrir(){
    setErro('')
    if(!id || !/^[A-Za-z0-9-]+$/.test(id)){
      setErro('Pedido não encontrado')
      setCarregando(false)
      return
    }
    try{
      const d = await buscar()
      if(d && d.safePoints && d.safePoints.length > 0) setPonto(p => p || d.safePoints[0].id)
    }catch(e: any){
      if(montado.current) setErro(e instanceof TypeError ? 'Sem conexão. Confira a internet.' : e.message)
    }
    if(montado.current) setCarregando(false)
  }

  useEffect(()=>{
    abrir()
  },[id])

  async function trocarDia(d: string){
    if(d == dia || buscandoDia) return
    setAviso('')
    setBuscandoDia(true)
    try{
      const novo = await buscar(d)
      if(novo){
        setHorario('')
        chave.current = ''
      }
    }catch(e: any){
      if(montado.current) setAviso(e instanceof TypeError ? 'Sem conexão. Confira a internet.' : e.message)
    }
    if(montado.current) setBuscandoDia(false)
  }

  function escolherPonto(p: string){
    setPonto(p)
    chave.current = ''
  }

  function escolherHorario(h: string){
    setHorario(h)
    setAviso('')
    chave.current = ''
  }

  async function confirmar(){
    if(!ponto || !horario || enviando) return
    setEnviando(true)
    setAviso('')
    setExistente('')
    if(!chave.current) chave.current = novaChave()
    try{
      const res = await chamar('/orders/' + id + '/meetups', {method: 'POST', headers: {'Idempotency-Key': chave.current}, body: JSON.stringify({safePointId: ponto, startsAt: horario})})
      const dados = await lerResposta(res)
      if(!montado.current) return
      if(res.ok){
        await salvarEncontro(dados).catch(()=>{})
        router.replace('/encontro/' + dados.id)
        return
      }
      if(chaveVencida(res, dados)) chave.current = ''
      setAviso(dados.detail || 'Não deu para agendar.')
      if(dados.code == 'SLOT_TAKEN'){
        setHorario('')
        await buscar(dia).catch(()=>{})
      }
      if(dados.code == 'MEETUP_ALREADY_SCHEDULED' && dados.meetupId) setExistente(dados.meetupId)
    }catch(e){
      if(montado.current) setAviso('Sem conexão. Toque de novo para tentar.')
    }
    if(montado.current) setEnviando(false)
  }

  const topo = (
    <View style={styles.topo}>
      <TouchableOpacity style={styles.botaoicone} onPress={()=> router.back()} accessibilityRole="button" accessibilityLabel="Voltar" hitSlop={8}>
        <Ionicons name="chevron-back" size={18} color={cores.branco}/>
      </TouchableOpacity>
      <Text style={styles.titulotopo}>Agendar entrega</Text>
      <View style={{width:40}}/>
    </View>
  )

  if(carregando){
    return (
      <View style={styles.container}>
        {topo}
        <ActivityIndicator color={cores.verde} style={{marginTop:40}} accessibilityLabel="Carregando horários"/>
      </View>
    )
  }

  if(erro || !info){
    return (
      <View style={styles.container}>
        {topo}
        <View style={styles.vazio}>
          <Text style={styles.textovazio} accessibilityLiveRegion="polite">{erro || 'Não deu para carregar os horários.'}</Text>
          <TouchableOpacity style={styles.botaoprincipal} onPress={()=>{ setCarregando(true); abrir() }} accessibilityRole="button" accessibilityLabel="Tentar de novo">
            <Text style={styles.textoprincipal}>Tentar de novo</Text>
          </TouchableOpacity>
        </View>
      </View>
    )
  }

  const pontos = info.safePoints || []
  const horarios = info.slots || []
  const livres = horarios.filter((h: any)=> h.available).length
  const pronto = !!ponto && !!horario && !enviando

  return (
    <View style={styles.container}>
      {topo}
      <ScrollView contentContainerStyle={styles.conteudo}>
        <View style={styles.info}>
          <Ionicons name="shield-checkmark-outline" size={16} color={cores.verde} style={{marginTop:1}}/>
          <Text style={[styles.small, {flex:1}]}>Pedido <Text style={{color:cores.branco}}>#{info.order.code}</Text> com pagamento reservado. Escolha um ponto seguro para vistoria e entrega.</Text>
        </View>

        <View style={styles.campo}>
          <Text style={styles.rotulo}>Local de encontro seguro <Text style={{color:cores.vermelho}}>*</Text></Text>
          {pontos.length == 0 ? <Text style={styles.small}>Nenhum ponto seguro perto de você agora.</Text> : null}
          {pontos.map((p: any)=>{
            const sel = ponto == p.id
            return (
              <TouchableOpacity key={p.id} style={[styles.opcao, sel && styles.opcaosel]} onPress={()=> escolherPonto(p.id)} accessibilityRole="radio" accessibilityLabel={p.name + ', ' + p.details} accessibilityState={{checked: sel}}>
                <View style={[styles.radio, sel && {borderColor:cores.verde}]}>
                  {sel ? <View style={styles.radiomiolo}/> : null}
                </View>
                <View style={{flex:1, gap:2}}>
                  <Text style={styles.labels}>{p.name}</Text>
                  <Text style={styles.caption}>{p.details}</Text>
                </View>
                <Ionicons name={p.kind == 'ECOPONTO' ? 'leaf-outline' : 'shield-checkmark-outline'} size={18} color={sel ? cores.verde : cores.cinza}/>
              </TouchableOpacity>
            )
          })}
        </View>

        <View style={styles.campo}>
          <Text style={styles.rotulo}>Data da entrega <Text style={{color:cores.vermelho}}>*</Text></Text>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{gap:8}}>
            {(info.days || []).map((d: string)=>{
              const sel = d == dia
              const texto = diaCurto(dataLocal(d))
              return (
                <TouchableOpacity key={d} style={[styles.chip, sel && styles.chipativo]} onPress={()=> trocarDia(d)} accessibilityRole="tab" accessibilityLabel={'Dia ' + texto} accessibilityState={{selected: sel}}>
                  <Text style={[styles.textochip, sel && {color:cores.verde}]}>{texto}</Text>
                </TouchableOpacity>
              )
            })}
          </ScrollView>
        </View>

        <View style={styles.campo}>
          <Text style={styles.rotulo}>Janela de horário <Text style={{color:cores.vermelho}}>*</Text></Text>
          {buscandoDia ? <ActivityIndicator color={cores.verde} accessibilityLabel="Carregando horários"/> : (
            <View style={styles.linha}>
              {horarios.map((h: any)=>{
                const sel = horario == h.startsAt
                return (
                  <TouchableOpacity key={h.startsAt} style={[styles.opcao, styles.janela, sel && styles.opcaosel, !h.available && {opacity:0.4}]} onPress={()=> escolherHorario(h.startsAt)} disabled={!h.available} accessibilityRole="radio" accessibilityLabel={'Horário ' + h.label + (h.available ? '' : ', ocupado')} accessibilityState={{checked: sel, disabled: !h.available}}>
                    <Text style={[styles.labels, {color: sel ? cores.verde : cores.cinza}]}>{h.label}</Text>
                  </TouchableOpacity>
                )
              })}
            </View>
          )}
          {!buscandoDia && livres == 0 ? <Text style={styles.small}>Sem horário livre nesse dia. Tente outra data.</Text> : null}
        </View>

        <View style={styles.alerta}>
          <Ionicons name="alert-circle-outline" size={16} color={cores.vermelho} style={{marginTop:1}}/>
          <Text style={[styles.caption, {flex:1, color:cores.branco}]}>Regra Anti No-Show: tolerância de {tolerancia} min antes e depois do horário. Faltar sem avisar gera um strike; no 3º a conta é suspensa.</Text>
        </View>

        {aviso ? <Text style={styles.aviso} accessibilityLiveRegion="polite">{aviso}</Text> : null}
        {existente ? (
          <TouchableOpacity style={styles.botaopequeno} onPress={()=> router.push('/encontro/' + existente)} accessibilityRole="button" accessibilityLabel="Ver encontro">
            <Text style={styles.textopequeno}>Ver encontro</Text>
          </TouchableOpacity>
        ) : null}
      </ScrollView>

      <View style={styles.rodape}>
        <TouchableOpacity style={styles.botaosecundario} onPress={()=> router.back()} accessibilityRole="button" accessibilityLabel="Voltar para a conversa">
          <Text style={styles.textosecundario}>Voltar</Text>
        </TouchableOpacity>
        <TouchableOpacity style={[styles.botaoprincipal, {flex:1}, !pronto && {opacity:0.4}]} onPress={confirmar} disabled={!pronto} accessibilityRole="button" accessibilityLabel="Confirmar horário" accessibilityState={{disabled: !pronto, busy: enviando}}>
          {enviando ? <ActivityIndicator color={cores.fundo}/> : (
            <>
              <Ionicons name="calendar-outline" size={18} color={cores.fundo}/>
              <Text style={styles.textoprincipal}>Confirmar horário</Text>
            </>
          )}
        </TouchableOpacity>
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  container:      {flex:1, backgroundColor:cores.fundo, paddingTop:42},
  topo:           {flexDirection:'row', alignItems:'center', justifyContent:'space-between', paddingHorizontal:24, paddingBottom:12},
  botaoicone:     {width:40, height:40, borderRadius:12, borderWidth:1, borderColor:cores.borda, alignItems:'center', justifyContent:'center'},
  titulotopo:     {fontFamily:fontes.titulo, fontSize:20, color:cores.branco},
  conteudo:       {paddingHorizontal:24, paddingBottom:24, gap:14},
  info:           {flexDirection:'row', gap:10, padding:12, borderRadius:12, borderWidth:1, borderColor:cores.verdeForte, backgroundColor:cores.verdeFraco},
  alerta:         {flexDirection:'row', gap:10, padding:12, borderRadius:12, borderWidth:1, borderColor:cores.vermelho, backgroundColor:cores.vermelhoFraco},
  campo:          {gap:8},
  rotulo:         {fontFamily:fontes.textoForte, fontSize:13, color:cores.branco},
  small:          {fontFamily:fontes.texto, fontSize:13, lineHeight:19, color:cores.cinza},
  caption:        {fontFamily:fontes.texto, fontSize:13, color:cores.cinza},
  labels:         {fontFamily:fontes.textoForte, fontSize:14, color:cores.branco},
  opcao:          {flexDirection:'row', alignItems:'center', gap:12, padding:12, minHeight:48, borderRadius:12, borderWidth:1, borderColor:cores.borda, backgroundColor:cores.campo},
  opcaosel:       {borderColor:cores.verde, backgroundColor:cores.verdeFraco},
  radio:          {width:20, height:20, borderRadius:999, borderWidth:2, borderColor:cores.cinza, alignItems:'center', justifyContent:'center'},
  radiomiolo:     {width:10, height:10, borderRadius:999, backgroundColor:cores.verde},
  linha:          {flexDirection:'row', gap:8},
  janela:         {flex:1, justifyContent:'center', paddingHorizontal:6},
  chip:           {minHeight:44, paddingHorizontal:16, borderRadius:999, borderWidth:1, borderColor:cores.borda, backgroundColor:cores.campo, alignItems:'center', justifyContent:'center'},
  chipativo:      {borderColor:cores.verde, backgroundColor:cores.verdeFraco},
  textochip:      {fontFamily:fontes.textoMedio, fontSize:13, color:cores.branco},
  aviso:          {fontFamily:fontes.textoMedio, fontSize:13, color:cores.vermelho},
  botaopequeno:   {height:44, paddingHorizontal:14, borderRadius:10, borderWidth:1, borderColor:cores.verde, alignItems:'center', justifyContent:'center', alignSelf:'flex-start'},
  textopequeno:   {fontFamily:fontes.textoForte, fontSize:13, color:cores.verde},
  rodape:         {flexDirection:'row', gap:12, paddingHorizontal:24, paddingTop:12, paddingBottom:34, borderTopWidth:1, borderTopColor:cores.borda},
  botaosecundario:{height:52, paddingHorizontal:22, borderRadius:12, borderWidth:1, borderColor:cores.borda, backgroundColor:cores.card, alignItems:'center', justifyContent:'center'},
  textosecundario:{fontFamily:fontes.textoForte, fontSize:15, color:cores.branco},
  botaoprincipal: {height:52, paddingHorizontal:18, borderRadius:12, backgroundColor:cores.verde, flexDirection:'row', gap:8, alignItems:'center', justifyContent:'center'},
  textoprincipal: {fontFamily:fontes.textoForte, fontSize:15, color:cores.fundo},
  vazio:          {alignItems:'center', gap:12, marginTop:60, paddingHorizontal:24},
  textovazio:     {fontFamily:fontes.texto, fontSize:14, color:cores.cinza, textAlign:'center'},
})

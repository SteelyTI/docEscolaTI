import { StyleSheet, Text, View, ScrollView, TouchableOpacity, ActivityIndicator, TextInput, Switch } from 'react-native'
import { useState, useEffect, useRef } from 'react'
import { useRouter, useLocalSearchParams } from 'expo-router'
import Ionicons from '@expo/vector-icons/Ionicons'
import { chamar, lerResposta } from '../../../src/api'
import { cores, fontes } from '../../../src/cores'
import { useSessao } from '../../../src/SessaoContext'
import { diaCurto, salvarEncontro, montarEncontro, novaChave, diasLivres, horariosDoDia, AVISOS_ENCONTRO, TOLERANCIA_MINUTOS } from '../../../src/encontro'

const OUTRO = 'OUTRO'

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

function encontroAtivo(m: any){
  return m && (m.status == 'PENDENTE' || m.status == 'CONFIRMADO')
}

export default function Agendar(){
  const router = useRouter()
  const params = useLocalSearchParams()
  const id = Array.isArray(params.id) ? params.id[0] : params.id
  const sessao: any = useSessao()
  const usuario = sessao ? sessao.usuario : null

  const [pedido, setPedido] = useState<any>(null)
  const [pontos, setPontos] = useState<any[]>([])
  const [dias] = useState(diasLivres())
  const [dia, setDia] = useState(dias[0])
  const [ponto, setPonto] = useState('')
  const [horario, setHorario] = useState('')
  const [nomeLocal, setNomeLocal] = useState('')
  const [enderecoLocal, setEnderecoLocal] = useState('')
  const [aceitaRisco, setAceitaRisco] = useState(false)
  const [observacao, setObservacao] = useState('')
  const [carregando, setCarregando] = useState(true)
  const [enviando, setEnviando] = useState(false)
  const [erro, setErro] = useState('')
  const [aviso, setAviso] = useState('')
  const [existente, setExistente] = useState('')
  const chave = useRef('')
  const montado = useRef(true)

  useEffect(()=>{
    montado.current = true
    return ()=>{ montado.current = false }
  },[])

  async function lerPedido(){
    const res = await chamar('/orders/' + id)
    const dados = await lerResposta(res)
    if(!res.ok) throw new Error(dados.detail || 'Não deu para carregar o pedido.')
    return dados
  }

  async function abrir(){
    setErro('')
    if(!id || !/^[A-Za-z0-9-]+$/.test(id)){
      setErro('Pedido não encontrado')
      setCarregando(false)
      return
    }
    try{
      const p = await lerPedido()
      const res = await chamar('/safe-points')
      const dados = await lerResposta(res)
      if(!montado.current) return
      const lista = res.ok && Array.isArray(dados.data) ? dados.data : []
      setPedido(p)
      setPontos(lista)
      if(lista.length > 0) setPonto(x => x || lista[0].id)
      if(!res.ok) setAviso('Não deu para carregar os pontos seguros. Você ainda pode informar outro local.')
      if(encontroAtivo(p.meetup)) setExistente(p.meetup.id)
    }catch(e: any){
      if(montado.current) setErro(e instanceof TypeError ? 'Sem conexão. Confira a internet.' : e.message)
    }
    if(montado.current) setCarregando(false)
  }

  useEffect(()=>{
    abrir()
  },[id])

  function trocarDia(d: string){
    if(d == dia) return
    setDia(d)
    setHorario('')
    setAviso('')
    chave.current = ''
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

  function mudarCampo(funcao: any){
    return (v: any)=>{
      funcao(v)
      chave.current = ''
    }
  }

  async function procurarExistente(){
    try{
      const p = await lerPedido()
      if(montado.current && encontroAtivo(p.meetup)) setExistente(p.meetup.id)
    }catch(e){
    }
  }

  function corpo(){
    const c: any = {scheduledAt: horario}
    if(ponto == OUTRO){
      c.customPlace = {name: nomeLocal.trim(), address: enderecoLocal.trim()}
      c.acceptUnsafePlace = aceitaRisco
    }else{
      c.safePointId = ponto
    }
    if(observacao.trim()) c.notes = observacao.trim()
    return c
  }

  async function confirmar(){
    if(!pronto) return
    setEnviando(true)
    setAviso('')
    if(!chave.current) chave.current = novaChave()
    try{
      const res = await chamar('/orders/' + id + '/meetups', {method: 'POST', headers: {'Idempotency-Key': chave.current}, body: JSON.stringify(corpo())})
      const dados = await lerResposta(res)
      if(!montado.current) return
      if(res.ok){
        const novo = montarEncontro(dados, pedido, usuario)
        if(novo.role) await salvarEncontro(novo).catch(()=>{})
        router.replace('/encontro/' + dados.id + '?pedido=' + id)
        return
      }
      if(chaveVencida(res, dados)) chave.current = ''
      setAviso(AVISOS_ENCONTRO[dados.code] || dados.detail || 'Não deu para agendar.')
      if(dados.code == 'MEETUP_ALREADY_ACTIVE') await procurarExistente()
    }catch(e){
      if(montado.current) setAviso('Sem conexão. Toque de novo para tentar.')
    }
    if(montado.current) setEnviando(false)
  }

  const outroOk = nomeLocal.trim().length >= 3 && enderecoLocal.trim().length >= 5 && aceitaRisco
  const pronto = !!ponto && !!horario && !enviando && !existente && (ponto != OUTRO || outroOk)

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

  if(erro || !pedido){
    return (
      <View style={styles.container}>
        {topo}
        <View style={styles.vazio}>
          <Text style={styles.textovazio} accessibilityLiveRegion="polite">{erro || 'Não deu para carregar o pedido.'}</Text>
          <TouchableOpacity style={styles.botaoprincipal} onPress={()=>{ setCarregando(true); abrir() }} accessibilityRole="button" accessibilityLabel="Tentar de novo">
            <Text style={styles.textoprincipal}>Tentar de novo</Text>
          </TouchableOpacity>
        </View>
      </View>
    )
  }

  const horarios = horariosDoDia(dia)
  const livres = horarios.filter((h: any)=> h.available).length
  const opcoes = [...pontos.map((p: any)=> ({id: p.id, nome: p.name, detalhe: p.address, icone: /ecoponto/i.test(p.name) ? 'leaf-outline' : 'shield-checkmark-outline'})), {id: OUTRO, nome: 'Outro local', detalhe: 'Fora dos pontos seguros, por sua conta e risco', icone: 'warning-outline'}]

  return (
    <View style={styles.container}>
      {topo}
      <ScrollView contentContainerStyle={styles.conteudo} keyboardShouldPersistTaps="handled">
        <View style={styles.info}>
          <Ionicons name="shield-checkmark-outline" size={16} color={cores.verde} style={{marginTop:1}}/>
          <Text style={[styles.small, {flex:1}]}>Pedido <Text style={{color:cores.branco}}>#{pedido.number}</Text> com pagamento reservado. Escolha um ponto seguro para vistoria e entrega. O vendedor confirma o encontro em até 24 h.</Text>
        </View>

        {existente ? (
          <View style={styles.alerta}>
            <Ionicons name="calendar-outline" size={16} color={cores.vermelho} style={{marginTop:1}}/>
            <Text style={[styles.caption, {flex:1, color:cores.branco}]} accessibilityLiveRegion="polite">Esse pedido já tem um encontro marcado. Cancele o atual antes de marcar outro.</Text>
          </View>
        ) : null}

        <View style={styles.campo}>
          <Text style={styles.rotulo}>Local de encontro seguro <Text style={{color:cores.vermelho}}>*</Text></Text>
          {opcoes.map((p: any)=>{
            const sel = ponto == p.id
            return (
              <TouchableOpacity key={p.id} style={[styles.opcao, sel && styles.opcaosel]} onPress={()=> escolherPonto(p.id)} accessibilityRole="radio" accessibilityLabel={p.nome + ', ' + p.detalhe} accessibilityState={{checked: sel}}>
                <View style={[styles.radio, sel && {borderColor:cores.verde}]}>
                  {sel ? <View style={styles.radiomiolo}/> : null}
                </View>
                <View style={{flex:1, gap:2}}>
                  <Text style={styles.labels}>{p.nome}</Text>
                  <Text style={styles.caption}>{p.detalhe}</Text>
                </View>
                <Ionicons name={p.icone} size={18} color={sel ? cores.verde : cores.cinza}/>
              </TouchableOpacity>
            )
          })}
          {ponto == OUTRO ? (
            <View style={{gap:8}}>
              <TextInput style={styles.input} value={nomeLocal} onChangeText={mudarCampo(setNomeLocal)} maxLength={200} placeholder="Nome do local" placeholderTextColor={cores.placeholder} accessibilityLabel="Nome do local"/>
              <TextInput style={styles.input} value={enderecoLocal} onChangeText={mudarCampo(setEnderecoLocal)} maxLength={300} placeholder="Endereço do local" placeholderTextColor={cores.placeholder} accessibilityLabel="Endereço do local"/>
              <View style={styles.risco}>
                <Text style={[styles.caption, {flex:1, color:cores.branco}]}>Entendo que esse local não é um ponto seguro do Steely e aceito o risco.</Text>
                <Switch value={aceitaRisco} onValueChange={mudarCampo(setAceitaRisco)} trackColor={{false: cores.borda, true: cores.vermelho}} thumbColor={cores.branco} accessibilityLabel="Aceito o risco do local fora dos pontos seguros"/>
              </View>
            </View>
          ) : null}
        </View>

        <View style={styles.campo}>
          <Text style={styles.rotulo}>Data da entrega <Text style={{color:cores.vermelho}}>*</Text></Text>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{gap:8}}>
            {dias.map((d: string)=>{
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
          <View style={styles.linha}>
            {horarios.map((h: any)=>{
              const sel = horario == h.scheduledAt
              return (
                <TouchableOpacity key={h.scheduledAt} style={[styles.opcao, styles.janela, sel && styles.opcaosel, !h.available && {opacity:0.4}]} onPress={()=> escolherHorario(h.scheduledAt)} disabled={!h.available} accessibilityRole="radio" accessibilityLabel={'Horário ' + h.label + (h.available ? '' : ', já passou')} accessibilityState={{checked: sel, disabled: !h.available}}>
                  <Text style={[styles.labels, {color: sel ? cores.verde : cores.cinza}]}>{h.label}</Text>
                </TouchableOpacity>
              )
            })}
          </View>
          {livres == 0 ? <Text style={styles.small}>Sem horário livre nesse dia. Tente outra data.</Text> : null}
        </View>

        <View style={styles.campo}>
          <Text style={styles.rotulo}>Observação para o vendedor</Text>
          <TextInput style={[styles.input, {height:72, paddingTop:10}]} value={observacao} onChangeText={mudarCampo(setObservacao)} maxLength={300} multiline placeholder="Ex.: chego de camiseta verde" placeholderTextColor={cores.placeholder} accessibilityLabel="Observação para o vendedor"/>
        </View>

        <View style={styles.alerta}>
          <Ionicons name="alert-circle-outline" size={16} color={cores.vermelho} style={{marginTop:1}}/>
          <Text style={[styles.caption, {flex:1, color:cores.branco}]}>Regra Anti No-Show: tolerância de {TOLERANCIA_MINUTOS} min antes e depois do horário. Faltar sem avisar gera um strike; no 3º a conta é suspensa.</Text>
        </View>

        {aviso ? <Text style={styles.aviso} accessibilityLiveRegion="polite">{aviso}</Text> : null}
        {existente ? (
          <TouchableOpacity style={styles.botaopequeno} onPress={()=> router.push('/encontro/' + existente + '?pedido=' + id)} accessibilityRole="button" accessibilityLabel="Ver encontro">
            <Text style={styles.textopequeno}>Ver encontro</Text>
          </TouchableOpacity>
        ) : null}
      </ScrollView>

      <View style={styles.rodape}>
        <TouchableOpacity style={styles.botaosecundario} onPress={()=> router.back()} accessibilityRole="button" accessibilityLabel="Voltar para a conversa">
          <Text style={styles.textosecundario}>Voltar</Text>
        </TouchableOpacity>
        <TouchableOpacity style={[styles.botaoprincipal, {flex:1}, !pronto && {opacity:0.4}]} onPress={confirmar} disabled={!pronto} accessibilityRole="button" accessibilityLabel="Solicitar encontro" accessibilityState={{disabled: !pronto, busy: enviando}}>
          {enviando ? <ActivityIndicator color={cores.fundo}/> : (
            <>
              <Ionicons name="calendar-outline" size={18} color={cores.fundo}/>
              <Text style={styles.textoprincipal}>Solicitar encontro</Text>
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
  input:          {height:48, paddingHorizontal:12, borderRadius:12, borderWidth:1, borderColor:cores.borda, backgroundColor:cores.campo, fontFamily:fontes.texto, fontSize:14, color:cores.branco},
  risco:          {flexDirection:'row', alignItems:'center', gap:10, padding:12, borderRadius:12, borderWidth:1, borderColor:cores.vermelho, backgroundColor:cores.vermelhoFraco},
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

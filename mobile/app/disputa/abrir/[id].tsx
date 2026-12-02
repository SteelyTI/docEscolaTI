import { StyleSheet, Text, View, TextInput, ScrollView, TouchableOpacity, ActivityIndicator, KeyboardAvoidingView, Platform, Switch } from 'react-native'
import { useState, useEffect, useRef } from 'react'
import { useRouter, useLocalSearchParams } from 'expo-router'
import Ionicons from '@expo/vector-icons/Ionicons'
import * as Crypto from 'expo-crypto'
import { chamar, lerResposta } from '../../../src/api'
import { escolherVideo, enviarVideo, corpoDoVideo, duracaoTexto, tamanhoTexto } from '../../../src/video'
import { cores, fontes } from '../../../src/cores'

const TIPOS = [
  {valor: 'PRODUTO_DIFERENTE', texto: 'Produto diferente do anunciado'},
  {valor: 'SERIAL_DIVERGENTE', texto: 'Número de série diferente do anúncio'},
  {valor: 'DEFEITO_NAO_INFORMADO', texto: 'Defeito não informado no anúncio'},
  {valor: 'NAO_FUNCIONA', texto: 'Não liga ou trava'},
]

const SOLUCOES = [
  {valor: 'ESTORNO_TOTAL', texto: 'Estorno total'},
  {valor: 'TROCA', texto: 'Troca do item'},
]

const CAMPOS: any = {
  type: 'tipo',
  desiredSolution: 'solucao',
  description: 'descricao',
}

const DIAS_GARANTIA = 7
const ENCERRADAS = ['RESOLVIDA_COMPRADOR', 'RESOLVIDA_VENDEDOR', 'ENCERRADA']
const BLOQUEIOS = ['DISPUTE_ALREADY_OPEN', 'RETURN_PENDING', 'ORDER_NOT_DELIVERED', 'WARRANTY_EXPIRED', 'CONFLICT']

function campoDoErro(campo: string){
  const partes = String(campo || '').split('.')
  return CAMPOS[partes[partes.length - 1]] || 'geral'
}

async function disputaDoPedido(pedidoId: string){
  try{
    const res = await chamar('/disputes?orderId=' + pedidoId)
    if(!res.ok) return null
    const dados = await lerResposta(res)
    return (dados.data || []).find((d: any)=> ENCERRADAS.indexOf(d.status) < 0) || null
  }catch(e){
    return null
  }
}

function situacao(pedido: any, disputa: any){
  const custodia = pedido.escrow && pedido.escrow.custodyReleasesAt
  const fim = custodia || (pedido.deliveredAt ? new Date(new Date(pedido.deliveredAt).getTime() + DIAS_GARANTIA * 86400000).toISOString() : null)
  let codigo = ''
  if(!pedido.deliveredAt) codigo = 'ORDER_NOT_DELIVERED'
  else if(fim && new Date(fim).getTime() < Date.now()) codigo = 'WARRANTY_EXPIRED'
  else if(pedido.status != 'IN_CUSTODY') codigo = 'CONFLICT'
  return {order: pedido, days: DIAS_GARANTIA, endsAt: fim, code: codigo, disputeId: disputa ? disputa.id : null}
}

export default function AbrirDisputa(){
  const router = useRouter()
  const params = useLocalSearchParams()
  const id = Array.isArray(params.id) ? params.id[0] : params.id

  const [dados, setDados] = useState<any>(null)
  const [tipo, setTipo] = useState('')
  const [abrirTipos, setAbrirTipos] = useState(false)
  const [solucao, setSolucao] = useState('ESTORNO_TOTAL')
  const [descricao, setDescricao] = useState('')
  const [serie, setSerie] = useState('')
  const [mostrarSerie, setMostrarSerie] = useState(false)
  const [video, setVideo] = useState<any>(null)
  const [tecnico, setTecnico] = useState(false)
  const [carregando, setCarregando] = useState(true)
  const [escolhendo, setEscolhendo] = useState(false)
  const [enviando, setEnviando] = useState(false)
  const [erro, setErro] = useState('')
  const [erros, setErros] = useState<any>({})
  const [erroEnvio, setErroEnvio] = useState('')
  const chave = useRef('')
  const ultimoCorpo = useRef('')
  const travado = useRef(false)

  async function carregar(){
    if(!id || !/^[A-Za-z0-9-]+$/.test(id)){
      setErro('Pedido não encontrado.')
      setCarregando(false)
      return
    }
    try{
      const res = await chamar('/orders/' + id)
      const resposta = await lerResposta(res)
      if(res.ok) setDados(situacao(resposta, await disputaDoPedido(id)))
      else setErro(res.status == 404 ? 'Pedido não encontrado.' : (resposta.detail || 'Não deu para abrir a disputa.'))
    }catch(e){
      setErro('Sem conexão. Confira a internet.')
    }
    setCarregando(false)
  }

  useEffect(()=>{
    carregar()
  },[id])

  function mudou(campo: string){
    setErroEnvio('')
    setErros((e: any)=> ({...e, [campo]: ''}))
  }

  async function pegarVideo(){
    setEscolhendo(true)
    const r = await escolherVideo()
    setEscolhendo(false)
    if(r.cancelado) return
    if(r.erro){
      setErros((e: any)=> ({...e, video: r.erro}))
      return
    }
    setVideo(r.video)
    mudou('video')
  }

  function validar(){
    const novos: any = {}
    if(!tipo) novos.tipo = 'Escolha o tipo de reclamação.'
    if(!solucao) novos.solucao = 'Escolha a solução.'
    if(descricao.trim().length < 10) novos.descricao = 'Descreva o ocorrido com pelo menos 10 letras.'
    if(!video) novos.video = 'Adicione um vídeo de até 30 s mostrando o defeito.'
    if(!serie.trim()) novos.serie = 'Informe o número de série da peça.'
    setErros(novos)
    return Object.keys(novos).length == 0
  }

  async function anexar(disputaId: string, enviado: any){
    const corpos = [corpoDoVideo(video, enviado), {kind: 'TEXT', tag: 'SERIAL', text: serie.trim()}]
    await Promise.allSettled(corpos.map(c => chamar('/disputes/' + disputaId + '/evidences', {method: 'POST', body: JSON.stringify(c)})))
  }

  async function enviar(){
    if(travado.current) return
    setErroEnvio('')
    if(!validar()) return
    travado.current = true
    setEnviando(true)
    try{
      const enviado = await enviarVideo(video)
      const corpo = JSON.stringify({type: tipo, desiredSolution: solucao, description: descricao.trim(), evidenceIds: [enviado.mediaId], requestTechnician: tecnico})
      if(!chave.current || corpo != ultimoCorpo.current) chave.current = Crypto.randomUUID()
      ultimoCorpo.current = corpo
      const res = await chamar('/orders/' + id + '/disputes', {
        method: 'POST',
        headers: {'Idempotency-Key': chave.current},
        body: corpo,
      })
      const resposta = await lerResposta(res)
      if(res.ok){
        await anexar(resposta.id, enviado)
        router.replace('/disputa/' + resposta.id)
        return
      }
      if(resposta.errors && resposta.errors.length > 0){
        const novos: any = {}
        resposta.errors.forEach((e: any)=>{ novos[campoDoErro(e.field)] = e.message })
        setErros(novos)
        if(novos.geral) setErroEnvio(novos.geral)
      }else if(resposta.code == 'PII_OR_CONTACT_DETECTED'){
        setErros({descricao: resposta.detail})
      }else if(BLOQUEIOS.indexOf(resposta.code) >= 0){
        const disputa = resposta.code == 'DISPUTE_ALREADY_OPEN' ? await disputaDoPedido(String(id)) : null
        setDados((d: any)=> ({...d, code: resposta.code, disputeId: disputa ? disputa.id : d.disputeId}))
      }else{
        setErroEnvio(resposta.detail || 'Não deu para abrir a disputa.')
      }
    }catch(e: any){
      setErroEnvio(e && e.message && e.message != 'Network request failed' ? e.message : 'Sem conexão. A disputa não foi aberta.')
    }
    travado.current = false
    setEnviando(false)
  }

  const topo = (
    <View style={styles.topo}>
      <TouchableOpacity style={styles.botaoicone} onPress={()=> router.back()} accessibilityRole="button" accessibilityLabel="Voltar" hitSlop={8}>
        <Ionicons name="chevron-back" size={18} color={cores.branco}/>
      </TouchableOpacity>
      <Text style={styles.titulotopo} accessibilityRole="header">Abrir disputa</Text>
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

  if(erro){
    return (
      <View style={styles.container}>
        {topo}
        <View style={styles.vazio}>
          <Ionicons name="alert-circle-outline" size={32} color={cores.cinza}/>
          <Text style={styles.textovazio} accessibilityLiveRegion="polite">{erro}</Text>
          <TouchableOpacity style={styles.botao} onPress={()=>{ setErro(''); setCarregando(true); carregar() }} accessibilityRole="button">
            <Text style={styles.textobotao}>Tentar de novo</Text>
          </TouchableOpacity>
        </View>
      </View>
    )
  }

  let bloqueio = ''
  let acao: any = null
  if(dados.disputeId){
    bloqueio = 'Este pedido já tem uma disputa aberta.'
    acao = {texto: 'Ver disputa', ir: '/disputa/' + dados.disputeId}
  }else if(dados.code == 'DISPUTE_ALREADY_OPEN'){
    bloqueio = 'Este pedido já tem uma disputa aberta.'
  }else if(dados.code == 'RETURN_PENDING'){
    bloqueio = 'Este pedido tem uma garantia esperando decisão. Acompanhe pelo protocolo; se ela for recusada, a disputa é liberada.'
  }else if(dados.code == 'CONFLICT'){
    bloqueio = 'O valor deste pedido não está mais em custódia, então não dá para abrir disputa.'
  }else if(dados.code == 'ORDER_NOT_DELIVERED'){
    bloqueio = 'A disputa só pode ser aberta depois da entrega confirmada.'
  }else if(dados.code == 'WARRANTY_EXPIRED'){
    bloqueio = 'O prazo de ' + dados.days + ' dias da garantia terminou e o valor já foi liberado.'
  }

  if(bloqueio){
    return (
      <View style={styles.container}>
        {topo}
        <View style={{padding:24, gap:16}}>
          <View style={styles.aviso}>
            <Ionicons name="information-circle-outline" size={18} color={cores.cinza}/>
            <Text style={[styles.caption, {flex:1}]} accessibilityLiveRegion="polite">{bloqueio}</Text>
          </View>
        </View>
        <View style={styles.rodape}>
          <TouchableOpacity style={[styles.botaosecundario, !acao && {flex:1}]} onPress={()=> router.push('/pedidos/' + dados.order.id)} accessibilityRole="button">
            <Text style={styles.textobranco}>Ver pedido</Text>
          </TouchableOpacity>
          {acao ? (
            <TouchableOpacity style={[styles.botao, {flex:1}]} onPress={()=> router.push(acao.ir)} accessibilityRole="button">
              <Text style={styles.textobotao}>{acao.texto}</Text>
            </TouchableOpacity>
          ) : null}
        </View>
      </View>
    )
  }

  const nomeTipo = TIPOS.find(t => t.valor == tipo)
  const temRelato = descricao.trim().length >= 10
  const temSerie = serie.trim().length > 0

  return (
    <KeyboardAvoidingView style={styles.container} behavior={Platform.OS == 'ios' ? 'padding' : undefined}>
      {topo}
      <ScrollView contentContainerStyle={{padding:24, gap:18, paddingBottom:40}} keyboardShouldPersistTaps="handled">
        <View style={styles.prazo}>
          <Ionicons name="information-circle-outline" size={20} color={cores.verde}/>
          <Text style={[styles.caption, {flex:1}]}>{'Sua reclamação sobre o ' + (dados.order.offerTitle || dados.order.title) + ' vira uma '}<Text style={styles.destaque}>disputa</Text>, analisada por um moderador.</Text>
        </View>

        <View style={{gap:8}}>
          <Text style={styles.rotulo}>Tipo de reclamação <Text style={{color:cores.vermelho}}>*</Text></Text>
          <TouchableOpacity style={[styles.seletor, erros.tipo ? {borderColor:cores.vermelho} : null]} onPress={()=> setAbrirTipos(!abrirTipos)} accessibilityRole="button" accessibilityLabel="Tipo de reclamação" accessibilityHint={nomeTipo ? nomeTipo.texto : 'Nenhum escolhido'} accessibilityState={{expanded: abrirTipos}}>
            <Text style={[styles.textoseletor, !nomeTipo && {color:cores.placeholder}]}>{nomeTipo ? nomeTipo.texto : 'Escolha o tipo'}</Text>
            <Ionicons name={abrirTipos ? 'chevron-up' : 'chevron-down'} size={18} color={cores.cinza}/>
          </TouchableOpacity>
          {abrirTipos ? (
            <View style={styles.lista}>
              {TIPOS.map(t => {
                const ativo = tipo == t.valor
                return (
                  <TouchableOpacity key={t.valor} style={styles.itemlista} onPress={()=>{ setTipo(t.valor); setAbrirTipos(false); mudou('tipo') }} accessibilityRole="radio" accessibilityLabel={t.texto} accessibilityState={{checked: ativo}}>
                    <Ionicons name={ativo ? 'radio-button-on' : 'radio-button-off'} size={18} color={ativo ? cores.verde : cores.borda}/>
                    <Text style={[styles.titulo, {flex:1}]}>{t.texto}</Text>
                  </TouchableOpacity>
                )
              })}
            </View>
          ) : null}
          {erros.tipo ? <Text style={styles.erro} accessibilityLiveRegion="polite">{erros.tipo}</Text> : null}
        </View>

        <View style={{gap:8}}>
          <Text style={styles.rotulo}>Solução pretendida <Text style={{color:cores.vermelho}}>*</Text></Text>
          <View style={styles.linha}>
            {SOLUCOES.map(s => {
              const ativo = solucao == s.valor
              return (
                <TouchableOpacity key={s.valor} style={[styles.opcao, {flex:1}, ativo && styles.opcaoativa]} onPress={()=>{ setSolucao(s.valor); mudou('solucao') }} accessibilityRole="radio" accessibilityLabel={s.texto} accessibilityState={{checked: ativo}}>
                  <Ionicons name={ativo ? 'radio-button-on' : 'radio-button-off'} size={20} color={ativo ? cores.verde : cores.borda}/>
                  <Text style={styles.titulo}>{s.texto}</Text>
                </TouchableOpacity>
              )
            })}
          </View>
          {erros.solucao ? <Text style={styles.erro} accessibilityLiveRegion="polite">{erros.solucao}</Text> : null}
        </View>

        <View style={{gap:8}}>
          <Text style={styles.rotulo}>Descreva o ocorrido <Text style={{color:cores.vermelho}}>*</Text></Text>
          <TextInput
            style={[styles.input, erros.descricao ? {borderColor:cores.vermelho} : null]}
            value={descricao}
            onChangeText={(t)=>{ setDescricao(t); mudou('descricao') }}
            placeholder="Ex.: o número de série da placa não é o do anúncio."
            placeholderTextColor={cores.placeholder}
            maxLength={1000}
            multiline
            accessibilityLabel="Descreva o ocorrido"
          />
          {erros.descricao ? <Text style={styles.erro} accessibilityLiveRegion="polite">{erros.descricao}</Text> : null}
        </View>

        <View style={{gap:8}}>
          <Text style={styles.rotulo}>Evidências <Text style={{color:cores.vermelho}}>*</Text></Text>
          <View style={styles.linha}>
            <View style={[styles.evidencia, temRelato ? styles.evidenciaok : styles.evidenciafalta]} accessible accessibilityLabel={'Relato: ' + (temRelato ? 'preenchido' : 'falta descrever')}>
              <Ionicons name="chatbubble-outline" size={20} color={cores.verde}/>
              <Text style={styles.textoevidencia}>Relato</Text>
              <Ionicons name={temRelato ? 'checkmark-circle-outline' : 'add'} size={16} color={cores.verde}/>
            </View>
            <TouchableOpacity style={[styles.evidencia, video ? styles.evidenciaok : styles.evidenciafalta]} onPress={pegarVideo} disabled={escolhendo || enviando} accessibilityRole="button" accessibilityLabel={video ? 'Trocar vídeo' : 'Adicionar vídeo'} accessibilityState={{disabled: escolhendo || enviando}}>
              <Ionicons name="camera-outline" size={20} color={cores.verde}/>
              <Text style={styles.textoevidencia}>Vídeo</Text>
              {escolhendo ? <ActivityIndicator size="small" color={cores.verde}/> : <Ionicons name={video ? 'checkmark-circle-outline' : 'add'} size={16} color={cores.verde}/>}
            </TouchableOpacity>
            <TouchableOpacity style={[styles.evidencia, temSerie ? styles.evidenciaok : styles.evidenciafalta]} onPress={()=> setMostrarSerie(true)} accessibilityRole="button" accessibilityLabel="Informar número de série">
              <Ionicons name="scan-outline" size={20} color={cores.verde}/>
              <Text style={styles.textoevidencia}>Nº de série</Text>
              <Ionicons name={temSerie ? 'checkmark-circle-outline' : 'add'} size={16} color={cores.verde}/>
            </TouchableOpacity>
          </View>
          {video ? <Text style={styles.caption}>Vídeo · {duracaoTexto(video.duracaoMs)}{video.bytes ? ' · ' + tamanhoTexto(video.bytes) : ''}</Text> : <Text style={styles.caption}>Vídeo de até 30 s e 50 MB mostrando o defeito.</Text>}
          {erros.video ? <Text style={styles.erro} accessibilityLiveRegion="polite">{erros.video}</Text> : null}
          {mostrarSerie || erros.serie ? (
            <TextInput
              style={[styles.campo, erros.serie ? {borderColor:cores.vermelho} : null]}
              value={serie}
              onChangeText={(t)=>{ setSerie(t); mudou('serie') }}
              placeholder="Número de série da etiqueta da peça"
              placeholderTextColor={cores.placeholder}
              autoCapitalize="characters"
              autoCorrect={false}
              maxLength={60}
              accessibilityLabel="Número de série"
            />
          ) : null}
          {erros.serie ? <Text style={styles.erro} accessibilityLiveRegion="polite">{erros.serie}</Text> : null}
        </View>

        <View style={styles.tecnico}>
          <View style={{flex:1}}>
            <Text style={styles.titulo}>Pedir laudo de Técnico Parceiro</Text>
            <Text style={styles.caption}>Opcional · confirma o defeito</Text>
          </View>
          <Switch value={tecnico} onValueChange={(v)=>{ setTecnico(v); mudou('tecnico') }} trackColor={{false: cores.borda, true: cores.verde}} thumbColor={cores.branco} accessibilityLabel="Pedir laudo de Técnico Parceiro"/>
        </View>

        <View style={styles.dica}>
          <Ionicons name="shield-outline" size={14} color={cores.cinza}/>
          <Text style={[styles.caption, {flex:1}]}>O valor continua retido. O estorno só sai com a aprovação de dois moderadores.</Text>
        </View>

        {erroEnvio ? <Text style={styles.erro} accessibilityLiveRegion="polite">{erroEnvio}</Text> : null}
      </ScrollView>

      <View style={styles.rodape}>
        <TouchableOpacity style={styles.botaosecundario} onPress={()=> router.back()} accessibilityRole="button">
          <Text style={styles.textobranco}>Voltar</Text>
        </TouchableOpacity>
        <TouchableOpacity style={[styles.botao, {flex:1}, enviando && {opacity:0.4}]} onPress={enviar} disabled={enviando} accessibilityRole="button" accessibilityLabel="Abrir disputa" accessibilityState={{disabled: enviando, busy: enviando}}>
          {enviando ? <ActivityIndicator color={cores.fundo}/> : <Text style={styles.textobotao}>Abrir disputa</Text>}
        </TouchableOpacity>
      </View>
    </KeyboardAvoidingView>
  )
}

const styles = StyleSheet.create({
  container:      {flex:1, backgroundColor:cores.fundo, paddingTop:42},
  topo:           {flexDirection:'row', alignItems:'center', justifyContent:'space-between', paddingHorizontal:24, paddingBottom:8},
  botaoicone:     {width:40, height:40, borderRadius:12, borderWidth:1, borderColor:cores.borda, alignItems:'center', justifyContent:'center'},
  titulotopo:     {fontFamily:fontes.titulo, fontSize:18, color:cores.branco},
  titulo:         {fontFamily:fontes.textoForte, fontSize:15, color:cores.branco},
  caption:        {fontFamily:fontes.texto, fontSize:13, color:cores.cinza},
  destaque:       {fontFamily:fontes.textoForte, color:cores.branco},
  prazo:          {flexDirection:'row', gap:12, padding:14, borderRadius:12, borderWidth:1, borderColor:cores.verdeForte, backgroundColor:cores.verdeFraco},
  rotulo:         {fontFamily:fontes.textoMedio, fontSize:14, color:cores.cinza},
  seletor:        {flexDirection:'row', alignItems:'center', justifyContent:'space-between', height:52, paddingHorizontal:16, borderRadius:12, borderWidth:1, borderColor:cores.borda, backgroundColor:cores.campo},
  textoseletor:   {fontFamily:fontes.texto, fontSize:15, color:cores.branco},
  lista:          {borderRadius:12, borderWidth:1, borderColor:cores.borda, backgroundColor:cores.card},
  itemlista:      {flexDirection:'row', alignItems:'center', gap:10, minHeight:48, paddingHorizontal:14},
  linha:          {flexDirection:'row', gap:8},
  opcao:          {flexDirection:'row', alignItems:'center', gap:10, minHeight:48, paddingHorizontal:14, borderRadius:12, borderWidth:1, borderColor:cores.borda, backgroundColor:cores.campo},
  opcaoativa:     {borderColor:cores.verde, backgroundColor:cores.verdeFraco},
  input:          {minHeight:64, padding:14, borderRadius:12, borderWidth:1, borderColor:cores.borda, backgroundColor:cores.campo, color:cores.branco, fontFamily:fontes.texto, fontSize:15, textAlignVertical:'top'},
  campo:          {height:48, paddingHorizontal:14, borderRadius:12, borderWidth:1, borderColor:cores.borda, backgroundColor:cores.campo, color:cores.branco, fontFamily:fontes.texto, fontSize:15},
  evidencia:      {flex:1, minHeight:80, gap:4, borderRadius:12, borderWidth:1, alignItems:'center', justifyContent:'center'},
  evidenciaok:    {borderColor:cores.verdeForte, backgroundColor:cores.verdeFraco},
  evidenciafalta: {borderColor:cores.verde, borderStyle:'dashed', backgroundColor:cores.verdeFraco},
  textoevidencia: {fontFamily:fontes.textoMedio, fontSize:13, color:cores.branco},
  tecnico:        {flexDirection:'row', alignItems:'center', gap:12, padding:14, borderRadius:12, borderWidth:1, borderColor:cores.borda, backgroundColor:cores.card},
  dica:           {flexDirection:'row', alignItems:'flex-start', gap:8},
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

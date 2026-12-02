import { StyleSheet, Text, View, TextInput, ScrollView, TouchableOpacity, ActivityIndicator, Modal, RefreshControl, KeyboardAvoidingView, Platform } from 'react-native'
import { useState, useEffect, useRef } from 'react'
import { useRouter, useLocalSearchParams } from 'expo-router'
import Ionicons from '@expo/vector-icons/Ionicons'
import { chamar, lerResposta } from '../../src/api'
import { reais } from '../../src/RascunhoContext'
import { escolherVideo, enviarVideo, corpoDoVideo } from '../../src/video'
import { cores, fontes } from '../../src/cores'

const SITUACOES: any = {
  ABERTA: 'Aguardando defesa',
  EM_MEDIACAO: 'Mediação',
  EM_ANALISE_TECNICA: 'Análise técnica',
  AGUARDANDO_DUPLA_APROVACAO: 'Aguardando 2º moderador',
  RESOLVIDA_COMPRADOR: 'Resolvida a seu favor',
  RESOLVIDA_VENDEDOR: 'Resolvida ao vendedor',
  ENCERRADA: 'Encerrada',
}

const ENCERRADAS = ['RESOLVIDA_COMPRADOR', 'RESOLVIDA_VENDEDOR', 'ENCERRADA']

const TIPOS: any = {
  PRODUTO_DIFERENTE: 'Produto diferente do anunciado',
  SERIAL_DIVERGENTE: 'Número de série diferente do anúncio',
  DEFEITO_NAO_INFORMADO: 'Defeito não informado no anúncio',
  NAO_FUNCIONA: 'Não liga ou trava',
}

function rotulo(e: any){
  if(e.kind == 'VIDEO') return 'Vídeo'
  if(e.kind == 'PHOTO') return 'Foto'
  if(e.tag == 'SERIAL') return 'Nº de série'
  return 'Relato'
}

function passo(chave: string, titulo: string, status: string, at: any, prazo: any, dica: string){
  return {key: chave, title: titulo, status: status, at: at, deadline: prazo, hint: dica}
}

function doVendedor(d: any){
  return (d.evidences || []).filter((e: any)=> e.submittedBy == d.sellerId)
}

function passos(d: any){
  const defesa = doVendedor(d)[0]
  const decidida = ENCERRADAS.indexOf(d.status) >= 0
  return [
    passo('ABERTA', 'Disputa aberta', 'FEITO', d.createdAt, null, ''),
    defesa ? passo('DEFESA', 'Defesa do vendedor', 'FEITO', defesa.createdAt, null, '') : passo('DEFESA', 'Defesa do vendedor', decidida ? 'FEITO' : 'ATUAL', null, decidida ? null : d.moderatorDeadline, 'Sem resposta'),
    passo('ANALISE', 'Análise do moderador', decidida ? 'FEITO' : defesa ? 'ATUAL' : 'PENDENTE', null, null, defesa ? 'Em andamento · nível ' + d.escalationLevel : 'Depois da defesa ou da revelia'),
    passo('DECISAO', 'Decisão e estorno', decidida ? 'FEITO' : 'PENDENTE', d.resolvedAt, null, 'Estorno ou liberação'),
  ]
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

function diaHoraCurta(iso: string){
  const d = new Date(iso)
  return diaMes(iso) + ', ' + d.getHours() + 'h' + (d.getMinutes() ? dois(d.getMinutes()) : '')
}

function subtitulo(p: any){
  if(p.at) return diaHora(p.at)
  if(p.deadline) return 'Aguardando · prazo até ' + diaMes(p.deadline)
  return p.hint
}

function selo(d: any){
  if(d.status == 'EM_MEDIACAO') return 'Mediação · nível ' + d.escalationLevel
  return SITUACOES[d.status] || d.status
}

export default function DetalheDisputa(){
  const router = useRouter()
  const params = useLocalSearchParams()
  const id = Array.isArray(params.id) ? params.id[0] : params.id

  const [disputa, setDisputa] = useState<any>(null)
  const [pedido, setPedido] = useState<any>(null)
  const [carregando, setCarregando] = useState(true)
  const [atualizando, setAtualizando] = useState(false)
  const [erro, setErro] = useState('')
  const [modal, setModal] = useState(false)
  const [texto, setTexto] = useState('')
  const [enviando, setEnviando] = useState(false)
  const [erroModal, setErroModal] = useState('')
  const [aviso, setAviso] = useState('')
  const [escolhendo, setEscolhendo] = useState(false)
  const travado = useRef(false)
  const escolhendoAgora = useRef(false)

  async function carregar(){
    if(!id || !/^[A-Za-z0-9-]+$/.test(id)){
      setErro('Essa disputa não existe ou não é sua.')
      setCarregando(false)
      return
    }
    try{
      const res = await chamar('/disputes/' + id)
      const dados = await lerResposta(res)
      if(res.ok){
        try{
          const resPedido = await chamar('/orders/' + dados.orderId)
          if(resPedido.ok) setPedido(await lerResposta(resPedido))
        }catch(e){}
        setDisputa(dados)
        setErro('')
      }else setErro(res.status == 404 ? 'Essa disputa não existe ou não é sua.' : (dados.detail || 'Não deu para abrir a disputa.'))
    }catch(e){
      setErro('Sem conexão. Confira a internet.')
    }
    setCarregando(false)
    setAtualizando(false)
  }

  useEffect(()=>{
    carregar()
  },[id])

  function fechar(){
    if(enviando) return
    setModal(false)
    setErroModal('')
  }

  async function mandar(corpo: any){
    if(travado.current) return
    travado.current = true
    setEnviando(true)
    setErroModal('')
    try{
      const res = await chamar('/disputes/' + id + '/evidences', {method: 'POST', body: JSON.stringify(corpo)})
      const dados = await lerResposta(res)
      if(res.ok){
        const nova = {id: dados.id, kind: dados.kind || corpo.kind, tag: corpo.tag || null, text: corpo.text || null, url: corpo.url || null, submittedBy: null, createdAt: dados.createdAt}
        setDisputa((d: any)=> ({...d, evidences: [...(d.evidences || []), nova]}))
        setTexto('')
        setModal(false)
        setAviso('Evidência enviada ao moderador.')
      }else if(res.status == 413){
        setErroModal('O vídeo passa de 50 MB. Escolha um menor.')
      }else{
        setErroModal(dados.detail || 'Não deu para enviar a evidência.')
      }
    }catch(e){
      setErroModal('Sem conexão. A evidência não foi enviada.')
    }
    travado.current = false
    setEnviando(false)
  }

  async function mandarVideo(){
    if(escolhendoAgora.current || travado.current) return
    escolhendoAgora.current = true
    setEscolhendo(true)
    setErroModal('')
    let r: any
    try{
      r = await escolherVideo()
    }catch(e){
      r = {erro: 'Não deu para abrir os vídeos.'}
    }
    escolhendoAgora.current = false
    setEscolhendo(false)
    if(r.cancelado) return
    if(r.erro){
      setErroModal(r.erro)
      return
    }
    travado.current = true
    setEnviando(true)
    let enviado: any = null
    try{
      enviado = await enviarVideo(r.video)
    }catch(e: any){
      setErroModal(e.message || 'Não deu para enviar o vídeo.')
    }
    travado.current = false
    setEnviando(false)
    if(enviado) await mandar(corpoDoVideo(r.video, enviado))
  }

  function mandarRelato(){
    if(texto.trim().length < 10){
      setErroModal('Escreva pelo menos 10 letras.')
      return
    }
    mandar({kind: 'TEXT', tag: 'RELATO', text: texto.trim()})
  }

  const topo = (
    <View style={styles.topo}>
      <TouchableOpacity style={styles.botaoicone} onPress={()=> router.back()} accessibilityRole="button" accessibilityLabel="Voltar" hitSlop={8}>
        <Ionicons name="chevron-back" size={18} color={cores.branco}/>
      </TouchableOpacity>
      <Text style={styles.titulotopo} accessibilityRole="header">{disputa ? 'Disputa nº ' + disputa.number : 'Disputa'}</Text>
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

  if(!disputa){
    return (
      <View style={styles.container}>
        {topo}
        <View style={styles.vazio}>
          <Ionicons name="alert-circle-outline" size={32} color={cores.cinza}/>
          <Text style={styles.textovazio} accessibilityLiveRegion="polite">{erro}</Text>
          <TouchableOpacity style={styles.botao} onPress={()=>{ setCarregando(true); carregar() }} accessibilityRole="button">
            <Text style={styles.textobotao}>Tentar de novo</Text>
          </TouchableOpacity>
          <TouchableOpacity style={styles.botaosecundario} onPress={()=> router.back()} accessibilityRole="button">
            <Text style={styles.textobranco}>Voltar</Text>
          </TouchableOpacity>
        </View>
      </View>
    )
  }

  const d = disputa
  const encerrada = ENCERRADAS.indexOf(d.status) >= 0
  const linha = passos(d)
  const resposta = doVendedor(d).find((e: any)=> e.kind == 'TEXT' && e.tag != 'SERIAL')
  const respondeu = doVendedor(d).length > 0

  return (
    <View style={styles.container}>
      {topo}
      <ScrollView testID="disputa" contentContainerStyle={{padding:24, gap:16, paddingBottom:40}} refreshControl={<RefreshControl refreshing={atualizando} onRefresh={()=>{ setAtualizando(true); carregar() }} tintColor={cores.verde}/>}>
        {erro ? <Text style={styles.erro} accessibilityLiveRegion="polite">Não deu para atualizar. Puxe para tentar de novo.</Text> : null}
        <View style={styles.card}>
          <View style={styles.linhaentre}>
            <Text style={styles.caption}>Aberta em {diaMes(d.createdAt)}</Text>
            <View style={styles.selo}>
              <Text style={styles.textoselo}>{selo(d)}</Text>
            </View>
          </View>
          {pedido ? <Text style={styles.titulogrande} numberOfLines={2}>{pedido.offerTitle}</Text> : null}
          {pedido ? (
            <View style={styles.linhaentre}>
              <Text style={styles.caption}>Pedido nº {pedido.number}</Text>
              <Text style={styles.preco}>R$ {reais(pedido.amountCents)}</Text>
            </View>
          ) : null}
        </View>

        {!encerrada ? (
          <View style={styles.prazo}>
            <Ionicons name="calendar-outline" size={20} color={cores.verde}/>
            <Text style={[styles.caption, {flex:1}]}>O moderador decide até <Text style={styles.destaque}>{diaHoraCurta(d.moderatorDeadline)}</Text>. O estorno exige dois moderadores.</Text>
          </View>
        ) : null}

        <View style={styles.card}>
          {linha.map((p: any, i: number)=>{
            const ultimo = i == linha.length - 1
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

        <View style={styles.alegacao}>
          <Text style={styles.caption}>Você alega</Text>
          <Text style={styles.titulo}>{TIPOS[d.type] || d.type}</Text>
        </View>
        <View style={{gap:4}}>
          <Text style={styles.caption}>Vendedor responde</Text>
          <Text style={[styles.titulo, !respondeu && {color:cores.cinza}]}>{resposta ? resposta.text : respondeu ? 'Enviou evidências' : 'Ainda não respondeu'}</Text>
        </View>

        {d.requestTechnician ? (
          <View style={styles.aviso}>
            <Ionicons name="construct-outline" size={16} color={cores.cinza}/>
            <Text style={[styles.caption, {flex:1}]}>Você pediu laudo de Técnico Parceiro.</Text>
          </View>
        ) : null}

        <View style={styles.chips}>
          <View style={styles.chip}>
            <Text style={styles.textochip}>Relato</Text>
          </View>
          {(d.evidences || []).map((e: any, i: number)=> (
            <View key={i + '-' + e.id} style={styles.chip}>
              <Text style={styles.textochip}>{rotulo(e)}</Text>
            </View>
          ))}
        </View>

        {aviso ? <Text style={styles.ok} accessibilityLiveRegion="polite">{aviso}</Text> : null}
      </ScrollView>

      <View style={styles.rodape}>
        <TouchableOpacity style={[styles.botaosecundario, {flex:1}, encerrada && {opacity:0.4}]} onPress={()=>{ setAviso(''); setModal(true) }} disabled={encerrada} accessibilityRole="button" accessibilityLabel="Enviar evidência" accessibilityState={{disabled: encerrada}}>
          <Text style={styles.textobranco}>Enviar evidência</Text>
        </TouchableOpacity>
        <TouchableOpacity style={[styles.botao, {flex:1, flexDirection:'row', gap:8}]} onPress={()=> router.push('/chat')} accessibilityRole="button" accessibilityLabel="Ver mensagens">
          <Ionicons name="chatbubble-outline" size={18} color={cores.fundo}/>
          <Text style={styles.textobotao}>Ver mensagens</Text>
        </TouchableOpacity>
      </View>

      <Modal visible={modal} transparent animationType="fade" onRequestClose={fechar}>
        <KeyboardAvoidingView style={styles.fundomodal} behavior={Platform.OS == 'ios' ? 'padding' : undefined}>
          <View style={styles.caixa}>
            <Text style={styles.titulogrande}>Nova evidência</Text>
            <Text style={styles.caption}>Ela vai direto para o moderador. Não informe telefone, e-mail ou endereço.</Text>
            <TouchableOpacity style={[styles.botaosecundario, {flexDirection:'row', gap:8}]} onPress={mandarVideo} disabled={enviando || escolhendo} accessibilityRole="button" accessibilityLabel="Escolher vídeo" accessibilityState={{disabled: enviando || escolhendo, busy: escolhendo}}>
              {escolhendo ? <ActivityIndicator size="small" color={cores.verde}/> : <Ionicons name="camera-outline" size={18} color={cores.branco}/>}
              <Text style={styles.textobranco}>Vídeo de até 30 s</Text>
            </TouchableOpacity>
            <TextInput
              style={styles.input}
              value={texto}
              onChangeText={(t)=>{ setTexto(t); setErroModal('') }}
              placeholder="Ou escreva o que aconteceu"
              placeholderTextColor={cores.placeholder}
              maxLength={1000}
              multiline
              accessibilityLabel="Nova evidência por escrito"
            />
            {erroModal ? <Text style={styles.erro} accessibilityLiveRegion="polite">{erroModal}</Text> : null}
            <View style={styles.linha}>
              <TouchableOpacity style={[styles.botaosecundario, {flex:1}]} onPress={fechar} accessibilityRole="button">
                <Text style={styles.textobranco}>Cancelar</Text>
              </TouchableOpacity>
              <TouchableOpacity style={[styles.botao, {flex:1}, enviando && {opacity:0.4}]} onPress={mandarRelato} disabled={enviando} accessibilityRole="button" accessibilityLabel="Enviar relato" accessibilityState={{disabled: enviando, busy: enviando}}>
                {enviando ? <ActivityIndicator color={cores.fundo}/> : <Text style={styles.textobotao}>Enviar relato</Text>}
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
  topo:           {flexDirection:'row', alignItems:'center', justifyContent:'space-between', paddingHorizontal:24, paddingBottom:8},
  botaoicone:     {width:40, height:40, borderRadius:12, borderWidth:1, borderColor:cores.borda, alignItems:'center', justifyContent:'center'},
  titulotopo:     {fontFamily:fontes.titulo, fontSize:18, color:cores.branco},
  card:           {gap:6, padding:14, borderRadius:12, borderWidth:1, borderColor:cores.borda, backgroundColor:cores.card},
  linhaentre:     {flexDirection:'row', alignItems:'center', justifyContent:'space-between', gap:8},
  selo:           {paddingHorizontal:10, paddingVertical:4, borderRadius:999, backgroundColor:cores.verdeForte},
  textoselo:      {fontFamily:fontes.textoMedio, fontSize:11, color:cores.verde},
  titulogrande:   {fontFamily:fontes.titulo, fontSize:16, color:cores.branco},
  preco:          {fontFamily:fontes.titulo, fontSize:18, color:cores.verde},
  titulo:         {fontFamily:fontes.textoForte, fontSize:15, color:cores.branco},
  caption:        {fontFamily:fontes.texto, fontSize:13, color:cores.cinza},
  destaque:       {fontFamily:fontes.textoForte, color:cores.branco},
  prazo:          {flexDirection:'row', gap:12, padding:14, borderRadius:12, borderWidth:1, borderColor:cores.verdeForte, backgroundColor:cores.verdeFraco},
  passo:          {flexDirection:'row', gap:12},
  bolafeita:      {width:22, height:22, borderRadius:11, backgroundColor:cores.verde, alignItems:'center', justifyContent:'center'},
  bolaatual:      {width:22, height:22, borderRadius:11, borderWidth:2, borderColor:cores.verde, alignItems:'center', justifyContent:'center'},
  miolo:          {width:10, height:10, borderRadius:5, backgroundColor:cores.verde},
  bolavazia:      {width:22, height:22, borderRadius:11, borderWidth:2, borderColor:cores.borda},
  traco:          {width:2, flex:1, minHeight:20},
  alegacao:       {gap:4, paddingBottom:12, borderBottomWidth:1, borderBottomColor:cores.borda},
  aviso:          {flexDirection:'row', alignItems:'center', gap:8, padding:12, borderRadius:12, backgroundColor:cores.cinzaFraco},
  chips:          {flexDirection:'row', flexWrap:'wrap', gap:8},
  chip:           {paddingHorizontal:12, paddingVertical:8, borderRadius:999, backgroundColor:cores.verdeForte},
  textochip:      {fontFamily:fontes.textoMedio, fontSize:13, color:cores.verde},
  ok:             {fontFamily:fontes.textoMedio, fontSize:13, color:cores.verde},
  erro:           {fontFamily:fontes.textoMedio, fontSize:13, color:cores.vermelho},
  rodape:         {flexDirection:'row', gap:10, paddingHorizontal:24, paddingTop:12, paddingBottom:34, borderTopWidth:1, borderTopColor:cores.borda, backgroundColor:cores.fundo},
  botao:          {height:52, paddingHorizontal:18, borderRadius:12, backgroundColor:cores.verde, alignItems:'center', justifyContent:'center'},
  textobotao:     {fontFamily:fontes.textoForte, fontSize:15, color:cores.fundo},
  botaosecundario:{height:52, paddingHorizontal:18, borderRadius:12, borderWidth:1, borderColor:cores.borda, alignItems:'center', justifyContent:'center'},
  textobranco:    {fontFamily:fontes.textoForte, fontSize:15, color:cores.branco},
  linha:          {flexDirection:'row', gap:10},
  input:          {minHeight:80, padding:14, borderRadius:12, borderWidth:1, borderColor:cores.borda, backgroundColor:cores.campo, color:cores.branco, fontFamily:fontes.texto, fontSize:15, textAlignVertical:'top'},
  fundomodal:     {flex:1, backgroundColor:cores.fundoModal, justifyContent:'flex-end'},
  caixa:          {gap:12, padding:24, paddingBottom:34, borderTopLeftRadius:20, borderTopRightRadius:20, backgroundColor:cores.fundo, borderWidth:1, borderColor:cores.borda},
  vazio:          {alignItems:'center', gap:12, marginTop:60, paddingHorizontal:24},
  textovazio:     {fontFamily:fontes.texto, fontSize:14, color:cores.cinza, textAlign:'center'},
})

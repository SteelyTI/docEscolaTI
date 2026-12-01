import { StyleSheet, Text, View, TextInput, ScrollView, TouchableOpacity, ActivityIndicator, KeyboardAvoidingView, Platform } from 'react-native'
import { useState, useEffect, useRef } from 'react'
import { useRouter, useLocalSearchParams } from 'expo-router'
import Ionicons from '@expo/vector-icons/Ionicons'
import { reais } from '../../../src/RascunhoContext'
import { chamar, lerResposta } from '../../../src/api'
import { verificarQr, ehErroDeRede } from '../../../src/qr'
import { confirmarEntrega, confirmarComPin, situacaoEntrega, mensagemErro, pegarLido } from '../../../src/entrega'
import { enviarFila } from '../../../src/sincronizar'
import { useSessao } from '../../../src/SessaoContext'
import { cores, fontes } from '../../../src/cores'

function dia(data: string){
  if(!data) return ''
  const d = new Date(data)
  return String(d.getDate()).padStart(2, '0') + '/' + String(d.getMonth() + 1).padStart(2, '0')
}

function Item({marcado, texto, aoMudar}: any){
  return (
    <TouchableOpacity style={[styles.opcao, marcado && styles.opcaoon]} onPress={aoMudar} accessibilityRole="checkbox" accessibilityLabel={texto} accessibilityState={{checked: marcado}}>
      <View style={[styles.caixa, marcado && {backgroundColor:cores.verde, borderColor:cores.verde}]}>
        {marcado ? <Ionicons name="checkmark" size={14} color={cores.fundo}/> : null}
      </View>
      <Text style={[styles.caption, {flex:1, color:cores.branco}]}>{texto}</Text>
    </TouchableOpacity>
  )
}

export default function ConfirmarEntrega(){
  const router = useRouter()
  const params = useLocalSearchParams()
  const id = (Array.isArray(params.id) ? params.id[0] : params.id) || ''
  const {usuario} = useSessao()

  const [pedido, setPedido] = useState<any>(null)
  const [situacao, setSituacao] = useState<any>(null)
  const [qrOk, setQrOk] = useState<any>(null)
  const [erroQr, setErroQr] = useState('')
  const [pin, setPin] = useState('')
  const [serial, setSerial] = useState(false)
  const [testado, setTestado] = useState(false)
  const [carregando, setCarregando] = useState(true)
  const [enviando, setEnviando] = useState(false)
  const [erro, setErro] = useState('')
  const [resultado, setResultado] = useState<any>(null)
  const [avisoFila, setAvisoFila] = useState('')
  const [token] = useState(()=> pegarLido(id))
  const montado = useRef(true)
  const travado = useRef(false)

  async function lerSituacao(){
    const s = await situacaoEntrega(id)
    if(montado.current) setSituacao(s)
  }

  async function buscarPedido(){
    const res = await chamar('/orders/' + id)
    const dados = await lerResposta(res)
    if(res.ok && montado.current) setPedido(dados)
  }

  async function conferirToken(){
    if(!token) return
    try{
      const r = await verificarQr(token, id, usuario ? usuario.id : '')
      if(montado.current) setQrOk(r)
    }catch(e: any){
      if(montado.current) setErroQr(e.message)
    }
  }

  async function carregar(){
    if(!id || !/^[A-Za-z0-9-]+$/.test(id)){
      setErro('Pedido não encontrado.')
      setCarregando(false)
      return
    }
    buscarPedido().catch((e: any)=>{
      if(!ehErroDeRede(e)) console.warn('não deu para abrir o pedido: ' + e.message)
    })
    const r: any[] = await Promise.allSettled([conferirToken(), lerSituacao()])
    if(r[1].status == 'rejected' && montado.current) setErro('Não deu para ler a fila do aparelho: ' + (r[1].reason && r[1].reason.message ? r[1].reason.message : 'erro desconhecido'))
    if(montado.current) setCarregando(false)
  }

  useEffect(()=>{
    montado.current = true
    carregar()
    return ()=>{ montado.current = false }
  },[id])

  async function confirmar(){
    if(travado.current) return
    setErro('')
    if(!serial || !testado){
      setErro('Marque os dois itens da vistoria antes de confirmar.')
      return
    }
    if(!qrOk && pin.replace(/\D/g, '').length == 0){
      setErro('Leia o QR do comprador ou digite o token presencial.')
      return
    }
    travado.current = true
    setEnviando(true)
    try{
      const checklist = {serial: serial, testado: testado}
      const r = qrOk ? await confirmarEntrega(token, id, usuario ? usuario.id : '', checklist) : await confirmarComPin(id, pin, checklist)
      if(montado.current) setResultado(r)
    }catch(e: any){
      if(montado.current) setErro(e.message || 'Não deu para confirmar a entrega.')
    }
    try{
      await lerSituacao()
    }catch(e: any){
      if(montado.current) setErro('Não deu para ler a fila do aparelho: ' + e.message)
    }
    travado.current = false
    if(montado.current) setEnviando(false)
  }

  async function enviarAgora(){
    if(travado.current) return
    travado.current = true
    setEnviando(true)
    setAvisoFila('')
    try{
      const r = await enviarFila({forcar: true})
      await lerSituacao()
      let texto = ''
      if(r.sessao) texto = 'Sua sessão expirou. Entre de novo para enviar a confirmação.'
      else if(r.semRede) texto = 'Ainda sem internet. A confirmação continua guardada no aparelho.'
      else if(r.proximaTentativaEm) texto = 'O servidor não respondeu. Próxima tentativa em ' + Math.max(1, Math.ceil((r.proximaTentativaEm - Date.now()) / 1000)) + ' s.'
      if(montado.current) setAvisoFila(texto)
    }catch(e: any){
      if(montado.current) setAvisoFila('Não deu para enviar agora: ' + (e.message || 'erro desconhecido'))
    }
    travado.current = false
    if(montado.current) setEnviando(false)
  }

  const topo = (
    <View style={styles.topo}>
      <TouchableOpacity style={styles.botaoicone} onPress={()=> router.back()} accessibilityRole="button" accessibilityLabel="Voltar" hitSlop={8}>
        <Ionicons name="chevron-back" size={18} color={cores.branco}/>
      </TouchableOpacity>
      <Text style={styles.titulotopo}>Confirmar entrega</Text>
      <View style={{width:40}}/>
    </View>
  )

  if(carregando){
    return (
      <View style={styles.container}>
        {topo}
        <ActivityIndicator color={cores.verde} style={{marginTop:40}}/>
      </View>
    )
  }

  const confirmado = situacao && situacao.confirmado && situacao.confirmado.status ? situacao.confirmado : null
  const pendente = situacao ? situacao.pendente : null
  const erroFila = situacao && situacao.erro && situacao.erro.code ? situacao.erro : null
  const fechado = !!confirmado || !!pendente

  return (
    <KeyboardAvoidingView style={styles.container} behavior={Platform.OS == 'ios' ? 'padding' : undefined}>
      {topo}
      <ScrollView contentContainerStyle={{padding:24, paddingTop:8, gap:12, paddingBottom:40}} keyboardShouldPersistTaps="handled">
        <View style={[styles.card, styles.linha]}>
          <View style={styles.foto}>
            <Ionicons name="hardware-chip-outline" size={22} color={cores.verde}/>
          </View>
          <View style={{flex:1, gap:2}}>
            <Text style={styles.rotulo}>{pedido ? pedido.offerTitle : 'Pedido ' + id}</Text>
            {pedido ? <Text style={styles.caption}>#{pedido.number} · <Text style={{color:cores.verde}}>R$ {reais(pedido.amountCents)}</Text></Text> : null}
          </View>
          <View style={styles.selo}>
            <Ionicons name="lock-closed-outline" size={12} color={cores.verde}/>
            <Text style={styles.textoselo}>Protegido</Text>
          </View>
        </View>

        {confirmado ? (
          <View style={[styles.info, {borderColor:cores.verde, backgroundColor:cores.verdeFraco}]} accessibilityLiveRegion="polite">
            <Ionicons name="checkmark-circle-outline" size={20} color={cores.verde}/>
            <View style={{flex:1, gap:2}}>
              <Text style={styles.rotulo}>Entrega confirmada</Text>
              <Text style={[styles.caption, {color:cores.verdeEsg}]}>O valor está em custódia{confirmado.custodyReleasesAt ? ' até ' + dia(confirmado.custodyReleasesAt) : ''}. Ele só vai para você se o comprador não abrir devolução ou disputa em 7 dias a partir desta confirmação.</Text>
            </View>
          </View>
        ) : null}

        {pendente ? (
          <View style={styles.aviso} accessibilityLiveRegion="polite">
            <Ionicons name="cloud-offline-outline" size={18} color={cores.cinza}/>
            <View style={{flex:1, gap:6}}>
              <Text style={styles.rotulo}>Confirmação guardada no aparelho</Text>
              <Text style={styles.caption}>Sem internet agora. Ela vai ser enviada sozinha quando o sinal voltar.{pendente.tentativas > 0 ? ' Tentativas: ' + pendente.tentativas + '.' : ''}</Text>
              <TouchableOpacity onPress={enviarAgora} disabled={enviando} accessibilityRole="button" hitSlop={8}>
                <Text style={[styles.rotulo, {color:cores.verde}]}>Enviar agora</Text>
              </TouchableOpacity>
              {avisoFila ? <Text style={styles.caption} accessibilityLiveRegion="polite">{avisoFila}</Text> : null}
            </View>
          </View>
        ) : null}

        {erroFila && !confirmado && !pendente ? (
          <View style={[styles.info, {borderColor:cores.vermelho, backgroundColor:cores.vermelhoFraco}]} accessibilityLiveRegion="polite">
            <Ionicons name="alert-circle-outline" size={18} color={cores.vermelho}/>
            <View style={{flex:1, gap:2}}>
              <Text style={styles.rotulo}>O servidor recusou a confirmação</Text>
              <Text style={[styles.caption, {color:cores.branco}]}>{mensagemErro(erroFila)}</Text>
            </View>
          </View>
        ) : null}

        {!fechado ? (
          <View style={[styles.card, {gap:10}]}>
            {qrOk ? (
              <View style={styles.linha}>
                <View style={[styles.foto, {borderColor:cores.verde, borderWidth:1.5}]}>
                  <Ionicons name="qr-code-outline" size={24} color={cores.verde}/>
                </View>
                <View style={{flex:1, gap:2}}>
                  <Text style={styles.etapa}>QR DO COMPRADOR VÁLIDO</Text>
                  <Text style={styles.caption}>Assinatura conferida no aparelho em {Math.max(1, Math.round(qrOk.ms))} ms</Text>
                </View>
              </View>
            ) : (
              <View style={{gap:8}}>
                {erroQr ? <Text style={styles.erro} accessibilityLiveRegion="polite">{erroQr}</Text> : null}
                {!token ? <Text style={styles.caption}>Nenhum QR lido ainda. Volte ao scanner para ler o QR do comprador ou digite o token presencial.</Text> : null}
                <TouchableOpacity style={[styles.botaosecundario, {height:44}]} onPress={()=> router.push('/entrega/scanner/' + id)} accessibilityRole="button" accessibilityLabel="Escanear QR Code do comprador">
                  <View style={styles.linha}>
                    <Ionicons name="scan-outline" size={16} color={cores.branco}/>
                    <Text style={styles.textobranco}>Escanear QR Code do comprador</Text>
                  </View>
                </TouchableOpacity>
                <Text style={styles.caption}>TOKEN DE LIBERAÇÃO PRESENCIAL</Text>
                <TextInput
                  style={styles.input}
                  value={pin}
                  onChangeText={(t)=>{ setPin(t.replace(/\D/g, '')); setErro('') }}
                  keyboardType="number-pad"
                  maxLength={6}
                  placeholder="849210"
                  placeholderTextColor={cores.placeholder}
                  accessibilityLabel="Token presencial"
                />
                <Text style={styles.caption}>Peça os 6 números ao comprador. O token digitado só funciona com internet.</Text>
              </View>
            )}
          </View>
        ) : null}

        {!fechado ? (
          <View style={{gap:8}}>
            <Text style={styles.rotulo}>Checklist de vistoria presencial <Text style={{color:cores.vermelho}}>*</Text></Text>
            <Item marcado={serial} texto="Número de série (S/N) igual ao laudo IA" aoMudar={()=>{ setSerial(!serial); setErro('') }}/>
            <Item marcado={testado} texto="Hardware testado e funcionando sem artefatos" aoMudar={()=>{ setTestado(!testado); setErro('') }}/>
          </View>
        ) : null}

        {erro ? <Text style={styles.erro} accessibilityLiveRegion="polite">{erro}</Text> : null}

        {resultado && resultado.estado == 'NA_FILA' && !pendente ? (
          <Text style={styles.caption}>Confirmação guardada. Vai ser enviada quando a internet voltar.</Text>
        ) : null}

        <View style={styles.info}>
          <Ionicons name="shield-checkmark-outline" size={18} color={cores.verde}/>
          <Text style={[styles.caption, {flex:1, color:cores.branco}]}>Ao confirmar, o valor fica em custódia por 7 dias a partir desta confirmação. Ele só é liberado ao vendedor se o comprador não abrir devolução ou disputa nesse prazo.</Text>
        </View>
      </ScrollView>

      <View style={styles.rodape}>
        <TouchableOpacity style={styles.botaosecundario} onPress={()=> router.push('/disputa/abrir/' + id)} accessibilityRole="button">
          <Text style={styles.textobranco}>Abrir disputa</Text>
        </TouchableOpacity>
        {fechado ? (
          <TouchableOpacity style={[styles.botao, {flex:1}]} onPress={()=> router.dismissTo('/pedidos/' + id)} accessibilityRole="button">
            <Text style={styles.textobotao}>Voltar ao pedido</Text>
          </TouchableOpacity>
        ) : (
          <TouchableOpacity style={[styles.botao, {flex:1}, enviando && {opacity:0.4}]} onPress={confirmar} disabled={enviando} accessibilityRole="button" accessibilityLabel="Confirmar entrega" accessibilityState={{disabled: enviando, busy: enviando}}>
            {enviando ? <ActivityIndicator color={cores.fundo}/> : (
              <View style={styles.linha}>
                <Ionicons name="lock-closed-outline" size={18} color={cores.fundo}/>
                <Text style={styles.textobotao}>Confirmar entrega</Text>
              </View>
            )}
          </TouchableOpacity>
        )}
      </View>
    </KeyboardAvoidingView>
  )
}

const styles = StyleSheet.create({
  container:      {flex:1, backgroundColor:cores.fundo, paddingTop:42},
  topo:           {flexDirection:'row', alignItems:'center', justifyContent:'space-between', paddingHorizontal:24, paddingBottom:8},
  botaoicone:     {width:40, height:40, borderRadius:12, borderWidth:1, borderColor:cores.borda, alignItems:'center', justifyContent:'center'},
  titulotopo:     {fontFamily:fontes.textoForte, fontSize:16, color:cores.branco},
  card:           {padding:14, borderRadius:12, borderWidth:1, borderColor:cores.borda, backgroundColor:cores.card},
  foto:           {width:46, height:46, borderRadius:10, backgroundColor:cores.verdeFraco, alignItems:'center', justifyContent:'center'},
  selo:           {flexDirection:'row', alignItems:'center', gap:4, paddingHorizontal:8, paddingVertical:4, borderRadius:999, backgroundColor:cores.verdeMedio},
  textoselo:      {fontFamily:fontes.textoMedio, fontSize:11, color:cores.verde},
  etapa:          {fontFamily:fontes.textoMedio, fontSize:11, color:cores.verde, letterSpacing:0.6},
  rotulo:         {fontFamily:fontes.textoForte, fontSize:14, color:cores.branco},
  caption:        {fontFamily:fontes.texto, fontSize:13, color:cores.cinza},
  linha:          {flexDirection:'row', alignItems:'center', gap:10},
  info:           {flexDirection:'row', alignItems:'center', gap:10, padding:12, borderRadius:12, borderWidth:1, borderColor:cores.borda, backgroundColor:cores.card},
  aviso:          {flexDirection:'row', alignItems:'flex-start', gap:8, padding:12, borderRadius:12, backgroundColor:cores.cinzaFraco},
  opcao:          {flexDirection:'row', alignItems:'center', gap:10, minHeight:44, paddingHorizontal:12, paddingVertical:10, borderRadius:12, borderWidth:1, borderColor:cores.borda, backgroundColor:cores.campo},
  opcaoon:        {borderColor:cores.verde, backgroundColor:cores.verdeFraco},
  caixa:          {width:20, height:20, borderRadius:6, borderWidth:1, borderColor:cores.borda, alignItems:'center', justifyContent:'center'},
  input:          {minHeight:52, paddingHorizontal:16, borderRadius:12, borderWidth:1, borderColor:cores.borda, backgroundColor:cores.campo, color:cores.verde, fontFamily:fontes.titulo, fontSize:24, letterSpacing:6},
  erro:           {fontFamily:fontes.textoMedio, fontSize:13, color:cores.vermelho},
  rodape:         {flexDirection:'row', gap:10, paddingHorizontal:24, paddingTop:12, paddingBottom:34, borderTopWidth:1, borderTopColor:cores.borda, backgroundColor:cores.fundo},
  botao:          {height:52, paddingHorizontal:18, borderRadius:12, backgroundColor:cores.verde, alignItems:'center', justifyContent:'center'},
  textobotao:     {fontFamily:fontes.textoForte, fontSize:15, color:cores.fundo},
  botaosecundario:{height:52, paddingHorizontal:18, borderRadius:12, borderWidth:1, borderColor:cores.borda, alignItems:'center', justifyContent:'center'},
  textobranco:    {fontFamily:fontes.textoForte, fontSize:15, color:cores.branco},
})

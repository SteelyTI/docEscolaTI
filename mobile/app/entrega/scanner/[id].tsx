import { StyleSheet, Text, View, TextInput, ScrollView, TouchableOpacity, ActivityIndicator, KeyboardAvoidingView, Platform, Linking } from 'react-native'
import { useState, useEffect, useRef, useCallback } from 'react'
import { useRouter, useLocalSearchParams, useFocusEffect, useIsFocused } from 'expo-router'
import Ionicons from '@expo/vector-icons/Ionicons'
import { CameraView, useCameraPermissions } from 'expo-camera'
import { verificarQr } from '../../../src/qr'
import { guardarLido } from '../../../src/entrega'
import { useSessao } from '../../../src/SessaoContext'
import { USAR_MOCK } from '../../../src/api'
import { emitirToken } from '../../../src/mockEntrega'
import { cores, fontes } from '../../../src/cores'

export default function Scanner(){
  const router = useRouter()
  const params = useLocalSearchParams()
  const id = (Array.isArray(params.id) ? params.id[0] : params.id) || ''
  const {usuario} = useSessao()
  const [permissao, pedirPermissao] = useCameraPermissions()
  const focado = useIsFocused()

  const [codigo, setCodigo] = useState('')
  const [validando, setValidando] = useState(false)
  const [erro, setErro] = useState('')
  const [ok, setOk] = useState('')
  const ultimo = useRef('')
  const montado = useRef(true)

  useEffect(()=>{
    montado.current = true
    return ()=>{ montado.current = false }
  },[])

  useFocusEffect(useCallback(()=>{
    ultimo.current = ''
    setOk('')
    setErro('')
  },[]))

  async function validar(token: string){
    const limpo = String(token || '').trim()
    setErro('')
    setOk('')
    if(!limpo){
      setErro('Cole o código do QR do comprador.')
      return
    }
    if(!id || !/^[A-Za-z0-9-]+$/.test(id)){
      setErro('Pedido não encontrado.')
      return
    }
    if(validando) return
    setValidando(true)
    try{
      const {ms} = await verificarQr(limpo, id, usuario ? usuario.id : '')
      if(!montado.current) return
      setOk('QR válido, conferido em ' + Math.max(1, Math.round(ms)) + ' ms.')
      guardarLido(id, limpo)
      router.push('/entrega/confirmar/' + id)
    }catch(e: any){
      if(montado.current) setErro(e.message || 'Não deu para validar o QR Code.')
    }
    if(montado.current) setValidando(false)
  }

  function lido(resultado: any){
    const dados = resultado ? resultado.data : ''
    if(!dados || dados == ultimo.current || validando) return
    ultimo.current = dados
    validar(dados)
  }

  function lerDeNovo(){
    ultimo.current = ''
    setErro('')
    setOk('')
  }

  return (
    <KeyboardAvoidingView style={styles.container} behavior={Platform.OS == 'ios' ? 'padding' : undefined}>
      <View style={styles.topo}>
        <TouchableOpacity style={styles.botaoicone} onPress={()=> router.back()} accessibilityRole="button" accessibilityLabel="Voltar" hitSlop={8}>
          <Ionicons name="chevron-back" size={18} color={cores.branco}/>
        </TouchableOpacity>
        <Text style={styles.titulotopo}>Scanner</Text>
        <View style={{width:40}}/>
      </View>

      <ScrollView contentContainerStyle={{padding:24, paddingTop:8, gap:12, paddingBottom:40}} keyboardShouldPersistTaps="handled">
        <View style={styles.linha}>
          <TouchableOpacity style={styles.chip} onPress={()=> router.push('/anunciar/camera')} accessibilityRole="tab" accessibilityState={{selected: false}} accessibilityLabel="Etiqueta / Serial IA">
            <Ionicons name="barcode-outline" size={14} color={cores.cinza}/>
            <Text style={styles.textochip}>Etiqueta / Serial IA</Text>
          </TouchableOpacity>
          <View style={[styles.chip, styles.chipon]} accessible accessibilityRole="tab" accessibilityState={{selected: true}} accessibilityLabel="QR Code de entrega">
            <Ionicons name="qr-code-outline" size={14} color={cores.verde}/>
            <Text style={[styles.textochip, {color:cores.verde}]}>QR Code de entrega</Text>
          </View>
        </View>

        <View style={styles.camera}>
          {!permissao ? (
            <ActivityIndicator color={cores.verde}/>
          ) : !permissao.granted ? (
            <View style={{alignItems:'center', gap:10, padding:16}}>
              <Ionicons name="camera-outline" size={28} color={cores.cinza}/>
              <Text style={[styles.caption, {textAlign:'center'}]}>{permissao.canAskAgain == false ? 'A câmera está bloqueada para o Steely. Libere nos ajustes do aparelho para ler o QR do comprador.' : 'Precisamos da câmera para ler o QR do comprador.'}</Text>
              {permissao.canAskAgain == false ? (
                <TouchableOpacity style={styles.botaosecundario} onPress={()=> Linking.openSettings()} accessibilityRole="button" accessibilityHint="Abre os ajustes do aparelho para liberar a câmera">
                  <Text style={styles.textobranco}>Abrir ajustes</Text>
                </TouchableOpacity>
              ) : (
                <TouchableOpacity style={styles.botaosecundario} onPress={pedirPermissao} accessibilityRole="button">
                  <Text style={styles.textobranco}>Permitir câmera</Text>
                </TouchableOpacity>
              )}
            </View>
          ) : (
            <CameraView style={StyleSheet.absoluteFill} facing="back" barcodeScannerSettings={{barcodeTypes: ['qr']}} onBarcodeScanned={focado && !ok && !validando ? lido : undefined}/>
          )}
          <View style={styles.selo} pointerEvents="none">
            <Ionicons name="shield-checkmark-outline" size={13} color={cores.verde}/>
            <Text style={styles.textoselo}>Conferência offline Ed25519</Text>
          </View>
          <View style={styles.mira} pointerEvents="none"/>
          <Text style={[styles.caption, styles.dica]} pointerEvents="none">Aponte para o QR que o comprador mostra no celular</Text>
        </View>

        {validando ? (
          <View style={styles.info} accessibilityLiveRegion="polite">
            <ActivityIndicator color={cores.verde}/>
            <Text style={styles.caption}>Conferindo a assinatura do QR...</Text>
          </View>
        ) : null}

        {ok ? (
          <View style={[styles.info, {borderColor:cores.verde, backgroundColor:cores.verdeFraco}]} accessibilityLiveRegion="polite">
            <Ionicons name="checkmark-circle-outline" size={18} color={cores.verde}/>
            <Text style={[styles.caption, {flex:1, color:cores.verdeEsg}]}>{ok}</Text>
          </View>
        ) : null}

        {erro ? (
          <View style={[styles.info, {borderColor:cores.vermelho, backgroundColor:cores.vermelhoFraco}]}>
            <Ionicons name="alert-circle-outline" size={18} color={cores.vermelho}/>
            <View style={{flex:1, gap:6}}>
              <Text style={styles.erro} accessibilityLiveRegion="polite">{erro}</Text>
              <TouchableOpacity onPress={lerDeNovo} accessibilityRole="button" hitSlop={8}>
                <Text style={[styles.rotulo, {color:cores.verde}]}>Ler de novo</Text>
              </TouchableOpacity>
            </View>
          </View>
        ) : null}

        <View style={{gap:6}}>
          <Text style={styles.rotulo}>Não conseguiu ler? Cole o código</Text>
          <View style={styles.linha}>
            <TextInput
              style={[styles.input, {flex:1}]}
              value={codigo}
              onChangeText={(t)=>{ setCodigo(t); setErro('') }}
              placeholder="eyJhbGciOiJFZERTQSIs..."
              placeholderTextColor={cores.placeholder}
              autoCapitalize="none"
              autoCorrect={false}
              accessibilityLabel="Código do QR de entrega"
            />
            <TouchableOpacity style={[styles.botaosecundario, {height:44}]} onPress={()=> validar(codigo)} disabled={validando} accessibilityRole="button" accessibilityLabel="Validar código">
              <Text style={styles.textobranco}>Validar</Text>
            </TouchableOpacity>
          </View>
          {USAR_MOCK ? (
            <TouchableOpacity onPress={()=> setCodigo(emitirToken(id).token)} accessibilityRole="button" hitSlop={8}>
              <Text style={[styles.caption, {color:cores.verde}]}>Usar QR de teste do comprador (mock)</Text>
            </TouchableOpacity>
          ) : null}
        </View>

        <View style={styles.aviso}>
          <Ionicons name="cloud-offline-outline" size={16} color={cores.cinza}/>
          <Text style={[styles.caption, {flex:1}]}>A leitura funciona sem internet. A confirmação fica guardada no aparelho e é enviada quando o sinal voltar.</Text>
        </View>
      </ScrollView>

      <View style={styles.rodape}>
        <TouchableOpacity style={styles.botaosecundario} onPress={()=> router.push('/entrega/confirmar/' + id)} accessibilityRole="button">
          <Text style={styles.textobranco}>Digitar token</Text>
        </TouchableOpacity>
        <TouchableOpacity style={[styles.botao, {flex:1}, validando && {opacity:0.4}]} onPress={()=> validar(codigo)} disabled={validando} accessibilityRole="button" accessibilityLabel="Validar QR" accessibilityState={{disabled: validando, busy: validando}}>
          <Text style={styles.textobotao}>Validar QR</Text>
        </TouchableOpacity>
      </View>
    </KeyboardAvoidingView>
  )
}

const styles = StyleSheet.create({
  container:      {flex:1, backgroundColor:cores.fundo, paddingTop:42},
  topo:           {flexDirection:'row', alignItems:'center', justifyContent:'space-between', paddingHorizontal:24, paddingBottom:8},
  botaoicone:     {width:40, height:40, borderRadius:12, borderWidth:1, borderColor:cores.borda, alignItems:'center', justifyContent:'center'},
  titulotopo:     {fontFamily:fontes.textoForte, fontSize:16, color:cores.branco},
  linha:          {flexDirection:'row', alignItems:'center', gap:8},
  chip:           {flexDirection:'row', alignItems:'center', gap:6, minHeight:36, paddingHorizontal:12, borderRadius:999, borderWidth:1, borderColor:cores.borda, backgroundColor:cores.campo},
  chipon:         {borderColor:cores.verde, backgroundColor:cores.verdeMedio},
  textochip:      {fontFamily:fontes.textoMedio, fontSize:13, color:cores.cinza},
  camera:         {height:232, borderRadius:12, borderWidth:1, borderColor:cores.borda, backgroundColor:cores.fundoEscuro, overflow:'hidden', alignItems:'center', justifyContent:'center'},
  selo:           {position:'absolute', top:12, left:12, flexDirection:'row', alignItems:'center', gap:4, paddingHorizontal:10, paddingVertical:4, borderRadius:999, backgroundColor:cores.fundoModal},
  textoselo:      {fontFamily:fontes.textoMedio, fontSize:11, color:cores.verde},
  mira:           {position:'absolute', width:150, height:150, borderWidth:2, borderStyle:'dashed', borderColor:cores.verde, borderRadius:16},
  dica:           {position:'absolute', bottom:12, color:cores.branco},
  caption:        {fontFamily:fontes.texto, fontSize:13, color:cores.cinza},
  rotulo:         {fontFamily:fontes.textoForte, fontSize:14, color:cores.branco},
  info:           {flexDirection:'row', alignItems:'center', gap:10, padding:12, borderRadius:12, borderWidth:1, borderColor:cores.borda, backgroundColor:cores.card},
  aviso:          {flexDirection:'row', alignItems:'center', gap:8, padding:12, borderRadius:12, backgroundColor:cores.cinzaFraco},
  input:          {minHeight:44, paddingHorizontal:14, borderRadius:12, borderWidth:1, borderColor:cores.borda, backgroundColor:cores.campo, color:cores.branco, fontFamily:fontes.texto, fontSize:14},
  erro:           {fontFamily:fontes.textoMedio, fontSize:13, color:cores.vermelho},
  rodape:         {flexDirection:'row', gap:10, paddingHorizontal:24, paddingTop:12, paddingBottom:34, borderTopWidth:1, borderTopColor:cores.borda, backgroundColor:cores.fundo},
  botao:          {height:52, paddingHorizontal:18, borderRadius:12, backgroundColor:cores.verde, alignItems:'center', justifyContent:'center'},
  textobotao:     {fontFamily:fontes.textoForte, fontSize:15, color:cores.fundo},
  botaosecundario:{height:52, paddingHorizontal:18, borderRadius:12, borderWidth:1, borderColor:cores.borda, alignItems:'center', justifyContent:'center'},
  textobranco:    {fontFamily:fontes.textoForte, fontSize:15, color:cores.branco},
})

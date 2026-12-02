import { StyleSheet, Text, View, ScrollView, TouchableOpacity, TextInput, ActivityIndicator, KeyboardAvoidingView, Platform } from 'react-native'
import { useState, useRef } from 'react'
import { useRouter } from 'expo-router'
import Ionicons from '@expo/vector-icons/Ionicons'
import NetInfo from '@react-native-community/netinfo'
import * as Crypto from 'expo-crypto'
import { chamar, lerResposta, semRota, AINDA_NAO } from '../../src/api'
import { enviarFila } from '../../src/sincronizar'
import { useSessao } from '../../src/SessaoContext'
import { cores, fontes } from '../../src/cores'

export const BLOQUEIOS: any = {
  ACTIVE_ORDER_OR_ESCROW_BLOCKS_DELETION: 'Você tem um pedido em andamento, em custódia ou em disputa. Conclua o pedido antes de excluir a conta.',
  ACTIVE_AUCTION_BLOCKS_DELETION: 'Você está ganhando um leilão que ainda não acabou. Espere o fim do leilão pra excluir a conta.',
  NON_ZERO_COIN_BALANCE_BLOCKS_DELETION: 'Você ainda tem moedas na carteira. Use ou doe as moedas antes de excluir a conta.',
}

export default function ExcluirConta(){
  const router = useRouter()
  const {sair} = useSessao()

  const [confirmacao, setConfirmacao] = useState('')
  const [erro, setErro] = useState('')
  const [bloqueio, setBloqueio] = useState('')
  const [enviando, setEnviando] = useState(false)
  const chave = useRef('')

  async function excluir(){
    setErro('')
    setBloqueio('')
    if(confirmacao != 'EXCLUIR'){
      setErro('Digite EXCLUIR em letras maiúsculas.')
      return
    }
    setEnviando(true)
    if(!chave.current) chave.current = Crypto.randomUUID()
    try{
      const res = await chamar('/lgpd/solicitar-exclusao', {method: 'POST', headers: {'Idempotency-Key': chave.current}})
      const d = await lerResposta(res)
      if(res.status != 409 || d.code != 'IDEMPOTENCY_IN_PROGRESS') chave.current = ''
      if(res.ok){
        try{
          const rede = await NetInfo.fetch()
          if(rede.isConnected) await enviarFila()
        }catch(e){}
        const data = d.effectiveAt ? new Date(d.effectiveAt) : null
        if(data && !isNaN(data.getTime())) alert('Pedido de exclusão feito. Sua conta será apagada em ' + data.toLocaleDateString('pt-BR') + '. Até lá, é só entrar de novo pra reativar.')
        await sair()
        router.replace('/login')
        return
      }
      if(BLOQUEIOS[d.code]) setBloqueio(BLOQUEIOS[d.code])
      else if(semRota(res, d)) setErro(AINDA_NAO + ': o servidor ainda não recebe o pedido de exclusão.')
      else if(res.status == 401) setErro('Não deu pra confirmar sua sessão. Entre de novo na conta.')
      else setErro(d.detail || 'Não deu pra pedir a exclusão.')
    }catch(e){
      setErro('Sem conexão. Confira a internet.')
    }
    setEnviando(false)
  }

  return (
    <KeyboardAvoidingView style={styles.container} behavior={Platform.OS == 'ios' ? 'padding' : undefined}>
      <View style={styles.topo}>
        <TouchableOpacity style={styles.botaoicone} onPress={()=> router.back()} accessibilityRole="button" accessibilityLabel="Voltar" hitSlop={8}>
          <Ionicons name="chevron-back" size={16} color={cores.branco}/>
        </TouchableOpacity>
        <Text style={styles.titulotopo}>Excluir conta</Text>
        <View style={{width:32}}/>
      </View>

      <ScrollView contentContainerStyle={{padding:24, gap:12}} keyboardShouldPersistTaps="handled">
        <View style={styles.alerta}>
          <Ionicons name="warning-outline" size={20} color={cores.vermelho}/>
          <Text style={[styles.texto, {flex:1}]}>Sua conta fica 30 dias em carência. Se você entrar de novo nesse tempo, dá pra reativar a conta e a exclusão é cancelada. Depois disso seus dados são apagados de vez.</Text>
        </View>
        <Text style={styles.caption}>Não dá pra excluir com pedido em andamento, leilão que você está ganhando ou moedas na carteira. Os dados deste aparelho são apagados na hora.</Text>

        <Text style={styles.rotulo}>Digite EXCLUIR pra confirmar</Text>
        <TextInput style={styles.input} value={confirmacao} onChangeText={setConfirmacao} autoCapitalize="characters" autoCorrect={false} placeholder="EXCLUIR" placeholderTextColor={cores.placeholder} accessibilityLabel="Confirmação"/>

        {erro ? <Text style={styles.erro} accessibilityLiveRegion="polite">{erro}</Text> : null}

        {bloqueio ? (
          <View style={styles.caixabloqueio} accessibilityLiveRegion="polite">
            <Text style={styles.titulo}>Ainda não dá pra excluir</Text>
            <Text style={styles.texto}>{bloqueio}</Text>
          </View>
        ) : null}

        <TouchableOpacity style={styles.botao} onPress={excluir} disabled={enviando} accessibilityRole="button" accessibilityLabel="Solicitar exclusão">
          {enviando ? <ActivityIndicator color={cores.fundo}/> : <Text style={styles.textobotao}>Solicitar exclusão</Text>}
        </TouchableOpacity>
      </ScrollView>
    </KeyboardAvoidingView>
  )
}

const styles = StyleSheet.create({
  container:      {flex:1, backgroundColor:cores.fundo},
  topo:           {flexDirection:'row', alignItems:'center', justifyContent:'space-between', paddingHorizontal:24, paddingTop:42},
  botaoicone:     {width:32, height:32, borderWidth:1, borderColor:cores.borda, borderRadius:8, alignItems:'center', justifyContent:'center'},
  titulotopo:     {fontFamily:fontes.titulo, fontSize:18, color:cores.branco},
  alerta:         {flexDirection:'row', gap:10, padding:14, borderRadius:12, borderWidth:1, borderColor:cores.vermelho, backgroundColor:cores.vermelhoFraco},
  titulo:         {fontFamily:fontes.textoForte, fontSize:15, color:cores.branco},
  texto:          {fontFamily:fontes.texto, fontSize:14, lineHeight:20, color:cores.branco},
  caption:        {fontFamily:fontes.textoMedio, fontSize:11, lineHeight:15, color:cores.cinza},
  rotulo:         {fontFamily:fontes.texto, fontSize:13, color:cores.cinza, marginTop:6},
  input:          {minHeight:49, paddingHorizontal:16, borderRadius:12, borderWidth:1, borderColor:cores.borda, backgroundColor:cores.campo, color:cores.branco, fontFamily:fontes.texto, fontSize:15, letterSpacing:0},
  erro:           {fontFamily:fontes.texto, fontSize:13, color:cores.vermelho},
  caixabloqueio:  {gap:10, padding:14, borderRadius:12, borderWidth:1, borderColor:cores.borda, backgroundColor:cores.card},
  linha:          {flexDirection:'row', alignItems:'center'},
  botao:          {height:48, paddingHorizontal:18, borderRadius:12, backgroundColor:cores.vermelho, alignItems:'center', justifyContent:'center', marginTop:8},
  textobotao:     {fontFamily:fontes.textoForte, fontSize:15, color:cores.branco},
  botaosecundario:{height:48, paddingHorizontal:18, borderRadius:12, borderWidth:1, borderColor:cores.borda, alignItems:'center', justifyContent:'center', marginTop:8},
  textobranco:    {fontFamily:fontes.textoForte, fontSize:15, color:cores.branco},
})

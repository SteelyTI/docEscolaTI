import { StyleSheet, Text, View, TouchableOpacity, ActivityIndicator } from 'react-native'
import { useState, useEffect, useRef } from 'react'
import { useRouter, useLocalSearchParams } from 'expo-router'
import Ionicons from '@expo/vector-icons/Ionicons'
import { chamar, lerResposta } from '../../src/api'
import { lerInfo } from '../../src/banco'
import { useSessao } from '../../src/SessaoContext'
import { meuPapel } from '../../src/encontro'
import { cores, fontes } from '../../src/cores'

export const TEMPO_PEDIDO = 5000

function comTempo(promessa: Promise<any>, ms: number){
  let t: any = null
  const limite = new Promise((_, rejeitar)=>{
    t = setTimeout(()=> rejeitar(new TypeError('Network request failed: tempo esgotado')), ms)
  })
  return Promise.race([promessa, limite]).finally(()=> clearTimeout(t))
}

export default function Entrega(){
  const router = useRouter()
  const sessao = useSessao()
  const params = useLocalSearchParams()
  const id = (Array.isArray(params.id) ? params.id[0] : params.id) || ''
  const usuario = sessao ? sessao.usuario : null
  const eu = usuario ? usuario.id : ''

  const [erro, setErro] = useState('')
  const [escolher, setEscolher] = useState(false)
  const montado = useRef(true)

  async function decidir(){
    setErro('')
    setEscolher(false)
    if(!id || !/^[A-Za-z0-9-]+$/.test(id)){
      setErro('Pedido não encontrado.')
      return
    }
    try{
      const res: any = await comTempo(chamar('/orders/' + id), TEMPO_PEDIDO)
      const dados = await lerResposta(res)
      if(!montado.current) return
      if(!res.ok){
        setErro(dados.detail || 'Não deu para abrir o pedido.')
        return
      }
      if(dados.status != 'AWAITING_MEETUP'){
        setErro('Esse pedido não está esperando entrega.')
        return
      }
      const papel = meuPapel(dados, usuario)
      if(papel == 'SELLER') router.replace('/entrega/scanner/' + id)
      else if(papel == 'BUYER') router.replace('/entrega/qr/' + id)
      else setErro('Não deu para saber se você é o comprador ou o vendedor deste pedido.')
    }catch(e){
      const guardado = await lerInfo('qr:' + id).catch(()=> null)
      if(!montado.current) return
      if(guardado) router.replace('/entrega/qr/' + id)
      else setEscolher(true)
    }
  }

  useEffect(()=>{
    montado.current = true
    if(eu) decidir()
    return ()=>{ montado.current = false }
  },[id, eu])

  return (
    <View style={styles.container}>
      <View style={styles.topo}>
        <TouchableOpacity style={styles.botaoicone} onPress={()=> router.back()} accessibilityRole="button" accessibilityLabel="Voltar" hitSlop={8}>
          <Ionicons name="chevron-back" size={18} color={cores.branco}/>
        </TouchableOpacity>
        <Text style={styles.titulotopo}>Entrega</Text>
        <View style={{width:40}}/>
      </View>

      {!erro && !escolher ? <ActivityIndicator color={cores.verde} style={{marginTop:40}} accessibilityLabel="Abrindo a entrega"/> : null}

      {erro ? (
        <View style={styles.vazio}>
          <Text style={styles.textovazio} accessibilityLiveRegion="polite">{erro}</Text>
          <TouchableOpacity style={styles.botao} onPress={decidir} accessibilityRole="button">
            <Text style={styles.textobotao}>Tentar de novo</Text>
          </TouchableOpacity>
        </View>
      ) : null}

      {escolher ? (
        <View style={styles.vazio}>
          <Ionicons name="cloud-offline-outline" size={32} color={cores.cinza}/>
          <Text style={styles.textovazio} accessibilityLiveRegion="polite">Sem internet para abrir o pedido. Escolha o que você vai fazer no encontro.</Text>
          <TouchableOpacity style={[styles.botao, {alignSelf:'stretch'}]} onPress={()=> router.replace('/entrega/scanner/' + id)} accessibilityRole="button">
            <Text style={styles.textobotao}>Sou o vendedor: ler o QR</Text>
          </TouchableOpacity>
          <TouchableOpacity style={[styles.botaosecundario, {alignSelf:'stretch'}]} onPress={()=> router.replace('/entrega/qr/' + id)} accessibilityRole="button">
            <Text style={styles.textobranco}>Sou o comprador: mostrar meu QR</Text>
          </TouchableOpacity>
        </View>
      ) : null}
    </View>
  )
}

const styles = StyleSheet.create({
  container:      {flex:1, backgroundColor:cores.fundo, paddingTop:42},
  topo:           {flexDirection:'row', alignItems:'center', justifyContent:'space-between', paddingHorizontal:24, paddingBottom:8},
  botaoicone:     {width:40, height:40, borderRadius:12, borderWidth:1, borderColor:cores.borda, alignItems:'center', justifyContent:'center'},
  titulotopo:     {fontFamily:fontes.textoForte, fontSize:16, color:cores.branco},
  vazio:          {alignItems:'center', gap:12, marginTop:60, paddingHorizontal:24},
  textovazio:     {fontFamily:fontes.texto, fontSize:14, color:cores.cinza, textAlign:'center'},
  botao:          {height:52, paddingHorizontal:18, borderRadius:12, backgroundColor:cores.verde, alignItems:'center', justifyContent:'center'},
  textobotao:     {fontFamily:fontes.textoForte, fontSize:15, color:cores.fundo},
  botaosecundario:{height:52, paddingHorizontal:18, borderRadius:12, borderWidth:1, borderColor:cores.borda, alignItems:'center', justifyContent:'center'},
  textobranco:    {fontFamily:fontes.textoForte, fontSize:15, color:cores.branco},
})

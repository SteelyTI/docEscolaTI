import { StyleSheet, Text, View, TextInput, TouchableOpacity, ActivityIndicator } from 'react-native'
import { useState } from 'react'
import Ionicons from '@expo/vector-icons/Ionicons'
import { procurarLugar } from './mapa'
import { cores, fontes } from './cores'

export default function CampoLugar({aoAchar, titulo}: {aoAchar: (lugar: any)=> void, titulo?: string}){
  const [texto, setTexto] = useState('')
  const [procurando, setProcurando] = useState(false)
  const [erro, setErro] = useState('')

  async function usar(){
    if(procurando) return
    setErro('')
    setProcurando(true)
    const r = await procurarLugar(texto)
    setProcurando(false)
    if(r.erro){
      setErro(r.erro)
      return
    }
    aoAchar(r)
  }

  const pronto = texto.trim().length >= 3 && !procurando

  return (
    <View style={styles.caixa}>
      <Text style={styles.rotulo}>{titulo || 'Sem GPS? Digite seu CEP, cidade ou endereço'}</Text>
      <View style={styles.linha}>
        <TextInput
          style={styles.input}
          value={texto}
          onChangeText={setTexto}
          onSubmitEditing={usar}
          placeholder="Ex.: 87020-025 ou Maringá, PR"
          placeholderTextColor={cores.placeholder}
          returnKeyType="search"
          autoCorrect={false}
          accessibilityLabel="CEP, cidade ou endereço"
        />
        <TouchableOpacity style={[styles.botao, !pronto && {opacity:0.4}]} onPress={usar} disabled={!pronto} accessibilityRole="button" accessibilityLabel="Usar este lugar" accessibilityState={{disabled: !pronto, busy: procurando}}>
          {procurando ? <ActivityIndicator color={cores.fundo}/> : <Ionicons name="search-outline" size={18} color={cores.fundo}/>}
        </TouchableOpacity>
      </View>
      {erro ? <Text style={styles.erro} accessibilityLiveRegion="polite">{erro}</Text> : null}
    </View>
  )
}

const styles = StyleSheet.create({
  caixa:  {gap:6},
  rotulo: {fontFamily:fontes.textoForte, fontSize:13, color:cores.branco},
  linha:  {flexDirection:'row', gap:8},
  input:  {flex:1, height:44, paddingHorizontal:12, borderRadius:12, borderWidth:1, borderColor:cores.borda, backgroundColor:cores.campo, fontFamily:fontes.texto, fontSize:14, color:cores.branco},
  botao:  {width:44, height:44, borderRadius:12, backgroundColor:cores.verde, alignItems:'center', justifyContent:'center'},
  erro:   {fontFamily:fontes.textoMedio, fontSize:13, color:cores.vermelho},
})

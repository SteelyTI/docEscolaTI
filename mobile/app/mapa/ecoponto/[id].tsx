import { StyleSheet, Text, View, TouchableOpacity, ScrollView, ActivityIndicator, TextInput, Linking, KeyboardAvoidingView, Platform } from 'react-native'
import { useState, useEffect, useRef } from 'react'
import { useRouter, useLocalSearchParams } from 'expo-router'
import Ionicons from '@expo/vector-icons/Ionicons'
import * as Clipboard from 'expo-clipboard'
import { chamar, lerResposta } from '../../../src/api'
import { linkRota } from '../../../src/mapa'
import { cores, fontes } from '../../../src/cores'

const NOMES: any = {ECOPONTO: 'Ecoponto oficial', PARCEIRO: 'Parceiro de logística reversa', ONG: 'ONG com pedido de doação'}

function novaChave(){
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c)=>{
    const r = Math.random() * 16 | 0
    const v = c == 'x' ? r : (r & 0x3 | 0x8)
    return v.toString(16)
  })
}

export default function Ecoponto(){
  const router = useRouter()
  const params: any = useLocalSearchParams()
  const id = Array.isArray(params.id) ? params.id[0] : params.id
  const chave = useRef<any>(null)

  const [ponto, setPonto] = useState<any>(null)
  const [carregando, setCarregando] = useState(true)
  const [erro, setErro] = useState('')
  const [tentativa, setTentativa] = useState(0)
  const [copiado, setCopiado] = useState(false)
  const [avisoCopiar, setAvisoCopiar] = useState('')
  const [itens, setItens] = useState<string[]>([])
  const [peso, setPeso] = useState('')
  const [enviando, setEnviando] = useState(false)
  const [erroDescarte, setErroDescarte] = useState('')
  const [feito, setFeito] = useState<any>(null)

  useEffect(()=>{
    let ativo = true
    async function carregar(){
      setCarregando(true)
      setErro('')
      if(!id || !/^[A-Za-z0-9-]+$/.test(id)){
        setErro('Ponto de coleta não encontrado.')
        setCarregando(false)
        return
      }
      try{
        const res = await chamar('/ecopoints/' + id)
        const dados = await lerResposta(res)
        if(!ativo) return
        if(res.ok) setPonto(dados)
        else setErro(dados.detail || 'erro ao carregar o ponto')
      }catch(e){
        if(ativo) setErro('Sem conexão. Confira a internet.')
      }
      if(ativo) setCarregando(false)
    }
    carregar()
    return ()=>{ ativo = false }
  }, [id, tentativa])

  useEffect(()=>{
    if(!copiado) return
    const t = setTimeout(()=> setCopiado(false), 2500)
    return ()=> clearTimeout(t)
  }, [copiado])

  function marcar(i: string){
    chave.current = null
    setErroDescarte('')
    setItens(lista => lista.includes(i) ? lista.filter(x => x != i) : [...lista, i])
  }

  function mudarPeso(t: string){
    chave.current = null
    setErroDescarte('')
    setPeso(t)
  }

  async function copiar(){
    setAvisoCopiar('')
    try{
      await Clipboard.setStringAsync(ponto.address)
      setCopiado(true)
    }catch(e){
      setCopiado(false)
      setAvisoCopiar('Não deu para copiar o endereço.')
    }
  }

  function rota(){
    const url = linkRota(ponto)
    if(!url){
      setErroDescarte('Esse ponto está sem coordenadas para a rota.')
      return
    }
    Linking.openURL(url).catch(()=> setErroDescarte('Não deu para abrir o app de mapas.'))
  }

  const kg = Number(peso.replace(',', '.'))
  const pesoOk = peso.trim() != '' && Number.isFinite(kg) && kg > 0 && kg <= 50
  let validacao = ''
  if(itens.length == 0) validacao = 'Marque pelo menos um item.'
  else if(peso.trim() == '') validacao = 'Informe o peso estimado em kg.'
  else if(!pesoOk) validacao = 'O peso estimado vai de 0,1 a 50 kg.'
  const podeConfirmar = !validacao && !enviando

  async function confirmar(){
    if(!podeConfirmar) return
    setEnviando(true)
    setErroDescarte('')
    if(!chave.current) chave.current = novaChave()
    try{
      const res = await chamar('/ecopoints/' + ponto.id + '/disposals', {
        method: 'POST',
        headers: {'Idempotency-Key': chave.current},
        body: JSON.stringify({items: itens, estimatedKg: kg}),
      })
      const dados = await lerResposta(res)
      if(res.ok){
        setFeito(dados)
        chave.current = null
      }else{
        setErroDescarte(dados.detail || 'erro ao confirmar o descarte')
      }
    }catch(e){
      setErroDescarte('Sem conexão. Tente de novo quando tiver internet.')
    }
    setEnviando(false)
  }

  const topo = (
    <View style={styles.topo}>
      <TouchableOpacity style={styles.botaoicone} onPress={()=> router.back()} accessibilityRole="button" accessibilityLabel="Voltar" hitSlop={8}>
        <Ionicons name="chevron-back" size={16} color={cores.branco}/>
      </TouchableOpacity>
      <Text style={styles.titulotopo}>Ponto de coleta</Text>
      <View style={{width:32}}/>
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

  if(erro || !ponto){
    return (
      <View style={styles.container}>
        {topo}
        <View style={styles.vazio}>
          <Ionicons name="alert-circle-outline" size={36} color={cores.cinza}/>
          <Text style={styles.textovazio} accessibilityLiveRegion="polite">{erro}</Text>
          <TouchableOpacity style={styles.botao} onPress={()=> setTentativa(t => t + 1)} accessibilityRole="button">
            <Text style={styles.textobotao}>Tentar de novo</Text>
          </TouchableOpacity>
          <TouchableOpacity style={styles.botaosecundario} onPress={()=> router.back()} accessibilityRole="button" accessibilityLabel="Voltar para os ecopontos">
            <Text style={styles.textobranco}>Voltar para os ecopontos</Text>
          </TouchableOpacity>
        </View>
      </View>
    )
  }

  return (
    <KeyboardAvoidingView style={styles.container} behavior={Platform.OS == 'ios' ? 'padding' : undefined}>
      {topo}
      <ScrollView contentContainerStyle={{paddingHorizontal:24, paddingBottom:24, gap:14}}>
        <View style={{gap:4}}>
          <Text style={styles.nome}>{ponto.name}</Text>
          <Text style={styles.caption}>{NOMES[ponto.type] || ponto.type}</Text>
        </View>

        <View style={styles.card}>
          <View style={styles.linha}>
            <Ionicons name="location-outline" size={16} color={cores.verde}/>
            <Text style={[styles.texto, {flex:1}]}>{ponto.address}</Text>
            <TouchableOpacity onPress={copiar} accessibilityRole="button" accessibilityLabel="Copiar endereço" hitSlop={10}>
              <Ionicons name="copy-outline" size={16} color={cores.verde}/>
            </TouchableOpacity>
          </View>
          {copiado ? <Text style={styles.aviso} accessibilityLiveRegion="polite">Endereço copiado</Text> : null}
          {avisoCopiar ? <Text style={styles.erro} accessibilityLiveRegion="polite">{avisoCopiar}</Text> : null}
          <View style={styles.linha}>
            <Ionicons name="time-outline" size={16} color={cores.verde}/>
            <Text style={[styles.texto, {flex:1}]}>{ponto.openingHours}</Text>
            <Text style={[styles.caption, {color: ponto.isOpenNow ? cores.verde : cores.cinza}]}>{ponto.isOpenNow ? 'Aberto agora' : 'Fechado agora'}</Text>
          </View>
          {ponto.mailIn ? (
            <View style={styles.linha}>
              <Ionicons name="mail-outline" size={16} color={cores.verde}/>
              <Text style={[styles.texto, {flex:1}]}>Envio gratuito pelos Correios</Text>
            </View>
          ) : null}
        </View>

        <Text style={styles.secao}>Como preparar</Text>
        <View style={{gap:8}}>
          {(ponto.preparation || []).map((p: string)=> (
            <View key={p} style={styles.linha}>
              <Ionicons name="checkmark-circle-outline" size={16} color={cores.verdeEsg}/>
              <Text style={[styles.texto, {flex:1}]}>{p}</Text>
            </View>
          ))}
        </View>

        <Text style={styles.secao}>Confirmar descarte</Text>
        {feito ? (
          <View style={styles.info}>
            <Ionicons name="leaf-outline" size={16} color={cores.verdeEsg}/>
            <Text style={styles.small} accessibilityLiveRegion="polite">Descarte confirmado! Você ganhou {feito.coinsEarned} moedas.</Text>
          </View>
        ) : (
          <View style={{gap:10}}>
            <Text style={styles.caption}>O que você levou?</Text>
            <View style={[styles.linha, {flexWrap:'wrap', gap:8}]}>
              {ponto.acceptedItems.map((i: string)=> (
                <TouchableOpacity key={i} style={[styles.chip, itens.includes(i) && styles.chipon]} onPress={()=> marcar(i)} accessibilityRole="button" accessibilityLabel={'Item ' + i} accessibilityState={{selected: itens.includes(i)}}>
                  <Text style={[styles.textochip, itens.includes(i) && {color:cores.verde}]}>{i}</Text>
                </TouchableOpacity>
              ))}
            </View>
            <TextInput style={styles.campo} value={peso} onChangeText={mudarPeso} keyboardType="decimal-pad" placeholder="Peso estimado (kg)" placeholderTextColor={cores.placeholder} accessibilityLabel="Peso estimado em kg"/>
            {erroDescarte ? <Text style={styles.erro} accessibilityLiveRegion="polite">{erroDescarte}</Text> : validacao ? <Text style={styles.caption} accessibilityLiveRegion="polite">{validacao}</Text> : null}
            <TouchableOpacity style={[styles.botao, !podeConfirmar && {opacity:0.6}]} onPress={confirmar} disabled={!podeConfirmar} accessibilityRole="button" accessibilityLabel="Confirmar descarte" accessibilityState={{disabled: !podeConfirmar, busy: enviando}}>
              {enviando ? <ActivityIndicator color={cores.fundo}/> : <Text style={styles.textobotao}>Confirmar descarte</Text>}
            </TouchableOpacity>
          </View>
        )}
      </ScrollView>

      <View style={styles.rodape}>
        <TouchableOpacity style={[styles.botao, {flex:1, flexDirection:'row', gap:8}]} onPress={rota} accessibilityRole="button" accessibilityLabel={'Ver rota até ' + ponto.name}>
          <Ionicons name="navigate-outline" size={18} color={cores.fundo}/>
          <Text style={styles.textobotao}>Ver rota</Text>
        </TouchableOpacity>
      </View>
    </KeyboardAvoidingView>
  )
}

const styles = StyleSheet.create({
  container:      {flex:1, backgroundColor:cores.fundo, paddingTop:42},
  topo:           {flexDirection:'row', alignItems:'center', justifyContent:'space-between', paddingHorizontal:24, paddingBottom:12},
  botaoicone:     {width:32, height:32, borderRadius:10, borderWidth:1, borderColor:cores.borda, backgroundColor:cores.campo, alignItems:'center', justifyContent:'center'},
  titulotopo:     {fontFamily:fontes.titulo, fontSize:18, color:cores.branco},
  nome:           {fontFamily:fontes.titulo, fontSize:24, color:cores.branco},
  secao:          {fontFamily:fontes.titulo, fontSize:16, color:cores.branco, marginTop:4},
  card:           {gap:12, padding:14, borderRadius:12, borderWidth:1, borderColor:cores.borda, backgroundColor:cores.card},
  linha:          {flexDirection:'row', alignItems:'center', gap:10},
  texto:          {fontFamily:fontes.texto, fontSize:14, color:cores.branco},
  caption:        {fontFamily:fontes.texto, fontSize:13, color:cores.cinza},
  aviso:          {fontFamily:fontes.texto, fontSize:13, color:cores.verdeEsg},
  erro:           {fontFamily:fontes.texto, fontSize:13, color:cores.vermelho},
  chip:           {minHeight:44, paddingHorizontal:14, borderRadius:999, borderWidth:1, borderColor:cores.borda, backgroundColor:cores.campo, alignItems:'center', justifyContent:'center'},
  chipon:         {borderColor:cores.verde, backgroundColor:cores.verdeFraco},
  textochip:      {fontFamily:fontes.textoMedio, fontSize:13, color:cores.branco},
  campo:          {minHeight:49, paddingHorizontal:16, borderRadius:12, borderWidth:1, borderColor:cores.borda, backgroundColor:cores.campo, color:cores.branco, fontFamily:fontes.texto, fontSize:15},
  info:           {flexDirection:'row', gap:10, padding:12, borderRadius:12, borderWidth:1, borderColor:cores.verdeForte, backgroundColor:cores.verdeMedio},
  small:          {flex:1, fontFamily:fontes.texto, fontSize:13, color:cores.verdeEsg},
  vazio:          {alignItems:'center', gap:12, marginTop:40, paddingHorizontal:24},
  textovazio:     {fontFamily:fontes.texto, fontSize:14, color:cores.cinza, textAlign:'center'},
  rodape:         {flexDirection:'row', gap:10, paddingHorizontal:24, paddingTop:12, paddingBottom:28, borderTopWidth:1, borderTopColor:cores.borda, backgroundColor:cores.fundo},
  botao:          {height:48, paddingHorizontal:18, borderRadius:12, backgroundColor:cores.verde, alignItems:'center', justifyContent:'center'},
  textobotao:     {fontFamily:fontes.textoForte, fontSize:15, color:cores.fundo},
  botaosecundario:{height:48, paddingHorizontal:18, borderRadius:12, borderWidth:1, borderColor:cores.borda, alignItems:'center', justifyContent:'center'},
  textobranco:    {fontFamily:fontes.textoForte, fontSize:15, color:cores.branco},
})

import { StyleSheet, Text, View, TextInput, ScrollView, TouchableOpacity, ActivityIndicator, KeyboardAvoidingView, Platform, Switch } from 'react-native'
import { useState, useEffect, useRef } from 'react'
import { useRouter, useLocalSearchParams } from 'expo-router'
import Ionicons from '@expo/vector-icons/Ionicons'
import * as Crypto from 'expo-crypto'
import { reais, paraCentavos } from '../../src/RascunhoContext'
import { chamar, lerResposta } from '../../src/api'
import { cores, fontes } from '../../src/cores'

const ABERTURAS = [
  {valor: 'AGORA', texto: 'Agora'},
  {valor: 'AMANHA', texto: 'Amanhã · 10h'},
]

const DURACOES = [1, 3, 7]

const CAMPOS: any = {
  title: 'titulo',
  startingPriceCents: 'inicial',
  minIncrementCents: 'incremento',
  endsAt: 'duracao',
}

function inicioDe(abertura: string){
  if(abertura == 'AGORA') return new Date()
  const d = new Date()
  d.setDate(d.getDate() + 1)
  d.setHours(10, 0, 0, 0)
  return d
}

const intencoes = new Map<string, any>()

function definitivo(res: any, resposta: any){
  if(res.status < 400 || res.status >= 500) return false
  if(res.status == 401 || res.status == 403 || res.status == 408 || res.status == 429) return false
  if(res.status == 409 && resposta.code == 'IDEMPOTENCY_IN_PROGRESS') return false
  return true
}

function dataCurta(d: Date){
  return String(d.getDate()).padStart(2, '0') + '/' + String(d.getMonth() + 1).padStart(2, '0') + ' · ' + d.getHours() + 'h' + (d.getMinutes() ? String(d.getMinutes()).padStart(2, '0') : '')
}

export default function CriarLeilao(){
  const router = useRouter()
  const params = useLocalSearchParams()
  const idAnuncio = Array.isArray(params.anuncio) ? params.anuncio[0] : params.anuncio

  const [anuncio, setAnuncio] = useState<any>(null)
  const [titulo, setTitulo] = useState('')
  const [inicial, setInicial] = useState('')
  const [incremento, setIncremento] = useState('5,00')
  const [abertura, setAbertura] = useState('AGORA')
  const [duracao, setDuracao] = useState(3)
  const [carregando, setCarregando] = useState(true)
  const [enviando, setEnviando] = useState(false)
  const travado = useRef(false)
  const [erro, setErro] = useState('')
  const [erros, setErros] = useState<any>({})
  const [erroApi, setErroApi] = useState('')

  async function carregar(){
    if(!idAnuncio || !/^[A-Za-z0-9-]+$/.test(idAnuncio)){
      setErro('Anúncio não encontrado.')
      setCarregando(false)
      return
    }
    try{
      const res = await chamar('/offers/me')
      const dados = await lerResposta(res)
      const meu = res.ok && dados.data ? dados.data.find((a: any)=> a.id == idAnuncio) : null
      if(!res.ok){
        setErro(dados.detail || 'erro ao abrir o anúncio')
      }else if(!meu){
        setErro('Anúncio não encontrado.')
      }else{
        setAnuncio(meu)
        setTitulo(meu.title || '')
      }
    }catch(e){
      setErro('Sem conexão. Confira a internet.')
    }
    setCarregando(false)
  }

  useEffect(()=>{
    carregar()
  },[idAnuncio])

  async function publicar(){
    if(enviando) return
    setErroApi('')
    const novos: any = {}
    const cInicial = paraCentavos(inicial)
    const cIncremento = paraCentavos(incremento)
    if(!titulo.trim()) novos.titulo = 'Campo obrigatório'
    else if(titulo.trim().length < 5) novos.titulo = 'Escreva pelo menos 5 letras.'
    if(!cInicial) novos.inicial = 'Campo obrigatório'
    if(!cIncremento) novos.incremento = 'Campo obrigatório'
    else if(cIncremento < 500) novos.incremento = 'O incremento mínimo é R$ 5,00.'
    setErros(novos)
    if(Object.keys(novos).length > 0) return

    if(travado.current) return
    travado.current = true
    const formulario = JSON.stringify([titulo.trim(), cInicial, cIncremento, abertura, duracao])
    let intencao = intencoes.get(anuncio.id)
    if(!intencao || intencao.formulario != formulario){
      const inicio = inicioDe(abertura)
      const fim = new Date(inicio.getTime() + duracao * 86400000)
      const texto = JSON.stringify({
        offerId: anuncio.id,
        title: titulo.trim(),
        startingPriceCents: cInicial,
        minIncrementCents: cIncremento,
        startsAt: inicio.toISOString(),
        endsAt: fim.toISOString(),
        antiSniping: true,
      })
      intencao = {formulario: formulario, corpo: texto, chave: Crypto.randomUUID()}
      intencoes.set(anuncio.id, intencao)
    }
    setEnviando(true)
    try{
      const res = await chamar('/auctions', {method: 'POST', headers: {'Idempotency-Key': intencao.chave}, body: intencao.corpo})
      const dados = await lerResposta(res)
      travado.current = false
      setEnviando(false)
      if(res.ok || definitivo(res, dados)) intencoes.delete(anuncio.id)
      if(res.ok){
        router.replace('/leilao/' + dados.id)
        return
      }
      if(dados.errors && dados.errors.length > 0){
        const e: any = {}
        dados.errors.forEach((x: any)=>{ e[CAMPOS[x.field] || x.field] = x.message })
        setErros(e)
      }else{
        setErroApi(dados.detail || 'Não deu para criar o leilão.')
      }
    }catch(e){
      travado.current = false
      setEnviando(false)
      setErroApi('Sem conexão. Seus dados continuam aqui, tente de novo.')
    }
  }

  const topo = (
    <View style={styles.topo}>
      <TouchableOpacity style={styles.botaoicone} onPress={()=> router.back()} accessibilityRole="button" accessibilityLabel="Voltar" hitSlop={8}>
        <Ionicons name="chevron-back" size={18} color={cores.branco}/>
      </TouchableOpacity>
      <Text style={styles.titulotopo}>Criar leilão</Text>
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

  if(erro){
    return (
      <View style={styles.container}>
        {topo}
        <View style={styles.vazio}>
          <Text style={styles.textovazio} accessibilityLiveRegion="polite">{erro}</Text>
          <TouchableOpacity style={styles.botao} onPress={()=> router.back()} accessibilityRole="button">
            <Text style={styles.textobotao}>Voltar</Text>
          </TouchableOpacity>
        </View>
      </View>
    )
  }

  const livre = anuncio.status == 'ATIVA' && !anuncio.hasSchedule && !anuncio.inAuction
  const inicio = inicioDe(abertura)
  const fim = new Date(inicio.getTime() + duracao * 86400000)

  return (
    <KeyboardAvoidingView style={styles.container} behavior={Platform.OS == 'ios' ? 'padding' : undefined}>
      {topo}
      <ScrollView contentContainerStyle={{padding:24, paddingTop:8, gap:14, paddingBottom:40}} keyboardShouldPersistTaps="handled">
        <View style={styles.linha}>
          <View style={styles.icone}>
            <Ionicons name="hardware-chip-outline" size={20} color={cores.verde}/>
          </View>
          <View style={{flex:1, gap:2}}>
            <Text style={styles.rotulo} numberOfLines={1}>{anuncio.title}</Text>
            <Text style={[styles.caption, !livre && {color:cores.vermelho}]}>{livre ? 'Anunciado por R$ ' + reais(anuncio.priceCents) + ' · sem outra negociação ativa' : anuncio.status != 'ATIVA' ? 'Só anúncio ativo pode ir para leilão' : 'Tem encontro agendado ou já está em leilão'}</Text>
          </View>
        </View>

        <View style={{gap:6}}>
          <Text style={styles.rotulo}>Título do leilão <Text style={{color:cores.vermelho}}>*</Text></Text>
          <TextInput
            style={[styles.input, erros.titulo ? {borderColor:cores.vermelho} : null]}
            value={titulo}
            onChangeText={(t)=>{ setTitulo(t); setErros({...erros, titulo: ''}) }}
            maxLength={120}
            accessibilityLabel="Título do leilão"
          />
          {erros.titulo ? <Text style={styles.erro} accessibilityLiveRegion="polite">{erros.titulo}</Text> : null}
          <Text style={styles.caption}>Por enquanto o leilão aparece com o título do anúncio.</Text>
        </View>

        <View style={styles.linha}>
          <View style={{flex:1, gap:6}}>
            <Text style={styles.rotulo}>Lance inicial <Text style={{color:cores.vermelho}}>*</Text></Text>
            <View style={[styles.campovalor, erros.inicial ? {borderColor:cores.vermelho} : null]}>
              <Text style={styles.caption}>R$</Text>
              <TextInput style={styles.inputvalor} value={inicial} onChangeText={(t)=>{ setInicial(t.replace(/[^\d,.]/g, '')); setErros({...erros, inicial: ''}) }} keyboardType="decimal-pad" placeholder={reais(Math.round(anuncio.priceCents * 0.7 / 1000) * 1000)} placeholderTextColor={cores.placeholder} accessibilityLabel="Lance inicial"/>
            </View>
            {erros.inicial ? <Text style={styles.erro} accessibilityLiveRegion="polite">{erros.inicial}</Text> : null}
          </View>
          <View style={{flex:1, gap:6}}>
            <Text style={styles.rotulo}>Incremento mínimo <Text style={{color:cores.vermelho}}>*</Text></Text>
            <View style={[styles.campovalor, erros.incremento ? {borderColor:cores.vermelho} : null]}>
              <Text style={styles.caption}>R$</Text>
              <TextInput style={styles.inputvalor} value={incremento} onChangeText={(t)=>{ setIncremento(t.replace(/[^\d,.]/g, '')); setErros({...erros, incremento: ''}) }} keyboardType="decimal-pad" accessibilityLabel="Incremento mínimo"/>
            </View>
            {erros.incremento ? <Text style={styles.erro} accessibilityLiveRegion="polite">{erros.incremento}</Text> : null}
          </View>
        </View>

        <View style={{gap:6}}>
          <Text style={styles.rotulo}>Abertura <Text style={{color:cores.vermelho}}>*</Text></Text>
          <View style={styles.linha} accessibilityRole="radiogroup" accessibilityLabel="Abertura">
            {ABERTURAS.map(a => (
              <TouchableOpacity key={a.valor} style={[styles.chip, abertura == a.valor && styles.chipativo]} onPress={()=> setAbertura(a.valor)} accessibilityRole="radio" accessibilityLabel={'Abertura: ' + a.texto} accessibilityState={{checked: abertura == a.valor}}>
                <Text style={[styles.textochip, abertura == a.valor && {color:cores.verde}]}>{a.texto}</Text>
              </TouchableOpacity>
            ))}
          </View>
        </View>

        <View style={{gap:6}}>
          <Text style={styles.rotulo}>Duração <Text style={{color:cores.vermelho}}>*</Text></Text>
          <View style={styles.linha} accessibilityRole="radiogroup" accessibilityLabel="Duração">
            {DURACOES.map(d => (
              <TouchableOpacity key={d} style={[styles.chip, duracao == d && styles.chipativo]} onPress={()=>{ setDuracao(d); setErros({...erros, duracao: ''}) }} accessibilityRole="radio" accessibilityLabel={'Duração: ' + d + (d == 1 ? ' dia' : ' dias')} accessibilityState={{checked: duracao == d}}>
                <Text style={[styles.textochip, duracao == d && {color:cores.verde}]}>{d} {d == 1 ? 'dia' : 'dias'}</Text>
              </TouchableOpacity>
            ))}
          </View>
          <Text style={styles.caption}>Encerra em {dataCurta(fim)}</Text>
          {erros.duracao ? <Text style={styles.erro} accessibilityLiveRegion="polite">{erros.duracao}</Text> : null}
        </View>

        <View style={styles.opt}>
          <View style={{flex:1, gap:2}}>
            <Text style={styles.rotulo}>Taxa de participação</Text>
            <Text style={styles.caption}>Paga em moedas ao se habilitar</Text>
          </View>
          <Text style={styles.preco}>5 moedas</Text>
        </View>

        <View style={styles.opt}>
          <View style={{flex:1, gap:2}}>
            <Text style={styles.rotulo}>Prorrogação automática</Text>
            <Text style={styles.caption}>Lance nos últimos 3 min soma +3 min, até 10 vezes. Por enquanto fica sempre ligada.</Text>
          </View>
          <Switch value={true} disabled trackColor={{false: cores.borda, true: cores.verde}} thumbColor={cores.branco} accessibilityLabel="Prorrogação automática"/>
        </View>

        <View style={styles.aviso}>
          <Ionicons name="information-circle-outline" size={16} color={cores.cinza}/>
          <Text style={[styles.caption, {flex:1}]}>Os lances são em reais simulados. Quem vence tem 48 h para confirmar a retirada.</Text>
        </View>

        {erroApi ? <Text style={styles.erro} accessibilityLiveRegion="polite">{erroApi}</Text> : null}
      </ScrollView>

      <View style={styles.rodape}>
        <TouchableOpacity style={styles.botaosecundario} onPress={()=> router.back()} accessibilityRole="button">
          <Text style={styles.textobranco}>Cancelar</Text>
        </TouchableOpacity>
        <TouchableOpacity style={[styles.botao, {flex:1}, (!livre || enviando) && {opacity:0.4}]} onPress={publicar} disabled={!livre || enviando} accessibilityRole="button" accessibilityLabel="Publicar leilão" accessibilityState={{disabled: !livre || enviando, busy: enviando}}>
          {enviando ? <ActivityIndicator color={cores.fundo}/> : <Text style={styles.textobotao}>Publicar leilão</Text>}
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
  linha:          {flexDirection:'row', alignItems:'flex-start', gap:10},
  icone:          {width:44, height:44, borderRadius:10, backgroundColor:cores.verdeFraco, alignItems:'center', justifyContent:'center'},
  rotulo:         {fontFamily:fontes.textoForte, fontSize:14, color:cores.branco},
  caption:        {fontFamily:fontes.texto, fontSize:13, color:cores.cinza},
  input:          {minHeight:49, paddingHorizontal:16, borderRadius:12, borderWidth:1, borderColor:cores.borda, backgroundColor:cores.campo, color:cores.branco, fontFamily:fontes.texto, fontSize:15},
  campovalor:     {flexDirection:'row', alignItems:'center', gap:8, minHeight:49, paddingHorizontal:14, borderRadius:12, borderWidth:1, borderColor:cores.borda, backgroundColor:cores.campo},
  inputvalor:     {flex:1, fontFamily:fontes.titulo, fontSize:18, color:cores.branco},
  chip:           {flex:1, minHeight:44, borderRadius:999, borderWidth:1, borderColor:cores.borda, backgroundColor:cores.campo, alignItems:'center', justifyContent:'center'},
  chipativo:      {borderColor:cores.verde, backgroundColor:cores.verdeFraco},
  textochip:      {fontFamily:fontes.textoMedio, fontSize:13, color:cores.branco},
  opt:            {flexDirection:'row', alignItems:'center', gap:10, paddingVertical:10, paddingHorizontal:14, borderRadius:12, borderWidth:1, borderColor:cores.borda, backgroundColor:cores.card},
  preco:          {fontFamily:fontes.titulo, fontSize:16, color:cores.verde},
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

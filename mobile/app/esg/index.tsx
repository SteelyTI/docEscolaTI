import { StyleSheet, Text, View, ScrollView, TouchableOpacity, ActivityIndicator, Modal, Share } from 'react-native'
import { useState, useCallback, useRef } from 'react'
import { useRouter, useFocusEffect } from 'expo-router'
import Ionicons from '@expo/vector-icons/Ionicons'
import { chamar, lerResposta } from '../../src/api'
import { lerInfo, salvarInfo } from '../../src/banco'
import { cores, fontes } from '../../src/cores'

const PERIODOS = [
  {chave: 'MONTH', nome: 'Este mês', texto: 'este mês'},
  {chave: 'QUARTER', nome: '3 meses', texto: 'nos últimos 3 meses'},
  {chave: 'YEAR', nome: '12 meses', texto: 'nos últimos 12 meses'},
  {chave: 'ALL', nome: 'Desde o início', texto: 'desde que entrei'},
]

const MESES = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez']

function virgula(n: number, casas = 1){
  return Number(n || 0).toFixed(casas).replace('.', ',')
}

function peso(n: number){
  return Number.isInteger(Number(n || 0)) ? String(n || 0) : virgula(n)
}

function nomeMes(mes: string){
  const partes = String(mes || '').split('-')
  return MESES[Number(partes[1]) - 1] || ''
}

function versao(v: any){
  const texto = String(v || '')
  return /^v/i.test(texto) ? texto : 'v' + texto
}

function anoMes(mes: string){
  return String(mes || '').split('-')[0]
}

export default function DashboardEsg(){
  const router = useRouter()

  const [periodo, setPeriodo] = useState('YEAR')
  const [dados, setDados] = useState<any>(null)
  const [carregando, setCarregando] = useState(true)
  const [erro, setErro] = useState('')
  const [aviso, setAviso] = useState('')
  const [metodo, setMetodo] = useState<any>(null)
  const [abrirMetodo, setAbrirMetodo] = useState(false)
  const [erroMetodo, setErroMetodo] = useState('')
  const [compartilhando, setCompartilhando] = useState(false)
  const atual = useRef('YEAR')
  const travado = useRef(false)

  async function carregar(qual: string){
    atual.current = qual
    setCarregando(true)
    setErro('')
    setAviso('')
    try{
      const res = await chamar('/esg/me?period=' + qual)
      const corpo = await lerResposta(res)
      if(atual.current != qual) return
      if(res.ok){
        setDados(corpo)
        salvarInfo('esg_me_' + qual, JSON.stringify(corpo)).catch(()=>{})
      }else if(res.status != 401){
        setDados(null)
        setErro(corpo.detail || 'Não deu pra carregar seu impacto.')
      }
    }catch(e){
      if(atual.current != qual) return
      let salvo: any = null
      try{
        const texto = await lerInfo('esg_me_' + qual)
        if(texto) salvo = JSON.parse(texto)
      }catch(e2){
        salvo = null
      }
      if(salvo){
        setDados(salvo)
        setAviso('Sem internet. Mostrando o último valor salvo.')
      }else{
        setDados(null)
        setErro('Sem conexão. Confira a internet.')
      }
    }
    if(atual.current == qual) setCarregando(false)
  }

  useFocusEffect(useCallback(()=>{
    carregar(atual.current)
  },[]))

  function trocar(qual: string){
    if(qual == periodo) return
    setPeriodo(qual)
    carregar(qual)
  }

  async function verCalculo(){
    setAbrirMetodo(true)
    if(metodo) return
    setErroMetodo('')
    try{
      const res = await chamar('/esg/methodology')
      const corpo = await lerResposta(res)
      if(res.ok) setMetodo(corpo)
      else setErroMetodo(corpo.detail || 'Não deu pra carregar a metodologia.')
    }catch(e){
      setErroMetodo('Sem conexão. Confira a internet.')
    }
  }

  async function compartilhar(){
    if(!dados || travado.current) return
    travado.current = true
    setCompartilhando(true)
    const p = PERIODOS.find(x => x.chave == dados.period) || PERIODOS[2]
    const texto = 'Certificado de impacto Steely: ' + p.texto + ' evitei ' + virgula(dados.totalKg) + ' kg de resíduo eletrônico, ' + peso(dados.co2Kg) + ' kg de CO₂ e reaproveitei ' + dados.items + (dados.items == 1 ? ' item' : ' itens') + '. Metodologia ' + versao(dados.methodologyVersion) + '.'
    try{
      await Share.share({message: texto, title: 'Meu impacto ESG'})
    }catch(e){
      alert('Não deu pra compartilhar agora. Tente de novo.')
    }
    travado.current = false
    setCompartilhando(false)
  }

  const vazio = dados && Number(dados.totalKg || 0) == 0 && Number(dados.items || 0) == 0
  const mensal = (dados && dados.monthly) || []
  const maior = Math.max(...mensal.map((m: any)=> m.kg), 0.1)
  const fontesImpacto = (dados && dados.sources) || {}
  const origens = [
    {chave: 'sales', nome: 'Vendas de peças usadas'},
    {chave: 'donations', nome: 'Doação a ONGs'},
    {chave: 'ecopoint', nome: 'Descarte em ecoponto'},
  ].map(o => ({...o, ...(fontesImpacto[o.chave] || {kg: 0, count: 0})}))
  const totalOrigem = Math.max(Number((dados && dados.totalKg) || 0), 0.1)
  const descricaoGrafico = 'Evolução mensal em quilos: ' + mensal.map((m: any)=> nomeMes(m.month) + ' ' + virgula(m.kg) + ' kg').join(', ')
  const faixa = mensal.length > 1 ? nomeMes(mensal[0].month) + ' – ' + nomeMes(mensal[mensal.length - 1].month) + ' ' + anoMes(mensal[mensal.length - 1].month) : mensal.length == 1 ? nomeMes(mensal[0].month) + ' ' + anoMes(mensal[0].month) : ''

  return (
    <View style={styles.tela}>
      <ScrollView contentContainerStyle={styles.conteudo}>
        <View style={styles.topo}>
          <TouchableOpacity style={styles.botaoicone} onPress={()=> router.back()} accessibilityRole="button" accessibilityLabel="Voltar" hitSlop={8}>
            <Ionicons name="chevron-back" size={16} color={cores.branco}/>
          </TouchableOpacity>
          <Text style={styles.titulo} accessibilityRole="header">Meu impacto ESG</Text>
          <TouchableOpacity style={styles.botaoicone} onPress={verCalculo} accessibilityRole="button" accessibilityLabel="Como calculamos" hitSlop={8}>
            <Ionicons name="information-circle-outline" size={17} color={cores.branco}/>
          </TouchableOpacity>
        </View>

        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{marginTop:18, marginHorizontal:-20}} contentContainerStyle={{paddingHorizontal:20}}>
          {PERIODOS.map(p => {
            const on = p.chave == periodo
            return (
              <TouchableOpacity key={p.chave} style={[styles.chip, on && styles.chipon]} onPress={()=> trocar(p.chave)} accessibilityRole="button" accessibilityLabel={p.nome} accessibilityState={{selected: on}}>
                <Text style={[styles.textochip, on && styles.textochipon]}>{p.nome}</Text>
              </TouchableOpacity>
            )
          })}
        </ScrollView>

        {aviso ? (
          <View style={styles.aviso} accessibilityLiveRegion="polite">
            <Ionicons name="cloud-offline-outline" size={15} color={cores.cinza}/>
            <Text style={styles.textoaviso}>{aviso}</Text>
          </View>
        ) : null}

        {carregando && !dados ? (
          <View style={styles.centro}>
            <ActivityIndicator color={cores.verde}/>
          </View>
        ) : !dados ? (
          <View style={styles.centro}>
            <Ionicons name="cloud-offline-outline" size={36} color={cores.cinza}/>
            <Text style={styles.textoerro}>{erro || 'Não deu pra carregar seu impacto.'}</Text>
            <TouchableOpacity style={styles.botaotentar} onPress={()=> carregar(periodo)} accessibilityRole="button">
              <Text style={styles.textotentar}>Tentar de novo</Text>
            </TouchableOpacity>
          </View>
        ) : vazio ? (
          <View style={[styles.destaque, {alignItems:'center'}]}>
            <Ionicons name="leaf-outline" size={28} color={cores.verdeEsg}/>
            <Text style={[styles.subtitulo, {marginTop:10, textAlign:'center'}]}>Você ainda não tem impacto neste período</Text>
            <Text style={[styles.cinza, {textAlign:'center', marginTop:6}]}>Seu impacto aparece depois da primeira venda, doação ou descarte concluído.</Text>
            <TouchableOpacity style={[styles.botaotentar, {marginTop:14}]} onPress={()=> router.push('/esg/ongs')} accessibilityRole="button" accessibilityLabel="Ver pedidos de ONGs">
              <Text style={styles.textotentar}>Ver pedidos de ONGs</Text>
            </TouchableOpacity>
          </View>
        ) : (
          <View style={carregando ? {opacity:0.5} : null}>
            <View style={styles.destaque}>
              <View style={styles.linhaentre}>
                <Text style={styles.rotuloesg}>RESÍDUO ELETRÔNICO EVITADO</Text>
                <Ionicons name="reload-outline" size={18} color={cores.verdeEsg}/>
              </View>
              <View style={styles.linhatotal}>
                <Text style={styles.total}>{virgula(dados.totalKg)} kg</Text>
                {Number(dados.deltaKg || 0) > 0 ? <Text style={styles.delta}>+{virgula(dados.deltaKg)} kg em {nomeMes(dados.currentMonth)}</Text> : null}
              </View>
              {dados.regionPercentile != null ? <Text style={[styles.cinza, {fontSize:14, marginTop:6, lineHeight:20}]}>Mais que {dados.regionPercentile}% da comunidade Steely na sua região.</Text> : null}
            </View>

            <View style={styles.trio}>
              <View style={styles.mini} accessible accessibilityLabel={peso(dados.co2Kg) + ' quilos de CO₂ evitado'}>
                <Ionicons name="cloud-outline" size={17} color={cores.verdeEsg}/>
                <Text style={styles.numero}>{peso(dados.co2Kg)} kg</Text>
                <Text style={styles.cinza}>CO₂ evitado</Text>
              </View>
              <View style={styles.mini} accessible accessibilityLabel={peso(dados.mineralsG) + ' gramas de minerais preservados'}>
                <Ionicons name="diamond-outline" size={17} color={cores.verdeEsg}/>
                <Text style={styles.numero}>{peso(dados.mineralsG)} g</Text>
                <Text style={styles.cinza}>Minerais preservados</Text>
              </View>
              <View style={[styles.mini, {marginRight:0}]} accessible accessibilityLabel={dados.items + ' itens reaproveitados'}>
                <Ionicons name="reload-outline" size={17} color={cores.verdeEsg}/>
                <Text style={styles.numero}>{dados.items}</Text>
                <Text style={styles.cinza}>Itens reaproveitados</Text>
              </View>
            </View>

            <View style={styles.card}>
              <View style={styles.linhaentre}>
                <Text style={styles.subtitulo}>Evolução mensal (kg)</Text>
                <Text style={styles.cinza}>{faixa}</Text>
              </View>
              <View style={styles.grafico} accessible accessibilityRole="image" accessibilityLabel={descricaoGrafico}>
                {mensal.map((m: any, i: number)=> (
                  <View key={m.month} style={styles.coluna}>
                    <View style={styles.areabarra}>
                      <View style={[styles.barra, {height: Math.max(4, (m.kg / maior) * 64), backgroundColor: i == mensal.length - 1 ? cores.verde : 'rgba(29,219,106,0.35)'}]}/>
                    </View>
                    <Text style={styles.letra}>{nomeMes(m.month).charAt(0).toUpperCase()}</Text>
                  </View>
                ))}
              </View>
            </View>

            <View style={[styles.linhaentre, {marginTop:20}]}>
              <Text style={styles.subtitulo}>Como você chegou aqui</Text>
              <Text style={styles.cinza}>{dados.transactions} {dados.transactions == 1 ? 'transação' : 'transações'}</Text>
            </View>
            {origens.map(o => (
              <View key={o.chave} style={{marginTop:12}} accessible accessibilityLabel={o.nome + (o.chave == 'sales' ? '' : ', ' + o.count) + ': ' + virgula(o.kg) + ' quilos' + (o.estimated ? ', estimativa' : '')}>
                <View style={styles.linhaentre}>
                  <Text style={styles.cinzaforte}>{o.nome}{o.chave == 'sales' ? '' : ' (' + o.count + ')'}</Text>
                  <Text style={styles.valor}>{virgula(o.kg)} kg{o.estimated ? '*' : ''}</Text>
                </View>
                <View style={styles.trilho}>
                  <View style={[styles.preenchido, {width: Math.min(100, (o.kg / totalOrigem) * 100) + '%'}]}/>
                </View>
              </View>
            ))}

            <View style={styles.nota}>
              <Ionicons name="information-circle-outline" size={14} color={cores.cinza}/>
              <Text style={[styles.cinza, {flex:1, marginLeft:6, marginTop:0, lineHeight:16}]}>
                * Estimativa pela média da categoria. Metodologia {versao(dados.methodologyVersion)} · <Text style={styles.link} onPress={verCalculo} accessibilityRole="link">ver cálculo</Text>
              </Text>
            </View>

            <TouchableOpacity style={styles.atalho} onPress={()=> router.push('/esg/ongs')} accessibilityRole="button" accessibilityLabel="Doar para uma ONG">
              <View style={styles.tile}>
                <Ionicons name="heart-outline" size={17} color={cores.verdeEsg}/>
              </View>
              <View style={{flex:1, marginLeft:12}}>
                <Text style={styles.valor}>Doar para uma ONG</Text>
                <Text style={styles.cinza}>Veja os pedidos abertos no mural</Text>
              </View>
              <Ionicons name="chevron-forward" size={16} color={cores.cinza}/>
            </TouchableOpacity>
          </View>
        )}
      </ScrollView>

      {dados && !vazio ? (
        <View style={styles.rodape}>
          <TouchableOpacity style={[styles.botao, compartilhando && {opacity:0.6}]} onPress={compartilhar} disabled={compartilhando} accessibilityRole="button" accessibilityLabel="Compartilhar certificado">
            <Ionicons name="ribbon-outline" size={18} color={cores.fundo}/>
            <Text style={styles.textobotao}>Compartilhar certificado</Text>
          </TouchableOpacity>
        </View>
      ) : null}

      <Modal visible={abrirMetodo} transparent animationType="fade" onRequestClose={()=> setAbrirMetodo(false)}>
        <View style={styles.fundomodal}>
          <View style={styles.modal}>
            <Text style={styles.titulomodal}>Como calculamos</Text>
            {metodo ? (
              <View>
                <Text style={[styles.cinza, {fontSize:13, lineHeight:18, marginTop:8}]}>{metodo.summary}</Text>
                <Text style={[styles.rotuloesg, {marginTop:14}]}>FATORES POR PEÇA · {versao(metodo.version).toUpperCase()}</Text>
                {(metodo.factors || []).map((f: any)=> (
                  <View key={f.category} style={[styles.linhaentre, {marginTop:8}]}>
                    <Text style={styles.cinzaforte}>{f.category}</Text>
                    <Text style={styles.cinza}>{virgula(f.avgMassKg, 2)} kg · {virgula(f.co2Kg)} kg CO₂</Text>
                  </View>
                ))}
              </View>
            ) : erroMetodo ? (
              <Text style={[styles.textoerro, {textAlign:'left'}]}>{erroMetodo}</Text>
            ) : (
              <ActivityIndicator color={cores.verde} style={{marginTop:16}}/>
            )}
            <TouchableOpacity style={[styles.botaotentar, {alignSelf:'stretch', alignItems:'center', marginTop:20}]} onPress={()=> setAbrirMetodo(false)} accessibilityRole="button" accessibilityLabel="Fechar">
              <Text style={styles.textotentar}>Fechar</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>
    </View>
  )
}

const styles = StyleSheet.create({
  tela:         {flex:1, backgroundColor:cores.fundo},
  conteudo:     {paddingHorizontal:20, paddingTop:56, paddingBottom:32},
  centro:       {alignItems:'center', justifyContent:'center', paddingVertical:48},
  topo:         {flexDirection:'row', alignItems:'center', justifyContent:'space-between'},
  titulo:       {fontFamily:fontes.titulo, fontSize:18, color:cores.branco},
  botaoicone:   {width:32, height:32, borderWidth:1, borderColor:cores.borda, borderRadius:8, alignItems:'center', justifyContent:'center'},
  chip:         {height:32, paddingHorizontal:14, borderRadius:999, borderWidth:1, borderColor:cores.borda, backgroundColor:cores.campo, justifyContent:'center', marginRight:8},
  chipon:       {backgroundColor:cores.verde, borderColor:cores.verde},
  textochip:    {fontFamily:fontes.textoMedio, fontSize:13, color:cores.cinza},
  textochipon:  {color:cores.fundo, fontFamily:fontes.textoForte},
  aviso:        {flexDirection:'row', alignItems:'center', backgroundColor:cores.cinzaFraco, borderRadius:10, paddingHorizontal:12, paddingVertical:8, marginTop:14},
  textoaviso:   {fontFamily:fontes.textoMedio, fontSize:11, color:cores.cinza, marginLeft:6, flex:1},
  destaque:     {backgroundColor:'rgba(168,239,196,0.08)', borderWidth:1, borderColor:'rgba(168,239,196,0.2)', borderRadius:12, padding:16, marginTop:16},
  linhaentre:   {flexDirection:'row', alignItems:'center', justifyContent:'space-between'},
  rotuloesg:    {fontFamily:fontes.textoMedio, fontSize:11, color:cores.verdeEsg, letterSpacing:0.6},
  linhatotal:   {flexDirection:'row', alignItems:'flex-end', marginTop:6},
  total:        {fontFamily:fontes.titulo, fontSize:24, color:cores.branco},
  delta:        {fontFamily:fontes.textoForte, fontSize:13, color:cores.verde, marginLeft:10, marginBottom:4},
  trio:         {flexDirection:'row', marginTop:12},
  mini:         {flex:1, backgroundColor:cores.card, borderWidth:1, borderColor:cores.borda, borderRadius:12, padding:12, marginRight:8},
  numero:       {fontFamily:fontes.titulo, fontSize:18, color:cores.branco, marginTop:8},
  card:         {backgroundColor:cores.card, borderWidth:1, borderColor:cores.borda, borderRadius:12, padding:14, marginTop:12},
  subtitulo:    {fontFamily:fontes.textoForte, fontSize:14, color:cores.branco},
  grafico:      {flexDirection:'row', alignItems:'flex-end', marginTop:14},
  coluna:       {flex:1, alignItems:'center'},
  areabarra:    {height:64, justifyContent:'flex-end', width:'100%', alignItems:'center'},
  barra:        {width:'70%', borderRadius:4},
  letra:        {fontFamily:fontes.textoMedio, fontSize:11, color:cores.cinza, marginTop:6},
  cinza:        {fontFamily:fontes.textoMedio, fontSize:11, color:cores.cinza, marginTop:2},
  cinzaforte:   {fontFamily:fontes.texto, fontSize:13, color:cores.cinza},
  valor:        {fontFamily:fontes.textoForte, fontSize:13, color:cores.branco},
  trilho:       {height:6, borderRadius:999, backgroundColor:cores.borda, marginTop:6, overflow:'hidden'},
  preenchido:   {height:6, borderRadius:999, backgroundColor:cores.verde},
  nota:         {flexDirection:'row', alignItems:'flex-start', marginTop:16},
  link:         {color:cores.verde},
  atalho:       {flexDirection:'row', alignItems:'center', backgroundColor:cores.card, borderWidth:1, borderColor:cores.borda, borderRadius:12, padding:12, marginTop:16},
  tile:         {width:34, height:34, borderRadius:8, alignItems:'center', justifyContent:'center', backgroundColor:'rgba(168,239,196,0.12)'},
  rodape:       {borderTopWidth:1, borderTopColor:cores.borda, paddingHorizontal:20, paddingTop:14, paddingBottom:28},
  botao:        {height:48, borderRadius:12, backgroundColor:cores.verde, flexDirection:'row', alignItems:'center', justifyContent:'center'},
  textobotao:   {fontFamily:fontes.textoForte, fontSize:15, color:cores.fundo, marginLeft:8},
  textoerro:    {fontFamily:fontes.texto, fontSize:14, color:cores.cinza, textAlign:'center', marginTop:12},
  botaotentar:  {borderWidth:1, borderColor:cores.borda, borderRadius:10, paddingHorizontal:18, height:44, justifyContent:'center', marginTop:16},
  textotentar:  {fontFamily:fontes.textoMedio, fontSize:14, color:cores.branco},
  fundomodal:   {flex:1, backgroundColor:cores.fundoModal, justifyContent:'center', paddingHorizontal:24},
  modal:        {backgroundColor:cores.card, borderWidth:1, borderColor:cores.borda, borderRadius:14, padding:20},
  titulomodal:  {fontFamily:fontes.titulo, fontSize:18, color:cores.branco},
})

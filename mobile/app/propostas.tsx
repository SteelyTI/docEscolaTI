import { StyleSheet, Text, View, TextInput, TouchableOpacity, FlatList, ActivityIndicator } from 'react-native'
import { useState, useEffect } from 'react'
import { useRouter } from 'expo-router'
import Ionicons from '@expo/vector-icons/Ionicons'
import { reais, paraCentavos } from '../src/RascunhoContext'
import { chamar, lerResposta } from '../src/api'
import { cores, fontes } from '../src/cores'

const ABAS = [
  {nome: 'Pendentes', status: ['PENDENTE', 'CONTRAPROPOSTA']},
  {nome: 'Aceitas', status: ['ACEITA']},
  {nome: 'Recusadas', status: ['RECUSADA']},
]

function expira(data: string){
  const h = Math.ceil((new Date(data).getTime() - Date.now()) / 3600000)
  if(h <= 0) return 'Expirada'
  return 'Expira em ' + h + ' h'
}

export default function Propostas(){
  const router = useRouter()

  const [todas, setTodas] = useState<any[]>([])
  const [aba, setAba] = useState(0)
  const [carregando, setCarregando] = useState(true)
  const [erro, setErro] = useState('')
  const [aviso, setAviso] = useState('')
  const [contraDe, setContraDe] = useState('')
  const [valorContra, setValorContra] = useState('')
  const [erroContra, setErroContra] = useState('')
  const [ocupado, setOcupado] = useState('')

  async function carregar(){
    setErro('')
    try{
      const res = await chamar('/proposals/received')
      const dados = await lerResposta(res)
      if(res.ok) setTodas(dados.data || [])
      else setErro(dados.detail || 'erro ao carregar as propostas')
    }catch(e){
      setErro('Sem conexão. Confira a internet.')
    }
    setCarregando(false)
  }

  useEffect(()=>{
    carregar()
  },[])

  async function responder(p: any, acao: string, corpo?: any){
    setAviso('')
    setOcupado(p.id)
    try{
      const res = await chamar('/proposals/' + p.id + '/' + acao, {method: 'POST', body: corpo ? JSON.stringify(corpo) : undefined})
      const dados = await lerResposta(res)
      if(res.ok){
        setTodas(lista => lista.map(x => x.id == p.id ? dados : x))
        setContraDe('')
        setValorContra('')
        if(acao == 'accept') setAviso('Proposta aceita. Combine o encontro pelo chat.')
        if(acao == 'reject') setAviso('Proposta recusada.')
        if(acao == 'counter') setAviso('Contraproposta enviada para ' + p.buyer.displayName + '.')
      }else if(acao == 'counter'){
        setErroContra(dados.detail || 'Valor inválido.')
      }else{
        setAviso(dados.detail || 'Não deu para responder a proposta.')
        carregar()
      }
    }catch(e){
      setAviso('Sem conexão. Tente de novo.')
    }
    setOcupado('')
  }

  function mandarContra(p: any){
    setErroContra('')
    const c = paraCentavos(valorContra)
    if(!c){
      setErroContra('Informe o valor da contraproposta.')
      return
    }
    if(c <= p.amountCents){
      setErroContra('A contraproposta precisa ser maior que a oferta.')
      return
    }
    if(c > p.offerPriceCents){
      setErroContra('Não pode passar do seu preço anunciado.')
      return
    }
    responder(p, 'counter', {amountCents: c})
  }

  const lista = todas.filter(p => ABAS[aba].status.includes(p.status))
  const pendentes = todas.filter(p => p.status == 'PENDENTE').length

  return (
    <View style={styles.container}>
      <View style={styles.topo}>
        <TouchableOpacity style={styles.botaoicone} onPress={()=> router.back()} accessibilityRole="button" accessibilityLabel="Voltar" hitSlop={8}>
          <Ionicons name="chevron-back" size={18} color={cores.branco}/>
        </TouchableOpacity>
        <Text style={styles.titulotopo}>Propostas recebidas</Text>
        <View style={{width:40}}/>
      </View>

      <View style={styles.abas}>
        {ABAS.map((a, i) => (
          <TouchableOpacity key={a.nome} style={[styles.aba, aba == i && styles.abaativa]} onPress={()=>{ setAba(i); setAviso(''); setContraDe('') }} accessibilityRole="tab" accessibilityState={{selected: aba == i}}>
            <Text style={[styles.textoaba, {color: aba == i ? cores.verde : cores.cinza}]}>{a.nome}{i == 0 && pendentes > 0 ? ' ' + pendentes : ''}</Text>
          </TouchableOpacity>
        ))}
      </View>

      {aviso ? <Text style={styles.aviso} accessibilityLiveRegion="polite">{aviso}</Text> : null}

      {carregando ? (
        <ActivityIndicator color={cores.verde} style={{marginTop:40}}/>
      ) : erro ? (
        <View style={styles.vazio}>
          <Text style={styles.textovazio} accessibilityLiveRegion="polite">{erro}</Text>
          <TouchableOpacity style={styles.botao} onPress={()=>{ setCarregando(true); carregar() }} accessibilityRole="button">
            <Text style={styles.textobotao}>Tentar de novo</Text>
          </TouchableOpacity>
        </View>
      ) : (
        <FlatList
          testID="propostas"
          data={lista}
          keyExtractor={(item)=> item.id}
          contentContainerStyle={{padding:24, gap:12, paddingBottom:60}}
          keyboardShouldPersistTaps="handled"
          automaticallyAdjustKeyboardInsets
          ListEmptyComponent={<Text style={styles.textovazio}>Nenhuma proposta {ABAS[aba].nome.toLowerCase()}.</Text>}
          renderItem={({item})=>(
            <View style={styles.card}>
              <View style={styles.linha}>
                <View style={styles.icone}>
                  <Ionicons name="hardware-chip-outline" size={18} color={cores.verde}/>
                </View>
                <View style={{flex:1}}>
                  <Text style={styles.titulo} numberOfLines={1}>{item.offerTitle}</Text>
                  <Text style={styles.caption}>Seu preço: R$ {reais(item.offerPriceCents)}</Text>
                </View>
              </View>

              <View style={styles.separador}/>

              <View style={styles.linha}>
                <View style={styles.avatar}>
                  <Ionicons name="person-outline" size={18} color={cores.branco}/>
                </View>
                <View style={{flex:1}}>
                  <Text style={styles.titulo}>{item.buyer.displayName}</Text>
                  <Text style={styles.caption}>Trust Score {item.buyer.trustScore}%</Text>
                </View>
                {item.status == 'PENDENTE' ? <Text style={styles.caption}>{expira(item.expiresAt)}</Text> : null}
              </View>

              <View style={styles.valorlinha}>
                <Text style={styles.caption}>Oferta · Ponto seguro</Text>
                <Text style={styles.valor}>R$ {reais(item.amountCents)}</Text>
              </View>

              {item.message ? <Text style={styles.mensagem}>“{item.message}”</Text> : null}

              {item.status == 'CONTRAPROPOSTA' ? <Text style={[styles.caption, {color:cores.verde}]}>Você mandou R$ {reais(item.counterCents)}. Esperando o comprador.</Text> : null}

              {item.status == 'PENDENTE' && contraDe == item.id ? (
                <View style={{gap:8}}>
                  <TextInput
                    style={[styles.input, erroContra ? {borderColor:cores.vermelho} : null]}
                    value={valorContra}
                    onChangeText={(t)=>{ setValorContra(t.replace(/[^\d,.]/g, '')); setErroContra('') }}
                    keyboardType="decimal-pad"
                    placeholder={'Entre ' + reais(item.amountCents) + ' e ' + reais(item.offerPriceCents)}
                    placeholderTextColor={cores.placeholder}
                    accessibilityLabel="Valor da contraproposta"
                  />
                  {erroContra ? <Text style={styles.erro} accessibilityLiveRegion="polite">{erroContra}</Text> : null}
                  <View style={styles.linha}>
                    <TouchableOpacity style={styles.botaopequeno} onPress={()=>{ setContraDe(''); setErroContra('') }} accessibilityRole="button">
                      <Text style={styles.textopequeno}>Cancelar</Text>
                    </TouchableOpacity>
                    <TouchableOpacity style={[styles.botaopequeno, styles.cheio, {flex:1}]} onPress={()=> mandarContra(item)} disabled={ocupado == item.id} accessibilityRole="button">
                      <Text style={[styles.textopequeno, {color:cores.fundo}]}>Mandar contraproposta</Text>
                    </TouchableOpacity>
                  </View>
                </View>
              ) : item.status == 'PENDENTE' ? (
                <View style={styles.linha}>
                  <TouchableOpacity style={[styles.botaopequeno, styles.cheio, {flex:1}]} onPress={()=> responder(item, 'accept')} disabled={ocupado == item.id} accessibilityRole="button" accessibilityLabel={'Aceitar proposta de ' + item.buyer.displayName}>
                    <Text style={[styles.textopequeno, {color:cores.fundo}]}>Aceitar</Text>
                  </TouchableOpacity>
                  <TouchableOpacity style={[styles.botaopequeno, {flex:1.4, paddingHorizontal:8}]} onPress={()=>{ setContraDe(item.id); setValorContra(''); setErroContra('') }} accessibilityRole="button" accessibilityLabel={'Contraproposta para ' + item.buyer.displayName}>
                    <Text style={styles.textopequeno} numberOfLines={1}>Contraproposta</Text>
                  </TouchableOpacity>
                  <TouchableOpacity style={[styles.botaopequeno, {borderColor:cores.borda}]} onPress={()=> responder(item, 'reject')} disabled={ocupado == item.id} accessibilityRole="button" accessibilityLabel={'Recusar proposta de ' + item.buyer.displayName}>
                    <Text style={[styles.textopequeno, {color:cores.cinza}]}>Recusar</Text>
                  </TouchableOpacity>
                </View>
              ) : null}

              {item.threadId ? (
                <TouchableOpacity onPress={()=> router.push('/conversa/' + item.threadId)} accessibilityRole="button" accessibilityLabel={'Abrir conversa com ' + item.buyer.displayName}>
                  <Text style={styles.link}>Abrir conversa</Text>
                </TouchableOpacity>
              ) : null}
            </View>
          )}
        />
      )}
    </View>
  )
}

const styles = StyleSheet.create({
  container:   {flex:1, backgroundColor:cores.fundo, paddingTop:42},
  topo:        {flexDirection:'row', alignItems:'center', justifyContent:'space-between', paddingHorizontal:24, paddingBottom:12},
  botaoicone:  {width:40, height:40, borderRadius:12, borderWidth:1, borderColor:cores.borda, alignItems:'center', justifyContent:'center'},
  titulotopo:  {fontFamily:fontes.textoForte, fontSize:16, color:cores.branco},
  abas:        {flexDirection:'row', gap:8, paddingHorizontal:24},
  aba:         {flex:1, minHeight:44, borderRadius:999, borderWidth:1, borderColor:cores.borda, alignItems:'center', justifyContent:'center'},
  abaativa:    {borderColor:cores.verde, backgroundColor:cores.verdeFraco},
  textoaba:    {fontFamily:fontes.textoMedio, fontSize:13},
  aviso:       {fontFamily:fontes.textoMedio, fontSize:13, color:cores.verde, paddingHorizontal:24, paddingTop:12},
  card:        {padding:14, borderRadius:12, borderWidth:1, borderColor:cores.borda, backgroundColor:cores.card, gap:10},
  linha:       {flexDirection:'row', alignItems:'center', gap:10},
  icone:       {width:36, height:36, borderRadius:10, backgroundColor:cores.verdeFraco, alignItems:'center', justifyContent:'center'},
  avatar:      {width:36, height:36, borderRadius:18, backgroundColor:cores.borda, alignItems:'center', justifyContent:'center'},
  separador:   {height:1, backgroundColor:cores.borda},
  titulo:      {fontFamily:fontes.textoForte, fontSize:14, color:cores.branco},
  caption:     {fontFamily:fontes.texto, fontSize:13, color:cores.cinza},
  valorlinha:  {flexDirection:'row', alignItems:'center', justifyContent:'space-between', padding:12, borderRadius:10, backgroundColor:cores.verdeFraco},
  valor:       {fontFamily:fontes.titulo, fontSize:20, color:cores.verde},
  mensagem:    {fontFamily:fontes.texto, fontSize:14, color:cores.branco},
  input:       {minHeight:48, paddingHorizontal:14, borderRadius:12, borderWidth:1, borderColor:cores.borda, backgroundColor:cores.campo, color:cores.branco, fontFamily:fontes.texto, fontSize:15},
  erro:        {fontFamily:fontes.textoMedio, fontSize:13, color:cores.vermelho},
  botaopequeno:{height:44, paddingHorizontal:12, borderRadius:10, borderWidth:1, borderColor:cores.verde, alignItems:'center', justifyContent:'center'},
  cheio:       {backgroundColor:cores.verde},
  textopequeno:{fontFamily:fontes.textoForte, fontSize:13, color:cores.verde},
  link:        {fontFamily:fontes.textoForte, fontSize:13, color:cores.verde, textAlign:'center', paddingVertical:4},
  vazio:       {alignItems:'center', gap:12, marginTop:60, paddingHorizontal:24},
  textovazio:  {fontFamily:fontes.texto, fontSize:14, color:cores.cinza, textAlign:'center', marginTop:30},
  botao:       {height:48, paddingHorizontal:18, borderRadius:12, backgroundColor:cores.verde, alignItems:'center', justifyContent:'center'},
  textobotao:  {fontFamily:fontes.textoForte, fontSize:15, color:cores.fundo},
})

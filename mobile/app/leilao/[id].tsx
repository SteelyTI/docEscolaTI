import { StyleSheet, Text, View, TextInput, ScrollView, TouchableOpacity, ActivityIndicator, KeyboardAvoidingView, Platform, Modal } from 'react-native'
import { useState, useEffect, useRef } from 'react'
import { useRouter, useLocalSearchParams } from 'expo-router'
import Ionicons from '@expo/vector-icons/Ionicons'
import { reais, paraCentavos } from '../../src/RascunhoContext'
import { chamar, lerResposta } from '../../src/api'
import { ouvirLeilao, CONSULTA_SEM_REALTIME, CONSULTA_AO_VIVO } from '../../src/tempoReal'
import { cores, fontes } from '../../src/cores'

const IMAGENS = [
  {icone: 'hardware-chip-outline', placa: true},
  {icone: 'save-outline', placa: false},
  {icone: 'headset-outline', placa: false},
  {icone: 'keypad-outline', placa: false},
  {icone: 'hardware-chip-outline', placa: true},
  {icone: 'battery-half-outline', placa: false},
  {icone: 'disc-outline', placa: false},
  {icone: 'wifi-outline', placa: false},
  {icone: 'hardware-chip-outline', placa: true},
]

const CODIGO = '4815'

function duracao(segundos: number){
  if(segundos % 60 == 0) return (segundos / 60) + ' min'
  return segundos + ' s'
}

function novaChave(){
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c)=>{
    const r = Math.random() * 16 | 0
    const v = c == 'x' ? r : (r & 0x3 | 0x8)
    return v.toString(16)
  })
}

function relogio(ms: number){
  if(ms < 0) ms = 0
  const s = Math.floor(ms / 1000)
  const dias = Math.floor(s / 86400)
  const h = String(Math.floor(s % 86400 / 3600)).padStart(2, '0')
  const m = String(Math.floor(s % 3600 / 60)).padStart(2, '0')
  const seg = String(s % 60).padStart(2, '0')
  return (dias > 0 ? dias + 'd ' : '') + h + ':' + m + ':' + seg
}

function haQuanto(data: string){
  const min = Math.floor((Date.now() - new Date(data).getTime()) / 60000)
  if(min < 1) return 'agora'
  if(min < 60) return 'há ' + min + ' min'
  if(min < 1440) return 'há ' + Math.floor(min / 60) + ' h'
  return 'há ' + Math.floor(min / 1440) + ' d'
}

function Captcha({visivel, aoConfirmar, aoCancelar}: any){
  const [marcadas, setMarcadas] = useState<number[]>([])
  const [tentativa, setTentativa] = useState(1)
  const [convencional, setConvencional] = useState(false)
  const [codigo, setCodigo] = useState('')
  const [erro, setErro] = useState('')

  useEffect(()=>{
    if(visivel){
      setMarcadas([])
      setTentativa(1)
      setConvencional(false)
      setCodigo('')
      setErro('')
    }
  },[visivel])

  function marcar(i: number){
    setErro('')
    if(marcadas.includes(i)) setMarcadas(marcadas.filter(x => x != i))
    else setMarcadas([...marcadas, i])
  }

  function errou(){
    if(tentativa >= 3){
      aoCancelar('Não deu para confirmar. Espere alguns minutos e tente de novo.')
      return
    }
    setTentativa(tentativa + 1)
    setMarcadas([])
    setCodigo('')
    setErro('Resposta errada. Tente de novo.')
  }

  function confirmar(){
    let certo = false
    if(convencional){
      certo = codigo.trim() == CODIGO
    }else{
      const placas = IMAGENS.map((img, i)=> img.placa ? i : -1).filter(i => i >= 0)
      certo = marcadas.length == placas.length && placas.every(i => marcadas.includes(i))
    }
    if(!certo){
      errou()
      return
    }
    aoConfirmar('mock-turnstile-' + Date.now())
  }

  return (
    <Modal visible={visivel} animationType="slide" onRequestClose={()=> aoCancelar('')}>
      <View style={styles.container}>
        <View style={styles.topo}>
          <TouchableOpacity style={styles.botaoicone} onPress={()=> aoCancelar('')} accessibilityRole="button" accessibilityLabel="Fechar verificação" hitSlop={8}>
            <Ionicons name="close" size={18} color={cores.branco}/>
          </TouchableOpacity>
          <Text style={styles.titulotopo}>Verificação de segurança</Text>
          <View style={{width:40}}/>
        </View>
        <ScrollView contentContainerStyle={{padding:24, paddingTop:8, gap:12}}>
          <View style={styles.info}>
            <Ionicons name="shield-checkmark-outline" size={18} color={cores.verde}/>
            <View style={{flex:1, gap:2}}>
              <Text style={styles.rotulo}>Confirme que você é uma pessoa</Text>
              <Text style={styles.caption}>Esta etapa protege sua conta contra robôs.</Text>
            </View>
          </View>

          <View style={[styles.card, {gap:4}]}>
            <Text style={styles.etapa}>DESAFIO · TENTATIVA {tentativa} DE 3</Text>
            <Text style={styles.titulo}>{convencional ? 'Digite os números ' + CODIGO.split('').join(' ') : 'Toque em todas as placas de vídeo'}</Text>
          </View>

          {convencional ? (
            <TextInput
              style={styles.input}
              value={codigo}
              onChangeText={(t)=>{ setCodigo(t.replace(/\D/g, '')); setErro('') }}
              keyboardType="number-pad"
              maxLength={4}
              placeholder="0000"
              placeholderTextColor={cores.placeholder}
              accessibilityLabel="Números da verificação"
            />
          ) : (
            <View style={styles.grade}>
              {IMAGENS.map((img, i)=>{
                const on = marcadas.includes(i)
                return (
                  <TouchableOpacity key={i} style={[styles.ctile, on && styles.ctileon]} onPress={()=> marcar(i)} accessibilityRole="checkbox" accessibilityLabel={'Imagem ' + (i + 1)} accessibilityState={{checked: on}}>
                    <Ionicons name={img.icone as any} size={32} color={on ? cores.verde : cores.cinza}/>
                    {on ? <View style={styles.ok}><Ionicons name="checkmark" size={12} color={cores.fundo}/></View> : null}
                  </TouchableOpacity>
                )
              })}
            </View>
          )}

          {erro ? <Text style={styles.erro} accessibilityLiveRegion="polite">{erro}</Text> : null}

          <View style={[styles.info, {borderColor:cores.verdeEsg}]}>
            <Ionicons name="leaf-outline" size={16} color={cores.verdeEsg}/>
            <Text style={[styles.caption, {flex:1}]}>Suas respostas ajudam a IA do Steely a aprender e rendem <Text style={{color:cores.verdeEsg}}>moedas de participação</Text>, dentro do limite diário.</Text>
          </View>

          <TouchableOpacity style={styles.linhaentre} onPress={()=>{ setConvencional(!convencional); setErro(''); setMarcadas([]) }} accessibilityRole="button" accessibilityLabel={convencional ? 'Voltar para as imagens' : 'Não consigo ver as imagens'}>
            <Text style={[styles.rotulo, {color:cores.verde}]}>{convencional ? 'Voltar para as imagens' : 'Não consigo ver as imagens'}</Text>
            <Text style={styles.caption}>{convencional ? 'Desafio com imagens' : 'Verificação convencional'}</Text>
          </TouchableOpacity>
        </ScrollView>
        <View style={styles.rodape}>
          <TouchableOpacity style={styles.botaosecundario} onPress={()=> aoCancelar('')} accessibilityRole="button">
            <Text style={styles.textobranco}>Cancelar</Text>
          </TouchableOpacity>
          <TouchableOpacity style={[styles.botao, {flex:1}]} onPress={confirmar} accessibilityRole="button">
            <Text style={styles.textobotao}>Confirmar respostas</Text>
          </TouchableOpacity>
        </View>
      </View>
    </Modal>
  )
}

export default function Leilao(){
  const router = useRouter()
  const params = useLocalSearchParams()
  const id = Array.isArray(params.id) ? params.id[0] : params.id

  const [leilao, setLeilao] = useState<any>(null)
  const [lances, setLances] = useState<any[]>([])
  const [valor, setValor] = useState('')
  const [carregando, setCarregando] = useState(true)
  const [enviando, setEnviando] = useState(false)
  const [erro, setErro] = useState('')
  const [erroLance, setErroLance] = useState('')
  const [aviso, setAviso] = useState('')
  const [agora, setAgora] = useState(Date.now())
  const [captcha, setCaptcha] = useState(false)
  const desvio = useRef(0)
  const ultimaBusca = useRef(0)
  const chave = useRef('')
  const buscouFim = useRef(false)
  const [aoVivo, setAoVivo] = useState(false)

  async function buscar(){
    const vez = ++ultimaBusca.current
    const res = await chamar('/auctions/' + id)
    const dados = await lerResposta(res)
    if(!res.ok) return dados
    if(vez != ultimaBusca.current) return null
    if(dados.serverTime) desvio.current = new Date(dados.serverTime).getTime() - Date.now()
    setLeilao(dados)
    const r2 = await chamar('/auctions/' + id + '/bids?limit=10')
    const d2 = await lerResposta(r2)
    if(r2.ok && vez == ultimaBusca.current) setLances(d2.data || [])
    return null
  }

  async function carregar(){
    setErro('')
    if(!id || !/^[A-Za-z0-9-]+$/.test(id)){
      setErro('Leilão não encontrado.')
      setCarregando(false)
      return
    }
    try{
      const falha = await buscar()
      if(falha) setErro(falha.detail || 'erro ao abrir o leilão')
    }catch(e){
      setErro('Sem conexão. Confira a internet.')
    }
    setCarregando(false)
  }

  useEffect(()=>{
    carregar()
  },[id])

  useEffect(()=>{
    if(!leilao) return
    const desligar = ouvirLeilao(leilao.id, ()=>{
      buscar().catch(()=>{})
    }, (estado: string)=>{
      setAoVivo(estado == 'SUBSCRIBED')
    })
    return ()=>{
      desligar()
      setAoVivo(false)
    }
  },[leilao && leilao.id])

  useEffect(()=>{
    if(!leilao) return
    const t = setInterval(()=>{
      buscar().catch(()=>{})
    }, aoVivo ? CONSULTA_AO_VIVO : CONSULTA_SEM_REALTIME)
    return ()=> clearInterval(t)
  },[leilao && leilao.id, aoVivo])

  useEffect(()=>{
    const t = setInterval(()=> setAgora(Date.now()), 1000)
    return ()=> clearInterval(t)
  },[])

  const restante = leilao ? new Date(leilao.endsAt).getTime() - (agora + desvio.current) : 0

  useEffect(()=>{
    if(!leilao || leilao.status != 'ABERTO') return
    if(restante <= 0 && !buscouFim.current){
      buscouFim.current = true
      buscar().catch(()=>{})
    }
    if(restante > 0) buscouFim.current = false
  },[restante, leilao])

  function mudarValor(t: string){
    setValor(t.replace(/[^\d,.]/g, ''))
    setErroLance('')
    chave.current = ''
  }

  function somar(c: number){
    const base = paraCentavos(valor) || leilao.minNextBidCents - leilao.minIncrementCents
    mudarValor(String((base + c) / 100))
  }

  async function enviar(token?: string){
    setErroLance('')
    setAviso('')
    const centavos = paraCentavos(valor)
    if(!centavos){
      setErroLance('Informe o valor do seu lance.')
      return
    }
    if(enviando) return
    if(!chave.current) chave.current = novaChave()
    setEnviando(true)
    try{
      const h: any = {'Idempotency-Key': chave.current}
      if(token) h['X-Turnstile-Token'] = token
      const res = await chamar('/auctions/' + leilao.id + '/bids', {method: 'POST', headers: h, body: JSON.stringify({amountCents: centavos, lastSeenBid: leilao.currentPriceCents})})
      const dados = await lerResposta(res)
      if(res.ok || (res.status >= 400 && res.status < 500 && res.status != 401 && res.status != 403 && res.status != 408 && res.status != 429 && dados.code != 'IDEMPOTENCY_IN_PROGRESS')) chave.current = ''
      if(res.ok){
        setValor('')
        setLeilao(dados.auction)
        setAviso(dados.extended ? 'Lance aceito! Ele entrou no fim e o leilão foi prorrogado.' : 'Lance aceito! Você está na frente.')
        await buscar().catch(()=> null)
      }else if(dados.code == 'CAPTCHA_REQUIRED'){
        if(__DEV__) setCaptcha(true)
        else setErroLance('Depois de 3 lances seguidos precisamos confirmar que você é humano. Dê esse lance pelo site por enquanto.')
      }else if(dados.code == 'BID_OUTDATED'){
        if(dados.auction) setLeilao(dados.auction)
        setErroLance('Alguém deu um lance antes. O lance atual é R$ ' + reais(dados.auction ? dados.auction.currentPriceCents : 0) + '. Confira e tente de novo.')
        await buscar().catch(()=> null)
      }else if(dados.code == 'AUCTION_ENDED'){
        setErroLance('Esse leilão já foi encerrado.')
        await buscar().catch(()=> null)
      }else{
        setErroLance(dados.detail || 'Não deu para dar o lance.')
      }
    }catch(e){
      setErroLance('Sem conexão. Seu lance não foi enviado, tente de novo.')
    }
    setEnviando(false)
  }

  function captchaOk(token: string){
    setCaptcha(false)
    enviar(token)
  }

  function captchaCancelado(msg: string){
    setCaptcha(false)
    setErroLance(msg || 'Sem a verificação o lance não foi enviado.')
  }

  const topo = (
    <View style={styles.topo}>
      <TouchableOpacity style={styles.botaoicone} onPress={()=> router.back()} accessibilityRole="button" accessibilityLabel="Voltar" hitSlop={8}>
        <Ionicons name="chevron-back" size={18} color={cores.branco}/>
      </TouchableOpacity>
      <Text style={styles.titulotopo}>Leilão</Text>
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
          <TouchableOpacity style={styles.botao} onPress={()=>{ setCarregando(true); carregar() }} accessibilityRole="button">
            <Text style={styles.textobotao}>Tentar de novo</Text>
          </TouchableOpacity>
        </View>
      </View>
    )
  }

  const aberto = leilao.status == 'ABERTO' && restante > 0
  const agendado = leilao.status == 'AGENDADO'
  const encerrado = leilao.status == 'ENCERRADO' || (leilao.status == 'ABERTO' && restante <= 0)
  const podeLance = aberto && !leilao.isSeller && !leilao.isLeading
  const inc = leilao.minIncrementCents
  const sniping = leilao.antiSniping || {}

  return (
    <KeyboardAvoidingView style={styles.container} behavior={Platform.OS == 'ios' ? 'padding' : undefined}>
      {topo}
      <ScrollView contentContainerStyle={{padding:24, paddingTop:8, gap:14, paddingBottom:40}} keyboardShouldPersistTaps="handled">
        <View style={[styles.card, {padding:0, overflow:'hidden'}]}>
          <View style={styles.foto}>
            <Ionicons name="hardware-chip-outline" size={40} color={cores.verde}/>
            <View style={styles.selo} accessibilityLiveRegion="polite">
              <Ionicons name="time-outline" size={13} color={cores.fundo}/>
              <Text style={styles.textoselo}>{encerrado ? 'Encerrado' : agendado ? 'Abre em ' + relogio(new Date(leilao.startsAt).getTime() - agora - desvio.current) : 'Termina em ' + relogio(restante)}</Text>
            </View>
          </View>
          <View style={{padding:14, gap:4}}>
            <Text style={styles.titulo}>{leilao.title}</Text>
            <Text style={styles.caption}>{leilao.seller.verified ? 'Vendedor verificado' : 'Vendedor'} · {leilao.seller.displayName} · {leilao.neighborhood}</Text>
          </View>
        </View>

        <View style={styles.linhaentre}>
          <View style={{gap:2}}>
            <Text style={styles.caption}>{leilao.bidsCount > 0 ? 'Lance atual' : 'Lance inicial'}</Text>
            <Text style={styles.precogrande}>R$ {reais(leilao.bidsCount > 0 ? leilao.currentPriceCents : leilao.startingPriceCents)}</Text>
          </View>
          <View style={{gap:2, alignItems:'flex-end'}}>
            <Text style={styles.caption}>{leilao.bidsCount == 1 ? '1 lance' : leilao.bidsCount + ' lances'}</Text>
            <Text style={styles.rotulo}>{leilao.participants == 1 ? '1 pessoa' : leilao.participants + ' pessoas'}</Text>
          </View>
        </View>

        {encerrado ? (
          <View style={[styles.info, leilao.winner && leilao.winner.isMe ? {borderColor:cores.verde, backgroundColor:cores.verdeFraco} : null]} accessibilityLiveRegion="polite">
            <Ionicons name={leilao.winner && leilao.winner.isMe ? 'trophy-outline' : 'flag-outline'} size={18} color={leilao.winner && leilao.winner.isMe ? cores.verde : cores.cinza}/>
            <View style={{flex:1, gap:2}}>
              <Text style={styles.rotulo}>{leilao.winner && leilao.winner.isMe ? 'Você venceu o leilão!' : 'Leilão encerrado'}</Text>
              <Text style={styles.caption}>{leilao.winner ? (leilao.winner.isMe ? (leilao.awaitingPickup ? 'Confirme a retirada em até 48 h para não perder o item.' : 'Valor final R$ ' + reais(leilao.winner.amountCents) + '.') : 'Vencedor: ' + leilao.winner.displayName + ' com R$ ' + reais(leilao.winner.amountCents) + '.' + (leilao.awaitingPickup ? ' Aguardando a retirada.' : '')) : 'Ninguém deu lance.'}</Text>
            </View>
          </View>
        ) : (
          <View style={styles.info}>
            <Ionicons name="trending-up-outline" size={16} color={cores.verde}/>
            <Text style={[styles.caption, {flex:1}]}>Lance mínimo <Text style={{color:cores.branco}}>R$ {reais(leilao.minNextBidCents)}</Text> · incremento de R$ {reais(inc)}</Text>
          </View>
        )}

        {!encerrado && sniping.enabled ? (
          <View style={styles.aviso}>
            <Ionicons name="timer-outline" size={16} color={cores.cinza}/>
            <Text style={[styles.caption, {flex:1}]}>Lance nos últimos {duracao(sniping.windowSeconds)} prorroga o fim em +{duracao(sniping.extensionSeconds)}{sniping.maxExtensions && leilao.extensions < sniping.maxExtensions ? ', até ' + sniping.maxExtensions + ' vezes' : ''}.{leilao.extensions > 0 ? ' Já foi prorrogado ' + (leilao.extensions == 1 ? '1 vez.' : leilao.extensions + ' vezes.') : ''}</Text>
          </View>
        ) : null}

        {leilao.isSeller && !encerrado ? (
          <View style={styles.aviso}>
            <Ionicons name="person-outline" size={16} color={cores.cinza}/>
            <Text style={[styles.caption, {flex:1}]}>Este leilão é seu. Você acompanha os lances, mas não pode participar.</Text>
          </View>
        ) : null}

        {leilao.isLeading ? (
          <View style={[styles.info, {borderColor:cores.verde, backgroundColor:cores.verdeFraco}]}>
            <Ionicons name="checkmark-circle-outline" size={16} color={cores.verde}/>
            <Text style={[styles.caption, {flex:1, color:cores.verdeEsg}]}>Você está na frente. Espere alguém cobrir para dar outro lance.</Text>
          </View>
        ) : null}

        {podeLance ? (
          <View style={{gap:8}}>
            <Text style={styles.rotulo}>Seu lance <Text style={{color:cores.vermelho}}>*</Text></Text>
            <View style={[styles.campovalor, erroLance ? {borderColor:cores.vermelho} : null]}>
              <Text style={styles.cifrao}>R$</Text>
              <TextInput
                style={styles.inputvalor}
                value={valor}
                onChangeText={mudarValor}
                keyboardType="decimal-pad"
                placeholder={reais(leilao.minNextBidCents)}
                placeholderTextColor={cores.placeholder}
                accessibilityLabel="Valor do seu lance"
              />
            </View>
            <View style={styles.linha}>
              <TouchableOpacity style={styles.chip} onPress={()=> mudarValor(String(leilao.minNextBidCents / 100))} accessibilityRole="button" accessibilityLabel={'Lance mínimo de R$ ' + reais(leilao.minNextBidCents)}>
                <Text style={styles.textochip}>Mínimo</Text>
              </TouchableOpacity>
              <TouchableOpacity style={styles.chip} onPress={()=> somar(inc)} accessibilityRole="button" accessibilityLabel={'Somar R$ ' + reais(inc)}>
                <Text style={styles.textochip}>+R$ {reais(inc)}</Text>
              </TouchableOpacity>
              <TouchableOpacity style={styles.chip} onPress={()=> somar(inc * 5)} accessibilityRole="button" accessibilityLabel={'Somar R$ ' + reais(inc * 5)}>
                <Text style={styles.textochip}>+R$ {reais(inc * 5)}</Text>
              </TouchableOpacity>
            </View>
          </View>
        ) : null}

        {erroLance ? <Text style={styles.erro} accessibilityLiveRegion="polite">{erroLance}</Text> : null}
        {aviso ? <Text style={styles.ok2} accessibilityLiveRegion="polite">{aviso}</Text> : null}

        <Text style={styles.rotulo}>Últimos lances</Text>
        {lances.length == 0 ? <Text style={styles.caption}>Ainda não teve lance. O primeiro sai por R$ {reais(leilao.startingPriceCents)}.</Text> : null}
        {lances.map(b => (
          <View key={b.id} style={[styles.card, styles.linhaentre, {paddingVertical:10}, b.mine && {borderColor:cores.verde}]}>
            <Text style={[styles.rotulo, {flex:1}]}>{b.bidderName}{b.status == 'WON' ? ' · venceu' : ''}</Text>
            <Text style={[styles.caption, {marginRight:12}]}>{haQuanto(b.createdAt)}</Text>
            <Text style={styles.preco}>R$ {reais(b.amountCents)}</Text>
          </View>
        ))}
      </ScrollView>

      <View style={styles.rodape}>
        <TouchableOpacity style={styles.botaosecundario} onPress={()=> router.back()} accessibilityRole="button">
          <Text style={styles.textobranco}>Voltar</Text>
        </TouchableOpacity>
        <TouchableOpacity style={[styles.botao, {flex:1}, (!podeLance || enviando) && {opacity:0.4}]} onPress={()=> enviar()} disabled={!podeLance || enviando} accessibilityRole="button" accessibilityLabel="Dar lance" accessibilityState={{disabled: !podeLance || enviando, busy: enviando}}>
          {enviando ? <ActivityIndicator color={cores.fundo}/> : (
            <View style={styles.linha}>
              <Ionicons name="hammer-outline" size={18} color={cores.fundo}/>
              <Text style={styles.textobotao}>Dar lance</Text>
            </View>
          )}
        </TouchableOpacity>
      </View>

      <Captcha visivel={captcha} aoConfirmar={captchaOk} aoCancelar={captchaCancelado}/>
    </KeyboardAvoidingView>
  )
}

const styles = StyleSheet.create({
  container:      {flex:1, backgroundColor:cores.fundo, paddingTop:42},
  topo:           {flexDirection:'row', alignItems:'center', justifyContent:'space-between', paddingHorizontal:24, paddingBottom:8},
  botaoicone:     {width:40, height:40, borderRadius:12, borderWidth:1, borderColor:cores.borda, alignItems:'center', justifyContent:'center'},
  titulotopo:     {fontFamily:fontes.textoForte, fontSize:16, color:cores.branco},
  card:           {padding:14, borderRadius:12, borderWidth:1, borderColor:cores.borda, backgroundColor:cores.card},
  foto:           {height:112, backgroundColor:cores.verdeFraco, alignItems:'center', justifyContent:'center'},
  selo:           {position:'absolute', top:10, left:10, flexDirection:'row', alignItems:'center', gap:4, paddingHorizontal:10, paddingVertical:4, borderRadius:999, backgroundColor:cores.verde},
  textoselo:      {fontFamily:fontes.textoForte, fontSize:13, color:cores.fundo},
  titulo:         {fontFamily:fontes.textoForte, fontSize:16, color:cores.branco},
  caption:        {fontFamily:fontes.texto, fontSize:13, color:cores.cinza},
  etapa:          {fontFamily:fontes.textoMedio, fontSize:11, color:cores.verde, letterSpacing:0.6},
  rotulo:         {fontFamily:fontes.textoForte, fontSize:14, color:cores.branco},
  precogrande:    {fontFamily:fontes.titulo, fontSize:24, color:cores.verde},
  preco:          {fontFamily:fontes.titulo, fontSize:15, color:cores.verde},
  linha:          {flexDirection:'row', alignItems:'center', gap:8},
  linhaentre:     {flexDirection:'row', alignItems:'center', justifyContent:'space-between'},
  info:           {flexDirection:'row', alignItems:'center', gap:10, padding:12, borderRadius:12, borderWidth:1, borderColor:cores.borda, backgroundColor:cores.card},
  aviso:          {flexDirection:'row', alignItems:'center', gap:8, padding:12, borderRadius:12, backgroundColor:cores.cinzaFraco},
  campovalor:     {flexDirection:'row', alignItems:'center', gap:8, minHeight:56, paddingHorizontal:16, borderRadius:12, borderWidth:1, borderColor:cores.verde, backgroundColor:cores.campo},
  cifrao:         {fontFamily:fontes.titulo, fontSize:20, color:cores.cinza},
  inputvalor:     {flex:1, fontFamily:fontes.titulo, fontSize:24, color:cores.branco},
  chip:           {flex:1, minHeight:44, borderRadius:999, borderWidth:1, borderColor:cores.borda, backgroundColor:cores.campo, alignItems:'center', justifyContent:'center'},
  textochip:      {fontFamily:fontes.textoMedio, fontSize:13, color:cores.branco},
  erro:           {fontFamily:fontes.textoMedio, fontSize:13, color:cores.vermelho},
  ok2:            {fontFamily:fontes.textoMedio, fontSize:13, color:cores.verde},
  input:          {minHeight:56, paddingHorizontal:16, borderRadius:12, borderWidth:1, borderColor:cores.borda, backgroundColor:cores.campo, color:cores.branco, fontFamily:fontes.titulo, fontSize:24, letterSpacing:6},
  grade:          {flexDirection:'row', flexWrap:'wrap', gap:10, justifyContent:'space-between'},
  ctile:          {width:'31%', aspectRatio:1, borderRadius:12, borderWidth:1, borderColor:cores.borda, backgroundColor:cores.card, alignItems:'center', justifyContent:'center'},
  ctileon:        {borderColor:cores.verde, backgroundColor:cores.verdeFraco},
  ok:             {position:'absolute', top:6, right:6, width:18, height:18, borderRadius:9, backgroundColor:cores.verde, alignItems:'center', justifyContent:'center'},
  rodape:         {flexDirection:'row', gap:10, paddingHorizontal:24, paddingTop:12, paddingBottom:34, borderTopWidth:1, borderTopColor:cores.borda, backgroundColor:cores.fundo},
  botao:          {height:52, paddingHorizontal:18, borderRadius:12, backgroundColor:cores.verde, alignItems:'center', justifyContent:'center'},
  textobotao:     {fontFamily:fontes.textoForte, fontSize:15, color:cores.fundo},
  botaosecundario:{height:52, paddingHorizontal:18, borderRadius:12, borderWidth:1, borderColor:cores.borda, alignItems:'center', justifyContent:'center'},
  textobranco:    {fontFamily:fontes.textoForte, fontSize:15, color:cores.branco},
  vazio:          {alignItems:'center', gap:12, marginTop:60, paddingHorizontal:24},
  textovazio:     {fontFamily:fontes.texto, fontSize:14, color:cores.cinza, textAlign:'center'},
})

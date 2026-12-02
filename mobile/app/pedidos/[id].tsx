import { StyleSheet, Text, View, ScrollView, TouchableOpacity, ActivityIndicator, RefreshControl } from 'react-native'
import { useState, useCallback } from 'react'
import { useRouter, useLocalSearchParams, useFocusEffect } from 'expo-router'
import Ionicons from '@expo/vector-icons/Ionicons'
import { reais } from '../../src/RascunhoContext'
import { chamar, lerResposta } from '../../src/api'
import { useSessao } from '../../src/SessaoContext'
import { cores, fontes } from '../../src/cores'

const DIA = 86400000
const ENCERRADAS = ['RESOLVIDA_COMPRADOR', 'RESOLVIDA_VENDEDOR', 'ENCERRADA']

function dois(n: number){
  return String(n).padStart(2, '0')
}

function data(d: string){
  const x = new Date(d)
  return dois(x.getDate()) + '/' + dois(x.getMonth() + 1)
}

function hora(d: string){
  const x = new Date(d)
  return dois(x.getHours()) + ':' + dois(x.getMinutes())
}

function faltam(d: string){
  const n = Math.ceil((new Date(d).getTime() - Date.now()) / DIA)
  if(n <= 0) return 'hoje'
  if(n == 1) return '1 dia'
  return n + ' dias'
}

function comCentavos(cents: number){
  return (cents / 100).toLocaleString('pt-BR', {minimumFractionDigits: 2, maximumFractionDigits: 2})
}

function evento(p: any, codigo: string){
  return (p.timeline || []).find((t: any)=> t.code == codigo)
}

async function buscarDisputa(pedidoId: string){
  try{
    const res = await chamar('/disputes?orderId=' + pedidoId)
    if(!res.ok) return {disputa: null, falhou: true}
    const dados = await lerResposta(res)
    return {disputa: (dados.data || []).find((d: any)=> ENCERRADAS.indexOf(d.status) < 0) || null, falhou: false}
  }catch(e){
    return {disputa: null, falhou: true}
  }
}

function etapas(p: any){
  const pago = evento(p, 'PAYMENT_HELD')
  const combinado = evento(p, 'MEETUP_CONFIRMED')
  const entregue = evento(p, 'DELIVERED')
  const liberado = evento(p, 'ESCROW_RELEASED')
  let encontro: any = {kind: 'MEETUP', done: false, at: null, place: null}
  if(p.meetup) encontro = {kind: 'MEETUP', done: p.meetup.status == 'CONFIRMADO' || p.meetup.status == 'CONCLUIDO', at: p.meetup.scheduledAt, place: p.meetup.placeName}
  else if(combinado) encontro = {kind: 'MEETUP', done: true, at: combinado.at, place: combinado.label.replace('Encontro confirmado: ', '')}
  const garantiaAte = p.escrow.custodyReleasesAt
  return [
    {kind: 'CONFIRMED', done: true, at: pago ? pago.at : p.createdAt},
    encontro,
    {kind: 'DELIVERED', done: !!entregue, at: entregue ? entregue.at : p.deliveredAt},
    {kind: 'WARRANTY', done: !!liberado || (!!garantiaAte && new Date(garantiaAte).getTime() <= Date.now()), at: garantiaAte},
  ]
}

function etapa(t: any){
  if(t.kind == 'CONFIRMED') return {titulo: 'Pedido confirmado', texto: data(t.at) + ' · ' + hora(t.at), icone: 'checkmark'}
  if(t.kind == 'MEETUP') return {titulo: t.done ? 'Encontro combinado' : 'Encontro a combinar', texto: t.at ? (t.place ? t.place + ' · ' : '') + data(t.at) + ', ' + hora(t.at) : 'Combine o horário pelo chat', icone: 'checkmark'}
  if(t.kind == 'DELIVERED') return {titulo: 'Entrega confirmada por QR Code', texto: t.done ? data(t.at) + ' · ' + hora(t.at) : 'No encontro, mostre ou leia o QR Code', icone: 'checkmark'}
  return {titulo: 'Garantia de 7 dias', texto: t.at ? (t.done ? 'Encerrada em ' : 'Válida até ') + data(t.at) + ' · ' + hora(t.at) : 'Começa a contar na entrega', icone: 'shield-outline'}
}

export default function DetalhePedido(){
  const router = useRouter()
  const sessao = useSessao()
  const params = useLocalSearchParams()
  const id = Array.isArray(params.id) ? params.id[0] : params.id
  const idValido = !!id && /^[A-Za-z0-9-]+$/.test(id)

  const [pedido, setPedido] = useState<any>(null)
  const [disputa, setDisputa] = useState<any>(null)
  const [erroDisputa, setErroDisputa] = useState(false)
  const [carregando, setCarregando] = useState(true)
  const [atualizando, setAtualizando] = useState(false)
  const [erro, setErro] = useState('')
  const [aviso, setAviso] = useState('')

  async function carregar(){
    if(!idValido){
      setErro('Pedido não encontrado.')
      setCarregando(false)
      return
    }
    setErro('')
    try{
      const res = await chamar('/orders/' + id)
      const dados = await lerResposta(res)
      if(res.ok){
        const d = await buscarDisputa(id)
        setDisputa(d.disputa)
        setErroDisputa(d.falhou)
        setPedido(dados)
      }else if(res.status == 404) setErro('Pedido não encontrado.')
      else setErro(dados.detail || 'erro ao abrir o pedido')
    }catch(e){
      setErro('Sem conexão. Confira a internet.')
    }
    setCarregando(false)
    setAtualizando(false)
  }

  useFocusEffect(useCallback(()=>{
    carregar()
  },[id]))

  function Topo({titulo}: {titulo: string}){
    return (
      <View style={styles.topo}>
        <TouchableOpacity style={styles.botaoicone} onPress={()=> router.back()} accessibilityRole="button" accessibilityLabel="Voltar" hitSlop={8}>
          <Ionicons name="chevron-back" size={18} color={cores.branco}/>
        </TouchableOpacity>
        <Text style={styles.titulotopo}>{titulo}</Text>
        <View style={{width:40}}/>
      </View>
    )
  }

  if(carregando){
    return (
      <View style={styles.container}>
        <Topo titulo="Pedido"/>
        <ActivityIndicator color={cores.verde} style={{marginTop:40}}/>
      </View>
    )
  }

  if(!pedido){
    return (
      <View style={styles.container}>
        <Topo titulo="Pedido"/>
        <View style={styles.vazio}>
          <Ionicons name="alert-circle-outline" size={36} color={cores.cinza}/>
          <Text style={styles.textovazio} accessibilityLiveRegion="polite">{erro}</Text>
          <TouchableOpacity style={styles.botao} onPress={erro.startsWith('Sem conexão') ? ()=>{ setCarregando(true); carregar() } : ()=> router.back()} accessibilityRole="button">
            <Text style={styles.textobotao}>{erro.startsWith('Sem conexão') ? 'Tentar de novo' : 'Voltar'}</Text>
          </TouchableOpacity>
        </View>
      </View>
    )
  }

  const p = pedido
  const comprador = !!(sessao && sessao.usuario) && p.buyerId == sessao.usuario.id
  const linhas = etapas(p)
  const liberaEm = p.escrow.custodyReleasesAt

  let custodiaTitulo = 'Valor em custódia'
  let custodiaSelo = 'Retido'
  let custodiaTexto = ''
  if(p.escrow.status == 'RETIDO' && p.status == 'AWAITING_MEETUP'){
    custodiaTitulo = 'Valor reservado'
    custodiaSelo = 'Reservado'
    custodiaTexto = comprador ? 'Entra em custódia na entrega, quando o vendedor ler o seu QR Code. Depois disso são 7 dias de garantia.' : 'Entra em custódia quando você ler o QR Code do comprador na entrega. Você recebe 7 dias depois, se ele não abrir uma disputa.'
  }else if(p.escrow.status == 'RETIDO' && erroDisputa){
    custodiaTexto = 'Não deu para conferir se há disputa.'
  }else if(p.escrow.status == 'RETIDO' && disputa){
    custodiaSelo = 'Bloqueado'
    custodiaTexto = 'A liberação está parada até a decisão da disputa.'
  }else if(p.escrow.status == 'RETIDO' && liberaEm){
    custodiaTexto = comprador ? 'Liberado ao vendedor em ' + faltam(liberaEm) + ', se você não abrir uma disputa.' : 'Você recebe em ' + faltam(liberaEm) + ', se o comprador não abrir uma disputa.'
  }else if(p.escrow.status == 'RETIDO'){
    custodiaTexto = comprador ? 'Fica retido até 7 dias depois da entrega por QR Code.' : 'Você recebe 7 dias depois da entrega por QR Code, se o comprador não abrir uma disputa.'
  }else if(p.escrow.status == 'LIBERADO'){
    custodiaTitulo = 'Valor liberado'
    custodiaSelo = 'Liberado'
    custodiaTexto = 'Liberado ao vendedor em ' + data(p.escrow.finalizedAt || liberaEm) + '.'
  }else{
    custodiaTitulo = 'Valor estornado'
    custodiaSelo = 'Estornado'
    custodiaTexto = 'O valor voltou para o comprador.'
  }
  const bloqueado = !!disputa

  const acoes: any[] = []
  if(p.status == 'AWAITING_MEETUP' && comprador) acoes.push({texto: 'Meu QR de entrega', icone: 'qr-code-outline', rota: '/entrega/' + p.id})
  if(p.status == 'AWAITING_MEETUP' && !comprador) acoes.push({texto: 'Validar entrega', icone: 'qr-code-outline', rota: '/entrega/' + p.id})
  if(p.status == 'IN_CUSTODY' && comprador && !disputa && !erroDisputa){
    acoes.push({texto: 'Abrir disputa', rota: '/disputa/abrir/' + p.id, secundario: true})
    acoes.push({texto: 'Solicitar garantia', icone: 'shield-outline', rota: '/garantia/' + p.id})
  }
  if(disputa) acoes.push({texto: 'Ver disputa', icone: 'warning-outline', rota: '/disputa/' + disputa.id})
  if(p.status == 'COMPLETED' && comprador) acoes.push({texto: 'Avaliar compra · em breve', emBreve: true})

  return (
    <View style={styles.container}>
      <Topo titulo={'Pedido #' + p.number}/>
      <ScrollView
        testID="pedido"
        contentContainerStyle={{padding:24, gap:14, paddingBottom:40}}
        refreshControl={<RefreshControl refreshing={atualizando} onRefresh={()=>{ setAtualizando(true); carregar() }} tintColor={cores.verde}/>}
      >
        {erro ? <Text style={styles.avisoerro} accessibilityLiveRegion="polite">Não deu para atualizar. Puxe para tentar de novo.</Text> : null}
        <View style={[styles.card, styles.linha, {gap:12}]}>
          <View style={styles.foto}>
            <Ionicons name="hardware-chip-outline" size={24} color={cores.cinza}/>
          </View>
          <View style={{flex:1, gap:2}}>
            <Text style={styles.titulo}>{p.offerTitle}</Text>
            <Text style={styles.caption}>{comprador ? 'Sua compra' : 'Sua venda'}</Text>
            <Text style={styles.preco}>R$ {reais(p.amountCents)}</Text>
          </View>
        </View>

        <View style={[styles.custodia, bloqueado && {borderColor:cores.vermelho, backgroundColor:cores.vermelhoFraco}]} accessible accessibilityLabel={custodiaTitulo + ', ' + custodiaSelo + '. ' + custodiaTexto}>
          <Ionicons name={bloqueado ? 'warning-outline' : 'lock-closed-outline'} size={20} color={bloqueado ? cores.vermelho : cores.verde}/>
          <View style={{flex:1, gap:4}}>
            <View style={[styles.linha, {justifyContent:'space-between'}]}>
              <Text style={styles.titulo}>{custodiaTitulo}</Text>
              <Text style={[styles.selo, bloqueado && {color:cores.vermelho}]}>{custodiaSelo}</Text>
            </View>
            <Text style={styles.caption}>{custodiaTexto}</Text>
          </View>
        </View>

        <View style={styles.card} accessibilityLabel="Linha do tempo do pedido">
          {linhas.map((t: any, i: number) => {
            const e = etapa(t)
            const ultima = i == linhas.length - 1
            return (
              <View key={t.kind} style={styles.etapa} accessible accessibilityLabel={e.titulo + ', ' + e.texto + (t.done ? ', concluído' : ', pendente')}>
                <View style={{alignItems:'center'}}>
                  <View style={[styles.bolinha, t.done ? styles.feita : (t.kind == 'WARRANTY' && t.at ? styles.atual : null)]}>
                    <Ionicons name={t.kind == 'WARRANTY' ? 'shield-outline' : 'checkmark'} size={14} color={t.done ? cores.fundo : (t.kind == 'WARRANTY' && t.at ? cores.verde : cores.cinza)}/>
                  </View>
                  {!ultima ? <View style={[styles.traco, t.done && {backgroundColor:cores.verde}]}/> : null}
                </View>
                <View style={{flex:1, paddingBottom: ultima ? 0 : 14}}>
                  <Text style={[styles.titulo, !t.done && !(t.kind == 'WARRANTY' && t.at) && {color:cores.cinza}]}>{e.titulo}</Text>
                  <Text style={styles.caption}>{e.texto}</Text>
                </View>
              </View>
            )
          })}
        </View>

        <View>
          <View style={styles.resumo}>
            <Text style={styles.caption}>Valor do item</Text>
            <Text style={styles.textobranco}>R$ {reais(p.amountCents)}</Text>
          </View>
          {p.discountCents > 0 ? (
            <View style={styles.resumo}>
              <Text style={styles.caption}>Moedas ESG ({p.coinsDiscountUsed})</Text>
              <Text style={[styles.textobranco, {color:cores.verdeEsg}]}>- R$ {comCentavos(p.discountCents)}</Text>
            </View>
          ) : null}
          <View style={styles.resumo}>
            <Text style={styles.caption}>Taxa da plataforma</Text>
            <Text style={styles.textobranco}>R$ {comCentavos(p.platformFeeCents)}</Text>
          </View>
          <View style={[styles.resumo, {borderBottomWidth:0}]}>
            <Text style={styles.caption}>Total pago</Text>
            <Text style={[styles.textobranco, {color:cores.verde}]}>R$ {reais(p.paidCents)}</Text>
          </View>
        </View>

        <TouchableOpacity style={[styles.card, styles.linha, {gap:12}]} onPress={()=> setAviso('Comprovante disponível quando o backend gerar.')} accessibilityRole="button" accessibilityLabel="Comprovante da transação em PDF">
          <Ionicons name="document-text-outline" size={20} color={cores.verde}/>
          <View style={{flex:1}}>
            <Text style={styles.titulo}>Comprovante da transação</Text>
            <Text style={styles.caption}>PDF{p.deliveredAt ? ' · entrega em ' + data(p.deliveredAt) : ''}</Text>
          </View>
          <Ionicons name="chevron-forward" size={16} color={cores.cinza}/>
        </TouchableOpacity>

        {aviso ? <Text style={styles.aviso} accessibilityLiveRegion="polite">{aviso}</Text> : null}

        {comprador ? (
          <TouchableOpacity onPress={()=> router.push('/conversa/nova?anuncio=' + p.offerId)} accessibilityRole="button" accessibilityLabel="Abrir conversa com o vendedor">
            <Text style={styles.link}>Abrir conversa com o vendedor</Text>
          </TouchableOpacity>
        ) : null}
      </ScrollView>

      {acoes.length > 0 ? (
        <View style={styles.rodape}>
          {acoes.map(a => (
            <TouchableOpacity
              key={a.texto}
              style={[a.secundario ? styles.botaosecundario : styles.botao, styles.linha, {flex: a.secundario ? 0 : 1, justifyContent:'center'}, a.emBreve && styles.desligado]}
              onPress={()=> a.rota ? router.push(a.rota) : null}
              disabled={!!a.emBreve}
              accessibilityRole="button"
              accessibilityLabel={a.emBreve ? 'Avaliar compra, em breve' : a.texto}
              accessibilityState={{disabled: !!a.emBreve}}
            >
              {a.icone ? <Ionicons name={a.icone} size={18} color={cores.fundo}/> : null}
              <Text style={a.secundario ? styles.textobranco : styles.textobotao}>{a.texto}</Text>
            </TouchableOpacity>
          ))}
        </View>
      ) : null}
    </View>
  )
}

const styles = StyleSheet.create({
  container:      {flex:1, backgroundColor:cores.fundo, paddingTop:42},
  topo:           {flexDirection:'row', alignItems:'center', justifyContent:'space-between', paddingHorizontal:24, paddingBottom:8},
  botaoicone:     {width:40, height:40, borderRadius:12, borderWidth:1, borderColor:cores.borda, alignItems:'center', justifyContent:'center'},
  titulotopo:     {fontFamily:fontes.titulo, fontSize:18, color:cores.branco},
  card:           {padding:14, borderRadius:12, borderWidth:1, borderColor:cores.borda, backgroundColor:cores.card},
  linha:          {flexDirection:'row', alignItems:'center', gap:8},
  foto:           {width:64, height:64, borderRadius:12, borderWidth:1, borderColor:cores.borda, backgroundColor:cores.verdeFraco, alignItems:'center', justifyContent:'center'},
  titulo:         {fontFamily:fontes.textoForte, fontSize:15, color:cores.branco},
  caption:        {fontFamily:fontes.texto, fontSize:13, color:cores.cinza},
  preco:          {fontFamily:fontes.titulo, fontSize:18, color:cores.verde},
  custodia:       {flexDirection:'row', alignItems:'flex-start', gap:12, padding:14, borderRadius:12, borderWidth:1, borderColor:cores.verdeForte, backgroundColor:cores.verdeFraco},
  selo:           {fontFamily:fontes.textoMedio, fontSize:11, color:cores.verde, paddingHorizontal:10, paddingVertical:3, borderRadius:999, backgroundColor:cores.verdeForte, overflow:'hidden'},
  etapa:          {flexDirection:'row', gap:12},
  bolinha:        {width:24, height:24, borderRadius:12, borderWidth:2, borderColor:cores.borda, alignItems:'center', justifyContent:'center'},
  feita:          {backgroundColor:cores.verde, borderColor:cores.verde},
  atual:          {borderColor:cores.verde},
  traco:          {flex:1, width:2, backgroundColor:cores.borda, marginVertical:2},
  resumo:         {flexDirection:'row', alignItems:'center', justifyContent:'space-between', paddingVertical:12, borderBottomWidth:1, borderBottomColor:cores.borda},
  textobranco:    {fontFamily:fontes.textoForte, fontSize:14, color:cores.branco},
  aviso:          {fontFamily:fontes.textoMedio, fontSize:13, color:cores.verde},
  avisoerro:      {fontFamily:fontes.textoMedio, fontSize:13, color:cores.vermelho},
  link:           {fontFamily:fontes.textoForte, fontSize:13, color:cores.verde, textAlign:'center', paddingVertical:8},
  rodape:         {flexDirection:'row', gap:10, paddingHorizontal:24, paddingTop:12, paddingBottom:34, borderTopWidth:1, borderTopColor:cores.borda, backgroundColor:cores.fundo},
  botao:          {height:52, paddingHorizontal:18, borderRadius:12, backgroundColor:cores.verde, alignItems:'center', justifyContent:'center'},
  textobotao:     {fontFamily:fontes.textoForte, fontSize:15, color:cores.fundo},
  botaosecundario:{height:52, paddingHorizontal:18, borderRadius:12, borderWidth:1, borderColor:cores.borda, alignItems:'center', justifyContent:'center'},
  desligado:      {opacity:0.5},
  vazio:          {alignItems:'center', gap:12, marginTop:60, paddingHorizontal:24},
  textovazio:     {fontFamily:fontes.texto, fontSize:14, color:cores.cinza, textAlign:'center'},
})

import { Stack, useRouter, useSegments } from 'expo-router'
import { useEffect } from 'react'
import { StatusBar } from 'expo-status-bar'
import { View, ActivityIndicator } from 'react-native'
import { useFonts, SpaceGrotesk_500Medium, SpaceGrotesk_700Bold } from '@expo-google-fonts/space-grotesk'
import { DMSans_400Regular, DMSans_500Medium, DMSans_600SemiBold } from '@expo-google-fonts/dm-sans'
import { RascunhoProvider } from '../src/RascunhoContext'
import { SessaoProvider, useSessao } from '../src/SessaoContext'
import { USAR_MOCK } from '../src/api'
import { ligarAvisos } from '../src/notificacoes'
import { cores } from '../src/cores'

if(__DEV__ && USAR_MOCK) require('../src/mock').ligarMock()

function Guarda(){
  const {usuario, carregando} = useSessao()
  const segmentos = useSegments()
  const router = useRouter()

  useEffect(()=>{
    if(carregando) return
    const naLogin = segmentos[0] == 'login'
    if(!usuario && !naLogin) router.replace('/login')
    if(usuario && naLogin) router.replace('/perfil')
  }, [usuario, carregando, segmentos])

  useEffect(()=>{
    if(!usuario) return
    const desligar = ligarAvisos()
    return desligar
  }, [usuario])

  return null
}

function Telas(){
  const {carregando} = useSessao()
  if(carregando) return <View style={{flex:1, backgroundColor: cores.fundo, alignItems:'center', justifyContent:'center'}}><ActivityIndicator color={cores.verde} accessibilityLabel="Abrindo sua sessão"/></View>
  return <Stack screenOptions={{headerShown:false, contentStyle:{backgroundColor: cores.fundo}}}/>
}

export default function Layout(){
  const [carregou] = useFonts({
    SpaceGrotesk_500Medium, SpaceGrotesk_700Bold,
    DMSans_400Regular, DMSans_500Medium, DMSans_600SemiBold
  })

  if(!carregou) return null

  return (
    <SessaoProvider>
      <RascunhoProvider>
        <StatusBar style="light"/>
        <Guarda/>
        <Telas/>
      </RascunhoProvider>
    </SessaoProvider>
  )
}

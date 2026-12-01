const { ligarMock } = require('./src/mock')

jest.mock('expo-router', ()=> ({
  router: {replace: jest.fn(), push: jest.fn(), back: jest.fn()},
  useRouter: ()=> ({replace: jest.fn(), push: jest.fn(), back: jest.fn()}),
}))

jest.mock('expo-screen-capture', ()=> ({usePreventScreenCapture: jest.fn()}))

jest.mock('expo-keep-awake', ()=> ({useKeepAwake: jest.fn()}))

jest.mock('expo-secure-store', ()=>{
  let guardado = {}
  return {
    WHEN_UNLOCKED_THIS_DEVICE_ONLY: 6,
    setItemAsync: jest.fn(async (k, v)=>{ guardado[k] = v }),
    getItemAsync: jest.fn(async (k)=> guardado[k] == undefined ? null : guardado[k]),
    deleteItemAsync: jest.fn(async (k)=>{ delete guardado[k] }),
  }
})

jest.mock('expo-sqlite', ()=>{
  const iniciar = require('sql.js')
  return {
    openDatabaseAsync: async ()=>{
      const SQL = await iniciar()
      const db = new SQL.Database()
      function linhas(sql, params){
        const comando = db.prepare(sql)
        comando.bind(params || [])
        const lista = []
        while(comando.step()) lista.push(comando.getAsObject())
        comando.free()
        return lista
      }
      return {
        execAsync: async (sql)=>{ db.exec(sql) },
        runAsync: async (sql, params)=>{ db.run(sql, params || []) },
        getAllAsync: async (sql, params)=> linhas(sql, params),
        getFirstAsync: async (sql, params)=> linhas(sql, params)[0] || null,
      }
    }
  }
})

jest.mock('@react-native-community/netinfo', ()=> require('@react-native-community/netinfo/jest/netinfo-mock.js'))

jest.mock('expo-notifications', ()=> ({
  AndroidImportance: {HIGH: 4},
  getPermissionsAsync: jest.fn(async ()=> ({granted: false})),
  requestPermissionsAsync: jest.fn(async ()=> ({granted: false})),
  getExpoPushTokenAsync: jest.fn(async ()=> ({data: ''})),
  setNotificationChannelAsync: jest.fn(async ()=> null),
  setNotificationHandler: jest.fn(),
  addNotificationResponseReceivedListener: jest.fn(()=> ({remove: jest.fn()})),
  addPushTokenListener: jest.fn(()=> ({remove: jest.fn()})),
  getLastNotificationResponseAsync: jest.fn(async ()=> null),
}))

jest.mock('react-native-maps', ()=>{
  const React = require('react')
  const { View } = require('react-native')
  const Mapa = React.forwardRef((props, ref)=>{
    React.useImperativeHandle(ref, ()=> ({animateToRegion: jest.fn(), fitToCoordinates: jest.fn()}))
    return React.createElement(View, {testID: props.testID || 'mapa'}, props.children)
  })
  const Marcador = (props)=> React.createElement(View, {testID: props.testID, accessibilityLabel: props.title}, props.children)
  const Linha = (props)=> React.createElement(View, {testID: props.testID || 'rota'})
  const Circulo = (props)=> React.createElement(View, {testID: props.testID || 'raio'})
  return {__esModule: true, default: Mapa, Marker: Marcador, Polyline: Linha, Circle: Circulo, Callout: Marcador, PROVIDER_GOOGLE: 'google'}
})

jest.mock('expo-location', ()=> ({
  Accuracy: {Balanced: 3},
  requestForegroundPermissionsAsync: jest.fn(async ()=> ({status: 'granted', granted: true})),
  getForegroundPermissionsAsync: jest.fn(async ()=> ({status: 'granted', granted: true})),
  getCurrentPositionAsync: jest.fn(async ()=> ({coords: {latitude: -23.4205, longitude: -51.9333}})),
  getLastKnownPositionAsync: jest.fn(async ()=> null),
  geocodeAsync: jest.fn(async (texto)=>{
    if(/sarandi/i.test(texto)) return [{latitude: -23.4441, longitude: -51.8739}]
    if(/87020|maring/i.test(texto)) return [{latitude: -23.4253, longitude: -51.9386}]
    return []
  }),
}))

jest.mock('expo-clipboard', ()=> ({
  setStringAsync: jest.fn(async ()=> true),
}))
jest.mock('expo-crypto', ()=> ({
  randomUUID: ()=> require('crypto').randomUUID(),
}))

jest.mock('react-native-qrcode-svg', ()=>{
  const React = require('react')
  const { View } = require('react-native')
  return (props)=> React.createElement(View, {testID: 'qrcode', accessibilityLabel: 'QR Code'})
})

jest.mock('expo-camera', ()=>{
  const React = require('react')
  const { View } = require('react-native')
  return {
    CameraView: (props)=> React.createElement(View, {testID: 'camera'}),
    useCameraPermissions: ()=> [{granted: true}, jest.fn(async ()=> ({granted: true}))],
  }
})

ligarMock()
global.alert = jest.fn()

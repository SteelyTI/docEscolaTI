const montar = require('../app.config.js')
const base = require('../app.json').expo

const NOMES = ['GOOGLE_SERVICES_JSON', 'GOOGLE_MAPS_ANDROID_KEY', 'EAS_PROJECT_ID']
const antes: any = {}

beforeEach(()=>{
  NOMES.forEach(n =>{
    antes[n] = process.env[n]
    delete process.env[n]
  })
})

afterEach(()=>{
  NOMES.forEach(n =>{
    if(antes[n] == undefined) delete process.env[n]
    else process.env[n] = antes[n]
  })
})

it('sem os segredos do EAS a configuracao fica igual ao app.json', ()=>{
  const config = montar({config: base})
  expect(config.android.googleServicesFile).toBeUndefined()
  expect(config.android.config).toBeUndefined()
  expect(config.extra.eas).toBeUndefined()
  expect(config.android.package).toBe('br.edu.steely')
})

it('com os segredos do EAS aponta o firebase, a chave do mapa e o projeto', ()=>{
  process.env.GOOGLE_SERVICES_JSON = '/tmp/eas/google-services.json'
  process.env.GOOGLE_MAPS_ANDROID_KEY = 'chave-de-teste'
  process.env.EAS_PROJECT_ID = 'projeto-teste'
  const config = montar({config: base})
  expect(config.android.googleServicesFile).toBe('/tmp/eas/google-services.json')
  expect(config.android.config.googleMaps.apiKey).toBe('chave-de-teste')
  expect(config.extra.eas.projectId).toBe('projeto-teste')
  expect(base.android.googleServicesFile).toBeUndefined()
})

it('o repositorio nao guarda o arquivo do firebase', ()=>{
  const fs = require('fs')
  const path = require('path')
  const ignorados = fs.readFileSync(path.join(process.cwd(), '.gitignore'), 'utf8')
  expect(ignorados).toMatch(/^google-services\.json$/m)
  expect(fs.existsSync(path.join(process.cwd(), 'google-services.json'))).toBe(false)
})

import { URL_API } from '../src/api'
import { resetarMock } from '../src/mock'

beforeEach(()=> resetarMock())

it('o mock responde no formato de erro RFC 9457', async ()=>{
  const res = await fetch(URL_API + '/offers/a2/pause', {method: 'POST', body: JSON.stringify({reason: 'viagem'})})
  const dados = await res.json()
  expect(res.status).toBe(409)
  expect(dados.code).toBe('OFFER_HAS_SCHEDULE')
  expect(dados.detail).toBeTruthy()
})

it('publicar com telefone na descricao e recusado', async ()=>{
  const res = await fetch(URL_API + '/offers', {method: 'POST', body: JSON.stringify({title: 'Placa usada', category: 'Placa de vídeo', operationalState: 'FUNCIONA', description: 'liga 44 99999-0000', priceCents: 100, mediaIds: ['m1'], sellerDeclarationAccepted: true})})
  const dados = await res.json()
  expect(dados.code).toBe('PII_OR_CONTACT_DETECTED')
})

it('editar com versao velha da conflito', async ()=>{
  const res = await fetch(URL_API + '/offers/a1', {method: 'PATCH', body: JSON.stringify({title: 'novo', version: 99})})
  const dados = await res.json()
  expect(dados.code).toBe('OFFER_VERSION_CONFLICT')
})

it('anuncio novo nao repete o id de um anuncio que ja existe', async ()=>{
  await fetch(URL_API + '/offers', {method: 'POST', body: JSON.stringify({title: 'Placa de video', category: 'Placa de vídeo', description: 'usada', priceCents: 100000, operationalState: 'FUNCIONA', mediaIds: [(await (await fetch(URL_API + '/media', {method: 'POST', body: JSON.stringify({})})).json()).mediaId], sellerDeclarationAccepted: true})})
  const res = await fetch(URL_API + '/offers/me')
  const dados = await res.json()
  const ids = dados.data.map((a: any)=> a.id)
  expect(new Set(ids).size).toBe(ids.length)
})

it('publicar com campo que o backend nao conhece da 422', async ()=>{
  const res = await fetch(URL_API + '/offers', {method: 'POST', body: JSON.stringify({title: 'Placa usada', category: 'Placa de vídeo', operationalState: 'FUNCIONA', priceCents: 100, mediaIds: ['m1'], sellerDeclarationAccepted: true, cidade: 'Maringá'})})
  const dados = await res.json()
  expect(res.status).toBe(422)
  expect(dados.errors[0].field).toBe('cidade')
})

it('reabrir volta para ATIVA e muda a version', async ()=>{
  const antes = (await (await fetch(URL_API + '/offers/me')).json()).data.find((a: any)=> a.id == 'a3')
  const res = await fetch(URL_API + '/offers/a3/reactivate', {method: 'POST'})
  const dados = await res.json()
  expect(dados.status).toBe('ATIVA')
  expect(dados.version).toBeGreaterThan(antes.version)
})

it('detalhe do anuncio nao traz version, so o /offers/me traz', async ()=>{
  const dados = await (await fetch(URL_API + '/offers/a1')).json()
  expect(dados.version).toBeUndefined()
  expect(dados.seller.trustScore).toBeNull()
})

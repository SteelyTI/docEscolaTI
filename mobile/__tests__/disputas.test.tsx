import { render, screen, fireEvent, waitFor, act } from '@testing-library/react-native'
import * as ImagePicker from 'expo-image-picker'
import Garantia from '../app/garantia/[id]'
import Acompanhar from '../app/garantia/acompanhar/[id]'
import AbrirDisputa from '../app/disputa/abrir/[id]'
import Disputa from '../app/disputa/[id]'
import { resetarMock, respostaMock } from '../src/mock'
import { pegarPedido } from '../src/mockPedidos'
import { vencerPrazoGarantia, responderGarantia } from '../src/mockDisputas'
import { validarVideo, duracaoTexto, esquecerEnvios } from '../src/video'

const mockPush = jest.fn()
const mockReplace = jest.fn()
let mockParams: any = {}
jest.mock('expo-router', ()=> {
  const React = require('react')
  return {
    router: {replace: jest.fn(), push: jest.fn()},
    useRouter: ()=> ({push: mockPush, replace: mockReplace, back: jest.fn()}),
    useLocalSearchParams: ()=> mockParams,
    useFocusEffect: (f: any)=> React.useEffect(f, []),
  }
})

jest.mock('expo-image-picker', ()=> ({
  requestMediaLibraryPermissionsAsync: jest.fn(async ()=> ({granted: true, canAskAgain: true})),
  launchImageLibraryAsync: jest.fn(),
}))

Object.assign(require('expo-router'), {
  useRouter: ()=> ({push: mockPush, replace: mockReplace, back: jest.fn()}),
  useLocalSearchParams: ()=> mockParams,
})

class FormDataDoApp {
  partes: any[] = []
  append(nome: string, valor: any){
    this.partes.push({nome: nome, valor: valor})
  }
  get(nome: string){
    const p = this.partes.find(x => x.nome == nome)
    return p ? p.valor : null
  }
  getParts(){
    return this.partes.map(p => typeof p.valor == 'string' ? {fieldName: p.nome, string: p.valor} : {fieldName: p.nome, ...p.valor})
  }
}

const MB = 1024 * 1024
const galeria = ImagePicker.launchImageLibraryAsync as jest.Mock

function video(extra: any = {}){
  return {canceled: false, assets: [{uri: 'file://defeito.mp4', type: 'video', mimeType: 'video/mp4', fileSize: 12 * MB, duration: 18000, ...extra}]}
}

beforeEach(()=>{
  resetarMock()
  esquecerEnvios()
  jest.clearAllMocks()
  galeria.mockResolvedValue(video())
})

async function chamarMock(caminho: string, metodo: string, body: any, cabecalho: any = {}){
  const res = await respostaMock(caminho, metodo, body, cabecalho)
  return {status: res.status, dados: await res.json()}
}

async function criarGarantia(pedido = 'o2', chave = 'k-gar-1'){
  return chamarMock('/orders/' + pedido + '/returns', 'POST', {reason: 'NAO_LIGA', description: 'Liga, mas reinicia o PC em jogos.', serialNumber: 'SN-NVME-A71K', evidenceIds: ['mv1']}, {'Idempotency-Key': chave})
}

async function preencherGarantia(descricao = 'Liga, mas reinicia o PC durante jogos pesados.'){
  await fireEvent.press(await screen.findByRole('radio', {name: 'Não liga ou trava'}))
  await fireEvent.changeText(screen.getByLabelText('Descreva o problema'), descricao)
  await fireEvent.press(screen.getByRole('button', {name: 'Adicionar vídeo'}))
  await screen.findByText(/Vídeo · 0:18/)
  await fireEvent.press(screen.getByRole('button', {name: 'Informar número de série'}))
  await fireEvent.changeText(screen.getByLabelText('Número de série'), 'SN-NVME-A71K')
}

it('valida o video pelo tamanho e pela duracao', ()=>{
  expect(validarVideo({fileSize: 10 * MB, duration: 20000, type: 'video'})).toBe('')
  expect(validarVideo({fileSize: 51 * MB, duration: 20000, type: 'video'})).toBe('O vídeo passa de 50 MB. Escolha um menor.')
  expect(validarVideo({fileSize: 10 * MB, duration: 31000, type: 'video'})).toBe('O vídeo passa de 30 segundos. Grave um trecho menor.')
  expect(validarVideo({fileSize: 10 * MB, duration: 20000, type: 'image'})).toBe('Escolha um vídeo, não uma foto.')
  expect(duracaoTexto(42000)).toBe('0:42')
  expect(duracaoTexto(5000)).toBe('0:05')
})

it('pede garantia valida no pedido entregue e vai para o protocolo', async ()=>{
  mockParams = {id: 'o2'}
  await render(<Garantia/>)
  expect(await screen.findByText('SSD NVMe 1TB')).toBeTruthy()
  expect(screen.getByText('Garantia de 7 dias')).toBeTruthy()
  expect(screen.getByText(/Restam 5 dias/)).toBeTruthy()
  expect(screen.getByText('Não informe telefone, e-mail ou endereço — dados pessoais são ocultados.')).toBeTruthy()
  await preencherGarantia()
  expect(galeria).toHaveBeenCalledWith(expect.objectContaining({mediaTypes: ['videos'], videoMaxDuration: 30}))
  const FormDataOriginal = globalThis.FormData
  globalThis.FormData = FormDataDoApp as any
  const espiao = jest.spyOn(globalThis, 'fetch')
  await fireEvent.press(screen.getByRole('button', {name: 'Enviar solicitação'}))
  await waitFor(()=> expect(mockReplace).toHaveBeenCalled(), {timeout: 3000})
  globalThis.FormData = FormDataOriginal
  expect(mockReplace).toHaveBeenCalledWith('/garantia/acompanhar/r321')
  const midia = espiao.mock.calls.filter((c: any)=> String(c[0]).endsWith('/media'))
  expect(midia.length).toBe(1)
  const partes = (midia[0][1] as any).body.getParts()
  expect(partes).toEqual(expect.arrayContaining([expect.objectContaining({uri: 'file://defeito.mp4', type: 'video/mp4'})]))
  expect(espiao.mock.calls.some((c: any)=> String(c[0]).includes('/warranty') || String(c[0]).endsWith('/o2/evidences'))).toBe(false)
  const pedido = espiao.mock.calls.find((c: any)=> String(c[0]).endsWith('/returns'))
  const corpo = JSON.parse((pedido as any)[1].body)
  expect(corpo.evidenceIds).toEqual([expect.stringMatching(/^m\d+$/)])
  expect(corpo.serialNumber).toBe('SN-NVME-A71K')
  expect(JSON.stringify(corpo)).not.toContain('file://')
  const g = await chamarMock('/returns/r321', 'GET', null)
  expect(g.dados.status).toBe('AGUARDANDO_VENDEDOR')
  expect(g.dados.evidences.map((e: any)=> e.tag)).toEqual(['RELATO', 'SERIAL'])
  espiao.mockRestore()
})

it('evidencia com o video ainda no aparelho e recusada pelo servidor', async ()=>{
  const r = await chamarMock('/disputes/d142/evidences', 'POST', {kind: 'VIDEO', uri: 'file://v.mp4', sizeBytes: 5 * MB, durationMs: 21000})
  expect(r.status).toBe(422)
  const local = await chamarMock('/disputes/d142/evidences', 'POST', {kind: 'VIDEO', mediaId: 'm1', url: 'file://v.mp4', sizeBytes: 5 * MB, durationMs: 21000})
  expect(local.status).toBe(422)
  expect(local.dados.code).toBe('VALIDATION_ERROR')
  expect((await chamarMock('/orders/o2/evidences', 'POST', {kind: 'TEXT', text: 'oi'})).status).toBe(501)
  expect((await chamarMock('/orders/o2/warranty', 'GET', null)).status).toBe(501)
})

it('garantia fora do prazo nao deixa pedir', async ()=>{
  mockParams = {id: 'o3'}
  await render(<Garantia/>)
  expect(await screen.findByText(/O prazo de garantia de 7 dias terminou em/)).toBeTruthy()
  expect(screen.queryByRole('button', {name: 'Enviar solicitação'})).toBeNull()
  const r = await criarGarantia('o3')
  expect(r.status).toBe(422)
  expect(r.dados.code).toBe('WARRANTY_EXPIRED')
})

it('pedido ainda nao entregue nao tem garantia', async ()=>{
  const r = await criarGarantia('o1')
  expect(r.status).toBe(422)
  expect(r.dados.code).toBe('ORDER_NOT_DELIVERED')
  mockParams = {id: 'o1'}
  await render(<Garantia/>)
  expect(await screen.findByText('A garantia começa a contar quando a entrega é confirmada.')).toBeTruthy()
})

it('mostra os campos obrigatorios sem chamar o servidor', async ()=>{
  mockParams = {id: 'o2'}
  await render(<Garantia/>)
  await screen.findByText('SSD NVMe 1TB')
  const espiao = jest.spyOn(globalThis, 'fetch')
  await fireEvent.press(screen.getByRole('button', {name: 'Enviar solicitação'}))
  expect(screen.getByText('Escolha o motivo.')).toBeTruthy()
  expect(screen.getByText('Descreva o problema com pelo menos 10 letras.')).toBeTruthy()
  expect(screen.getByText('Adicione um vídeo de até 30 s mostrando o defeito.')).toBeTruthy()
  expect(screen.getByText('Informe o número de série da peça.')).toBeTruthy()
  expect(espiao).not.toHaveBeenCalled()
  espiao.mockRestore()
})

it('barra video grande demais no app e no servidor', async ()=>{
  galeria.mockResolvedValue(video({fileSize: 60 * MB}))
  mockParams = {id: 'o2'}
  await render(<Garantia/>)
  await fireEvent.press(await screen.findByRole('button', {name: 'Adicionar vídeo'}))
  expect(await screen.findByText('O vídeo passa de 50 MB. Escolha um menor.')).toBeTruthy()
  expect(screen.queryByText(/Vídeo · 0:18/)).toBeNull()
  const r = await chamarMock('/disputes/d142/evidences', 'POST', {kind: 'VIDEO', mediaId: 'mv2', url: 'https://exemplo.invalid/disputes-laudos/mv2.mp4', sizeBytes: 60 * MB, durationMs: 20000})
  expect(r.status).toBe(413)
  expect(r.dados.code).toBe('EVIDENCE_TOO_LARGE')
})

it('recusa relato com telefone ou e-mail', async ()=>{
  mockParams = {id: 'o2'}
  await render(<Garantia/>)
  await preencherGarantia('Reinicia sozinho, me chama no 44 99876-1234')
  await fireEvent.press(screen.getByRole('button', {name: 'Enviar solicitação'}))
  expect(await screen.findByText('Tire telefone, e-mail ou endereço do relato.', {}, {timeout: 3000})).toBeTruthy()
  expect(mockReplace).not.toHaveBeenCalled()
  expect((await chamarMock('/returns/r321', 'GET', null)).dados.code).toBe('RETURN_NOT_FOUND')
})

it('nao envia duas vezes com toque duplo', async ()=>{
  mockParams = {id: 'o2'}
  await render(<Garantia/>)
  await preencherGarantia()
  const espiao = jest.spyOn(globalThis, 'fetch')
  const botao = screen.getByRole('button', {name: 'Enviar solicitação'})
  await fireEvent.press(botao)
  await fireEvent.press(botao)
  await waitFor(()=> expect(mockReplace).toHaveBeenCalledTimes(1), {timeout: 3000})
  const envios = espiao.mock.calls.filter((c: any)=> String(c[0]).endsWith('/returns'))
  expect(envios.length).toBe(1)
  espiao.mockRestore()
})

it('acompanha o protocolo com prazo do vendedor e linha do tempo', async ()=>{
  const r = await criarGarantia()
  expect(r.status).toBe(201)
  expect(r.dados.protocol).toBe('GAR-R321')
  expect(r.dados.orderId).toBe('o2')
  expect(r.dados.status).toBe('AGUARDANDO_VENDEDOR')
  mockParams = {id: r.dados.id}
  await render(<Acompanhar/>)
  expect(await screen.findByText('Protocolo ' + r.dados.protocol)).toBeTruthy()
  expect(screen.getByText('Aguardando vendedor')).toBeTruthy()
  expect(screen.getByText(/O vendedor tem até \d\d\/\d\d para responder/)).toBeTruthy()
  expect(screen.getByText('Sem resposta em 3 dias, a devolução é deferida a você.')).toBeTruthy()
  expect(screen.getByText('Solicitação enviada')).toBeTruthy()
  expect(screen.getByText(/Aguardando · prazo até/)).toBeTruthy()
  expect(screen.getByText('Após aceite ou revelia')).toBeTruthy()
  expect(screen.getByText('R$ 310')).toBeTruthy()
  expect(screen.getByText('SSD NVMe 1TB')).toBeTruthy()
  expect(screen.getByText('Vídeo')).toBeTruthy()
  expect(screen.getByText('Relato')).toBeTruthy()
  expect(screen.getByText('Nº de série')).toBeTruthy()
  await fireEvent.press(screen.getByRole('button', {name: 'Ver pedido'}))
  expect(mockPush).toHaveBeenCalledWith('/pedidos/o2')
  await fireEvent.press(screen.getByRole('button', {name: 'Falar com o vendedor'}))
  expect(mockPush).toHaveBeenCalledWith('/chat')
})

it('sem resposta em 3 dias a devolucao e deferida por revelia', async ()=>{
  const r = await criarGarantia()
  vencerPrazoGarantia(r.dados.id)
  mockParams = {id: r.dados.id}
  await render(<Acompanhar/>)
  expect(await screen.findByText('Deferida por revelia')).toBeTruthy()
})

it('mesma chave de idempotencia devolve o mesmo resultado', async ()=>{
  const pedido = {reason: 'NAO_LIGA', description: 'Liga, mas reinicia o PC em jogos.', serialNumber: 'SN-NVME-A71K', evidenceIds: ['mv3']}
  const a = await chamarMock('/orders/o2/returns', 'POST', pedido, {'Idempotency-Key': 'k-igual'})
  const b = await chamarMock('/orders/o2/returns', 'POST', pedido, {'Idempotency-Key': 'k-igual'})
  expect(a.status).toBe(201)
  expect(b.status).toBe(201)
  expect(b.dados.id).toBe(a.dados.id)
  const outra = await criarGarantia('o2', 'k-outra')
  expect(outra.status).toBe(409)
  expect(outra.dados.code).toBe('RETURN_ALREADY_OPEN')
  const sem = await chamarMock('/orders/o2/returns', 'POST', {reason: 'NAO_LIGA'})
  expect(sem.status).toBe(400)

  const corpo = {type: 'PRODUTO_DIFERENTE', desiredSolution: 'ESTORNO_TOTAL', description: 'O número de série não é o do anúncio.', evidenceIds: [], requestTechnician: false}
  const pendente = await chamarMock('/orders/o2/disputes', 'POST', {...corpo, evidenceIds: ['mv5']}, {'Idempotency-Key': 'k-pend'})
  expect(pendente.status).toBe(409)
  expect(pendente.dados.code).toBe('RETURN_PENDING')
  responderGarantia(a.dados.id, false)
  expect((await chamarMock('/returns/' + a.dados.id, 'GET', null)).dados.status).toBe('RECUSADA')
  const ev2 = {dados: {id: 'mv5'}}
  const d1 = await chamarMock('/orders/o2/disputes', 'POST', {...corpo, evidenceIds: [ev2.dados.id]}, {'Idempotency-Key': 'k-disp'})
  const d2 = await chamarMock('/orders/o2/disputes', 'POST', {...corpo, evidenceIds: [ev2.dados.id]}, {'Idempotency-Key': 'k-disp'})
  expect(d1.status).toBe(201)
  expect(d2.dados).toEqual(d1.dados)
  const d3 = await chamarMock('/orders/o2/disputes', 'POST', {...corpo, description: 'Outro texto qualquer aqui.', evidenceIds: [ev2.dados.id]}, {'Idempotency-Key': 'k-disp'})
  expect(d3.status).toBe(422)
  expect(d3.dados.code).toBe('IDEMPOTENCY_KEY_REUSED')
})

it('abre disputa no pedido em custodia e marca o pedido', async ()=>{
  mockParams = {id: 'o2'}
  await render(<AbrirDisputa/>)
  expect(await screen.findByText('O valor continua retido. O estorno só sai com a aprovação de dois moderadores.')).toBeTruthy()
  await fireEvent.press(screen.getByRole('button', {name: 'Tipo de reclamação'}))
  await fireEvent.press(screen.getByRole('radio', {name: 'Produto diferente do anunciado'}))
  await fireEvent.press(screen.getByRole('radio', {name: 'Troca do item'}))
  await fireEvent.changeText(screen.getByLabelText('Descreva o ocorrido'), 'O número de série da placa não é o do anúncio.')
  await fireEvent.press(screen.getByRole('button', {name: 'Adicionar vídeo'}))
  await screen.findByText(/Vídeo · 0:18/)
  await fireEvent.press(screen.getByRole('button', {name: 'Informar número de série'}))
  await fireEvent.changeText(screen.getByLabelText('Número de série'), 'SN-NVME-B22X')
  await fireEvent(screen.getByLabelText('Pedir laudo de Técnico Parceiro'), 'valueChange', true)
  await fireEvent.press(screen.getByRole('button', {name: 'Abrir disputa'}))
  await waitFor(()=> expect(mockReplace).toHaveBeenCalledWith('/disputa/d321'), {timeout: 3000})
  const pedido = pegarPedido('o2')
  expect(pedido.status).toBe('IN_CUSTODY')
  expect(pedido.disputeId).toBeUndefined()
  const doPedido = await chamarMock('/disputes?orderId=o2', 'GET', null)
  expect(doPedido.dados.data.map((x: any)=> x.id)).toEqual(['d321'])
  const d = await chamarMock('/disputes/d321', 'GET', null)
  expect(d.dados.number).toBe('DSP-D321')
  expect(d.dados.type).toBe('PRODUTO_DIFERENTE')
  expect(d.dados.desiredSolution).toBe('TROCA')
  expect(d.dados.requestTechnician).toBe(true)
  expect(d.dados.evidenceIds).toEqual([expect.stringMatching(/^m\d+$/)])
  expect(d.dados.evidences.map((e: any)=> e.kind + ':' + e.tag).sort()).toEqual(['TEXT:SERIAL', 'VIDEO:null'])
})

it('disputa obrigatoria mostra os erros dos campos', async ()=>{
  mockParams = {id: 'o2'}
  await render(<AbrirDisputa/>)
  await fireEvent.press(await screen.findByRole('button', {name: 'Abrir disputa'}))
  expect(screen.getByText('Escolha o tipo de reclamação.')).toBeTruthy()
  expect(screen.getByText('Descreva o ocorrido com pelo menos 10 letras.')).toBeTruthy()
  expect(screen.getByText('Adicione um vídeo de até 30 s mostrando o defeito.')).toBeTruthy()
})

it('nao abre disputa duplicada no mesmo pedido', async ()=>{
  const r = await chamarMock('/orders/o4/disputes', 'POST', {type: 'NAO_FUNCIONA', desiredSolution: 'ESTORNO_TOTAL', description: 'Não liga de jeito nenhum.', evidenceIds: [], requestTechnician: false}, {'Idempotency-Key': 'k-dup'})
  expect(r.status).toBe(409)
  expect(r.dados.code).toBe('DISPUTE_ALREADY_OPEN')
  mockParams = {id: 'o4'}
  await render(<AbrirDisputa/>)
  expect(await screen.findByText('Este pedido já tem uma disputa aberta.')).toBeTruthy()
  await fireEvent.press(screen.getByRole('button', {name: 'Ver disputa'}))
  expect(mockPush).toHaveBeenCalledWith('/disputa/d142')
})

it('lista as disputas e filtra pelo pedido', async ()=>{
  const todas = await chamarMock('/disputes', 'GET', null)
  expect(todas.status).toBe(200)
  expect(todas.dados.data).toEqual([{id: 'd142', number: 'DSP-D142', orderId: 'o4', status: 'EM_MEDIACAO', createdAt: expect.any(String)}])
  expect((await chamarMock('/disputes?orderId=o4', 'GET', null)).dados.data.length).toBe(1)
  expect((await chamarMock('/disputes?orderId=o2', 'GET', null)).dados.data.length).toBe(0)
  await criarGarantia()
  expect((await chamarMock('/disputes', 'GET', null)).dados.data.length).toBe(1)
  expect((await chamarMock('/disputes/r321', 'GET', null)).dados.code).toBe('DISPUTE_NOT_FOUND')
})

it('mostra o detalhe da disputa 0142', async ()=>{
  mockParams = {id: 'd142'}
  await render(<Disputa/>)
  expect(await screen.findByText('Disputa nº DSP-D142')).toBeTruthy()
  expect(screen.getByText('Mediação · nível 1')).toBeTruthy()
  expect(screen.getByText('Fonte 650W 80 Plus')).toBeTruthy()
  expect(screen.getByText('R$ 270')).toBeTruthy()
  expect(screen.getByText(/O moderador decide até/)).toBeTruthy()
  expect(screen.getByText(/O estorno exige dois moderadores/)).toBeTruthy()
  expect(screen.getByText('Disputa aberta')).toBeTruthy()
  expect(screen.getByText('Defesa do vendedor')).toBeTruthy()
  expect(screen.getByText('Em andamento · nível 1')).toBeTruthy()
  expect(screen.getByText('Estorno ou liberação')).toBeTruthy()
  expect(screen.getByText('Número de série diferente do anúncio')).toBeTruthy()
  expect(screen.getByText('Item conforme o anunciado')).toBeTruthy()
  expect(screen.getByText('Vídeo')).toBeTruthy()
  expect(screen.getByText('Nº de série')).toBeTruthy()
  await fireEvent.press(screen.getByRole('button', {name: 'Ver mensagens'}))
  expect(mockPush).toHaveBeenCalledWith('/chat')
})

it('disputa inexistente mostra erro', async ()=>{
  mockParams = {id: 'd999'}
  await render(<Disputa/>)
  expect(await screen.findByText('Essa disputa não existe ou não é sua.')).toBeTruthy()
})

it('envia nova evidencia de relato e de video na disputa', async ()=>{
  mockParams = {id: 'd142'}
  await render(<Disputa/>)
  await fireEvent.press(await screen.findByRole('button', {name: 'Enviar evidência'}))
  await fireEvent.changeText(screen.getByLabelText('Nova evidência por escrito'), 'O vendedor mandou outra placa, a caixa é diferente.')
  await fireEvent.press(screen.getByRole('button', {name: 'Enviar relato'}))
  expect(await screen.findByText('Evidência enviada ao moderador.', {}, {timeout: 3000})).toBeTruthy()
  expect(screen.getAllByText('Relato').length).toBe(3)

  await fireEvent.press(screen.getByRole('button', {name: 'Enviar evidência'}))
  await fireEvent.press(screen.getByRole('button', {name: 'Escolher vídeo'}))
  await waitFor(()=> expect(screen.getAllByText('Vídeo').length).toBe(2), {timeout: 3000})

  const r = await chamarMock('/disputes/d142/evidences', 'POST', {kind: 'TEXT', text: 'me liga no fulano@email.com'})
  expect(r.status).toBe(422)
  expect(r.dados.code).toBe('PII_OR_CONTACT_DETECTED')
})

function chavesDe(espiao: any, fim: string){
  return espiao.mock.calls.filter((c: any)=> c[1] && c[1].method == 'POST' && String(c[0]).endsWith(fim)).map((c: any)=> c[1].headers['Idempotency-Key'])
}

function derrubar(fim: string, vezes: number){
  const original = globalThis.fetch
  let falta = vezes
  return jest.spyOn(globalThis, 'fetch').mockImplementation(async (url: any, opcoes: any)=>{
    if(opcoes && opcoes.method == 'POST' && String(url).endsWith(fim) && falta > 0){
      falta--
      throw new Error('Network request failed')
    }
    return original(url, opcoes)
  })
}

async function puxar(testID: string){
  await act(async ()=>{ screen.getByTestId(testID).props.refreshControl.props.onRefresh() })
}

it('garantia so troca a chave quando o corpo enviado muda', async ()=>{
  mockParams = {id: 'o2'}
  const tela = await render(<Garantia/>)
  await preencherGarantia()
  const espiao = derrubar('/returns', 2)
  await fireEvent.press(screen.getByRole('button', {name: 'Enviar solicitação'}))
  expect(await screen.findByText('Sem conexão. A solicitação não foi enviada.', {}, {timeout: 3000})).toBeTruthy()
  await fireEvent.changeText(screen.getByLabelText('Descreva o problema'), 'Liga, mas reinicia o PC durante jogos pesados!')
  await fireEvent.changeText(screen.getByLabelText('Descreva o problema'), 'Liga, mas reinicia o PC durante jogos pesados.')
  await fireEvent.press(screen.getByRole('button', {name: 'Enviar solicitação'}))
  await waitFor(()=> expect(chavesDe(espiao, '/returns').length).toBe(2), {timeout: 3000})
  await screen.findByText('Sem conexão. A solicitação não foi enviada.', {}, {timeout: 3000})
  await fireEvent.changeText(screen.getByLabelText('Descreva o problema'), 'Liga, mas desliga sozinho depois de dez minutos.')
  await fireEvent.press(screen.getByRole('button', {name: 'Enviar solicitação'}))
  await waitFor(()=> expect(mockReplace).toHaveBeenCalledTimes(1), {timeout: 3000})
  const chaves = chavesDe(espiao, '/returns')
  expect(chaves.length).toBe(3)
  expect(chaves[1]).toBe(chaves[0])
  expect(chaves[2]).not.toBe(chaves[0])
  espiao.mockRestore()
  await tela.unmount()
})

async function preencherDisputa(){
  await fireEvent.press(await screen.findByRole('button', {name: 'Tipo de reclamação'}))
  await fireEvent.press(screen.getByRole('radio', {name: 'Produto diferente do anunciado'}))
  await fireEvent.press(screen.getByRole('radio', {name: 'Troca do item'}))
  await fireEvent.changeText(screen.getByLabelText('Descreva o ocorrido'), 'O número de série da placa não é o do anúncio.')
  await fireEvent.press(screen.getByRole('button', {name: 'Adicionar vídeo'}))
  await screen.findByText(/Vídeo · 0:18/)
  await fireEvent.press(screen.getByRole('button', {name: 'Informar número de série'}))
  await fireEvent.changeText(screen.getByLabelText('Número de série'), 'SN-NVME-B22X')
}

it('abrir disputa reusa a chave depois de cair a rede e troca quando o corpo muda', async ()=>{
  mockParams = {id: 'o2'}
  const tela = await render(<AbrirDisputa/>)
  await preencherDisputa()
  const espiao = derrubar('/disputes', 2)
  await fireEvent.press(screen.getByRole('button', {name: 'Abrir disputa'}))
  expect(await screen.findByText('Sem conexão. A disputa não foi aberta.', {}, {timeout: 3000})).toBeTruthy()
  await fireEvent(screen.getByLabelText('Pedir laudo de Técnico Parceiro'), 'valueChange', true)
  await fireEvent(screen.getByLabelText('Pedir laudo de Técnico Parceiro'), 'valueChange', false)
  await fireEvent.press(screen.getByRole('button', {name: 'Abrir disputa'}))
  await waitFor(()=> expect(chavesDe(espiao, '/disputes').length).toBe(2), {timeout: 3000})
  await screen.findByText('Sem conexão. A disputa não foi aberta.', {}, {timeout: 3000})
  await fireEvent(screen.getByLabelText('Pedir laudo de Técnico Parceiro'), 'valueChange', true)
  await fireEvent.press(screen.getByRole('button', {name: 'Abrir disputa'}))
  await waitFor(()=> expect(mockReplace).toHaveBeenCalledWith('/disputa/d321'), {timeout: 3000})
  const chaves = chavesDe(espiao, '/disputes')
  expect(chaves.length).toBe(3)
  expect(chaves[1]).toBe(chaves[0])
  expect(chaves[2]).not.toBe(chaves[0])
  espiao.mockRestore()
  await tela.unmount()
})

it('acompanhar garantia com erro ao atualizar mantem o protocolo na tela', async ()=>{
  const r = await criarGarantia()
  mockParams = {id: r.dados.id}
  const tela = await render(<Acompanhar/>)
  expect(await screen.findByText('Protocolo ' + r.dados.protocol)).toBeTruthy()
  const espiao = jest.spyOn(globalThis, 'fetch').mockRejectedValueOnce(new Error('rede'))
  await puxar('garantia')
  expect(await screen.findByText('Não deu para atualizar. Puxe para tentar de novo.')).toBeTruthy()
  expect(screen.getByText('Protocolo ' + r.dados.protocol)).toBeTruthy()
  expect(screen.queryByText('Sem conexão. Confira a internet.')).toBeNull()
  espiao.mockRestore()
  await tela.unmount()
})

it('disputa com erro ao atualizar mantem os dados e sem dados deixa tentar de novo', async ()=>{
  mockParams = {id: 'd142'}
  let tela = await render(<Disputa/>)
  expect(await screen.findByText('Disputa nº DSP-D142')).toBeTruthy()
  let espiao = jest.spyOn(globalThis, 'fetch').mockRejectedValueOnce(new Error('rede'))
  await puxar('disputa')
  expect(await screen.findByText('Não deu para atualizar. Puxe para tentar de novo.')).toBeTruthy()
  expect(screen.getByText('Fonte 650W 80 Plus')).toBeTruthy()
  espiao.mockRestore()
  await tela.unmount()

  espiao = jest.spyOn(globalThis, 'fetch').mockRejectedValueOnce(new Error('rede'))
  tela = await render(<Disputa/>)
  expect(await screen.findByText('Sem conexão. Confira a internet.')).toBeTruthy()
  espiao.mockRestore()
  await fireEvent.press(screen.getByRole('button', {name: 'Tentar de novo'}))
  expect(await screen.findByText('Disputa nº DSP-D142', {}, {timeout: 3000})).toBeTruthy()
  await tela.unmount()
})

it('escolher video na disputa nao abre o seletor duas vezes', async ()=>{
  let soltar: any = null
  galeria.mockImplementationOnce(()=> new Promise(r => { soltar = ()=> r(video()) }))
  mockParams = {id: 'd142'}
  const tela = await render(<Disputa/>)
  await fireEvent.press(await screen.findByRole('button', {name: 'Enviar evidência'}))
  const botao = screen.getByRole('button', {name: 'Escolher vídeo'})
  const primeiro = fireEvent.press(botao)
  await waitFor(()=> expect(galeria).toHaveBeenCalledTimes(1))
  expect(screen.getByRole('button', {name: 'Escolher vídeo'})).toBeDisabled()
  await fireEvent.press(screen.getByRole('button', {name: 'Escolher vídeo'}))
  expect(galeria).toHaveBeenCalledTimes(1)
  soltar()
  await primeiro
  await waitFor(()=> expect(screen.getAllByText('Vídeo').length).toBe(2), {timeout: 3000})
  expect(galeria).toHaveBeenCalledTimes(1)
  await tela.unmount()
})

it('avisa quando o servidor recusa o video no envio de midia', async ()=>{
  mockParams = {id: 'o2'}
  const tela = await render(<Garantia/>)
  await preencherGarantia()
  const original = globalThis.fetch
  const espiao = jest.spyOn(globalThis, 'fetch').mockImplementation(async (url: any, opcoes: any)=>{
    if(String(url).endsWith('/media')) return new Response(JSON.stringify({code: 'VALIDATION_ERROR', detail: 'O arquivo não é uma imagem válida.'}), {status: 422})
    return original(url, opcoes)
  })
  await fireEvent.press(screen.getByRole('button', {name: 'Enviar solicitação'}))
  expect(await screen.findByText('O servidor ainda não recebe vídeo como evidência. Tente de novo mais tarde.', {}, {timeout: 3000})).toBeTruthy()
  expect(espiao.mock.calls.some((c: any)=> String(c[0]).endsWith('/returns'))).toBe(false)
  espiao.mockRestore()
  await tela.unmount()
})

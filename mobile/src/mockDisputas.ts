import { responder, erro, temDadoPessoal, lerQuery } from './mock'
import { pegarPedido } from './mockPedidos'

const DIA = 86400000
const HORA = 3600000
const DIAS_GARANTIA = 7
const DIAS_VENDEDOR = 3
const MAX_VIDEO_BYTES = 50 * 1024 * 1024
const MAX_VIDEO_MS = 30000

const MOTIVOS = ['NAO_LIGA', 'SERIAL_DIVERGENTE', 'DEFEITO_NAO_INFORMADO']
const SOLUCOES = ['ESTORNO_TOTAL', 'TROCA']
const ENCERRADAS = ['RESOLVIDA_COMPRADOR', 'RESOLVIDA_VENDEDOR', 'ENCERRADA']

let casos: any[] = []
let laudos: any[] = []
let chaves: any = {}
let contCaso = 320
let contLaudo = 1

function casosIniciais(){
  const agora = Date.now()
  const aberta = new Date(agora - 2 * DIA).toISOString()
  return [
    {id: 'd142', reason: 'RECLAMACAO', orderId: 'o4', buyerId: 'u1', sellerId: 's1', openedBy: 'u1', status: 'EM_MEDIACAO', escalationLevel: 1, claimType: 'SERIAL_DIVERGENTE', returnReason: null, desiredSolution: 'ESTORNO_TOTAL', description: 'O número de série da fonte não é o do anúncio.', requestTechnician: false, evidenceIds: ['m-d142'], createdAt: aberta, responseDeadline: new Date(agora + DIA).toISOString(), sellerRespondedAt: new Date(agora - DIA).toISOString(), resolvedAt: null, resolutionNotes: null, revelia: false, timeline: [{code: 'OPENED', label: 'Reclamação aberta', at: aberta}]},
  ]
}

function laudosIniciais(){
  const agora = Date.now()
  return [
    {id: 'l-d142-1', disputeId: 'd142', submittedBy: 'u1', relato: '', videoUrl: 'https://exemplo.invalid/disputes-laudos/m-d142.mp4', serial: '', photos: [], createdAt: new Date(agora - 2 * DIA + HORA).toISOString()},
    {id: 'l-d142-2', disputeId: 'd142', submittedBy: 'u1', relato: '', videoUrl: '', serial: 'SN-650W-9921', photos: [], createdAt: new Date(agora - 2 * DIA + HORA).toISOString()},
    {id: 'l-d142-3', disputeId: 'd142', submittedBy: 's1', relato: 'Item conforme o anunciado', videoUrl: '', serial: '', photos: [], createdAt: new Date(agora - DIA).toISOString()},
  ]
}

export function resetarDisputas(){
  casos = casosIniciais()
  laudos = laudosIniciais()
  chaves = {}
  contCaso = 320
  contLaudo = 1
}

export function vencerPrazoGarantia(id: string){
  const c = casos.find(x => x.id == id)
  if(!c) return
  c.createdAt = new Date(Date.now() - (DIAS_VENDEDOR + 1) * DIA).toISOString()
  c.responseDeadline = new Date(Date.now() - DIA).toISOString()
}

function decidir(c: any, status: string, rotulo: string, revelia: boolean){
  const agora = new Date().toISOString()
  c.status = status
  c.revelia = revelia
  c.resolvedAt = agora
  c.timeline.push({code: 'DECIDED', label: rotulo, at: agora})
}

export function responderGarantia(id: string, aceita: boolean){
  const c = casos.find(x => x.id == id)
  if(!c) return
  c.sellerRespondedAt = new Date().toISOString()
  decidir(c, aceita ? 'RESOLVIDA_COMPRADOR' : 'RESOLVIDA_VENDEDOR', 'Decisão da mesa de arbitragem', false)
}

function aberto(c: any){
  return ENCERRADAS.indexOf(c.status) < 0
}

function varrerRevelia(){
  const agora = Date.now()
  casos.forEach(c => {
    if(aberto(c) && c.escalationLevel == 1 && !c.sellerRespondedAt && new Date(c.responseDeadline).getTime() <= agora){
      decidir(c, 'RESOLVIDA_COMPRADOR', 'Decidida por revelia do vendedor', true)
    }
  })
}

function numero(c: any){
  return (c.reason == 'DEVOLUCAO' ? 'GAR-' : 'DSP-') + c.id.replace(/-/g, '').slice(0, 6).toUpperCase()
}

function participa(c: any){
  return c.buyerId == 'u1' || c.sellerId == 'u1'
}

function evidencias(c: any){
  const lista: any[] = []
  laudos.filter(l => l.disputeId == c.id).forEach(l => {
    const base = {id: l.id, submittedBy: l.submittedBy, createdAt: l.createdAt}
    if(l.relato) lista.push({...base, kind: 'TEXT', tag: 'RELATO', text: l.relato, url: null})
    if(l.serial) lista.push({...base, kind: 'TEXT', tag: 'SERIAL', text: l.serial, url: null})
    if(l.videoUrl) lista.push({...base, kind: 'VIDEO', tag: null, text: null, url: l.videoUrl})
    l.photos.forEach((u: string)=> lista.push({...base, kind: 'PHOTO', tag: null, text: null, url: u}))
  })
  return lista
}

function statusDevolucao(c: any){
  if(c.status == 'RESOLVIDA_COMPRADOR') return c.revelia ? 'DEFERIDA_REVELIA' : 'ACEITA'
  if(c.status == 'RESOLVIDA_VENDEDOR' || c.status == 'ENCERRADA') return 'RECUSADA'
  if(!c.sellerRespondedAt && c.escalationLevel == 1 && c.status == 'ABERTA') return 'AGUARDANDO_VENDEDOR'
  return 'EM_DISPUTA'
}

function publicaDevolucao(c: any){
  const serie = laudos.find(l => l.disputeId == c.id && l.serial)
  return {
    id: c.id,
    protocol: numero(c),
    orderId: c.orderId,
    status: statusDevolucao(c),
    reason: c.returnReason,
    description: c.description,
    serialNumber: serie ? serie.serial : null,
    evidenceIds: c.evidenceIds,
    sellerDeadline: c.responseDeadline,
    createdAt: c.createdAt,
    resolvedAt: c.resolvedAt,
    timeline: c.timeline,
    evidences: evidencias(c),
  }
}

function item(c: any){
  return {id: c.id, number: numero(c), orderId: c.orderId, status: c.status, createdAt: c.createdAt}
}

function publicaDisputa(c: any){
  return {
    ...item(c),
    type: c.claimType,
    desiredSolution: c.desiredSolution,
    description: c.description,
    requestTechnician: c.requestTechnician,
    buyerId: c.buyerId,
    sellerId: c.sellerId,
    openedBy: c.openedBy,
    escalationLevel: c.escalationLevel,
    moderatorDeadline: c.responseDeadline,
    resolvedAt: c.resolvedAt,
    resolutionNotes: c.resolutionNotes,
    evidenceIds: c.evidenceIds,
    timeline: c.timeline,
    evidences: evidencias(c),
  }
}

function invalido(campos: any[]){
  return responder(422, {type: 'about:blank', title: 'Dados inválidos', status: 422, detail: campos[0].message, code: 'VALIDATION_ERROR', correlationId: 'mock', errors: campos})
}

function idempotente(cabecalho: any, rota: string, body: any){
  const chave = cabecalho['Idempotency-Key']
  if(!chave) return {resposta: erro(400, 'IDEMPOTENCY_KEY_REQUIRED', 'Falta a chave de idempotência')}
  const corpo = rota + JSON.stringify(body || {})
  const salvo = chaves[chave]
  if(salvo){
    if(salvo.corpo != corpo) return {resposta: erro(422, 'IDEMPOTENCY_KEY_REUSED', 'Chave já usada', 'Essa chave já foi usada em outro pedido.')}
    return {resposta: responder(201, salvo.resposta)}
  }
  return {chave: chave, corpo: corpo}
}

function texto(v: any){
  return typeof v == 'string' ? v : ''
}

function listaIds(v: any){
  return Array.isArray(v) ? v.filter((x: any)=> typeof x == 'string') : []
}

function abrir(p: any, reason: string, descricao: string, extras: any){
  if(!p) return erro(404, 'NOT_FOUND', 'Pedido não encontrado')
  if(p.buyerId != 'u1') return erro(403, 'FORBIDDEN', 'Só o comprador', 'Só o comprador pode abrir garantia ou disputa.')
  if(!p.deliveredAt) return erro(422, 'ORDER_NOT_DELIVERED', 'Pedido não entregue', 'A garantia só começa depois da entrega confirmada.')
  varrerRevelia()
  const abertos = casos.filter(c => c.orderId == p.id && aberto(c))
  if(abertos.some(c => c.reason == 'RECLAMACAO')) return erro(409, 'DISPUTE_ALREADY_OPEN', 'Disputa aberta', 'Já existe uma disputa em aberto.')
  if(abertos.length > 0 && reason == 'DEVOLUCAO') return erro(409, 'RETURN_ALREADY_OPEN', 'Devolução aberta', 'Já existe uma devolução em aberto.')
  if(abertos.length > 0) return erro(409, 'RETURN_PENDING', 'Devolução em aberto', 'A devolução em aberto precisa ser decidida antes da disputa.')
  if(new Date(p.deliveredAt).getTime() + DIAS_GARANTIA * DIA < Date.now()) return erro(422, 'WARRANTY_EXPIRED', 'Garantia vencida', 'A garantia de 7 dias já terminou.')
  if(p.status != 'IN_CUSTODY') return erro(409, 'CONFLICT', 'Fora da custódia', 'A garantia só pode ser pedida enquanto o valor está em custódia.')
  if(temDadoPessoal(descricao)) return erro(422, 'PII_OR_CONTACT_DETECTED', 'Dados pessoais no relato', 'Tire telefone, e-mail ou endereço do relato.')
  contCaso++
  const agora = new Date().toISOString()
  const novo = {
    id: (reason == 'DEVOLUCAO' ? 'r' : 'd') + contCaso,
    reason: reason,
    orderId: p.id,
    buyerId: p.buyerId,
    sellerId: p.sellerId,
    openedBy: 'u1',
    status: 'ABERTA',
    escalationLevel: 1,
    claimType: null,
    returnReason: null,
    desiredSolution: null,
    requestTechnician: false,
    evidenceIds: [],
    description: descricao,
    createdAt: agora,
    responseDeadline: new Date(Date.now() + DIAS_VENDEDOR * DIA).toISOString(),
    sellerRespondedAt: null,
    resolvedAt: null,
    resolutionNotes: null,
    revelia: false,
    timeline: [{code: 'OPENED', label: reason == 'DEVOLUCAO' ? 'Garantia solicitada' : 'Reclamação aberta', at: agora}],
    ...extras,
  }
  casos.push(novo)
  return novo
}

function novoLaudo(c: any, quem: string, campos: any){
  contLaudo++
  const laudo = {id: 'l' + contLaudo, disputeId: c.id, submittedBy: quem, relato: '', videoUrl: '', serial: '', photos: [], createdAt: new Date().toISOString(), ...campos}
  laudos.push(laudo)
  if(quem == c.sellerId && !c.sellerRespondedAt) c.sellerRespondedAt = laudo.createdAt
  return laudo
}

function pedirDevolucao(p: any, body: any, cabecalho: any){
  const idem = idempotente(cabecalho, '/returns/' + (p ? p.id : ''), body)
  if(idem.resposta) return idem.resposta
  if(!body || MOTIVOS.indexOf(body.reason) < 0) return invalido([{field: 'body.reason', message: 'Escolha o motivo.'}])
  const descricao = texto(body.description)
  const serie = texto(body.serialNumber).trim()
  const ids = listaIds(body.evidenceIds)
  const campos: any[] = []
  if(descricao.trim().length < 10) campos.push({field: 'description', message: 'Descreva o problema (mín. 10 letras).'})
  if(!serie) campos.push({field: 'serialNumber', message: 'Informe o número de série.'})
  if(ids.length == 0) campos.push({field: 'evidenceIds', message: 'Envie o vídeo da evidência.'})
  if(campos.length > 0){
    return responder(422, {type: 'about:blank', title: 'Evidências incompletas', status: 422, detail: 'Relato, número de série e vídeo são obrigatórios (STY031-RN03).', code: 'EVIDENCE_REQUIRED', correlationId: 'mock', errors: campos})
  }
  const novo = abrir(p, 'DEVOLUCAO', descricao, {returnReason: body.reason, evidenceIds: ids})
  if(novo instanceof Response) return novo
  novoLaudo(novo, 'u1', {relato: descricao, serial: serie})
  const resposta = publicaDevolucao(novo)
  chaves[idem.chave] = {corpo: idem.corpo, resposta: resposta}
  return responder(201, resposta)
}

function abrirDisputa(p: any, body: any, cabecalho: any){
  const idem = idempotente(cabecalho, '/disputes/' + (p ? p.id : ''), body)
  if(idem.resposta) return idem.resposta
  const campos: any[] = []
  if(!body || !/^[A-Z][A-Z0-9_]{2,39}$/.test(texto(body.type))) campos.push({field: 'body.type', message: 'Escolha o tipo de reclamação.'})
  if(!body || SOLUCOES.indexOf(body.desiredSolution) < 0) campos.push({field: 'body.desiredSolution', message: 'Escolha a solução.'})
  const descricao = texto(body && body.description)
  if(descricao.length < 10 || descricao.length > 2000) campos.push({field: 'body.description', message: 'Descreva o ocorrido com pelo menos 10 letras.'})
  if(campos.length > 0) return invalido(campos)
  const novo = abrir(p, 'RECLAMACAO', descricao, {claimType: body.type, desiredSolution: body.desiredSolution, evidenceIds: listaIds(body.evidenceIds), requestTechnician: !!body.requestTechnician})
  if(novo instanceof Response) return novo
  const resposta = publicaDisputa(novo)
  chaves[idem.chave] = {corpo: idem.corpo, resposta: resposta}
  return responder(201, resposta)
}

function novaEvidencia(c: any, body: any){
  if(!body || ['VIDEO', 'PHOTO', 'TEXT'].indexOf(body.kind) < 0) return invalido([{field: 'body.kind', message: 'Envie vídeo, foto ou texto.'}])
  if(body.tag && ['SERIAL', 'RELATO'].indexOf(body.tag) < 0) return invalido([{field: 'body.tag', message: 'Marcação inválida.'}])
  if(body.kind == 'TEXT'){
    if(!texto(body.text)) return invalido([{field: 'body', message: 'Informe o texto da evidência.'}])
  }else{
    if(!body.mediaId || !body.url || body.sizeBytes == null) return invalido([{field: 'body', message: 'Informe mediaId, url e sizeBytes da mídia enviada.'}])
    if(!/^https?:\/\//.test(String(body.url))) return invalido([{field: 'body', message: 'A url deve ser a que o envio de mídia devolveu.'}])
  }
  if(body.kind == 'VIDEO'){
    if(Number(body.sizeBytes) > MAX_VIDEO_BYTES) return erro(413, 'EVIDENCE_TOO_LARGE', 'Arquivo grande demais', 'O vídeo passa de 50 MB.')
    if(Number(body.durationMs || 0) > MAX_VIDEO_MS) return erro(422, 'EVIDENCE_TOO_LONG', 'Vídeo longo demais', 'O vídeo passa de 30 segundos.')
  }
  if(!c) return erro(404, 'DISPUTE_NOT_FOUND', 'Disputa não encontrada')
  if(!aberto(c)) return erro(409, 'DISPUTE_CLOSED', 'Disputa encerrada', 'Esta disputa já foi decidida.')
  if(body.kind == 'TEXT' && body.tag != 'SERIAL' && temDadoPessoal(body.text)) return erro(422, 'PII_OR_CONTACT_DETECTED', 'Dados pessoais na evidência', 'Tire telefone, e-mail ou endereço do texto.')
  let campos: any = {relato: body.text}
  if(body.kind == 'VIDEO') campos = {videoUrl: body.url}
  else if(body.kind == 'PHOTO') campos = {photos: [body.url]}
  else if(body.tag == 'SERIAL') campos = {serial: body.text}
  const laudo = novoLaudo(c, 'u1', campos)
  c.status = 'EM_ANALISE_TECNICA'
  c.timeline.push({code: 'EVIDENCE_ADDED', label: 'Evidência enviada', at: laudo.createdAt})
  return responder(201, {id: laudo.id, kind: body.kind, createdAt: laudo.createdAt})
}

function listarDisputas(caminho: string){
  const q = lerQuery(caminho)
  let lista = casos.filter(c => c.reason == 'RECLAMACAO' && participa(c))
  if(q.orderId) lista = lista.filter(c => c.orderId == q.orderId)
  lista = lista.slice().sort((a, b)=> b.createdAt.localeCompare(a.createdAt))
  return responder(200, {data: lista.map(item)})
}

export async function rotasDisputas(caminho: string, metodo: string, body: any, cabecalho: any = {}): Promise<any>{
  const pedido = caminho.match(/^\/orders\/([\w-]+)\/(returns|disputes)$/)
  if(pedido && metodo == 'POST'){
    const p = pegarPedido(pedido[1])
    if(pedido[2] == 'returns') return pedirDevolucao(p, body, cabecalho)
    return abrirDisputa(p, body, cabecalho)
  }

  const devolucao = caminho.match(/^\/returns\/([\w-]+)$/)
  if(devolucao && metodo == 'GET'){
    varrerRevelia()
    const c = casos.find(x => x.id == devolucao[1] && x.reason == 'DEVOLUCAO' && participa(x))
    if(!c) return erro(404, 'RETURN_NOT_FOUND', 'Registro não encontrado.')
    return responder(200, publicaDevolucao(c))
  }

  if(metodo == 'GET' && (caminho == '/disputes' || caminho.startsWith('/disputes?'))){
    varrerRevelia()
    return listarDisputas(caminho)
  }

  const disputa = caminho.match(/^\/disputes\/([\w-]+)(\/evidences)?$/)
  if(disputa){
    varrerRevelia()
    const c = casos.find(x => x.id == disputa[1] && x.reason == 'RECLAMACAO' && participa(x))
    if(metodo == 'GET' && !disputa[2]){
      if(!c) return erro(404, 'DISPUTE_NOT_FOUND', 'Registro não encontrado.')
      return responder(200, publicaDisputa(c))
    }
    if(metodo == 'POST' && disputa[2]) return novaEvidencia(c, body)
  }

  return null
}

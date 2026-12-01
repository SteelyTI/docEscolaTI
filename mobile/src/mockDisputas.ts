import { responder, erro, temDadoPessoal, lerQuery } from './mock'
import { pegarPedido } from './mockPedidos'

const DIA = 86400000
const HORA = 3600000
const DIAS_GARANTIA = 7
const DIAS_VENDEDOR = 3
const DIAS_DEFESA = 5
const HORAS_MODERADOR = 72
const MAX_VIDEO_BYTES = 50 * 1024 * 1024
const MAX_VIDEO_MS = 30000

const MOTIVOS: any = {
  NAO_LIGA: 'Não liga ou trava',
  SERIAL_DIVERGENTE: 'Número de série diferente do anúncio',
  DEFEITO_NAO_INFORMADO: 'Defeito não informado no anúncio',
}

const TIPOS: any = {
  PRODUTO_DIFERENTE: 'Produto diferente do anunciado',
  SERIAL_DIVERGENTE: 'Número de série diferente do anúncio',
  DEFEITO_NAO_INFORMADO: 'Defeito não informado no anúncio',
  NAO_FUNCIONA: 'Não liga ou trava',
}

const SOLUCOES = ['ESTORNO_TOTAL', 'TROCA']
const ENCERRADAS = ['RESOLVIDA_COMPRADOR', 'RESOLVIDA_VENDEDOR', 'ENCERRADA']

let evidencias: any[] = []
let garantias: any[] = []
let disputas: any[] = []
let chaves: any = {}
let contEvidencia = 1
let contGarantia = 320
let contDisputa = 143

function disputasIniciais(){
  const agora = Date.now()
  const aberta = agora - 2 * DIA
  return [
    {id: 'd142', number: '0142', orderId: 'o4', status: 'EM_MEDIACAO', level: 1, type: 'SERIAL_DIVERGENTE', desiredSolution: 'ESTORNO_TOTAL', description: 'O número de série da fonte não é o do anúncio.', requestTechnician: false, sellerResponse: 'Item conforme o anunciado', sellerRespondedAt: new Date(aberta + DIA + 6 * HORA).toISOString(), createdAt: new Date(aberta).toISOString(), evidencias: [
      {id: 'e-d142-1', kind: 'TEXT', label: 'Relato', durationMs: null},
      {id: 'e-d142-2', kind: 'VIDEO', label: 'Vídeo', durationMs: 28000},
      {id: 'e-d142-3', kind: 'TEXT', label: 'Nº de série', durationMs: null},
      {id: 'e-d142-4', kind: 'CHAT', label: 'Chat do pedido', durationMs: null},
    ]},
  ]
}

export function resetarDisputas(){
  evidencias = []
  garantias = []
  disputas = disputasIniciais()
  chaves = {}
  contEvidencia = 1
  contGarantia = 320
  contDisputa = 143
}

export function vencerPrazoGarantia(id: string){
  const g = garantias.find(x => x.id == id)
  if(g) g.createdAt = new Date(Date.now() - (DIAS_VENDEDOR + 1) * DIA).toISOString()
}

export function responderGarantia(id: string, aceita: boolean){
  const g = garantias.find(x => x.id == id)
  if(!g) return
  g.status = aceita ? 'ACEITA' : 'RECUSADA'
  g.respondedAt = new Date().toISOString()
}

function resumo(p: any){
  return {id: p.id, code: p.number, title: p.offerTitle, amountCents: p.amountCents, status: p.status, seller: p.seller, deliveredAt: p.deliveredAt}
}

function disputaAberta(p: any){
  return disputas.find(d => d.orderId == p.id && ENCERRADAS.indexOf(d.status) < 0)
}

function fimGarantia(p: any){
  return new Date(new Date(p.deliveredAt).getTime() + DIAS_GARANTIA * DIA)
}

function checarPedido(p: any){
  if(!p) return erro(404, 'ORDER_NOT_FOUND', 'Pedido não encontrado', 'Esse pedido não existe.')
  if(p.buyerId != 'u1') return erro(403, 'NOT_ORDER_BUYER', 'Só o comprador', 'Só quem comprou pode pedir garantia ou abrir disputa.')
  return null
}

function checarPrazo(p: any){
  if(!p.deliveredAt) return erro(422, 'ORDER_NOT_DELIVERED', 'Pedido não entregue', 'A garantia começa a contar quando a entrega é confirmada.')
  if(fimGarantia(p).getTime() < Date.now()) return erro(422, 'WARRANTY_EXPIRED', 'Garantia vencida', 'O prazo de garantia de 7 dias já terminou.')
  return null
}

function garantiaAberta(p: any){
  return garantias.find(g => g.orderId == p.id && g.status == 'AGUARDANDO_VENDEDOR' && !venceu(g))
}

function venceu(g: any){
  return new Date(g.createdAt).getTime() + DIAS_VENDEDOR * DIA < Date.now()
}

function rotulo(e: any){
  if(e.kind == 'VIDEO') return 'Vídeo'
  if(e.kind == 'PHOTO') return 'Foto'
  if(e.tag == 'SERIAL') return 'Nº de série'
  return 'Relato'
}

function evidenciaPublica(e: any){
  return {id: e.id, kind: e.kind, label: e.label || rotulo(e), durationMs: e.durationMs || null}
}

function elegibilidade(p: any){
  const prazo = checarPrazo(p)
  const ultima = garantias.filter(g => g.orderId == p.id).slice(-1)[0]
  const aberta = disputaAberta(p)
  let codigo = null
  if(!p.deliveredAt) codigo = 'ORDER_NOT_DELIVERED'
  else if(fimGarantia(p).getTime() < Date.now()) codigo = 'WARRANTY_EXPIRED'
  return {
    order: resumo(p),
    days: DIAS_GARANTIA,
    endsAt: p.deliveredAt ? fimGarantia(p).toISOString() : null,
    eligible: !prazo,
    code: codigo,
    returnId: p.returnId,
    returnStatus: ultima ? publicaGarantia(ultima).status : null,
    disputeId: aberta ? aberta.id : null,
  }
}

function criarEvidencia(p: any, body: any){
  if(!body || ['VIDEO', 'PHOTO', 'TEXT'].indexOf(body.kind) < 0) return erro(422, 'VALIDATION_ERROR', 'Tipo de evidência inválido', 'Envie vídeo, foto ou texto.')
  if(body.kind == 'TEXT'){
    const texto = (body.text || '').trim()
    if(!texto) return erro(422, 'VALIDATION_ERROR', 'Texto vazio', 'Escreva a evidência.')
    const serialValido = body.tag == 'SERIAL' && /^[A-Za-z0-9-]{4,30}$/.test(texto)
    if(!serialValido && temDadoPessoal(texto)) return erro(422, 'PII_OR_CONTACT_DETECTED', 'Dados pessoais na evidência', 'Tire telefone, e-mail ou endereço do texto.')
  }else{
    if(!body.mediaId || !body.url) return erro(422, 'VALIDATION_ERROR', 'Arquivo faltando', 'Envie o arquivo pelo /media antes de anexar a evidência.')
    if(!/^https:\/\//.test(String(body.url))) return erro(422, 'VALIDATION_ERROR', 'Arquivo fora do servidor', 'O arquivo ainda está só no aparelho. Envie pelo /media primeiro.')
    if(Number(body.sizeBytes) > MAX_VIDEO_BYTES) return erro(413, 'EVIDENCE_TOO_LARGE', 'Arquivo grande demais', 'O vídeo passa de 50 MB.')
    if(body.kind == 'VIDEO' && Number(body.durationMs) > MAX_VIDEO_MS + 500) return erro(422, 'EVIDENCE_TOO_LONG', 'Vídeo longo demais', 'O vídeo passa de 30 segundos.')
  }
  contEvidencia++
  const nova = {id: 'ev' + contEvidencia, orderId: p.id, kind: body.kind, tag: body.tag || null, mediaId: body.mediaId || null, url: body.url || null, text: body.text || null, sizeBytes: Number(body.sizeBytes) || 0, durationMs: body.kind == 'VIDEO' ? Number(body.durationMs) || 0 : null, createdAt: new Date().toISOString()}
  evidencias.push(nova)
  return nova
}

function passo(chave: string, titulo: string, status: string, at: any, prazo: any, dica: string){
  return {key: chave, title: titulo, status: status, at: at, deadline: prazo, hint: dica}
}

function publicaGarantia(g: any){
  const p = pegarPedido(g.orderId)
  const criada = new Date(g.createdAt).getTime()
  const prazo = new Date(criada + DIAS_VENDEDOR * DIA).toISOString()
  let status = g.status
  if(status == 'AGUARDANDO_VENDEDOR' && venceu(g)) status = 'DEFERIDA_REVELIA'
  const respondeu = status != 'AGUARDANDO_VENDEDOR'
  const final = status == 'ACEITA' || status == 'DEFERIDA_REVELIA'
  let resposta = passo('RESPOSTA', 'Resposta do vendedor', 'ATUAL', null, prazo, '')
  if(status == 'ACEITA') resposta = passo('RESPOSTA', 'Resposta do vendedor', 'FEITO', g.respondedAt, null, 'Aceitou a devolução')
  if(status == 'RECUSADA' || status == 'EM_DISPUTA') resposta = passo('RESPOSTA', 'Resposta do vendedor', 'FEITO', g.respondedAt, null, 'Recusou a devolução')
  if(status == 'DEFERIDA_REVELIA') resposta = passo('RESPOSTA', 'Resposta do vendedor', 'FEITO', prazo, null, 'Sem resposta · revelia')
  return {
    id: g.id,
    protocol: g.protocol,
    status: status,
    reason: g.reason,
    reasonLabel: MOTIVOS[g.reason],
    description: g.description,
    sellerDeadline: prazo,
    createdAt: g.createdAt,
    order: resumo(p),
    heldAmountCents: p.amountCents,
    disputeId: g.disputeId || null,
    timeline: [
      passo('ENVIADA', 'Solicitação enviada', 'FEITO', g.createdAt, null, ''),
      passo('NOTIFICADO', 'Vendedor notificado', 'FEITO', new Date(criada + 60000).toISOString(), null, ''),
      resposta,
      passo('ESTORNO', 'Devolução e estorno', final ? 'ATUAL' : 'PENDENTE', null, null, final ? 'Devolva o item no ponto seguro' : status == 'RECUSADA' ? 'Abra uma disputa para o moderador decidir' : 'Após aceite ou revelia'),
    ],
    evidences: [
      {id: g.id + '-relato', kind: 'TEXT', label: 'Relato', durationMs: null},
      ...g.evidenceIds.map((id: string)=> evidencias.find(e => e.id == id)).filter((e: any)=> e).map(evidenciaPublica),
      {id: g.id + '-serie', kind: 'TEXT', label: 'Nº de série', durationMs: null},
    ],
  }
}

function publicaDisputa(d: any){
  const p = pegarPedido(d.orderId)
  const aberta = new Date(d.createdAt).getTime()
  const defendeu = !!d.sellerRespondedAt
  const decidida = ['RESOLVIDA_COMPRADOR', 'RESOLVIDA_VENDEDOR', 'ENCERRADA'].indexOf(d.status) >= 0
  return {
    id: d.id,
    number: d.number,
    status: d.status,
    level: d.level,
    type: d.type,
    typeLabel: TIPOS[d.type],
    desiredSolution: d.desiredSolution,
    description: d.description,
    technicianRequested: d.requestTechnician,
    sellerResponse: d.sellerResponse || null,
    createdAt: d.createdAt,
    moderatorDeadline: new Date(aberta + HORAS_MODERADOR * HORA).toISOString(),
    requiresDoubleApproval: true,
    order: resumo(p),
    timeline: [
      passo('ABERTA', 'Disputa aberta', 'FEITO', d.createdAt, null, ''),
      defendeu ? passo('DEFESA', 'Defesa do vendedor', 'FEITO', d.sellerRespondedAt, null, '') : passo('DEFESA', 'Defesa do vendedor', 'ATUAL', null, new Date(aberta + DIAS_DEFESA * DIA).toISOString(), ''),
      passo('ANALISE', 'Análise do moderador', decidida ? 'FEITO' : defendeu ? 'ATUAL' : 'PENDENTE', null, null, defendeu ? 'Em andamento · nível ' + d.level : 'Depois da defesa ou da revelia'),
      passo('DECISAO', 'Decisão e estorno', decidida ? 'FEITO' : 'PENDENTE', null, null, 'Estorno ou liberação'),
    ],
    evidences: d.evidencias.map(evidenciaPublica),
  }
}

function listarDisputas(caminho: string){
  const q = lerQuery(caminho)
  let lista = disputas.filter(d => {
    const p = pegarPedido(d.orderId)
    return p && (p.buyerId == 'u1' || p.sellerId == 'u1')
  })
  if(q.orderId) lista = lista.filter(d => d.orderId == q.orderId)
  return responder(200, {data: lista.map(d => ({id: d.id, number: d.number, orderId: d.orderId, status: d.status, createdAt: d.createdAt}))})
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

function videoDoPedido(p: any, ids: any){
  if(!Array.isArray(ids)) return []
  return ids.map((id: string)=> evidencias.find(e => e.id == id && e.orderId == p.id)).filter((e: any)=> e)
}

function pedirGarantia(p: any, body: any, cabecalho: any){
  const idem = idempotente(cabecalho, '/returns/' + p.id, body)
  if(idem.resposta) return idem.resposta
  const prazo = checarPrazo(p)
  if(prazo) return prazo
  if(disputaAberta(p)) return erro(409, 'DISPUTE_ALREADY_OPEN', 'Disputa aberta', 'Esse pedido já tem uma disputa aberta.')
  if(garantiaAberta(p)) return erro(409, 'RETURN_ALREADY_OPEN', 'Garantia já pedida', 'Você já pediu garantia desse pedido. Acompanhe pelo protocolo.')

  const errosCampos: any[] = []
  if(!body || !MOTIVOS[body.reason]) errosCampos.push({field: 'reason', message: 'Escolha o motivo.'})
  const descricao = ((body && body.description) || '').trim()
  if(descricao.length < 10) errosCampos.push({field: 'description', message: 'Descreva o problema com pelo menos 10 letras.'})
  if(!((body && body.serialNumber) || '').trim()) errosCampos.push({field: 'serialNumber', message: 'Informe o número de série da peça.'})
  const provas = videoDoPedido(p, body && body.evidenceIds)
  if(!provas.find((e: any)=> e.kind == 'VIDEO')) errosCampos.push({field: 'evidenceIds', message: 'Adicione um vídeo de até 30 s mostrando o defeito.'})
  if(errosCampos.length > 0){
    return responder(422, {type: 'about:blank', title: 'Evidências incompletas', status: 422, detail: errosCampos[0].message, code: 'EVIDENCE_REQUIRED', correlationId: 'mock', errors: errosCampos})
  }
  if(temDadoPessoal(descricao)) return erro(422, 'PII_OR_CONTACT_DETECTED', 'Dados pessoais no relato', 'Tire telefone, e-mail ou endereço do relato.')

  contGarantia++
  const nova = {id: 'r' + contGarantia, protocol: 'GAR-' + String(contGarantia).padStart(4, '0'), orderId: p.id, status: 'AGUARDANDO_VENDEDOR', reason: body.reason, description: descricao, serialNumber: body.serialNumber.trim(), evidenceIds: provas.map((e: any)=> e.id), createdAt: new Date().toISOString(), respondedAt: null}
  garantias.push(nova)
  p.returnId = nova.id
  const pub = publicaGarantia(nova)
  const resposta = {id: nova.id, protocol: nova.protocol, status: nova.status, sellerDeadline: pub.sellerDeadline}
  chaves[idem.chave] = {corpo: idem.corpo, resposta: resposta}
  return responder(201, resposta)
}

function abrirDisputa(p: any, body: any, cabecalho: any){
  const idem = idempotente(cabecalho, '/disputes/' + p.id, body)
  if(idem.resposta) return idem.resposta
  if(disputaAberta(p)){
    return erro(409, 'DISPUTE_ALREADY_OPEN', 'Disputa já aberta', 'Esse pedido já tem uma disputa aberta.')
  }
  const prazo = checarPrazo(p)
  if(prazo) return prazo
  if(garantiaAberta(p)) return erro(409, 'RETURN_PENDING', 'Garantia em andamento', 'Espere o vendedor responder a garantia. Se ele recusar, a disputa é liberada.')

  const errosCampos: any[] = []
  if(!body || !TIPOS[body.type]) errosCampos.push({field: 'type', message: 'Escolha o tipo de reclamação.'})
  if(!body || SOLUCOES.indexOf(body.desiredSolution) < 0) errosCampos.push({field: 'desiredSolution', message: 'Escolha a solução.'})
  const descricao = ((body && body.description) || '').trim()
  if(descricao.length < 10) errosCampos.push({field: 'description', message: 'Descreva o ocorrido com pelo menos 10 letras.'})
  if(errosCampos.length > 0){
    return responder(422, {type: 'about:blank', title: 'Dados inválidos', status: 422, detail: errosCampos[0].message, code: 'VALIDATION_ERROR', correlationId: 'mock', errors: errosCampos})
  }
  if(temDadoPessoal(descricao)) return erro(422, 'PII_OR_CONTACT_DETECTED', 'Dados pessoais no relato', 'Tire telefone, e-mail ou endereço do relato.')

  const provas = videoDoPedido(p, body.evidenceIds)
  const numero = contDisputa
  contDisputa++
  const nova = {
    id: 'd' + numero,
    number: String(numero).padStart(4, '0'),
    orderId: p.id,
    status: 'ABERTA',
    level: 1,
    type: body.type,
    desiredSolution: body.desiredSolution,
    description: descricao,
    requestTechnician: !!body.requestTechnician,
    sellerResponse: null,
    sellerRespondedAt: null,
    createdAt: new Date().toISOString(),
    evidencias: [{id: 'd' + numero + '-relato', kind: 'TEXT', label: 'Relato', durationMs: null}, ...provas],
  }
  disputas.push(nova)
  const g = garantias.find(x => x.orderId == p.id && x.status == 'RECUSADA')
  if(g){
    g.status = 'EM_DISPUTA'
    g.disputeId = nova.id
  }
  const resposta = {id: nova.id, number: nova.number, status: nova.status}
  chaves[idem.chave] = {corpo: idem.corpo, resposta: resposta}
  return responder(201, resposta)
}

export async function rotasDisputas(caminho: string, metodo: string, body: any, cabecalho: any = {}): Promise<any>{
  const pedido = caminho.match(/^\/orders\/(\w+)\/(warranty|evidences|returns|disputes)$/)
  if(pedido){
    const p = pegarPedido(pedido[1])
    const problema = checarPedido(p)
    if(problema) return problema
    if(metodo == 'GET' && pedido[2] == 'warranty') return responder(200, elegibilidade(p))
    if(metodo == 'POST' && pedido[2] == 'evidences'){
      const nova = criarEvidencia(p, body)
      if(nova instanceof Response) return nova
      return responder(201, evidenciaPublica(nova))
    }
    if(metodo == 'POST' && pedido[2] == 'returns') return pedirGarantia(p, body, cabecalho)
    if(metodo == 'POST' && pedido[2] == 'disputes') return abrirDisputa(p, body, cabecalho)
    return null
  }

  const garantia = caminho.match(/^\/returns\/(\w+)$/)
  if(garantia && metodo == 'GET'){
    const g = garantias.find(x => x.id == garantia[1])
    if(!g) return erro(404, 'RETURN_NOT_FOUND', 'Protocolo não encontrado', 'Esse protocolo não existe ou não é seu.')
    return responder(200, publicaGarantia(g))
  }

  if(metodo == 'GET' && (caminho == '/disputes' || caminho.startsWith('/disputes?'))) return listarDisputas(caminho)

  const disputa = caminho.match(/^\/disputes\/(\w+)(\/evidences)?$/)
  if(disputa){
    const d = disputas.find(x => x.id == disputa[1])
    if(!d) return erro(404, 'DISPUTE_NOT_FOUND', 'Disputa não encontrada', 'Essa disputa não existe ou não é sua.')
    if(metodo == 'GET' && !disputa[2]) return responder(200, publicaDisputa(d))
    if(metodo == 'POST' && disputa[2]){
      if(['RESOLVIDA_COMPRADOR', 'RESOLVIDA_VENDEDOR', 'ENCERRADA'].indexOf(d.status) >= 0) return erro(409, 'DISPUTE_CLOSED', 'Disputa encerrada', 'Essa disputa já foi decidida.')
      const nova = criarEvidencia(pegarPedido(d.orderId), body)
      if(nova instanceof Response) return nova
      d.evidencias.push(nova)
      return responder(201, evidenciaPublica(nova))
    }
  }

  return null
}

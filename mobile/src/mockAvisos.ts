import { responder, erro, lerQuery } from './mock'

let avisos: any[] = []
let aparelhos: any[] = []

function avisosIniciais(){
  const agora = Date.now()
  const min = 60000
  const hora = 3600000
  const dia = 86400000
  return [
    {id: 'n1', type: 'PROPOSAL', category: 'NEGOTIATION', title: 'Nova proposta recebida', body: 'Marina C. ofereceu R$ 1.550 pela Placa de vídeo genérica 8GB. Válida por 24 h.', route: '/propostas', createdAt: new Date(agora - 10 * min).toISOString(), readAt: null},
    {id: 'n2', type: 'AUCTION', category: 'NEGOTIATION', title: 'Seu lance foi superado', body: 'Alguém deu um lance maior na Placa de vídeo 6GB. Dê um novo lance antes de encerrar.', route: '/leilao/lv4', createdAt: new Date(agora - hora).toISOString(), readAt: null},
    {id: 'n3', type: 'MESSAGE', category: 'NEGOTIATION', title: 'Nova mensagem', body: 'Lucas M.: “Nunca abri, lacre intacto e laudo IA aprovado.”', route: '/conversa/t1', createdAt: new Date(agora - 2 * hora).toISOString(), readAt: null},
    {id: 'n4', type: 'LISTING', category: 'LISTING', title: 'Anúncio publicado', body: '“Placa de vídeo genérica 8GB” passou na moderação e já aparece nas buscas.', route: '/anuncios/a1', createdAt: new Date(agora - dia).toISOString(), readAt: new Date(agora - dia).toISOString()},
    {id: 'n5', type: 'PRICE', category: 'LISTING', title: 'Baixou de preço', body: 'A Placa de vídeo 8GB GDDR6 que você viu está com preço novo.', route: '/detalhes/v1', createdAt: new Date(agora - 3 * dia).toISOString(), readAt: new Date(agora - 3 * dia).toISOString()},
    {id: 'n6', type: 'SECURITY', category: 'ACCOUNT', title: 'Novo acesso à sua conta', body: 'Chrome no Windows · Maringá, PR. Se não foi você, altere sua senha agora.', route: '/perfil/seguranca', createdAt: new Date(agora - 4 * dia).toISOString(), readAt: new Date(agora - 4 * dia).toISOString()},
    {id: 'n7', type: 'LISTING', category: 'LISTING', title: 'Anúncio com muitas visitas', body: 'Sua Placa de vídeo genérica 8GB passou de 200 visualizações.', route: '/anuncios/a1', createdAt: new Date(agora - 12 * dia).toISOString(), readAt: new Date(agora - 12 * dia).toISOString()},
  ]
}

export function resetarAvisos(){
  avisos = avisosIniciais()
  aparelhos = []
}

export function pegarAparelhos(){
  return aparelhos
}

function naoLidas(){
  return avisos.filter(n => !n.readAt).length
}

export async function rotasAvisos(caminho: string, metodo: string, body: any, cabecalho: any = {}): Promise<any>{
  const limpo = caminho.split('?')[0]

  if(metodo == 'GET' && limpo == '/notifications'){
    const q = lerQuery(caminho)
    const limite = Math.min(Number(q.limit) || 20, 50)
    let lista = avisos.slice().sort((a, b)=> b.createdAt.localeCompare(a.createdAt))
    if(q.category) lista = lista.filter(n => n.category == q.category)
    if(q.unread == 'true') lista = lista.filter(n => !n.readAt)
    const inicio = q.cursor ? Number(q.cursor) || 0 : 0
    const pagina = lista.slice(inicio, inicio + limite)
    const temMais = inicio + limite < lista.length
    return responder(200, {data: pagina, meta: {nextCursor: temMais ? String(inicio + limite) : null, limit: limite, hasMore: temMais, unreadCount: naoLidas()}})
  }

  if(metodo == 'GET' && limpo == '/notifications/unread-count'){
    return responder(200, {count: naoLidas()})
  }

  if(metodo == 'POST' && limpo == '/notifications/read-all'){
    const agora = new Date().toISOString()
    avisos.forEach(n => { if(!n.readAt) n.readAt = agora })
    return responder(200, {count: 0})
  }

  const ler = limpo.match(/^\/notifications\/(\w+)\/read$/)
  if(metodo == 'POST' && ler){
    const n = avisos.find(x => x.id == ler[1])
    if(!n) return erro(404, 'NOT_FOUND', 'Notificação não encontrada')
    if(!n.readAt) n.readAt = new Date().toISOString()
    return responder(200, n)
  }

  if(metodo == 'POST' && limpo == '/notifications/devices'){
    if(!body || !body.token) return erro(422, 'VALIDATION_ERROR', 'Token obrigatório', 'Mande o token do aparelho.')
    const ja = aparelhos.find(a => a.token == body.token)
    if(ja) return responder(200, ja)
    const novo = {id: 'd' + (aparelhos.length + 1), token: body.token, platform: body.platform || 'android', createdAt: new Date().toISOString()}
    aparelhos.push(novo)
    return responder(201, novo)
  }

  const tirar = limpo.match(/^\/notifications\/devices\/(.+)$/)
  if(metodo == 'DELETE' && tirar){
    const token = decodeURIComponent(tirar[1])
    aparelhos = aparelhos.filter(a => a.token != token)
    return new Response(null, {status: 204})
  }

  return null
}

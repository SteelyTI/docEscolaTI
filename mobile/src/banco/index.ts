import * as SQLite from 'expo-sqlite'

const HORA = 60 * 60 * 1000

export const VALIDADE: any = {
  routes: 24 * HORA,
  appointments: 1 * HORA,
  meeting_points: 7 * 24 * HORA,
}

export const TABELAS = ['routes', 'appointments', 'meeting_points', 'pending_mutations', 'qr_lidos']

export const VERSAO_BANCO = 3
export const LIMITE_LIDOS = 72 * HORA
const FOLGA_LIDOS = 120

const CRIAR = `
CREATE TABLE IF NOT EXISTS routes (
  id TEXT PRIMARY KEY NOT NULL,
  appointment_id TEXT,
  polyline TEXT,
  distancia_metros REAL,
  duracao_segundos REAL,
  expira_em INTEGER,
  updated_at INTEGER,
  is_deleted INTEGER DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_routes_appointment ON routes (appointment_id);

CREATE TABLE IF NOT EXISTS appointments (
  id TEXT PRIMARY KEY NOT NULL,
  order_id TEXT,
  meeting_point_id TEXT,
  status TEXT,
  marcado_para INTEGER,
  expira_em INTEGER,
  updated_at INTEGER,
  is_deleted INTEGER DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_appointments_order ON appointments (order_id);

CREATE TABLE IF NOT EXISTS meeting_points (
  id TEXT PRIMARY KEY NOT NULL,
  nome TEXT,
  endereco TEXT,
  latitude REAL,
  longitude REAL,
  expira_em INTEGER,
  updated_at INTEGER,
  is_deleted INTEGER DEFAULT 0
);

CREATE TABLE IF NOT EXISTS pending_mutations (
  id TEXT PRIMARY KEY NOT NULL,
  tipo TEXT,
  caminho TEXT,
  corpo TEXT,
  idempotency_key TEXT,
  jti TEXT,
  lido_em INTEGER,
  tentativas INTEGER DEFAULT 0,
  updated_at INTEGER,
  is_deleted INTEGER DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_pending_key ON pending_mutations (idempotency_key);

CREATE TABLE IF NOT EXISTS qr_lidos (
  jti TEXT PRIMARY KEY NOT NULL,
  pedido_id TEXT,
  lido_em INTEGER,
  exp INTEGER
);

CREATE TABLE IF NOT EXISTS sync_info (
  chave TEXT PRIMARY KEY NOT NULL,
  valor TEXT
);
`

let conexao: any = null
let abrindo: any = null
let trava: any = Promise.resolve()

const COLUNAS_NOVAS = [
  {tabela: 'pending_mutations', nome: 'proxima_tentativa_em', tipo: 'INTEGER DEFAULT 0'},
  {tabela: 'pending_mutations', nome: 'ultimo_erro', tipo: 'TEXT'},
  {tabela: 'qr_lidos', nome: 'exp', tipo: 'INTEGER'},
  {tabela: 'appointments', nome: 'dados', tipo: 'TEXT'},
  {tabela: 'appointments', nome: 'salvo_em', tipo: 'INTEGER'},
  {tabela: 'routes', nome: 'modo', tipo: 'TEXT'},
  {tabela: 'routes', nome: 'origem', tipo: 'TEXT'},
  {tabela: 'routes', nome: 'salvo_em', tipo: 'INTEGER'},
]

export async function versaoBanco(db: any){
  const linha: any = await db.getFirstAsync('PRAGMA user_version')
  return linha ? Number(linha.user_version) || 0 : 0
}

async function transacao(db: any, funcao: any){
  try{
    await db.execAsync('BEGIN;')
    const resultado = await funcao(db)
    await db.execAsync('COMMIT;')
    return resultado
  }catch(e){
    try{
      await db.execAsync('ROLLBACK;')
    }catch(e2: any){
      console.warn('não deu para desfazer a transação: ' + e2.message)
    }
    throw e
  }
}

function naFila(funcao: any){
  const rodar = trava.then(()=> funcao())
  trava = rodar.catch(()=> null)
  return rodar
}

export function escrever(funcao: any){
  return naFila(async ()=> funcao(await abrirBanco()))
}

export function emTransacao(funcao: any){
  return naFila(async ()=> transacao(await abrirBanco(), funcao))
}

export async function migrar(db: any){
  const versao = await versaoBanco(db)
  if(versao >= VERSAO_BANCO) return
  await transacao(db, async ()=>{
    await db.execAsync('CREATE TABLE IF NOT EXISTS qr_lidos (jti TEXT PRIMARY KEY NOT NULL, pedido_id TEXT, lido_em INTEGER);')
    for(const c of COLUNAS_NOVAS){
      const colunas: any[] = await db.getAllAsync('PRAGMA table_info(' + c.tabela + ')')
      const nomes = colunas.map(x => x.name)
      if(nomes.length > 0 && !nomes.includes(c.nome)) await db.execAsync('ALTER TABLE ' + c.tabela + ' ADD COLUMN ' + c.nome + ' ' + c.tipo + ';')
    }
    await db.execAsync('PRAGMA user_version = ' + VERSAO_BANCO + ';')
  })
}

async function abrirDeVerdade(){
  let db: any = null
  try{
    db = await SQLite.openDatabaseAsync('steely.db')
    await db.execAsync('PRAGMA journal_mode = WAL;' + CRIAR)
    await migrar(db)
    return db
  }catch(e){
    if(db && db.closeAsync) await db.closeAsync().catch(()=>{})
    alert('erro ao abrir o banco do aparelho, feche e abra o app de novo')
    throw e
  }
}

export async function abrirBanco(){
  if(conexao) return conexao
  if(!abrindo){
    abrindo = abrirDeVerdade().then((db)=>{
      conexao = db
      return db
    }).finally(()=>{
      abrindo = null
    })
  }
  return await abrindo
}

export async function salvar(tabela: string, dados: any){
  const registro = {...dados, updated_at: dados.updated_at || Date.now(), is_deleted: dados.is_deleted ? 1 : 0}
  const colunas = Object.keys(registro)
  const sql = 'INSERT OR REPLACE INTO ' + tabela + ' (' + colunas.join(', ') + ') VALUES (' + colunas.map(()=> '?').join(', ') + ')'
  await escrever((db: any)=> db.runAsync(sql, colunas.map(c => registro[c])))
}

export async function mesclar(tabela: string, dados: any){
  const registro = {...dados, updated_at: dados.updated_at || Date.now(), is_deleted: dados.is_deleted ? 1 : 0}
  const colunas = Object.keys(registro)
  const trocar = colunas.filter(c => c != 'id').map(c => c + ' = excluded.' + c)
  let sql = 'INSERT INTO ' + tabela + ' (' + colunas.join(', ') + ') VALUES (' + colunas.map(()=> '?').join(', ') + ') ON CONFLICT(id) DO '
  sql += trocar.length > 0 ? 'UPDATE SET ' + trocar.join(', ') : 'NOTHING'
  await escrever((db: any)=> db.runAsync(sql, colunas.map(c => registro[c])))
}

export async function listar(tabela: string){
  const db = await abrirBanco()
  if(tabela == 'pending_mutations') return await db.getAllAsync('SELECT * FROM pending_mutations WHERE is_deleted = 0 ORDER BY lido_em, rowid')
  return await db.getAllAsync('SELECT * FROM ' + tabela + ' WHERE is_deleted = 0')
}

export async function buscar(tabela: string, id: string){
  const db = await abrirBanco()
  return await db.getFirstAsync('SELECT * FROM ' + tabela + ' WHERE id = ?', [id])
}

export async function apagar(tabela: string, id: string){
  await escrever((db: any)=> db.runAsync('DELETE FROM ' + tabela + ' WHERE id = ?', [id]))
}

export async function foiLido(jti: string){
  const db = await abrirBanco()
  const linha = await db.getFirstAsync('SELECT jti FROM qr_lidos WHERE jti = ?', [jti])
  return !!linha
}

export async function esquecerLeitura(jti: string){
  if(!jti) return
  await escrever((db: any)=> db.runAsync('DELETE FROM qr_lidos WHERE jti = ?', [jti]))
}

export async function podarLidos(agora = Date.now()){
  const segundos = Math.floor(agora / 1000)
  await escrever((db: any)=> db.runAsync('DELETE FROM qr_lidos WHERE ((exp IS NOT NULL AND exp + ? < ?) OR lido_em < ?) AND jti NOT IN (SELECT jti FROM pending_mutations WHERE jti IS NOT NULL)', [FOLGA_LIDOS, segundos, agora - LIMITE_LIDOS]))
}

export async function gravarLeitura(leitura: any, mutacao: any){
  const registro = {...mutacao, updated_at: Date.now(), is_deleted: 0}
  const colunas = Object.keys(registro)
  await emTransacao(async (db: any)=>{
    await db.runAsync('INSERT INTO qr_lidos (jti, pedido_id, lido_em, exp) VALUES (?, ?, ?, ?)', [leitura.jti, leitura.pedido_id, leitura.lido_em, leitura.exp || null])
    await db.runAsync('INSERT INTO pending_mutations (' + colunas.join(', ') + ') VALUES (' + colunas.map(()=> '?').join(', ') + ')', colunas.map(c => registro[c]))
  })
}

export async function contar(tabela: string){
  const db = await abrirBanco()
  const linha: any = await db.getFirstAsync('SELECT COUNT(*) as total FROM ' + tabela)
  return linha ? linha.total : 0
}

export async function lerInfo(chave: string){
  const db = await abrirBanco()
  const linha: any = await db.getFirstAsync('SELECT valor FROM sync_info WHERE chave = ?', [chave])
  return linha ? linha.valor : null
}

export async function salvarInfo(chave: string, valor: string){
  await escrever((db: any)=> db.runAsync('INSERT OR REPLACE INTO sync_info (chave, valor) VALUES (?, ?)', [chave, valor]))
}

export async function apagarInfo(chave: string){
  await escrever((db: any)=> db.runAsync('DELETE FROM sync_info WHERE chave = ?', [chave]))
}

async function temTabela(db: any, nome: string){
  const linha: any = await db.getFirstAsync("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?", [nome])
  return !!linha
}

export async function tirarVencidos(){
  const agora = Date.now()
  await escrever(async (db: any)=>{
    for(const tabela of ['routes', 'appointments', 'meeting_points']){
      await db.runAsync('DELETE FROM ' + tabela + ' WHERE expira_em < ?', [agora])
    }
    if(await temTabela(db, 'mapa_cache')) await db.runAsync('DELETE FROM mapa_cache WHERE expira_em < ?', [agora])
  })
}

export async function zerarBanco(manterFila = false){
  const tabelas = manterFila ? TABELAS.filter(t => t != 'pending_mutations' && t != 'qr_lidos') : TABELAS
  const passos = [...tabelas.map(t => 'DELETE FROM ' + t), 'DELETE FROM sync_info', 'DROP TABLE IF EXISTS mapa_cache']
  await escrever(async (db: any)=>{
    let primeiroErro: any = null
    for(const sql of passos){
      try{
        await db.runAsync(sql)
      }catch(e){
        if(!primeiroErro) primeiroErro = e
      }
    }
    if(primeiroErro) throw primeiroErro
  })
}

export function expirou(registro: any){
  return !registro.expira_em || registro.expira_em < Date.now()
}

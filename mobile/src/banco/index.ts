import * as SQLite from 'expo-sqlite'

const HORA = 60 * 60 * 1000

export const VALIDADE: any = {
  routes: 24 * HORA,
  appointments: 1 * HORA,
  meeting_points: 7 * 24 * HORA,
}

export const TABELAS = ['routes', 'appointments', 'meeting_points', 'pending_mutations']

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

CREATE TABLE IF NOT EXISTS sync_info (
  chave TEXT PRIMARY KEY NOT NULL,
  valor TEXT
);
`

const MIGRACOES = [
  `
  ALTER TABLE appointments ADD COLUMN dados TEXT;
  ALTER TABLE appointments ADD COLUMN salvo_em INTEGER;
  ALTER TABLE routes ADD COLUMN modo TEXT;
  ALTER TABLE routes ADD COLUMN origem TEXT;
  ALTER TABLE routes ADD COLUMN salvo_em INTEGER;
  `,
]

async function migrar(db: any){
  const linha: any = await db.getFirstAsync('PRAGMA user_version')
  let versao = linha ? Number(linha.user_version) || 0 : 0
  while(versao < MIGRACOES.length){
    try{
      await db.execAsync('BEGIN;' + MIGRACOES[versao] + 'PRAGMA user_version = ' + (versao + 1) + ';COMMIT;')
    }catch(e){
      await db.execAsync('ROLLBACK;').catch(()=>{})
      throw e
    }
    versao++
  }
}

let conexao: any = null
let abrindo: any = null

async function conectar(){
  const db: any = await SQLite.openDatabaseAsync('steely.db')
  try{
    await db.execAsync('PRAGMA journal_mode = WAL;' + CRIAR)
    await migrar(db)
  }catch(e){
    if(db.closeAsync) await db.closeAsync().catch(()=>{})
    throw e
  }
  return db
}

export async function abrirBanco(){
  if(conexao) return conexao
  if(!abrindo) abrindo = conectar().finally(()=>{ abrindo = null })
  try{
    const db = await abrindo
    conexao = db
    return db
  }catch(e){
    alert('erro ao abrir o banco do aparelho, feche e abra o app de novo')
    throw e
  }
}

export async function salvar(tabela: string, dados: any){
  const db = await abrirBanco()
  const registro = {...dados, updated_at: dados.updated_at || Date.now(), is_deleted: dados.is_deleted ? 1 : 0}
  const colunas = Object.keys(registro)
  const sql = 'INSERT OR REPLACE INTO ' + tabela + ' (' + colunas.join(', ') + ') VALUES (' + colunas.map(()=> '?').join(', ') + ')'
  await db.runAsync(sql, colunas.map(c => registro[c]))
}

export async function mesclar(tabela: string, dados: any){
  const db = await abrirBanco()
  const registro = {...dados, updated_at: dados.updated_at || Date.now(), is_deleted: dados.is_deleted ? 1 : 0}
  const colunas = Object.keys(registro)
  const trocar = colunas.filter(c => c != 'id').map(c => c + ' = excluded.' + c)
  let sql = 'INSERT INTO ' + tabela + ' (' + colunas.join(', ') + ') VALUES (' + colunas.map(()=> '?').join(', ') + ') ON CONFLICT(id) DO '
  sql += trocar.length > 0 ? 'UPDATE SET ' + trocar.join(', ') : 'NOTHING'
  await db.runAsync(sql, colunas.map(c => registro[c]))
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
  const db = await abrirBanco()
  await db.runAsync('DELETE FROM ' + tabela + ' WHERE id = ?', [id])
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
  const db = await abrirBanco()
  await db.runAsync('INSERT OR REPLACE INTO sync_info (chave, valor) VALUES (?, ?)', [chave, valor])
}

async function temTabela(db: any, nome: string){
  const linha: any = await db.getFirstAsync("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?", [nome])
  return !!linha
}

export async function tirarVencidos(){
  const db = await abrirBanco()
  const agora = Date.now()
  for(const tabela of ['routes', 'appointments', 'meeting_points']){
    await db.runAsync('DELETE FROM ' + tabela + ' WHERE expira_em < ?', [agora])
  }
  if(await temTabela(db, 'mapa_cache')) await db.runAsync('DELETE FROM mapa_cache WHERE expira_em < ?', [agora])
}

export async function zerarBanco(){
  const db = await abrirBanco()
  const passos = [...TABELAS.map(t => 'DELETE FROM ' + t), 'DELETE FROM sync_info', 'DROP TABLE IF EXISTS mapa_cache']
  let primeiroErro: any = null
  for(const sql of passos){
    try{
      await db.runAsync(sql)
    }catch(e){
      if(!primeiroErro) primeiroErro = e
    }
  }
  if(primeiroErro) throw primeiroErro
}

export function expirou(registro: any){
  return !registro.expira_em || registro.expira_em < Date.now()
}

import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';

export const DATA_DIR = process.env.DATA_DIR || path.resolve('data');
fs.mkdirSync(DATA_DIR, { recursive: true });

export const db = new Database(path.join(DATA_DIR, 'crm.db'));
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

db.exec(`
CREATE TABLE IF NOT EXISTS leads (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  empresa TEXT,
  nome_fantasia TEXT,
  cnpj TEXT UNIQUE,
  contato_nome TEXT,
  telefone TEXT,
  telefones_extra TEXT,
  whatsapp_jid TEXT,
  lid_jid TEXT,
  email TEXT,
  cidade TEXT,
  uf TEXT,
  acessos INTEGER,
  porte TEXT,
  origem TEXT,
  status TEXT NOT NULL DEFAULT 'novo',
  followups_sent INTEGER NOT NULL DEFAULT 0,
  last_outbound_at TEXT,
  last_inbound_at TEXT,
  next_followup_at TEXT,
  pending_reply_at TEXT,
  bot_active INTEGER NOT NULL DEFAULT 1,
  opt_out INTEGER NOT NULL DEFAULT 0,
  enriched_at TEXT,
  invalid_reason TEXT,
  notes TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
CREATE INDEX IF NOT EXISTS idx_leads_status ON leads(status);
CREATE INDEX IF NOT EXISTS idx_leads_jid ON leads(whatsapp_jid);
CREATE INDEX IF NOT EXISTS idx_leads_lid ON leads(lid_jid);

CREATE TABLE IF NOT EXISTS messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  lead_id INTEGER NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
  direction TEXT NOT NULL,           -- in | out
  kind TEXT NOT NULL DEFAULT 'manual', -- first | followup | ai | manual | reminder | inbound | system
  body TEXT NOT NULL,
  wa_id TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
CREATE INDEX IF NOT EXISTS idx_messages_lead ON messages(lead_id);

CREATE TABLE IF NOT EXISTS meetings (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  lead_id INTEGER NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
  start_at TEXT NOT NULL,
  end_at TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'agendada', -- agendada | realizada | cancelada | faltou
  reminder_sent INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS ai_usage (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  lead_id INTEGER,
  model TEXT,
  input_tokens INTEGER NOT NULL DEFAULT 0,
  output_tokens INTEGER NOT NULL DEFAULT 0,
  cost_usd REAL NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
CREATE INDEX IF NOT EXISTS idx_ai_usage_date ON ai_usage(created_at);

CREATE TABLE IF NOT EXISTS bloqueios (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  inicio TEXT NOT NULL,
  fim TEXT NOT NULL,
  motivo TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

CREATE TABLE IF NOT EXISTS activity (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  lead_id INTEGER,
  type TEXT NOT NULL,
  text TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
`);

// colunas adicionadas depois da primeira versão
for (const [col, type] of [['indicado_por', 'TEXT'], ['indicado_lead_id', 'INTEGER'], ['ia_instrucao', 'TEXT'], ['tipo_numero', 'TEXT'], ['indicado_empresa', 'TEXT']]) {
  const cols = db.prepare('PRAGMA table_info(leads)').all().map((c) => c.name);
  if (!cols.includes(col)) db.exec(`ALTER TABLE leads ADD COLUMN ${col} ${type}`);
}

/** Data/hora local no formato do SQLite: YYYY-MM-DD HH:MM:SS */
export function nowStr(d = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

export function parseLocal(s) {
  if (!s) return null;
  const [date, time = '00:00:00'] = s.split(' ');
  const [y, m, d] = date.split('-').map(Number);
  const [hh, mm, ss] = time.split(':').map(Number);
  return new Date(y, m - 1, d, hh, mm, ss || 0);
}

export function logActivity(type, text, leadId = null) {
  db.prepare('INSERT INTO activity (lead_id, type, text, created_at) VALUES (?, ?, ?, ?)').run(leadId, type, text, nowStr());
}

export function getLead(id) {
  return db.prepare('SELECT * FROM leads WHERE id = ?').get(id);
}

const LEAD_COLUMNS = new Set([
  'empresa', 'nome_fantasia', 'cnpj', 'contato_nome', 'telefone', 'telefones_extra', 'whatsapp_jid', 'lid_jid',
  'email', 'cidade', 'uf', 'acessos', 'porte', 'origem', 'status', 'followups_sent', 'last_outbound_at',
  'last_inbound_at', 'next_followup_at', 'pending_reply_at', 'bot_active', 'opt_out', 'enriched_at',
  'invalid_reason', 'notes', 'indicado_por', 'indicado_lead_id', 'ia_instrucao', 'tipo_numero', 'indicado_empresa',
]);

export function updateLead(id, fields) {
  const keys = Object.keys(fields).filter((k) => LEAD_COLUMNS.has(k));
  if (!keys.length) return;
  const sql = `UPDATE leads SET ${keys.map((k) => `${k} = @${k}`).join(', ')}, updated_at = @__now WHERE id = @__id`;
  const params = { __id: id, __now: nowStr() };
  for (const k of keys) params[k] = fields[k];
  db.prepare(sql).run(params);
}

export function insertLead(fields) {
  const data = { origem: 'manual', status: 'novo', ...fields };
  const keys = Object.keys(data).filter((k) => LEAD_COLUMNS.has(k));
  const sql = `INSERT INTO leads (${keys.join(', ')}, created_at, updated_at) VALUES (${keys.map((k) => '@' + k).join(', ')}, @__now, @__now)`;
  const params = { __now: nowStr() };
  for (const k of keys) params[k] = data[k] ?? null;
  return db.prepare(sql).run(params).lastInsertRowid;
}

export function addMessage(leadId, direction, kind, body, waId = null) {
  db.prepare('INSERT INTO messages (lead_id, direction, kind, body, wa_id, created_at) VALUES (?, ?, ?, ?, ?, ?)')
    .run(leadId, direction, kind, body, waId, nowStr());
}

export function getMessages(leadId) {
  return db.prepare('SELECT * FROM messages WHERE lead_id = ? ORDER BY id').all(leadId);
}

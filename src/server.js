import 'dotenv/config';
process.env.TZ = process.env.TZ || 'America/Sao_Paulo';

import express from 'express';
import session from 'express-session';
import multer from 'multer';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { db, DATA_DIR, nowStr, getLead, insertLead, updateLead, getMessages, logActivity } from './db.js';
import { DEFAULTS, getAllSettings, getSetting, setSetting, coerceSetting } from './settings.js';
import * as wa from './whatsapp.js';
import { aiAvailable } from './ai.js';
import { startEngine, autoImportTick, engineState, sentTodayCount, inSendWindow, sendManual, sendFirstNow, simulateLeadMessage } from './engine.js';
import { runAnatelJob, job as anatelJob, summaryInfo, ANATEL_URL } from './sources/anatel.js';
import { importCsv } from './sources/csvImport.js';
import { getFreeSlots, formatSlot, bookMeeting, googleCalendarLink, meetingIcs } from './calendar.js';
import { normalizeBR, onlyDigits } from './phone.js';
import { titleCase } from './templates.js';
import { layout, loginPage, STATUS } from './views/layout.js';
import * as pages from './views/pages.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT) || 3000;
const PASSWORD = process.env.PANEL_PASSWORD;

if (!PASSWORD || PASSWORD.length < 6) {
  console.error('Defina PANEL_PASSWORD (mínimo 6 caracteres) no arquivo .env antes de iniciar.');
  process.exit(1);
}

const app = express();
app.set('trust proxy', 1);
app.use(express.urlencoded({ extended: true, limit: '2mb' }));
app.use('/static', express.static(path.join(here, '..', 'public')));
app.use(
  session({
    secret: process.env.SESSION_SECRET || crypto.createHash('sha256').update('prospectador:' + PASSWORD).digest('hex'),
    resave: false,
    saveUninitialized: false,
    cookie: { httpOnly: true, sameSite: 'lax', maxAge: 30 * 86400000 },
  }),
);

const uploadDir = path.join(DATA_DIR, 'uploads');
fs.mkdirSync(uploadDir, { recursive: true });
const uploadMem = multer({ storage: multer.memoryStorage(), limits: { fileSize: 20 * 1024 * 1024 } });
const uploadDisk = multer({
  storage: multer.diskStorage({
    destination: uploadDir,
    filename: (_req, file, cb) => cb(null, `upload-${Date.now()}${path.extname(file.originalname).toLowerCase()}`),
  }),
  limits: { fileSize: 3 * 1024 * 1024 * 1024 },
});

// ------------------------------------------------------------------ login
const attempts = new Map();
app.get('/login', (req, res) => res.send(loginPage()));
app.post('/login', (req, res) => {
  const ip = req.ip;
  const a = attempts.get(ip) || { n: 0, until: 0 };
  if (Date.now() < a.until) return res.status(429).send(loginPage('Muitas tentativas. Aguarde alguns minutos.'));
  const ok =
    typeof req.body.senha === 'string' &&
    crypto.timingSafeEqual(crypto.createHash('sha256').update(req.body.senha).digest(), crypto.createHash('sha256').update(PASSWORD).digest());
  if (!ok) {
    a.n++;
    if (a.n >= 5) Object.assign(a, { n: 0, until: Date.now() + 10 * 60000 });
    attempts.set(ip, a);
    return res.status(401).send(loginPage('Senha incorreta.'));
  }
  attempts.delete(ip);
  req.session.regenerate(() => {
    req.session.auth = true;
    res.redirect('/');
  });
});
app.get('/logout', (req, res) => req.session.destroy(() => res.redirect('/login')));

app.use((req, res, next) => {
  if (req.session?.auth) return next();
  if (req.path.startsWith('/api/')) return res.status(401).json({ error: 'login' });
  res.redirect('/login');
});

// --------------------------------------------------------------- helpers
function flash(req, text, type = 'ok') {
  req.session.flash = { text, type };
}
function page(req, res, { title, active, body }) {
  const f = req.session.flash;
  delete req.session.flash;
  res.send(layout({ title, active, body, flash: f, waStatus: wa.state.status }));
}
const back = (req, fallback = '/') => req.get('Referer') || fallback;
const statusCounts = () => Object.fromEntries(db.prepare('SELECT status, COUNT(*) n FROM leads GROUP BY status').all().map((r) => [r.status, r.n]));

// ------------------------------------------------------------------ painel
app.get('/', async (req, res) => {
  const counts = statusCounts();
  const contacted = db.prepare("SELECT COUNT(DISTINCT lead_id) n FROM messages WHERE kind = 'first'").get().n;
  const replied = db
    .prepare("SELECT COUNT(DISTINCT m.lead_id) n FROM messages m WHERE m.direction = 'in' AND m.lead_id IN (SELECT lead_id FROM messages WHERE kind = 'first')")
    .get().n;
  const warnings = [];
  if (wa.state.status !== 'conectado' && wa.MODE !== 'simulado') warnings.push('WhatsApp não está conectado. <a href="/whatsapp">Conectar agora</a>.');
  if (!getSetting('numero_dono')) warnings.push('Configure seu WhatsApp pessoal em <a href="/config">Configurações</a> para receber avisos de reuniões e respostas.');
  if (!aiAvailable()) warnings.push('IA sem chave: as respostas dos leads vão para você responder. Defina ANTHROPIC_API_KEY no .env.');
  if (!(counts.pronto || 0) && !(counts.novo || 0)) warnings.push('Não há leads para prospectar. <a href="/importar">Importe provedores</a>.');
  page(req, res, {
    title: 'Painel',
    active: '/',
    body: pages.dashboardPage({
      counts,
      sentToday: sentTodayCount(),
      limit: getSetting('limite_diario'),
      nextSendAt: engineState.nextSendAt.toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }),
      inWindow: inSendWindow(),
      upcoming: db
        .prepare("SELECT m.*, l.empresa, l.nome_fantasia, l.contato_nome FROM meetings m JOIN leads l ON l.id = m.lead_id WHERE m.status = 'agendada' AND m.start_at >= ? ORDER BY m.start_at LIMIT 8")
        .all(nowStr()),
      activity: db.prepare('SELECT * FROM activity ORDER BY id DESC LIMIT 60').all(),
      ai: aiAvailable(),
      wa: wa.state.status,
      prospeccaoAtiva: getSetting('prospeccao_ativa'),
      replyRate: contacted ? `${Math.round((replied / contacted) * 100)}%` : '-',
      warnings,
    }),
  });
});

app.post('/prospeccao/toggle', (req, res) => {
  setSetting('prospeccao_ativa', !getSetting('prospeccao_ativa'));
  flash(req, getSetting('prospeccao_ativa') ? 'Prospecção automática ligada.' : 'Prospecção automática pausada.');
  res.redirect('/');
});

// ------------------------------------------------------------------- funil
app.get('/funil', (req, res) => {
  const rows = db
    .prepare(
      `SELECT l.*, (SELECT body FROM messages WHERE lead_id = l.id ORDER BY id DESC LIMIT 1) AS last_body,
              (SELECT direction FROM messages WHERE lead_id = l.id ORDER BY id DESC LIMIT 1) AS last_dir
       FROM leads l WHERE status IN ('pronto','contatado','respondeu','agendado','reuniao','ganho','perdido')
       ORDER BY updated_at DESC`,
    )
    .all();
  const byStatus = {};
  for (const r of rows) {
    byStatus[r.status] ||= [];
    if (byStatus[r.status].length < 150) byStatus[r.status].push(r);
  }
  page(req, res, { title: 'Funil', active: '/funil', body: pages.funnelPage({ byStatus, counts: statusCounts() }) });
});

// ------------------------------------------------------------------- leads
app.get('/leads', (req, res) => {
  const q = String(req.query.q || '').trim();
  const status = String(req.query.status || '');
  const where = [];
  const params = [];
  if (status) {
    where.push('status = ?');
    params.push(status);
  }
  if (q) {
    where.push('(empresa LIKE ? OR nome_fantasia LIKE ? OR cidade LIKE ? OR contato_nome LIKE ? OR telefone LIKE ? OR cnpj LIKE ?)');
    const like = `%${q}%`;
    const digits = onlyDigits(q);
    params.push(like, like, like, like, digits ? `%${digits}%` : like, digits ? `%${digits}%` : like);
  }
  const w = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const total = db.prepare(`SELECT COUNT(*) n FROM leads ${w}`).get(...params).n;
  const leads = db.prepare(`SELECT * FROM leads ${w} ORDER BY updated_at DESC LIMIT 500`).all(...params);
  page(req, res, { title: 'Leads', active: '/leads', body: pages.leadsPage({ leads, q, status, total }) });
});

app.get('/leads/novo', (req, res) => page(req, res, { title: 'Novo lead', active: '/leads', body: pages.newLeadPage() }));

app.post('/leads', (req, res) => {
  const b = req.body;
  const telefone = normalizeBR(b.telefone);
  const cnpj = onlyDigits(b.cnpj);
  if (b.telefone && !telefone) {
    flash(req, 'Telefone inválido. Use DDD + número.', 'err');
    return res.redirect('/leads/novo');
  }
  if (cnpj && db.prepare('SELECT id FROM leads WHERE cnpj = ?').get(cnpj.padStart(14, '0'))) {
    flash(req, 'Já existe um lead com este CNPJ.', 'err');
    return res.redirect('/leads/novo');
  }
  const id = insertLead({
    empresa: b.empresa?.trim(),
    contato_nome: b.contato_nome ? titleCase(b.contato_nome) : null,
    telefone,
    cnpj: cnpj ? cnpj.padStart(14, '0') : null,
    cidade: b.cidade ? titleCase(b.cidade) : null,
    uf: b.uf ? b.uf.toUpperCase() : null,
    notes: b.notes || null,
    origem: 'manual',
    status: telefone ? 'pronto' : 'novo',
    enriched_at: telefone ? 'manual' : null,
  });
  flash(req, 'Lead criado.');
  res.redirect(`/leads/${id}`);
});

app.get('/leads/:id', (req, res) => {
  const lead = getLead(req.params.id);
  if (!lead) return res.status(404).send('Lead não encontrado');
  page(req, res, {
    title: lead.empresa || 'Lead',
    active: '/leads',
    body: pages.leadPage({
      lead,
      messages: getMessages(lead.id),
      meetings: db.prepare('SELECT * FROM meetings WHERE lead_id = ? ORDER BY start_at DESC').all(lead.id),
      waReady: wa.isReady(),
      simulado: wa.MODE === 'simulado',
      aiOn: aiAvailable() && getSetting('ia_ativa'),
    }),
  });
});

app.post('/leads/:id', (req, res) => {
  const lead = getLead(req.params.id);
  if (!lead) return res.status(404).send('Lead não encontrado');
  const b = req.body;
  const telefone = b.telefone ? normalizeBR(b.telefone) : null;
  const upd = {
    empresa: b.empresa,
    nome_fantasia: b.nome_fantasia || null,
    contato_nome: b.contato_nome || null,
    email: b.email || null,
    cnpj: b.cnpj ? onlyDigits(b.cnpj).padStart(14, '0') : null,
    cidade: b.cidade || null,
    uf: b.uf ? b.uf.toUpperCase() : null,
    notes: b.notes || null,
  };
  if (telefone !== lead.telefone) Object.assign(upd, { telefone, whatsapp_jid: null, lid_jid: null });
  if (b.status && STATUS[b.status]) upd.status = b.status;
  if (upd.status === 'pronto' && !telefone) upd.status = lead.status;
  try {
    updateLead(lead.id, upd);
    flash(req, 'Lead atualizado.');
  } catch (err) {
    flash(req, `Erro ao salvar: ${err.message}`, 'err');
  }
  res.redirect(`/leads/${lead.id}`);
});

app.post('/leads/:id/status', (req, res) => {
  const lead = getLead(req.params.id);
  const st = req.body.status;
  if (!lead || !STATUS[st]) return res.status(400).json({ ok: false });
  const upd = { status: st };
  if (['perdido', 'ganho', 'reuniao', 'agendado'].includes(st)) upd.next_followup_at = null;
  updateLead(lead.id, upd);
  logActivity('status', `${lead.nome_fantasia || lead.empresa} movido para "${STATUS[st].label}"`, lead.id);
  if (req.get('Accept')?.includes('application/json')) return res.json({ ok: true });
  res.redirect(back(req, `/leads/${lead.id}`));
});

app.post('/leads/:id/enviar', async (req, res) => {
  const text = String(req.body.texto || '').trim();
  if (!text) return res.redirect(`/leads/${req.params.id}`);
  try {
    await sendManual(Number(req.params.id), text);
    updateLead(Number(req.params.id), { bot_active: 0, pending_reply_at: null });
    flash(req, 'Mensagem enviada. Robô pausado para este lead (reative quando quiser).');
  } catch (err) {
    flash(req, `Erro: ${err.message}`, 'err');
  }
  res.redirect(`/leads/${req.params.id}`);
});

app.post('/leads/:id/primeira', async (req, res) => {
  try {
    await sendFirstNow(Number(req.params.id));
    flash(req, 'Primeira mensagem enviada.');
  } catch (err) {
    flash(req, `Erro: ${err.message}`, 'err');
  }
  res.redirect(`/leads/${req.params.id}`);
});

app.post('/leads/:id/simular', async (req, res) => {
  if (wa.MODE !== 'simulado') return res.status(400).send('Disponível só no modo simulado');
  await simulateLeadMessage(Number(req.params.id), String(req.body.texto || ''));
  flash(req, 'Resposta simulada registrada. Atualize a página em ~1 minuto para ver a resposta da IA.');
  res.redirect(`/leads/${req.params.id}`);
});

app.post('/leads/:id/bot', (req, res) => {
  const lead = getLead(req.params.id);
  if (!lead) return res.status(404).send('Lead não encontrado');
  updateLead(lead.id, { bot_active: lead.bot_active ? 0 : 1, pending_reply_at: null });
  flash(req, lead.bot_active ? 'Robô pausado para este lead.' : 'Robô reativado para este lead.');
  res.redirect(`/leads/${lead.id}`);
});

app.post('/leads/:id/excluir', (req, res) => {
  db.prepare('DELETE FROM leads WHERE id = ?').run(req.params.id);
  flash(req, 'Lead excluído.');
  res.redirect('/leads');
});

app.post('/leads/:id/reuniao', (req, res) => {
  const lead = getLead(req.params.id);
  const v = String(req.body.inicio || '');
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(v);
  if (!lead || !m) {
    flash(req, 'Data inválida.', 'err');
    return res.redirect(back(req));
  }
  bookMeeting(lead.id, new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]));
  updateLead(lead.id, { status: 'agendado', next_followup_at: null });
  logActivity('agenda', `Reunião agendada manualmente com ${lead.nome_fantasia || lead.empresa}`, lead.id);
  flash(req, 'Reunião agendada.');
  res.redirect(`/leads/${lead.id}`);
});

// ------------------------------------------------------------------ agenda
app.get('/agenda', async (req, res) => {
  const meetings = db
    .prepare(
      `SELECT m.*, l.empresa, l.nome_fantasia, l.contato_nome, l.telefone FROM meetings m JOIN leads l ON l.id = m.lead_id
       ORDER BY CASE WHEN m.status = 'agendada' AND m.start_at >= ? THEN 0 ELSE 1 END, m.start_at ASC LIMIT 200`,
    )
    .all(nowStr(new Date(Date.now() - 3 * 3600000)));
  const slots = (await getFreeSlots(10)).map(formatSlot);
  page(req, res, { title: 'Agenda', active: '/agenda', body: pages.agendaPage({ meetings, slots, settings: getAllSettings() }) });
});

app.post('/reunioes/:id/status', (req, res) => {
  const st = req.body.status;
  const m = db.prepare('SELECT * FROM meetings WHERE id = ?').get(req.params.id);
  if (!m || !['realizada', 'cancelada', 'faltou', 'agendada'].includes(st)) return res.status(400).send('Inválido');
  db.prepare('UPDATE meetings SET status = ? WHERE id = ?').run(st, m.id);
  if (st === 'realizada') updateLead(m.lead_id, { status: 'reuniao' });
  if (st === 'cancelada' || st === 'faltou') updateLead(m.lead_id, { status: 'respondeu' });
  flash(req, 'Reunião atualizada.');
  res.redirect(back(req, '/agenda'));
});

app.get('/reunioes/:id/google', (req, res) => {
  const m = db.prepare('SELECT * FROM meetings WHERE id = ?').get(req.params.id);
  if (!m) return res.status(404).send('Não encontrada');
  res.redirect(googleCalendarLink(m, getLead(m.lead_id)));
});

app.get('/reunioes/:id/ics', (req, res) => {
  const m = db.prepare('SELECT * FROM meetings WHERE id = ?').get(req.params.id);
  if (!m) return res.status(404).send('Não encontrada');
  res.set('Content-Type', 'text/calendar; charset=utf-8');
  res.set('Content-Disposition', `attachment; filename="reuniao-${m.id}.ics"`);
  res.send(meetingIcs(m, getLead(m.lead_id)));
});

// ---------------------------------------------------------------- importar
app.get('/importar', (req, res) => {
  page(req, res, {
    title: 'Importar',
    active: '/importar',
    body: pages.importPage({ summary: summaryInfo(), job: anatelJob, anatelUrl: ANATEL_URL, settings: getAllSettings() }),
  });
});

const arr = (v) => (v == null ? [] : Array.isArray(v) ? v : [v]);

app.post('/importar/anatel', (req, res) => {
  if (anatelJob.running) {
    flash(req, 'Já existe uma importação em andamento.', 'warn');
    return res.redirect('/importar');
  }
  const b = req.body;
  runAnatelJob({
    ufs: arr(b.ufs),
    cidade: b.cidade || '',
    minAcessos: Number(b.min) || 0,
    maxAcessos: Number(b.max) || 0,
    limite: Math.min(Number(b.limite) || 100, 5000),
    incluirGrandes: Boolean(b.grandes),
    rebuild: Boolean(b.rebuild) || Boolean(b.download),
    forceDownload: Boolean(b.download),
  });
  flash(req, 'Importação iniciada. Acompanhe o andamento abaixo.', 'warn');
  res.redirect('/importar');
});

app.post('/importar/anatel-arquivo', uploadDisk.single('arquivo'), (req, res) => {
  if (!req.file) {
    flash(req, 'Envie um arquivo.', 'err');
    return res.redirect('/importar');
  }
  if (anatelJob.running) {
    fs.rmSync(req.file.path, { force: true });
    flash(req, 'Já existe uma importação em andamento.', 'warn');
    return res.redirect('/importar');
  }
  // processa a base e não importa nenhum lead ainda (limite 0): filtre depois no formulário
  runAnatelJob({ filePath: req.file.path, limite: 0 });
  flash(req, 'Arquivo recebido. Processando a base... Depois use o formulário para importar com filtros.', 'warn');
  res.redirect('/importar');
});

app.post('/importar/csv', uploadMem.single('arquivo'), (req, res) => {
  if (!req.file) {
    flash(req, 'Envie um arquivo CSV.', 'err');
    return res.redirect('/importar');
  }
  try {
    const r = importCsv(req.file.buffer);
    flash(req, `CSV importado: ${r.importados} leads novos, ${r.ignorados} ignorados (duplicados ou sem dados).`);
  } catch (err) {
    flash(req, `Erro no CSV: ${err.message}`, 'err');
  }
  res.redirect('/importar');
});

app.get('/api/anatel', (req, res) => res.json(anatelJob));

// ---------------------------------------------------------------- whatsapp
app.get('/whatsapp', (req, res) => page(req, res, { title: 'WhatsApp', active: '/whatsapp', body: pages.whatsappPage({ mode: wa.MODE }) }));
app.get('/api/whatsapp', (req, res) => res.json({ status: wa.state.status, qr: wa.state.qr, me: wa.state.me, error: wa.state.lastError }));
app.post('/whatsapp/logout', async (req, res) => {
  await wa.logout();
  flash(req, 'Número desconectado. Leia o novo QR Code.');
  res.redirect('/whatsapp');
});

// ------------------------------------------------------------------ config
app.get('/config', (req, res) => page(req, res, { title: 'Configurações', active: '/config', body: pages.configPage({ s: getAllSettings(), aiOn: aiAvailable() }) }));

function saveConfig(body) {
  for (const key of Object.keys(DEFAULTS)) {
    let raw = body[key];
    const def = DEFAULTS[key];
    if (typeof def === 'boolean') raw = arr(raw).includes('true');
    else if (Array.isArray(def)) raw = arr(raw);
    else if (raw === undefined) continue;
    let val = coerceSetting(key, raw);
    if (key === 'numero_dono' && val) val = onlyDigits(val);
    setSetting(key, val);
  }
}

app.post('/importar/auto', (req, res) => {
  saveConfig(req.body);
  if (anatelJob.running) {
    flash(req, 'Configurações salvas. Já existe uma importação em andamento.', 'warn');
    return res.redirect('/importar');
  }
  autoImportTick({ force: true }).catch((err) => console.error(err));
  flash(req, 'Configurações salvas. Importação iniciada: acompanhe o andamento abaixo (a primeira vez baixa a base da Anatel e pode levar de 5 a 15 min).', 'warn');
  res.redirect('/importar');
});

app.post('/config', (req, res) => {
  saveConfig(req.body);
  flash(req, 'Configurações salvas.');
  res.redirect('/config');
});

// ------------------------------------------------------------------- erros
app.use((err, req, res, _next) => {
  console.error(err);
  res.status(500).send(layout({ title: 'Erro', body: `<div class="flash err">Erro: ${String(err.message).replace(/</g, '&lt;')}</div><a href="/">Voltar</a>` }));
});

app.listen(PORT, () => {
  console.log(`Prospectador rodando em http://localhost:${PORT} (WhatsApp: modo ${wa.MODE}, IA: ${aiAvailable() ? 'ativa' : 'sem chave'})`);
});

startEngine();
wa.connect().catch((err) => {
  console.error('Falha ao iniciar WhatsApp:', err);
  wa.state.lastError = err.message;
});

for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, () => {
    console.log('Encerrando...');
    db.close();
    process.exit(0);
  });
}


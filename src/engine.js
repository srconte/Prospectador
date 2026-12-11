/**
 * Motor de automação: enriquecimento, envios, follow-ups, respostas da IA,
 * agendamentos e lembretes.
 */
import { db, nowStr, parseLocal, getLead, updateLead, insertLead, addMessage, getMessages, logActivity } from './db.js';
import { getSetting } from './settings.js';
import { render, pickVariant, firstName, titleCase, displayCompany } from './templates.js';
import { whatsappCandidates, normalizeBR, onlyDigits, jidToDigits, formatBR } from './phone.js';
import * as wa from './whatsapp.js';
import { lookupCnpj } from './sources/cnpj.js';
import { runAnatelJob, job as anatelJob, summaryInfo } from './sources/anatel.js';
import { setSetting } from './settings.js';
import { decideReply, leadLabel, aiUsageStats } from './ai.js';
import { detectBot } from './botDetect.js';
import { parseOptions, pickOption, freeTextAnswer } from './menuNav.js';
import { getFreeSlots, slotId, formatSlot, bookMeeting, isSlotFree, googleCalendarLink } from './calendar.js';

const MIN = 60000;
const DAY = 86400000;
const rand = (a, b) => a + Math.random() * (b - a);

export const engineState = {
  nextSendAt: new Date(Date.now() + rand(1, 3) * MIN),
  enrichPausedUntil: 0,
  lastTickError: null,
};

// ---------------------------------------------------------------- utilidades

function hm(str) {
  const [h, m] = String(str || '0:0').split(':').map(Number);
  return h * 60 + (m || 0);
}

function inWindow(d, days, start, end) {
  if (days && !days.includes(d.getDay())) return false;
  const mins = d.getHours() * 60 + d.getMinutes();
  return mins >= hm(start) && mins < hm(end);
}

export function inSendWindow(d = new Date()) {
  return inWindow(d, getSetting('dias_envio'), getSetting('hora_inicio'), getSetting('hora_fim'));
}

function inReplyWindow(d = new Date()) {
  return inWindow(d, null, getSetting('resposta_hora_inicio'), getSetting('resposta_hora_fim'));
}

function nextReplyWindowStart(d = new Date()) {
  const start = hm(getSetting('resposta_hora_inicio'));
  const t = new Date(d.getFullYear(), d.getMonth(), d.getDate(), Math.floor(start / 60), start % 60);
  if (t <= d) t.setDate(t.getDate() + 1);
  return new Date(t.getTime() + rand(1, 20) * MIN);
}

export function sentTodayCount() {
  const today = nowStr().slice(0, 10);
  return db.prepare("SELECT COUNT(*) AS n FROM messages WHERE kind = 'first' AND created_at >= ?").get(today + ' 00:00:00').n;
}

let ownerJid = null;
export async function notifyOwner(text) {
  logActivity('aviso', text.replace(/\n/g, ' '));
  const num = getSetting('numero_dono');
  if (!num || !wa.isReady() || wa.MODE === 'simulado') return;
  try {
    if (!ownerJid || !ownerJid.startsWith(onlyDigits(num).slice(0, 4))) {
      ownerJid = await wa.checkNumber(whatsappCandidates(num));
    }
    if (ownerJid) await wa.sendText(ownerJid, text, { typing: false });
  } catch (err) {
    console.error('Falha ao avisar o dono:', err.message);
  }
}

/** Garante que o lead tem JID de WhatsApp validado. */
async function ensureJid(lead) {
  if (lead.whatsapp_jid) return lead.whatsapp_jid;
  const phones = [...new Set([lead.telefone, ...String(lead.telefones_extra || '').split(',')].map(normalizeBR).filter(Boolean))].slice(0, 4);
  // testa todos os telefones do cadastro e prefere WhatsApp PESSOAL (provável dono)
  // a WhatsApp Business (geralmente o atendimento do provedor)
  const found = [];
  for (const p of phones) {
    const jid = await wa.checkNumber(whatsappCandidates(p));
    if (!jid) continue;
    const kind = await wa.getNumberKind(jid);
    found.push({ p, jid, kind });
    if (kind === 'pessoal') break;
  }
  const best = found.find((f) => f.kind === 'pessoal') || found.find((f) => f.kind === 'desconhecido') || found[0];
  if (best) {
    const others = phones.filter((p) => p !== best.p);
    updateLead(lead.id, { whatsapp_jid: best.jid, telefone: best.p, telefones_extra: others.join(',') || null, tipo_numero: best.kind });
    if (found.length > 1 || best.kind !== 'desconhecido') {
      logActivity('numero', `${leadLabel(lead)}: ${found.map((f) => `${formatBR(f.p)} = ${f.kind}`).join(', ')} → usando ${formatBR(best.p)}`, lead.id);
    }
    return best.jid;
  }
  updateLead(lead.id, { status: 'invalido', invalid_reason: 'Número sem WhatsApp' });
  logActivity('invalido', `${leadLabel(lead)}: nenhum telefone com WhatsApp`, lead.id);
  return null;
}

async function sendToLead(lead, text, kind) {
  const jid = await ensureJid(lead);
  if (!jid) return false;
  const id = await wa.sendText(jid, text);
  addMessage(lead.id, 'out', kind, text, id);
  updateLead(lead.id, { last_outbound_at: nowStr() });
  return true;
}

// ------------------------------------------------------- primeira mensagem

function nextReadyLead(skipIds) {
  const ufs = getSetting('ufs_prioridade') || [];
  const ufOrder = ufs.length ? `CASE WHEN uf IN (${ufs.map(() => '?').join(',')}) THEN 0 ELSE 1 END,` : '';
  const skip = skipIds.length ? `AND id NOT IN (${skipIds.join(',')})` : '';
  return db
    .prepare(
      `SELECT * FROM leads WHERE status = 'pronto' AND opt_out = 0 AND bot_active = 1 AND telefone IS NOT NULL ${skip}
       ORDER BY (indicado_por IS NULL), ${ufOrder} (contato_nome IS NULL), COALESCE(acessos, 0) DESC, id LIMIT 1`,
    )
    .get(...ufs);
}

export async function sendFirstMessage(lead) {
  // escolhe o número antes (pessoal x empresa) para escolher a mensagem certa
  if (!(await ensureJid(lead))) return false;
  lead = getLead(lead.id);
  let text;
  if (lead.indicado_por && lead.indicado_empresa) {
    text = render(pickVariant(getSetting('msg_indicacao_outro')), lead, { quem_indicou: lead.indicado_por, empresa_quem_indicou: lead.indicado_empresa });
  } else if (lead.indicado_por) {
    text = render(pickVariant(getSetting('msg_indicacao')), lead, { quem_indicou: lead.indicado_por });
  } else if (lead.tipo_numero === 'empresa' && lead.origem !== 'conversa_manual') {
    text = render(pickVariant(getSetting('msg_atendimento')), lead, { dono: donoRef(lead) });
  } else {
    text = render(pickVariant(getSetting('msg_inicial')), lead);
  }
  const ok = await sendToLead(lead, text, 'first');
  if (!ok) return false;
  const f1 = Number(getSetting('followup1_dias')) || 2;
  updateLead(lead.id, {
    status: 'contatado',
    followups_sent: 0,
    next_followup_at: nowStr(new Date(Date.now() + f1 * DAY)),
  });
  logActivity('envio', `1ª mensagem enviada para ${leadLabel(lead)}${lead.indicado_por ? ' (indicação)' : lead.tipo_numero === 'empresa' ? ' (nº de empresa: pedindo o dono)' : lead.tipo_numero === 'pessoal' ? ' (nº pessoal)' : ''}`, lead.id);
  return true;
}

/** "Ricardo" ou "dono ou o gerente comercial" (para as mensagens ao atendimento). */
function donoRef(lead) {
  return firstName(lead.contato_nome) || 'dono ou o gerente comercial';
}

function alreadySentLinks(leadId) {
  const site = getSetting('site_url');
  const insta = getSetting('instagram_url');
  return db
    .prepare("SELECT body FROM messages WHERE lead_id = ? AND direction = 'out'")
    .all(leadId)
    .some((m) => m.kind === 'links' || (site && m.body.includes(site)) || (insta && m.body.includes(insta)));
}

/** Renderiza um texto com {site}/{instagram}, tirando linhas que ficariam vazias. */
function renderLinks(tpl, lead) {
  const text = render(pickVariant(tpl), lead, { site: getSetting('site_url') || '', instagram: getSetting('instagram_url') || '' });
  return text
    .split('\n')
    .filter((l, i, arr) => l.replace(/[\p{Extended_Pictographic}\s]/gu, '') || (l.trim() === '' && i > 0 && i < arr.length - 1))
    .join('\n');
}

/** Mensagem de encerramento com site e Instagram (uma vez por lead). */
async function sendClosingLinks(lead, lastReply = '') {
  if (!getSetting('enviar_links_encerramento') || lead.opt_out) return;
  const site = getSetting('site_url');
  const insta = getSetting('instagram_url');
  if (!site && !insta) return;
  if ((site && lastReply.includes(site)) || (insta && lastReply.includes(insta))) return;
  if (alreadySentLinks(lead.id)) return;
  const text = renderLinks(getSetting('msg_encerramento'), lead);
  await new Promise((r) => setTimeout(r, 4000 + Math.random() * 4000));
  await sendToLead(lead, text, 'links');
}

/**
 * Alguém da empresa (ex.: atendente) passou o contato do dono/gerente:
 * cria um lead novo para ele e já manda a 1ª mensagem citando quem indicou.
 */
const sameCompany = (a, b) => {
  const k = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\b(ltda|me|epp|eireli|telecom|internet|provedor|net|fibra|telecomunicacoes|servicos|comunicacao|multimidia)\b|[^a-z0-9]/g, '');
  const x = k(a);
  const y = k(b);
  return !x || !y || x === y || x.includes(y) || y.includes(x);
};

async function handleReferral(lead, { phone, name, referrer, company }) {
  const br = normalizeBR(phone);
  if (!br) return { ok: false, why: `telefone inválido (${phone})` };
  const own = [lead.telefone, getSetting('numero_dono'), wa.state.me].map((x) => normalizeBR(String(x || '').split(/[:@]/)[0]));
  if (own.includes(br)) return { ok: false, why: 'é o mesmo número' };
  const last8 = br.slice(-8);
  const exists = db.prepare("SELECT * FROM leads WHERE REPLACE(REPLACE(REPLACE(telefone,' ',''),'-',''),'+','') LIKE ?").get(`%${last8}`);
  if (exists) return { ok: false, why: `já existe como lead #${exists.id}`, id: exists.id };

  // indicação de OUTRO provedor (dono indicando outro dono)
  if (company && !sameCompany(company, displayCompany(lead)) && !sameCompany(company, lead.empresa)) {
    const quemOutro = `o ${firstName(referrer) || firstName(lead.contato_nome) || 'pessoal'}`;
    const campos = {
      contato_nome: name ? titleCase(name) : null,
      telefone: br,
      telefones_extra: null,
      whatsapp_jid: null,
      tipo_numero: null,
      status: 'pronto',
      bot_active: 1,
      invalid_reason: null,
      indicado_por: quemOutro,
      indicado_empresa: displayCompany(lead),
      indicado_lead_id: lead.id,
      enriched_at: nowStr(),
    };
    // se o provedor indicado já está na base (Anatel) e ainda não foi contatado, aproveita o cadastro
    const like = `%${String(company).trim().slice(0, 40)}%`;
    const known = db
      .prepare("SELECT * FROM leads WHERE (nome_fantasia LIKE ? OR empresa LIKE ?) AND status IN ('novo','pronto','invalido') AND id != ? LIMIT 1")
      .get(like, like, lead.id);
    let id;
    if (known) {
      updateLead(known.id, { ...campos, notes: [known.notes, `[${nowStr().slice(0, 16)}] Indicado por ${quemOutro} da ${displayCompany(lead)}.`].filter(Boolean).join('\n') });
      id = known.id;
    } else {
      id = insertLead({ ...campos, empresa: company, origem: 'indicacao', notes: `[${nowStr().slice(0, 16)}] Indicado por ${quemOutro} da ${displayCompany(lead)} (lead #${lead.id}).` });
    }
    const sent = await trySendReferral(id);
    logActivity('indicacao', `${leadLabel(lead)} indicou outro provedor: ${name || ''} (${company})${sent ? ': 1ª mensagem enviada' : ': na fila'}`, id);
    return { ok: true, id, sent, outro: true };
  }

  const quem = referrer ? `o ${firstName(referrer)}` : 'o pessoal do atendimento';
  const id = insertLead({
    empresa: lead.empresa,
    nome_fantasia: lead.nome_fantasia,
    contato_nome: name ? titleCase(name) : null,
    telefone: br,
    cidade: lead.cidade,
    uf: lead.uf,
    acessos: lead.acessos,
    porte: lead.porte,
    email: lead.email,
    origem: 'indicacao',
    status: 'pronto',
    indicado_por: quem,
    indicado_lead_id: lead.id,
    enriched_at: nowStr(),
    notes: `[${nowStr().slice(0, 16)}] Indicado por ${referrer || 'atendimento'} na conversa com o lead #${lead.id}.`,
  });
  const sent = await trySendReferral(id);
  logActivity('indicacao', `${leadLabel(lead)} indicou ${name || br}${sent ? ': 1ª mensagem enviada' : ': na fila (sai no próximo horário de envio)'}`, id);
  return { ok: true, id, sent };
}

/** Indicação é contato quente: manda logo se estiver no horário de envio. */
async function trySendReferral(id) {
  if (!(wa.isReady() && getSetting('prospeccao_ativa') && inSendWindow())) return false;
  try {
    const ok = await sendFirstMessage(getLead(id));
    if (!ok) updateLead(id, { status: 'invalido', invalid_reason: 'Número indicado sem WhatsApp' });
    return ok;
  } catch (err) {
    console.error('Falha ao enviar para indicado', err);
    return false;
  }
}

export async function sendFollowup(lead) {
  const n = lead.followups_sent + 1;
  const tpl = n === 1 ? getSetting('msg_followup1') : getSetting('msg_followup2');
  let text = render(pickVariant(tpl), lead);
  if (n === 2 && getSetting('followup2_com_links') && !alreadySentLinks(lead.id) && (getSetting('site_url') || getSetting('instagram_url'))) {
    text += `\n\n${renderLinks(getSetting('msg_links_followup'), lead)}`;
  }
  const ok = await sendToLead(lead, text, 'followup');
  if (!ok) return false;
  const f1 = Number(getSetting('followup1_dias')) || 2;
  const f2 = Number(getSetting('followup2_dias')) || 5;
  updateLead(lead.id, {
    followups_sent: n,
    // após o 2º follow-up, espera 3 dias e marca como "sem resposta"
    next_followup_at: nowStr(new Date(Date.now() + (n === 1 ? Math.max(1, f2 - f1) : 3) * DAY)),
  });
  logActivity('envio', `Follow-up ${n} enviado para ${leadLabel(lead)}`, lead.id);
  return true;
}

async function prospectTick() {
  if (!getSetting('prospeccao_ativa') || !wa.isReady()) return;
  const now = new Date();
  if (!inSendWindow(now) || now < engineState.nextSendAt) return;

  const scheduleNext = () => {
    engineState.nextSendAt = new Date(
      Date.now() + rand(Number(getSetting('intervalo_min_minutos')) || 20, Number(getSetting('intervalo_max_minutos')) || 50) * MIN,
    );
  };

  // 1) follow-ups vencidos
  const due = db
    .prepare(
      `SELECT * FROM leads WHERE status = 'contatado' AND opt_out = 0 AND bot_active = 1
       AND next_followup_at IS NOT NULL AND next_followup_at <= ? ORDER BY next_followup_at LIMIT 1`,
    )
    .get(nowStr());
  if (due) {
    if (due.followups_sent >= 2) {
      updateLead(due.id, { status: 'perdido', next_followup_at: null, invalid_reason: 'Sem resposta' });
      logActivity('perdido', `${leadLabel(due)} sem resposta após 2 follow-ups`, due.id);
      return; // não conta como envio
    }
    await sendFollowup(due);
    scheduleNext();
    return;
  }

  // 2) nova primeira mensagem, respeitando o limite diário
  if (sentTodayCount() >= (Number(getSetting('limite_diario')) || 0)) return;
  const tried = [];
  for (let i = 0; i < 4; i++) {
    const lead = nextReadyLead(tried);
    if (!lead) return;
    tried.push(lead.id);
    if (await sendFirstMessage(lead)) {
      scheduleNext();
      return;
    }
  }
}

// ------------------------------------------------------------ enriquecimento

async function enrichTick() {
  if (Date.now() < engineState.enrichPausedUntil) return;
  const lead = db
    .prepare("SELECT * FROM leads WHERE status = 'novo' AND cnpj IS NOT NULL AND enriched_at IS NULL ORDER BY COALESCE(acessos,0) DESC, id LIMIT 1")
    .get();
  if (!lead) return;
  let info;
  try {
    info = await lookupCnpj(lead.cnpj);
  } catch (err) {
    engineState.enrichPausedUntil = Date.now() + 2 * MIN;
    console.error('Enriquecimento:', err.message);
    return;
  }
  const upd = { enriched_at: nowStr() };
  if (!info) {
    Object.assign(upd, { status: 'invalido', invalid_reason: 'CNPJ não encontrado' });
  } else {
    if (info.nome_fantasia) upd.nome_fantasia = titleCase(info.nome_fantasia);
    if (!lead.contato_nome && info.contato_nome) upd.contato_nome = info.contato_nome;
    if (!lead.email && info.email) upd.email = info.email;
    if (!lead.cidade && info.cidade) upd.cidade = info.cidade;
    if (!lead.uf && info.uf) upd.uf = info.uf;
    const phones = [...new Set([normalizeBR(lead.telefone), ...info.telefones].filter(Boolean))];
    if (info.situacao && !/ativa/i.test(info.situacao)) {
      Object.assign(upd, { status: 'invalido', invalid_reason: `CNPJ ${info.situacao}` });
    } else if (!phones.length) {
      Object.assign(upd, { status: 'invalido', invalid_reason: 'Sem telefone no cadastro do CNPJ' });
    } else {
      Object.assign(upd, { status: 'pronto', telefone: phones[0], telefones_extra: phones.slice(1).join(',') || null });
    }
  }
  updateLead(lead.id, upd);
}

// ------------------------------------------------- importação automática

/**
 * Mantém a fila de prospecção abastecida: se houver poucos leads novos/prontos,
 * importa um lote da base da Anatel (no máximo 1 vez por dia).
 * A base é baixada de novo quando tem mais de 35 dias.
 */
export async function autoImportTick({ force = false } = {}) {
  if (!getSetting('importacao_automatica') && !force) return null;
  if (anatelJob.running) return null;
  const stock = db.prepare("SELECT COUNT(*) n FROM leads WHERE status IN ('novo','pronto')").get().n;
  const minimo = Number(getSetting('import_estoque_minimo')) || 0;
  if (!force && stock >= minimo) return null;
  const last = getSetting('ultima_importacao_auto');
  if (!force && last && Date.now() - parseLocal(last).getTime() < 20 * 3600000) return null;

  setSetting('ultima_importacao_auto', nowStr());
  const info = summaryInfo();
  const stale = !info || Date.now() - new Date(info.generatedAt).getTime() > 35 * DAY;
  logActivity('importacao', `Importação automática iniciada (fila com ${stock} leads)${stale ? ': baixando a base atualizada da Anatel' : ''}`);
  const res = await runAnatelJob({
    ufs: getSetting('import_ufs') || [],
    minAcessos: Number(getSetting('import_min_clientes')) || 0,
    maxAcessos: Number(getSetting('import_max_clientes')) || 0,
    limite: Number(getSetting('import_lote')) || 40,
    rebuild: stale,
    forceDownload: stale && Boolean(info),
  });
  if (!res.ok) {
    await notifyOwner(`⚠️ A importação automática de provedores falhou: ${res.error}`);
  } else if (res.n === 0) {
    await notifyOwner('ℹ️ Não há mais provedores novos com os filtros atuais. Em Configurações → Importação automática, inclua mais estados ou aumente a faixa de clientes.');
  } else {
    logActivity('importacao', `Importação automática: ${res.n} provedores novos na fila`);
  }
  return res;
}

// ------------------------------------------------------ mensagens recebidas

function findLeadByJids({ pn, lid }) {
  if (pn) {
    const l = db.prepare('SELECT * FROM leads WHERE whatsapp_jid = ?').get(pn);
    if (l) return l;
  }
  if (lid) {
    const l = db.prepare('SELECT * FROM leads WHERE lid_jid = ?').get(lid);
    if (l) return l;
  }
  if (pn) {
    const digits = jidToDigits(pn); // 55 + DDD + número
    const ddd = digits.slice(2, 4);
    const last8 = digits.slice(-8);
    const l = db
      .prepare("SELECT * FROM leads WHERE telefone LIKE ? AND substr(telefone, 1, 2) = ? AND status NOT IN ('novo') ORDER BY updated_at DESC LIMIT 1")
      .get(`%${last8}`, ddd);
    if (l) return l;
  }
  return null;
}

// ------------------------------------------------- navegar menus de robô

const MAX_MENU_REPLIES = 4;
const menuTimers = new Map();

/** Espera o robô terminar de mandar as mensagens (boas-vindas + menu) e responde uma vez. */
function scheduleMenuNav(leadId) {
  clearTimeout(menuTimers.get(leadId));
  menuTimers.set(
    leadId,
    setTimeout(() => {
      menuTimers.delete(leadId);
      navigateMenu(leadId).catch((err) => console.error('Menu:', err.message));
    }, (6 + Math.random() * 4) * 1000),
  );
}

async function navigateMenu(leadId) {
  const lead = getLead(leadId);
  if (!lead || !lead.bot_active || lead.opt_out || !getSetting('navegar_menus') || !wa.isReady()) return;
  const sent = db.prepare("SELECT COUNT(*) n FROM messages WHERE lead_id = ? AND kind = 'menu'").get(lead.id).n;
  if (sent >= MAX_MENU_REPLIES) return;
  // mensagens do robô desde a nossa última mensagem
  const lastOut = db.prepare("SELECT MAX(id) id FROM messages WHERE lead_id = ? AND direction = 'out'").get(lead.id).id || 0;
  const botMsgs = db.prepare("SELECT body FROM messages WHERE lead_id = ? AND id > ? AND direction = 'in' AND kind = 'bot' ORDER BY id").all(lead.id, lastOut);
  if (!botMsgs.length) return;
  const all = botMsgs.map((m) => m.body).join('\n');
  let answer = null;
  let why = '';
  const opts = parseOptions(all);
  if (opts.length) {
    const pick = pickOption(opts);
    if (pick) {
      answer = pick.key;
      why = `escolheu "${pick.label}"`;
    }
  } else {
    answer = freeTextAnswer(botMsgs.at(-1).body, { meuNome: getSetting('meu_nome'), minhaEmpresa: getSetting('empresa_nome'), dono: donoRef(lead) });
    why = 'respondeu pergunta do robô';
  }
  if (!answer) return;
  await sendToLead(lead, answer, 'menu');
  logActivity('bot', `${leadLabel(lead)}: robô do provedor → ${why}`, lead.id);
}

async function onInbound({ pn, lid, text, pushName }) {
  const lead = findLeadByJids({ pn, lid });
  if (!lead) return; // não é um lead: ignora
  if (!lead.contato_nome && pushName && lead.origem === 'conversa_manual') {
    updateLead(lead.id, { contato_nome: titleCase(pushName) });
    lead.contato_nome = titleCase(pushName);
  }

  // Robô / mensagem automática do provedor: registra e ignora (não gasta IA,
  // não conta como resposta e mantém os follow-ups para tentar chegar a uma pessoa)
  const lastOut = lead.last_outbound_at ? parseLocal(lead.last_outbound_at) : null;
  const secs = lastOut ? (Date.now() - lastOut.getTime()) / 1000 : null;
  const bot = detectBot(text, { secondsSinceOurMessage: secs });
  if (bot.bot) {
    addMessage(lead.id, 'in', 'bot', text);
    const updBot = { last_inbound_at: nowStr() };
    if (lid && !lead.lid_jid) updBot.lid_jid = lid;
    if (pn && !lead.whatsapp_jid) updBot.whatsapp_jid = pn;
    updateLead(lead.id, updBot);
    logActivity('bot', `${leadLabel(lead)}: resposta automática (${bot.reason})`, lead.id);
    scheduleMenuNav(lead.id);
    return;
  }

  const upd = { last_inbound_at: nowStr(), next_followup_at: null };
  if (lid && !lead.lid_jid) upd.lid_jid = lid;
  if (pn && !lead.whatsapp_jid) upd.whatsapp_jid = pn;
  if (['pronto', 'contatado', 'perdido'].includes(lead.status) && !lead.opt_out) upd.status = 'respondeu';
  addMessage(lead.id, 'in', 'inbound', text);

  const autoReply = getSetting('ia_ativa') && lead.bot_active && !lead.opt_out;
  if (autoReply) {
    const wait = Number(getSetting('resposta_espera_segundos')) || 45;
    upd.pending_reply_at = nowStr(new Date(Date.now() + (wait + rand(0, 30)) * 1000));
  }
  updateLead(lead.id, upd);
  logActivity('resposta', `${leadLabel(lead)}: "${text.slice(0, 120)}"`, lead.id);
  if (!autoReply) await notifyOwner(`📩 ${leadLabel(lead)} respondeu:\n"${text.slice(0, 500)}"`);
}

function onOwnMessage({ pn, lid, text, ts }) {
  let lead = findLeadByJids({ pn, lid });
  if (!lead) {
    // você iniciou uma conversa pelo celular com alguém que não é lead:
    // vira uma "conversa manual" (só mensagens recentes, para não importar o histórico antigo)
    const recent = !ts || Date.now() / 1000 - ts < 15 * 60;
    if (!pn || !recent || !getSetting('capturar_conversas_manuais')) return;
    const digits = jidToDigits(pn);
    const phone = normalizeBR(digits) || digits;
    const own = normalizeBR(String(getSetting('numero_dono') || ''));
    if (own && own === normalizeBR(digits)) return; // mensagem para você mesmo
    const id = insertLead({
      telefone: phone,
      whatsapp_jid: pn,
      lid_jid: lid || null,
      origem: 'conversa_manual',
      status: 'contatado',
      bot_active: 0,
      enriched_at: nowStr(),
    });
    lead = getLead(id);
    logActivity('conversa', `Nova conversa iniciada por você com ${formatBR(phone)} (veja em Conversas)`, id);
  }
  addMessage(lead.id, 'out', 'manual', text);
  const upd = { last_outbound_at: nowStr(), bot_active: 0, pending_reply_at: null };
  if (lead.status === 'pronto') upd.status = 'contatado';
  updateLead(lead.id, upd);
  logActivity('manual', `Você respondeu ${leadLabel(lead)} pelo celular (robô pausado para este lead)`, lead.id);
}

function parseSlotId(id) {
  const m = /^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2})$/.exec(String(id || '').trim());
  if (!m) return null;
  return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]));
}

export async function processReply(lead) {
  const history = getMessages(lead.id).slice(-40);
  if (!history.length || history.at(-1).direction !== 'in') return;

  // Limites de gasto: por lead em 24h, total do dia e orçamento do mês
  const maxLead = Number(getSetting('ia_max_por_lead_dia')) || 5;
  const aiCount = db
    .prepare("SELECT COUNT(*) n FROM ai_usage WHERE lead_id = ? AND created_at >= ?")
    .get(lead.id, nowStr(new Date(Date.now() - DAY))).n;
  const usage = aiUsageStats();
  const maxDay = Number(getSetting('ia_limite_diario')) || 0;
  const budget = Number(getSetting('ia_orcamento_mensal_usd')) || 0;
  let stopReason = null;
  if (aiCount >= maxLead) stopReason = `a IA já respondeu ${maxLead} vezes este lead nas últimas 24h (pode ser outro robô)`;
  else if (maxDay && usage.todayCalls >= maxDay) stopReason = `limite diário da IA atingido (${maxDay} respostas hoje)`;
  else if (budget && usage.monthUsd >= budget) stopReason = `orçamento mensal da IA atingido (US$ ${usage.monthUsd.toFixed(2)} de US$ ${budget})`;
  if (stopReason) {
    updateLead(lead.id, { bot_active: 0 });
    logActivity('ia', `${leadLabel(lead)}: ${stopReason}; robô pausado neste lead`, lead.id);
    const last = history.at(-1).body;
    await notifyOwner(`🙋 ${leadLabel(lead)} respondeu e precisa de você: ${stopReason}.\nÚltima mensagem: "${last.slice(0, 300)}"`);
    return;
  }

  const free = await getFreeSlots(8);
  const slots = free.map((d) => ({ id: slotId(d), label: formatSlot(d), date: d }));
  const existing = db.prepare("SELECT * FROM meetings WHERE lead_id = ? AND status = 'agendada' ORDER BY id DESC LIMIT 1").get(lead.id);

  const decision = await decideReply({
    lead,
    history,
    slots,
    meeting: existing ? formatSlot(parseLocal(existing.start_at)) : null,
  });

  const fresh = getLead(lead.id);
  if (decision.intent === 'resposta_automatica') {
    // a IA identificou um robô: não responde e volta a esperar uma pessoa
    const lastIn = [...history].reverse().find((m) => m.direction === 'in');
    if (lastIn) db.prepare("UPDATE messages SET kind = 'bot' WHERE id = ?").run(lastIn.id);
    const humanReplies = db.prepare("SELECT COUNT(*) n FROM messages WHERE lead_id = ? AND direction = 'in' AND kind != 'bot'").get(lead.id).n;
    if (fresh.status === 'respondeu' && humanReplies === 0) {
      updateLead(lead.id, {
        status: 'contatado',
        next_followup_at: fresh.followups_sent < 2 ? nowStr(new Date(Date.now() + DAY)) : nowStr(new Date(Date.now() + 3 * DAY)),
      });
    }
    logActivity('bot', `${leadLabel(lead)}: IA identificou resposta automática e não respondeu`, lead.id);
    return;
  }
  const upd = {};
  if (decision.contact_name && decision.contact_name.length > 1 && !/^\d+$/.test(decision.contact_name)) {
    // só preenche se não houver nome: o nome do cadastro é o do dono, e quem responde
    // pode ser um atendente (não pode apagar o nome do dono)
    if (!fresh.contato_nome) {
      upd.contato_nome = titleCase(decision.contact_name);
    }
  }

  let reply = (decision.reply || '').trim();
  let booked = null;

  if (decision.slot_id) {
    const start = parseSlotId(decision.slot_id);
    const offered = slots.some((s) => s.id === decision.slot_id);
    if (start && start > new Date() && (offered || (await isSlotFree(start)))) {
      if (existing) db.prepare("UPDATE meetings SET status = 'cancelada' WHERE id = ?").run(existing.id);
      booked = bookMeeting(lead.id, start);
      upd.status = 'agendado';
      const link = getSetting('reuniao_link');
      if (link && !reply.includes(link)) reply += `${reply ? '\n\n' : ''}Link da reunião: ${link}`;
    } else {
      decision.handoff = true;
      decision.summary = `Lead pediu horário indisponível (${decision.slot_id}). ${decision.summary || ''}`;
    }
  }

  if (decision.intent === 'pediu_para_parar') Object.assign(upd, { opt_out: 1, status: 'perdido', invalid_reason: 'Pediu para parar', next_followup_at: null });
  else if (decision.intent === 'sem_interesse' && !booked) Object.assign(upd, { status: 'perdido', invalid_reason: 'Sem interesse no momento', next_followup_at: null });
  let referral = null;
  if (decision.referral_phone && normalizeBR(decision.referral_phone)) {
    referral = await handleReferral(fresh, { phone: decision.referral_phone, name: decision.referral_name, referrer: decision.referrer_name, company: decision.referral_company });
    if (referral.ok && !referral.outro) {
      // a conversa com o atendimento termina aqui; o foco passa a ser o contato indicado
      Object.assign(upd, { status: 'invalido', invalid_reason: `Atendimento: indicou ${decision.referral_name || 'o responsável'} (lead #${referral.id})`, next_followup_at: null, bot_active: 0 });
      decision.handoff = false;
    }
  }
  if (decision.handoff) upd.bot_active = 0;
  if (decision.summary) upd.notes = [fresh.notes, `[${nowStr().slice(0, 16)}] ${decision.summary}`].filter(Boolean).join('\n');
  updateLead(lead.id, upd);

  if (reply) {
    await sendToLead(getLead(lead.id), reply, 'ai');
  }
  // fim de conversa (sem interesse, agendou ou indicou outro contato): manda site e Instagram
  const ending = booked || (referral?.ok && !referral.outro) || decision.intent === 'sem_interesse';
  if (ending && decision.intent !== 'pediu_para_parar') await sendClosingLinks(getLead(lead.id), reply);
  logActivity('ia', `${leadLabel(lead)} → ${decision.intent}${decision.handoff ? ' (precisa de você)' : ''}: ${decision.summary || ''}`, lead.id);

  if (referral?.ok && referral.outro) {
    const n = getLead(referral.id);
    await notifyOwner(`🤝 Indicação! ${leadLabel(lead)} indicou ${decision.referral_name || 'um dono'} da ${decision.referral_company} (${formatBR(n.telefone)}).\n${referral.sent ? 'Já mandei a 1ª mensagem citando a indicação.' : 'Entrou na frente da fila.'}`);
  } else if (referral?.ok) {
    const n = getLead(referral.id);
    await notifyOwner(
      `📇 ${leadLabel(lead)}: ${decision.referrer_name || 'o atendimento'} passou o contato de ${decision.referral_name || 'um responsável'} (${formatBR(n.telefone)}).\n${referral.sent ? 'Já mandei a 1ª mensagem para ele.' : 'Ele entrou na fila e recebe a 1ª mensagem no próximo horário de envio.'}`,
    );
  } else if (referral && !referral.ok) {
    logActivity('indicacao', `${leadLabel(lead)}: contato indicado não foi criado (${referral.why})`, lead.id);
  }

  if (booked) {
    const m = db.prepare('SELECT * FROM meetings WHERE id = ?').get(booked.id);
    const l = getLead(lead.id);
    await notifyOwner(
      `📅 Reunião agendada!\n${leadLabel(l)} - ${l.cidade || ''}/${l.uf || ''}\n${formatSlot(booked.start)}\nWhatsApp: ${l.telefone}\n\nAdicionar ao Google Agenda:\n${googleCalendarLink(m, l)}`,
    );
  } else if (decision.handoff) {
    const last = history.at(-1).body;
    await notifyOwner(`🙋 ${leadLabel(lead)} precisa de você.\nÚltima mensagem: "${last.slice(0, 400)}"\n${decision.summary || ''}`);
  }
}

async function replyTick() {
  const due = db
    .prepare('SELECT * FROM leads WHERE pending_reply_at IS NOT NULL AND pending_reply_at <= ? ORDER BY pending_reply_at LIMIT 3')
    .all(nowStr());
  for (const lead of due) {
    if (!lead.bot_active || lead.opt_out || !getSetting('ia_ativa')) {
      updateLead(lead.id, { pending_reply_at: null });
      continue;
    }
    if (!wa.isReady()) return;
    if (!inReplyWindow()) {
      updateLead(lead.id, { pending_reply_at: nowStr(nextReplyWindowStart()) });
      continue;
    }
    updateLead(lead.id, { pending_reply_at: null });
    try {
      await processReply(lead);
    } catch (err) {
      console.error('Erro ao responder lead', lead.id, err);
      logActivity('erro', `Falha ao responder ${leadLabel(lead)}: ${err.message}`, lead.id);
    }
  }
}

// ----------------------------------------------------------------- lembretes

async function reminderTick() {
  if (!wa.isReady()) return;
  const mins = Number(getSetting('lembrete_minutos_antes')) || 0;
  if (!mins) return;
  const limit = nowStr(new Date(Date.now() + mins * MIN));
  const rows = db
    .prepare("SELECT * FROM meetings WHERE status = 'agendada' AND reminder_sent = 0 AND start_at <= ? AND start_at > ?")
    .all(limit, nowStr());
  for (const m of rows) {
    db.prepare('UPDATE meetings SET reminder_sent = 1 WHERE id = ?').run(m.id);
    const lead = getLead(m.lead_id);
    if (!lead || lead.opt_out) continue;
    const start = parseLocal(m.start_at);
    const hora = `${start.getHours()}h${start.getMinutes() ? String(start.getMinutes()).padStart(2, '0') : ''}`;
    const link = getSetting('reuniao_link') || '(vou te enviar o link por aqui)';
    const text = render(getSetting('msg_lembrete'), lead, { hora, link });
    try {
      await sendToLead(lead, text, 'reminder');
      logActivity('lembrete', `Lembrete enviado para ${leadLabel(lead)}`, lead.id);
    } catch (err) {
      console.error('Lembrete:', err.message);
    }
  }
}

// ------------------------------------------------------------- ações manuais

/** Cria uma conversa manual pelo painel (número novo) e manda a 1ª mensagem. */
export async function startManualConversation({ telefone, nome, empresa, texto, iaAssume, instrucao }) {
  const br = normalizeBR(telefone);
  if (!br) throw new Error('Telefone inválido. Use DDD + número.');
  if (!wa.isReady()) throw new Error('WhatsApp não conectado');
  const last8 = br.slice(-8);
  let lead = db.prepare('SELECT * FROM leads WHERE telefone LIKE ? AND substr(telefone, 1, 2) = ?').get(`%${last8}`, br.slice(0, 2));
  if (!lead) {
    const id = insertLead({
      telefone: br,
      contato_nome: nome ? titleCase(nome) : null,
      empresa: empresa || null,
      origem: 'conversa_manual',
      status: 'contatado',
      bot_active: 0,
      enriched_at: nowStr(),
    });
    lead = getLead(id);
  }
  const ok = await sendToLead(lead, texto, 'manual');
  if (!ok) throw new Error('Este número não tem WhatsApp');
  updateLead(lead.id, { status: ['pronto', 'novo', 'invalido', 'perdido'].includes(lead.status) ? 'contatado' : lead.status, bot_active: iaAssume ? 1 : 0, ia_instrucao: instrucao || lead.ia_instrucao || null });
  logActivity('conversa', `Você iniciou conversa com ${leadLabel(getLead(lead.id))}${iaAssume ? ' (IA assume quando responder)' : ''}`, lead.id);
  return lead.id;
}

export async function sendManual(leadId, text) {
  const lead = getLead(leadId);
  if (!lead) throw new Error('Lead não encontrado');
  if (!wa.isReady()) throw new Error('WhatsApp não conectado');
  const ok = await sendToLead(lead, text, 'manual');
  if (!ok) throw new Error('Este número não tem WhatsApp');
  if (lead.status === 'pronto') updateLead(lead.id, { status: 'contatado' });
}

export async function sendFirstNow(leadId) {
  const lead = getLead(leadId);
  if (!lead) throw new Error('Lead não encontrado');
  if (!wa.isReady()) throw new Error('WhatsApp não conectado');
  if (!lead.telefone) throw new Error('Lead sem telefone');
  const ok = await sendFirstMessage(lead);
  if (!ok) throw new Error('Este número não tem WhatsApp');
}

export function simulateLeadMessage(leadId, text) {
  const lead = getLead(leadId);
  if (!lead) throw new Error('Lead não encontrado');
  const pn = lead.whatsapp_jid || (lead.telefone ? `${whatsappCandidates(lead.telefone)[0]}@s.whatsapp.net` : null);
  if (!lead.whatsapp_jid && pn) updateLead(lead.id, { whatsapp_jid: pn });
  return onInbound({ pn, lid: null, text });
}

// --------------------------------------------------------------------- loop

let running = false;
async function safe(fn, name) {
  try {
    await fn();
  } catch (err) {
    engineState.lastTickError = `${name}: ${err.message}`;
    console.error(`[${name}]`, err);
  }
}

export function startEngine() {
  wa.setInboundHandler((m) => safe(() => onInbound(m), 'inbound'));
  wa.setOwnMessageHandler((m) => safe(() => onOwnMessage(m), 'own'));

  setInterval(async () => {
    if (running) return;
    running = true;
    await safe(replyTick, 'respostas');
    await safe(prospectTick, 'prospeccao');
    await safe(reminderTick, 'lembretes');
    running = false;
  }, 15000);

  setInterval(() => safe(enrichTick, 'enriquecimento'), 8000);

  // importação automática: confere 10 min após iniciar (tempo de ajustar os filtros) e depois a cada hora
  setTimeout(() => safe(autoImportTick, 'importacao'), 10 * 60000);
  setInterval(() => safe(autoImportTick, 'importacao'), 3600000);
}

// usado nos testes automáticos
export const _test = { onOwnMessage, onInbound };

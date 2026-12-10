import ical from 'node-ical';
import { db, nowStr, parseLocal } from './db.js';
import { getSetting } from './settings.js';

const DIAS = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];

let icsCache = { url: null, at: 0, busy: [] };

/** Busca horários ocupados no Google Agenda (endereço secreto iCal). */
async function getExternalBusy(from, to) {
  const url = getSetting('agenda_ics_url');
  if (!url) return [];
  if (icsCache.url === url && Date.now() - icsCache.at < 5 * 60 * 1000) return icsCache.busy;
  try {
    const data = await ical.async.fromURL(url);
    const busy = [];
    for (const ev of Object.values(data)) {
      if (ev.type !== 'VEVENT' || !ev.start) continue;
      if (ev.transparency === 'TRANSPARENT') continue;
      const dur = (ev.end ? new Date(ev.end) : new Date(new Date(ev.start).getTime() + 3600000)) - new Date(ev.start);
      if (ev.rrule) {
        for (const occ of ev.rrule.between(new Date(from.getTime() - 86400000), to, true)) {
          busy.push({ start: occ, end: new Date(occ.getTime() + dur) });
        }
      } else {
        const s = new Date(ev.start);
        const e = new Date(s.getTime() + dur);
        if (e > from && s < to) busy.push({ start: s, end: e });
      }
    }
    icsCache = { url, at: Date.now(), busy };
    return busy;
  } catch (err) {
    console.error('Falha ao ler agenda ICS:', err.message);
    return icsCache.url === url ? icsCache.busy : [];
  }
}

function parseRanges(str) {
  return String(str || '')
    .split(',')
    .map((r) => r.trim())
    .filter(Boolean)
    .map((r) => {
      const [a, b] = r.split('-').map((t) => t.trim());
      const [ah, am] = a.split(':').map(Number);
      const [bh, bm] = b.split(':').map(Number);
      return { start: ah * 60 + (am || 0), end: bh * 60 + (bm || 0) };
    });
}

/** Lista horários livres (objetos Date de início). */
export async function getFreeSlots(max = 8) {
  const dur = Number(getSetting('reuniao_duracao_min')) || 30;
  const days = getSetting('reuniao_dias');
  const ranges = parseRanges(getSetting('reuniao_horarios'));
  const notice = (Number(getSetting('reuniao_antecedencia_horas')) || 0) * 3600000;
  const horizon = Number(getSetting('reuniao_janela_dias')) || 7;

  const now = new Date();
  const earliest = new Date(now.getTime() + notice);
  const until = new Date(now.getTime() + horizon * 86400000);

  const booked = db
    .prepare("SELECT start_at, end_at FROM meetings WHERE status = 'agendada' AND end_at >= ?")
    .all(nowStr())
    .map((m) => ({ start: parseLocal(m.start_at), end: parseLocal(m.end_at) }));
  const busy = [...booked, ...(await getExternalBusy(now, until))];

  const slots = [];
  for (let d = 0; d <= horizon; d++) {
    const day = new Date(now.getFullYear(), now.getMonth(), now.getDate() + d);
    if (!days.includes(day.getDay())) continue;
    for (const r of ranges) {
      for (let m = r.start; m + dur <= r.end; m += dur) {
        const s = new Date(day.getFullYear(), day.getMonth(), day.getDate(), Math.floor(m / 60), m % 60);
        const e = new Date(s.getTime() + dur * 60000);
        if (s < earliest || s > until) continue;
        if (busy.some((b) => b.start < e && b.end > s)) continue;
        slots.push(s);
      }
    }
  }

  // espalha as opções: no máximo 3 por dia, alternando manhã/tarde
  const byDay = new Map();
  for (const s of slots) {
    const k = s.toDateString();
    if (!byDay.has(k)) byDay.set(k, []);
    byDay.get(k).push(s);
  }
  const picked = [];
  for (const list of byDay.values()) {
    const morning = list.filter((s) => s.getHours() < 12);
    const afternoon = list.filter((s) => s.getHours() >= 12);
    const choice = [morning[0], afternoon[Math.floor(afternoon.length / 3)], afternoon[afternoon.length - 2] || afternoon.at(-1)];
    for (const c of choice) if (c && !picked.includes(c)) picked.push(c);
    if (picked.length >= max) break;
  }
  return picked.slice(0, max);
}

/** Todos os horários livres (para validar um horário pedido pelo lead). */
export async function isSlotFree(start) {
  const dur = Number(getSetting('reuniao_duracao_min')) || 30;
  const end = new Date(start.getTime() + dur * 60000);
  const booked = db
    .prepare("SELECT start_at, end_at FROM meetings WHERE status = 'agendada'")
    .all()
    .map((m) => ({ start: parseLocal(m.start_at), end: parseLocal(m.end_at) }));
  const ext = await getExternalBusy(new Date(), new Date(Date.now() + 60 * 86400000));
  return ![...booked, ...ext].some((b) => b.start < end && b.end > start);
}

export function slotId(d) {
  return nowStr(d).slice(0, 16); // "YYYY-MM-DD HH:MM"
}

export function formatSlot(d) {
  const p = (n) => String(n).padStart(2, '0');
  const today = new Date();
  const tomorrow = new Date(today.getFullYear(), today.getMonth(), today.getDate() + 1);
  let dia;
  if (d.toDateString() === today.toDateString()) dia = 'hoje';
  else if (d.toDateString() === tomorrow.toDateString()) dia = 'amanhã';
  else dia = DIAS[d.getDay()];
  return `${dia} (${p(d.getDate())}/${p(d.getMonth() + 1)}) às ${d.getHours()}h${d.getMinutes() ? p(d.getMinutes()) : ''}`;
}

export function bookMeeting(leadId, start) {
  const dur = Number(getSetting('reuniao_duracao_min')) || 30;
  const end = new Date(start.getTime() + dur * 60000);
  const info = db
    .prepare('INSERT INTO meetings (lead_id, start_at, end_at, status, created_at) VALUES (?, ?, ?, ?, ?)')
    .run(leadId, nowStr(start), nowStr(end), 'agendada', nowStr());
  return { id: info.lastInsertRowid, start, end };
}

const toUtcStamp = (d) => d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');

export function googleCalendarLink(meeting, lead) {
  const start = parseLocal(meeting.start_at);
  const end = parseLocal(meeting.end_at);
  const params = new URLSearchParams({
    action: 'TEMPLATE',
    text: `Diagnóstico comercial - ${lead.nome_fantasia || lead.empresa || 'Lead'}`,
    dates: `${toUtcStamp(start)}/${toUtcStamp(end)}`,
    details: `Lead: ${lead.contato_nome || ''}\nEmpresa: ${lead.empresa || ''}\nWhatsApp: ${lead.telefone || ''}\nCidade: ${lead.cidade || ''}/${lead.uf || ''}\n${getSetting('reuniao_link') ? 'Link: ' + getSetting('reuniao_link') : ''}`,
  });
  if (getSetting('reuniao_link')) params.set('location', getSetting('reuniao_link'));
  return `https://calendar.google.com/calendar/render?${params}`;
}

export function meetingIcs(meeting, lead) {
  const start = parseLocal(meeting.start_at);
  const end = parseLocal(meeting.end_at);
  const esc = (s) => String(s || '').replace(/[,;\\]/g, (m) => '\\' + m).replace(/\n/g, '\\n');
  return [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Prospectador//CRM//PT',
    'BEGIN:VEVENT',
    `UID:meeting-${meeting.id}@prospectador`,
    `DTSTAMP:${toUtcStamp(new Date())}`,
    `DTSTART:${toUtcStamp(start)}`,
    `DTEND:${toUtcStamp(end)}`,
    `SUMMARY:${esc(`Diagnóstico comercial - ${lead.nome_fantasia || lead.empresa || 'Lead'}`)}`,
    `DESCRIPTION:${esc(`Contato: ${lead.contato_nome || ''} - WhatsApp: ${lead.telefone || ''}`)}`,
    getSetting('reuniao_link') ? `LOCATION:${esc(getSetting('reuniao_link'))}` : null,
    'END:VEVENT',
    'END:VCALENDAR',
  ]
    .filter(Boolean)
    .join('\r\n');
}

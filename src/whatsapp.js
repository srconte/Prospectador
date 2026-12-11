import makeWASocket, {
  Browsers,
  DisconnectReason,
  fetchLatestBaileysVersion,
  makeCacheableSignalKeyStore,
  useMultiFileAuthState,
  isLidUser,
  jidNormalizedUser,
} from '@whiskeysockets/baileys';
import QRCode from 'qrcode';
import pino from 'pino';
import fs from 'node:fs';
import path from 'node:path';
import { DATA_DIR, logActivity } from './db.js';

const AUTH_DIR = path.join(DATA_DIR, 'wa-auth');
const logger = pino({ level: process.env.WA_LOG_LEVEL || 'warn' });

export const MODE = (process.env.WA_MODE || 'real').toLowerCase() === 'simulado' ? 'simulado' : 'real';

export const state = {
  status: MODE === 'simulado' ? 'simulado' : 'desconectado', // desconectado | conectando | aguardando_qr | conectado | simulado
  qr: null, // data URL
  me: null,
  lastError: null,
};

let sock = null;
let inboundHandler = null;
let ownMessageHandler = null;
const sentByBot = new Set();
let reconnectTimer = null;

export function setInboundHandler(fn) {
  inboundHandler = fn;
}
/** Chamado quando VOCÊ manda mensagem pelo celular para um lead (assume a conversa). */
export function setOwnMessageHandler(fn) {
  ownMessageHandler = fn;
}

export function isReady() {
  return state.status === 'conectado' || state.status === 'simulado';
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function connect() {
  if (MODE === 'simulado') return;
  clearTimeout(reconnectTimer);
  state.status = 'conectando';
  fs.mkdirSync(AUTH_DIR, { recursive: true });
  const { state: authState, saveCreds } = await useMultiFileAuthState(AUTH_DIR);

  let version;
  try {
    ({ version } = await fetchLatestBaileysVersion());
  } catch {
    version = undefined; // usa a versão embutida na biblioteca
  }

  sock = makeWASocket({
    version,
    logger,
    auth: { creds: authState.creds, keys: makeCacheableSignalKeyStore(authState.keys, logger) },
    browser: Browsers.ubuntu('Chrome'),
    markOnlineOnConnect: false,
    syncFullHistory: false,
    generateHighQualityLinkPreview: false,
  });

  sock.ev.on('creds.update', saveCreds);

  sock.ev.on('connection.update', async (update) => {
    const { connection, lastDisconnect, qr } = update;
    if (qr) {
      state.status = 'aguardando_qr';
      state.qr = await QRCode.toDataURL(qr, { margin: 1, width: 320 });
    }
    if (connection === 'open') {
      state.status = 'conectado';
      state.qr = null;
      state.lastError = null;
      state.me = sock.user?.id ? jidNormalizedUser(sock.user.id) : null;
      logActivity('whatsapp', `WhatsApp conectado (${state.me || ''})`);
    }
    if (connection === 'close') {
      const code = lastDisconnect?.error?.output?.statusCode;
      state.lastError = lastDisconnect?.error?.message || null;
      state.status = 'desconectado';
      if (code === DisconnectReason.loggedOut) {
        logActivity('whatsapp', 'WhatsApp desconectado (logout). Leia o QR Code novamente.');
        fs.rmSync(AUTH_DIR, { recursive: true, force: true });
        reconnectTimer = setTimeout(connect, 2000);
      } else if (code === DisconnectReason.connectionReplaced) {
        logActivity('whatsapp', 'Sessão aberta em outro lugar. Reconecte pelo painel.');
      } else {
        reconnectTimer = setTimeout(connect, code === DisconnectReason.restartRequired ? 500 : 5000);
      }
    }
  });

  sock.ev.on('messages.upsert', async ({ messages, type }) => {
    if (type !== 'notify' && type !== 'append') return;
    for (const msg of messages) {
      if (type === 'append' && !msg.key?.fromMe) continue;
      try {
        await handleIncoming(msg);
      } catch (err) {
        console.error('Erro processando mensagem recebida:', err);
      }
    }
  });
}

/** Cartão de contato compartilhado: "[contato] Tony - 5562998449467" */
function vcardText(c) {
  const v = c?.vcard || '';
  const waid = /waid=(\d+)/.exec(v)?.[1];
  const tel = waid || /TEL[^:]*:([+\d\s()-]+)/.exec(v)?.[1]?.trim() || '';
  return `[contato] ${c?.displayName || ''}${tel ? ` - ${tel}` : ''}`.trim();
}

function extractText(message) {
  if (!message) return null;
  const m = message.ephemeralMessage?.message || message.viewOnceMessage?.message || message;
  if (m.conversation) return m.conversation;
  if (m.extendedTextMessage?.text) return m.extendedTextMessage.text;
  if (m.imageMessage) return m.imageMessage.caption ? `[imagem] ${m.imageMessage.caption}` : '[imagem]';
  if (m.videoMessage) return m.videoMessage.caption ? `[vídeo] ${m.videoMessage.caption}` : '[vídeo]';
  if (m.audioMessage) return '[áudio]';
  if (m.documentMessage) return `[documento] ${m.documentMessage.fileName || ''}`.trim();
  if (m.stickerMessage) return '[figurinha]';
  if (m.contactMessage) return vcardText(m.contactMessage);
  if (m.contactsArrayMessage) return (m.contactsArrayMessage.contacts || []).map(vcardText).join('\n');
  if (m.locationMessage) return '[localização]';
  // menus interativos de robôs de atendimento: vira "• opção" por linha
  if (m.buttonsMessage) {
    const opts = (m.buttonsMessage.buttons || []).map((b) => `• ${b.buttonText?.displayText || ''}`);
    return [m.buttonsMessage.contentText || '', ...opts].filter(Boolean).join('\n');
  }
  if (m.listMessage) {
    const rows = (m.listMessage.sections || []).flatMap((s) => (s.rows || []).map((r) => `• ${r.title || ''}`));
    return [m.listMessage.title || '', m.listMessage.description || '', ...rows].filter(Boolean).join('\n');
  }
  if (m.interactiveMessage) {
    const im = m.interactiveMessage;
    const opts = (im.nativeFlowMessage?.buttons || []).map((b) => {
      try {
        const p = JSON.parse(b.buttonParamsJson || '{}');
        return p.display_text ? `• ${p.display_text}` : (p.sections || []).flatMap((s) => (s.rows || []).map((r) => `• ${r.title}`)).join('\n');
      } catch {
        return '';
      }
    });
    return [im.header?.title || '', im.body?.text || '', ...opts].filter(Boolean).join('\n');
  }
  if (m.templateMessage?.hydratedTemplate) {
    const t = m.templateMessage.hydratedTemplate;
    const opts = (t.hydratedButtons || []).map((b) => `• ${b.quickReplyButton?.displayText || b.urlButton?.displayText || ''}`);
    return [t.hydratedContentText || '', ...opts].filter(Boolean).join('\n');
  }
  if (m.buttonsResponseMessage) return m.buttonsResponseMessage.selectedDisplayText || '';
  if (m.listResponseMessage) return m.listResponseMessage.title || '';
  if (m.reactionMessage) return null; // ignora reações
  if (m.protocolMessage) return null;
  return null;
}

async function resolveJids(key) {
  let primary = key.remoteJid;
  let alt = key.remoteJidAlt;
  let pn = null;
  let lid = null;
  for (const j of [primary, alt]) {
    if (!j) continue;
    if (isLidUser(j)) lid = jidNormalizedUser(j);
    else if (j.endsWith('@s.whatsapp.net')) pn = jidNormalizedUser(j);
  }
  if (!pn && lid) {
    try {
      const found = await sock?.signalRepository?.lidMapping?.getPNForLID(lid);
      if (found) pn = jidNormalizedUser(found);
    } catch {
      /* sem mapeamento */
    }
  }
  return { pn, lid };
}

async function handleIncoming(msg) {
  const jid = msg.key?.remoteJid || '';
  if (!jid || jid.endsWith('@g.us') || jid === 'status@broadcast' || jid.endsWith('@newsletter') || jid.endsWith('@broadcast')) return;
  const text = extractText(msg.message);
  if (text == null || text === '') return;
  const { pn, lid } = await resolveJids(msg.key);

  if (msg.key.fromMe) {
    if (sentByBot.has(msg.key.id)) return;
    const t = msg.messageTimestamp;
    const ts = t == null ? null : typeof t === 'object' ? Number(t.toString()) : Number(t);
    ownMessageHandler?.({ pn, lid, text, id: msg.key.id, ts });
    return;
  }
  inboundHandler?.({ pn, lid, text, id: msg.key.id, pushName: msg.pushName || null });
}

/** Simula uma mensagem recebida (modo de teste no painel). */
export function simulateInbound({ pn, text }) {
  inboundHandler?.({ pn, lid: null, text, id: `SIM-${Date.now()}`, pushName: null });
}

/** Verifica quais candidatos têm WhatsApp. Retorna o JID ou null. */
export async function checkNumber(candidates) {
  if (!candidates.length) return null;
  if (MODE === 'simulado') return `${candidates[0]}@s.whatsapp.net`;
  if (!sock || state.status !== 'conectado') throw new Error('WhatsApp não conectado');
  for (const c of candidates) {
    const res = await sock.onWhatsApp(c);
    const hit = res?.find((r) => r.exists);
    if (hit) return jidNormalizedUser(hit.jid);
    await sleep(1200 + Math.random() * 1500);
  }
  return null;
}

/**
 * Diz se o número é de empresa (WhatsApp Business, geralmente atendimento)
 * ou pessoal (pode ser o celular do dono). Retorna 'empresa' | 'pessoal' | 'desconhecido'.
 */
export async function getNumberKind(jid) {
  if (MODE === 'simulado') return /^55\d{2}[2-5]/.test(jid) ? 'empresa' : 'pessoal';
  if (!sock || state.status !== 'conectado') return 'desconhecido';
  try {
    const p = await sock.getBusinessProfile(jid);
    return p && (p.wid || p.description || p.category || p.address || p.website?.length || p.email) ? 'empresa' : 'pessoal';
  } catch {
    return 'desconhecido';
  }
}

/** Envia texto simulando digitação. */
export async function sendText(jid, text, { typing = true } = {}) {
  if (MODE === 'simulado') {
    return `SIM-OUT-${Date.now()}`;
  }
  if (!sock || state.status !== 'conectado') throw new Error('WhatsApp não conectado');
  if (typing) {
    try {
      await sock.presenceSubscribe(jid);
      await sleep(800 + Math.random() * 1200);
      await sock.sendPresenceUpdate('composing', jid);
      const ms = Math.min(9000, 1500 + text.length * 45) * (0.8 + Math.random() * 0.4);
      await sleep(ms);
      await sock.sendPresenceUpdate('paused', jid);
    } catch {
      /* presença é opcional */
    }
  }
  const sent = await sock.sendMessage(jid, { text });
  if (sent?.key?.id) {
    sentByBot.add(sent.key.id);
    if (sentByBot.size > 2000) sentByBot.delete(sentByBot.values().next().value);
  }
  return sent?.key?.id || null;
}

export async function logout() {
  if (MODE === 'simulado') return;
  try {
    await sock?.logout();
  } catch {
    /* ignora */
  }
  fs.rmSync(AUTH_DIR, { recursive: true, force: true });
  state.status = 'desconectado';
  state.me = null;
  reconnectTimer = setTimeout(connect, 1500);
}

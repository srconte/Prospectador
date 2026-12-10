import { db } from './db.js';

/**
 * Configurações editáveis pelo painel (/config). Ficam salvas no banco.
 * Os valores abaixo são o padrão da primeira execução.
 */
export const DEFAULTS = {
  // --- Identidade ---
  meu_nome: 'Eduardo',
  empresa_nome: 'E10 Educacional',
  numero_dono: '', // seu WhatsApp pessoal p/ receber avisos (ex: 5544999998888)

  // --- Prospecção ---
  prospeccao_ativa: true,
  limite_diario: 8, // primeiras mensagens por dia
  intervalo_min_minutos: 25, // intervalo aleatório entre envios automáticos
  intervalo_max_minutos: 55,
  dias_envio: [1, 2, 3, 4, 5], // 0=domingo ... 6=sábado
  hora_inicio: '09:00',
  hora_fim: '17:30',
  followup1_dias: 2,
  followup2_dias: 5,
  ufs_prioridade: [], // vazio = qualquer UF

  // --- Respostas automáticas (IA) ---
  ia_ativa: true,
  resposta_hora_inicio: '07:30',
  resposta_hora_fim: '21:30',
  resposta_espera_segundos: 60, // espera o lead terminar de digitar antes de responder

  // --- Agenda ---
  reuniao_duracao_min: 30,
  reuniao_dias: [1, 2, 3, 4, 5],
  reuniao_horarios: '09:00-12:00,14:00-18:00',
  reuniao_antecedencia_horas: 3,
  reuniao_janela_dias: 7,
  reuniao_link: '', // link fixo do Google Meet / Zoom
  agenda_ics_url: '', // endereço secreto iCal do Google Agenda (para não marcar em horário ocupado)
  lembrete_minutos_antes: 60,

  // --- Mensagens (variáveis: {saudacao} {nome} {nome_virgula} {empresa} {cidade} {meu_nome} {minha_empresa}; variações: [[opção 1|opção 2]]) ---
  msg_inicial: [
    '{saudacao}{nome_virgula}! Tudo bem? Aqui é o {meu_nome}, da {minha_empresa}. Falo com o responsável pela {empresa}?',
    '[[Oi|Olá]]{nome_virgula}, {saudacao_min}! Sou o {meu_nome}, da {minha_empresa}. Trabalho com donos de provedor em {cidade_ou_regiao}. Você é o responsável pela {empresa}?',
    '{saudacao}{nome_virgula}! Aqui é o {meu_nome} da {minha_empresa} 👋 Vi que a {empresa} atende {cidade_ou_regiao}. Posso te fazer uma pergunta rápida sobre o comercial de vocês?',
  ].join('\n---\n'),
  msg_followup1:
    '{nome_ou_oi}, passando só pra sua mensagem não se perder 🙂 A gente ajuda provedores a estruturar o time comercial e vender mais planos: curso de vendas para ISP + mentoria com acompanhamento. Faz sentido eu te mostrar como funciona em 15 minutinhos?',
  msg_followup2:
    'Última mensagem por aqui, prometo! Se em algum momento fizer sentido aumentar as vendas da {empresa}, é só me responder que te mando uns horários. Se não for o momento, sem problema nenhum 👍',
  msg_lembrete:
    'Oi{nome_virgula}! Passando pra lembrar da nossa conversa hoje às {hora} 🙂 Link: {link}',

  // --- Contexto para a IA ---
  contexto_oferta: `A E10 Educacional é uma plataforma de cursos de vendas especializada em provedores de internet (ISP/telecom).
Ensinamos equipes comerciais de provedores a vender mais: prospecção, abordagem, contorno de objeções, venda de upgrade, retenção e indicadores comerciais.
Oferta para DONOS de provedor: Mentoria comercial com acompanhamento + acesso completo aos cursos da plataforma para o time.
Na mentoria fazemos diagnóstico do comercial, plano de ação, metas e reuniões periódicas de acompanhamento.
Objetivo da conversa no WhatsApp: gerar interesse e AGENDAR uma conversa de diagnóstico gratuita de 30 minutos por vídeo chamada.
Não passe preço pelo WhatsApp: diga que depende do tamanho do provedor e que isso é visto na conversa de diagnóstico.`,
};

const cache = new Map();

export function getSetting(key) {
  if (cache.has(key)) return cache.get(key);
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key);
  const val = row ? JSON.parse(row.value) : DEFAULTS[key];
  cache.set(key, val);
  return val;
}

export function getAllSettings() {
  const out = {};
  for (const key of Object.keys(DEFAULTS)) out[key] = getSetting(key);
  return out;
}

export function setSetting(key, value) {
  if (!(key in DEFAULTS)) return;
  db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
    .run(key, JSON.stringify(value));
  cache.set(key, value);
}

/** Converte um valor vindo do formulário no tipo do valor padrão. */
export function coerceSetting(key, raw) {
  const def = DEFAULTS[key];
  if (typeof def === 'boolean') return raw === 'on' || raw === 'true' || raw === true || (Array.isArray(raw) && raw.includes('on'));
  if (typeof def === 'number') {
    const n = Number(String(raw).replace(',', '.'));
    return Number.isFinite(n) ? n : def;
  }
  if (Array.isArray(def)) {
    const arr = Array.isArray(raw) ? raw : raw == null || raw === '' ? [] : String(raw).split(',');
    const clean = arr.map((s) => String(s).trim()).filter(Boolean);
    return typeof def[0] === 'number' || key.startsWith('dias') || key.endsWith('_dias') ? clean.map(Number) : clean.map((s) => s.toUpperCase());
  }
  return raw == null ? '' : String(raw).replace(/\r\n/g, '\n');
}

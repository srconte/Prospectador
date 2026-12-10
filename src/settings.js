import crypto from 'node:crypto';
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
    '{saudacao}{nome_virgula}! Tudo bem? Aqui é o {meu_nome}, da {minha_empresa}. Falo com o responsável pelo comercial da {empresa}?',
    '[[Oi|Olá]]{nome_virgula}, {saudacao_min}! Sou o {meu_nome}, da {minha_empresa}. Trabalho com o desenvolvimento comercial de provedores em {cidade_ou_regiao}. Você é quem cuida da parte de vendas da {empresa}?',
    '{saudacao}{nome_virgula}! Aqui é o {meu_nome} da {minha_empresa} 👋 Vi que a {empresa} atende {cidade_ou_regiao}. Posso te fazer uma pergunta rápida sobre a equipe de vendas de vocês?',
  ].join('\n---\n'),
  msg_followup1:
    '{nome_ou_oi}, passando só pra sua mensagem não se perder 🙂 Eu ajudo provedores regionais a organizar o comercial: processo de vendas, treinamento dos vendedores e acompanhamento do gestor. Faz sentido a gente conversar 20 minutinhos para eu entender como está o comercial de vocês hoje?',
  msg_followup2:
    'Última mensagem por aqui, prometo! Se em algum momento fizer sentido organizar o comercial e desenvolver a equipe de vendas da {empresa}, é só me responder que te mando uns horários. Se não for o momento, sem problema nenhum 👍',
  msg_lembrete:
    'Oi{nome_virgula}! Passando pra lembrar da nossa conversa hoje às {hora} 🙂 Link: {link}',

  // --- Contexto para a IA ---
  contexto_oferta: `QUEM SOMOS
E10 Educacional — E10 PARA EMPRESAS: desenvolvimento comercial para provedores de internet.
Ajudamos provedores a organizar o processo comercial, desenvolver vendedores e melhorar a gestão da equipe por meio de diagnóstico, treinamento, ferramentas e acompanhamento.
Lema: "Menos improviso. Mais processo. Mais evolução comercial."
Não somos só uma plataforma de cursos: queremos ser parceiros do dono no desenvolvimento do comercial do provedor.

PARA QUEM
Donos de provedores regionais pequenos e médios, com 1 a 5 vendedores, que ainda participam da operação comercial (ou supervisores comerciais).

DORES TÍPICAS (use para fazer perguntas, não para despejar tudo)
- Cada vendedor atende de um jeito; um vende bem, outro não sabe conduzir a conversa.
- Cliente pergunta preço e some; propostas sem retorno; follow-up fraco.
- Vendedores não sabem trabalhar objeções.
- O dono cobra vendas mas não sabe exatamente onde está o problema.
- Toda vez que contrata alguém novo precisa ensinar tudo de novo.

PRODUTO PRINCIPAL: E10 Performance Comercial ISP (30 dias)
Semana 1 Diagnosticar (entrega: Diagnóstico Comercial E10) · Semana 2 Organizar (funil, padrões de abordagem, scripts, follow-up; entrega: Playbook Comercial E10) · Semana 3 Desenvolver (treinamento: rapport, investigação, SPIN Selling, objeções, follow-up, fechamento + Desafio E10 de 7 dias) · Semana 4 Acompanhar e ajustar (entrega: Relatório Final E10).
Pilares: Treinamento, Processo, Gestão e Desenvolvimento.
Ferramentas de apoio: Academia de Vendas Telecom (biblioteca de aulas para a equipe), Desafio E10 de 7 dias, Playbook Comercial adaptado ao provedor.
Depois da implantação existe a opção de acompanhamento recorrente (Gestão Comercial E10).

SISTEMAS
Não substituímos o sistema do provedor (OPA Suite, IXC, SGP, Hubsoft, Voalle etc.). Trabalhamos sobre a operação que já existe.
Frase-chave: "Seu sistema registra o atendimento. A E10 ajuda você a desenvolver sua equipe a partir dele."

OBJETIVO DA CONVERSA NO WHATSAPP
Entender rapidamente o cenário (quantos vendedores, se o dono participa das vendas, principal dificuldade) e AGENDAR uma conversa inicial de diagnóstico, gratuita, de 30 minutos por vídeo chamada com o Eduardo.

REGRAS
- Preço ainda NÃO está definido: nunca informe valores. Diga que depende do tamanho e do momento do provedor e que isso é visto depois da conversa de diagnóstico.
- Nunca prometa aumento garantido de vendas nem números/resultados.
- Não diga que temos software, CRM ou IA própria para vender.
- Não ofereça cursos avulsos para vendedores; o foco é o provedor/empresa.
- Se o provedor for grande (muitos vendedores, estrutura de gerência), seja cordial e ainda assim ofereça a conversa.`,
};

// Textos padrão antigos: se o banco ainda tem exatamente o texto antigo
// (nunca editado), ele é removido para valer o texto padrão novo.
const OLD_DEFAULT_HASHES = {
  msg_inicial: 'df22d34fcfad98b9269c5574674c40a7f02cbd765bf4ecaa87f73aa837a231a1',
  msg_followup1: '0db11b9ac54d91bbce970ff9971cda2cd67e8c6f866ed8f8fd387cf846fe0ca1',
  msg_followup2: '2cbfc5cad64ef440a4b3f12cf19e043a75ebfed3f7daf4764e98372cf48c86c8',
  contexto_oferta: 'badc216f3dc152f0a50198cda1e1b861dbe02d69c8ab4f83dd616311d3adba7b',
};
for (const [key, hash] of Object.entries(OLD_DEFAULT_HASHES)) {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key);
  if (row && crypto.createHash('sha256').update(row.value).digest('hex') === hash) {
    db.prepare('DELETE FROM settings WHERE key = ?').run(key);
  }
}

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

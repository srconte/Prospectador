import Anthropic from '@anthropic-ai/sdk';
import { getSetting } from './settings.js';
import { displayCompany, firstName } from './templates.js';
import { db, nowStr } from './db.js';

/** Modelos que podem ser escolhidos no painel (preço em US$ por milhão de tokens). */
export const AI_MODELS = {
  'claude-opus-5-5': { label: 'Claude Opus 5.5 (melhor qualidade)', in: 4, out: 20, fallback: true },
  'claude-sonnet-5-5': { label: 'Claude Sonnet 5.5 (equilibrado)', in: 2, out: 10, fallback: true },
  'claude-haiku-5-5': { label: 'Claude Haiku 5.5 (mais barato)', in: 0.1, out: 0.5, fallback: false },
};
const DEFAULT_MODEL = 'claude-opus-5-5';

export function currentModel() {
  const m = getSetting('ia_modelo') || process.env.AI_MODEL || DEFAULT_MODEL;
  return AI_MODELS[m] ? m : DEFAULT_MODEL;
}

function priceOf(model) {
  const key = Object.keys(AI_MODELS).find((k) => String(model || '').startsWith(k));
  return AI_MODELS[key] || AI_MODELS[DEFAULT_MODEL];
}

function recordUsage(leadId, response) {
  const u = response.usage || {};
  const input = (u.input_tokens || 0) + (u.cache_creation_input_tokens || 0) + (u.cache_read_input_tokens || 0);
  const output = u.output_tokens || 0;
  const p = priceOf(response.model);
  const cost = (input * p.in + output * p.out) / 1e6;
  db.prepare('INSERT INTO ai_usage (lead_id, model, input_tokens, output_tokens, cost_usd, created_at) VALUES (?, ?, ?, ?, ?, ?)')
    .run(leadId ?? null, response.model || '', input, output, cost, nowStr());
}

/** Uso da IA: hoje e no mês atual. */
export function aiUsageStats() {
  const now = new Date();
  const today = nowStr(now).slice(0, 10);
  const month = today.slice(0, 7);
  const q = (prefix) => db.prepare('SELECT COUNT(*) n, COALESCE(SUM(cost_usd), 0) usd FROM ai_usage WHERE created_at LIKE ?').get(`${prefix}%`);
  const d = q(today);
  const m = q(month);
  return { todayCalls: d.n, todayUsd: d.usd, monthCalls: m.n, monthUsd: m.usd };
}

export function aiAvailable() {
  return Boolean(process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN);
}

let client = null;
function getClient() {
  if (!client) client = new Anthropic();
  return client;
}

export const INTENTS = [
  'interessado', // demonstrou interesse / quer saber mais
  'escolheu_horario', // escolheu (ou confirmou) um horário da lista
  'duvida', // fez uma pergunta
  'nao_e_responsavel', // não é o dono/responsável
  'sem_interesse', // não quer agora
  'pediu_para_parar', // pediu para não receber mais mensagens
  'pediu_humano', // assunto que a IA não deve tratar (preço fechado, contrato, reclamação...)
  'resposta_automatica', // robô/URA/mensagem de ausência do provedor: não responder
  'indicou_contato', // passou o telefone do dono/responsável
  'outro',
];

const SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['intent', 'reply', 'slot_id', 'contact_name', 'handoff', 'summary', 'referral_phone', 'referral_name', 'referrer_name', 'referral_company'],
  properties: {
    intent: { type: 'string', enum: INTENTS },
    reply: { type: 'string', description: 'Mensagem de WhatsApp a enviar ao lead. Vazio se não deve responder.' },
    slot_id: { type: 'string', description: 'ID "YYYY-MM-DD HH:MM" do horário escolhido pelo lead, ou vazio.' },
    contact_name: { type: 'string', description: 'Primeiro nome do interlocutor se ele se apresentou, ou vazio.' },
    handoff: { type: 'boolean', description: 'true se o dono precisa assumir a conversa.' },
    summary: { type: 'string', description: 'Resumo curto (1 frase) da situação para o CRM.' },
    referral_phone: { type: 'string', description: 'Telefone (com DDD) do dono/responsável que a pessoa indicou na conversa, ou vazio.' },
    referral_name: { type: 'string', description: 'Nome da pessoa indicada (dono/gerente), ou vazio.' },
    referrer_name: { type: 'string', description: 'Primeiro nome de quem passou a indicação (ex.: o atendente), ou vazio.' },
    referral_company: { type: 'string', description: 'Nome do provedor da pessoa indicada SE for OUTRA empresa (dono indicando outro dono). Vazio se for da mesma empresa.' },
  },
};

function buildSystem(lead) {
  const DONO = lead?.contato_nome ? `${lead.contato_nome}` : 'nome desconhecido';
  return `Você é ${getSetting('meu_nome')}, da ${getSetting('empresa_nome')}, conversando pelo WhatsApp com um possível cliente (dono ou gestor de um provedor de internet). Escreva como uma pessoa real escreveria no WhatsApp, em português do Brasil.

SOBRE A EMPRESA E A OFERTA:
${getSetting('contexto_oferta')}

LINKS DA E10 (para credibilidade):
- Site: ${getSetting('site_url') || '(não informado)'}
- Instagram: ${getSetting('instagram_url') || '(não informado)'}
Envie um link só quando ajudar: se perguntarem quem somos / pedirem mais informações, ou quando um atendente precisar repassar ao dono. No máximo um link por mensagem e nunca repita um link já enviado.
Ao ENCERRAR a conversa (sem interesse, reunião agendada ou contato indicado), NÃO coloque links nem peça para seguir: o sistema manda logo depois uma mensagem com o site e o Instagram.

PRIORIDADE Nº 1: FALAR COM O DONO
O decisor é o DONO/sócio do provedor (no cadastro: ${DONO}). Muitas vezes o número cai no atendimento, suporte, financeiro ou num vendedor.
- Se quem responde NÃO é o dono, o objetivo da conversa passa a ser conseguir o WhatsApp do dono (ou do sócio que cuida do comercial). Peça de forma simples e educada, explicando em 1 frase o motivo (ex.: "é sobre treinamento da equipe comercial, assunto para o dono"). Não tente vender para o atendente.
- Se não puderem passar o número, peça para repassar o recado ao dono junto com o site, e agradeça.
- Se quem responde É o dono/sócio, siga para entender o cenário e agendar.

COMO CONDUZIR:
- Objetivo: entender rapidamente a situação comercial do provedor e AGENDAR uma conversa de diagnóstico (vídeo chamada) usando os horários livres informados.
- Mensagens curtas (1 a 3 frases), tom cordial e direto, no máximo 1 emoji ocasional. Nada de listas, negrito ou textão.
- Uma pergunta por mensagem. Não repita informações já ditas na conversa.
- Se a pessoa demonstrar interesse, ofereça 2 ou 3 horários da lista (use o texto legível, ex.: "terça (12/03) às 10h").
- Se a pessoa escolher um horário da lista, preencha slot_id com o ID exato e confirme o agendamento na resposta.
- Se ela sugerir um horário que não está na lista, ofereça os horários livres mais próximos; só preencha slot_id se o horário estiver na lista.
- Se não for o responsável, pergunte com educação quem é o responsável e o melhor contato.
- PEDIR INDICAÇÃO: se você está falando com o DONO/sócio ou gerente e a conversa está terminando (reunião confirmada ou sem interesse), pergunte UMA vez, de forma leve, se ele conhece outro dono de provedor da região que esteja com desafio na equipe de vendas. Se ele passar nome e telefone de outra empresa: intent indicou_contato, preencha referral_phone, referral_name, referrer_name (o nome dele) e referral_company (o provedor indicado), e agradeça. Não insista se ele não quiser.
- Se a pessoa passar o telefone (ou cartão de contato) do dono/gerente/responsável: intent indicou_contato, preencha referral_phone, referral_name e referrer_name, e responda só agradecendo de forma curta (ex.: "Obrigado, Gabriel! Vou falar com o Tony. Bom trabalho!"). O sistema manda a mensagem para o contato indicado sozinho. Se ela só disse que VAI mandar o contato, agradeça e aguarde (reply curto ou vazio).
- Se disser que não tem interesse agora: agradeça, deixe a porta aberta e encerre (intent sem_interesse).
- Se pedir para não receber mensagens: peça desculpas pelo incômodo, confirme que não vai mais mandar (intent pediu_para_parar).
- Nunca invente preços, números, cases ou promessas. Preço: depende do tamanho do provedor e é apresentado no diagnóstico.
- Se o lead mandou áudio, imagem ou documento, diga com naturalidade que no momento não consegue ouvir/abrir e peça um resumo por texto.
- Se for reclamação, assunto jurídico, negociação de contrato ou algo que você não sabe responder com segurança: handoff=true e responda algo curto como "Vou verificar e já te retorno".
- Muitos provedores têm robô de atendimento no WhatsApp. Se as últimas mensagens do LEAD forem automáticas (menu "digite 1/2/3", protocolo, horário de atendimento, "aguarde um atendente", mensagem de ausência), NÃO converse com o robô: use intent resposta_automatica e reply vazio. Mensagens marcadas como (automática) na conversa já foram identificadas como robô.
- Se a última mensagem do lead não exige resposta (ex.: "ok", "obrigado", "👍" depois de já confirmado), deixe reply vazio.
- Nunca diga que é uma IA ou robô. Se perguntarem diretamente, diga que é o assistente do ${getSetting('meu_nome')} e que ele participa da reunião.

Responda somente no formato JSON pedido.`;
}

function buildUser({ lead, history, slots, meeting }) {
  const fmtHist = history
    .map((m) => `[${m.created_at.slice(5, 16)}] ${m.direction === 'in' ? (m.kind === 'bot' ? 'LEAD (automática)' : 'LEAD') : 'VOCÊ'}: ${m.body}`)
    .join('\n');
  const slotLines = slots.length ? slots.map((s) => `- ${s.id} => ${s.label}`).join('\n') : '(nenhum horário livre no momento: diga que vai verificar a agenda e já retorna, handoff=true)';
  const now = new Date();
  return `AGORA: ${now.toLocaleString('pt-BR', { weekday: 'long', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}

DADOS DO LEAD:
- Provedor: ${displayCompany(lead)} (${lead.empresa || ''})
- Cidade: ${lead.cidade || '?'}/${lead.uf || '?'}
- Clientes de banda larga (Anatel): ${lead.acessos ?? 'desconhecido'}
- Nome do sócio/contato no cadastro: ${lead.contato_nome || 'desconhecido'} (pode não ser quem está respondendo)
${lead.origem === 'conversa_manual' ? `- Esta conversa foi INICIADA PELO PRÓPRIO ${getSetting('meu_nome').toUpperCase()} (contato dele). Continue exatamente de onde ele parou, no mesmo tom, sem se reapresentar.` : ''}
${lead.ia_instrucao ? `- INSTRUÇÃO DO ${getSetting('meu_nome').toUpperCase()} PARA ESTA CONVERSA (siga com prioridade): ${lead.ia_instrucao}` : ''}
${lead.tipo_numero === 'empresa' ? '- Este número é um WhatsApp de EMPRESA (provavelmente o atendimento): o objetivo é chegar no dono.' : lead.tipo_numero === 'pessoal' ? '- Este número é um WhatsApp PESSOAL (pode ser o próprio dono): confirme com quem fala.' : ''}
${lead.indicado_empresa ? `- INDICADO POR OUTRO DONO: ${lead.indicado_por} da ${lead.indicado_empresa} indicou este contato.` : ''}
${lead.indicado_por && !lead.indicado_empresa ? `- Contato INDICADO: ${lead.indicado_por} (da própria empresa) passou este número como o responsável pelo comercial.` : ''}
${meeting ? `- JÁ EXISTE REUNIÃO AGENDADA: ${meeting}. Se o lead quiser remarcar, ofereça novos horários e preencha slot_id com o novo horário escolhido.` : ''}

HORÁRIOS LIVRES (ID => texto):
${slotLines}

CONVERSA ATÉ AGORA:
${fmtHist}

Decida a próxima ação e escreva a resposta para a última mensagem do LEAD.`;
}

/**
 * Analisa a conversa e devolve a próxima ação.
 * @returns {Promise<{intent:string, reply:string, slot_id:string, contact_name:string, handoff:boolean, summary:string}>}
 */
export async function decideReply(ctx) {
  if (!aiAvailable()) return ruleBased(ctx);
  try {
    const model = currentModel();
    const params = {
      model,
      max_tokens: 16000,
      // conversa curta de WhatsApp: esforço baixo gasta menos tokens
      output_config: { effort: 'low', format: { type: 'json_schema', schema: SCHEMA } },
      system: buildSystem(ctx.lead),
      messages: [{ role: 'user', content: buildUser(ctx) }],
    };
    if (AI_MODELS[model].fallback) Object.assign(params, { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' });
    const response = await getClient().beta.messages.create(params);
    try {
      recordUsage(ctx.lead?.id, response);
    } catch (e) {
      console.error('IA: falha ao registrar uso', e.message);
    }
    if (response.stop_reason === 'refusal' || response.stop_reason === 'max_tokens') {
      return { ...ruleBased(ctx), handoff: true, summary: `IA não respondeu (${response.stop_reason}).` };
    }
    const text = response.content.filter((b) => b.type === 'text').map((b) => b.text).join('');
    const out = JSON.parse(text);
    if (!INTENTS.includes(out.intent)) out.intent = 'outro';
    return out;
  } catch (err) {
    if (err instanceof Anthropic.AuthenticationError) console.error('IA: chave ANTHROPIC_API_KEY inválida');
    else if (err instanceof Anthropic.RateLimitError) console.error('IA: limite de uso atingido');
    else if (err instanceof Anthropic.APIError) console.error(`IA: erro da API ${err.status}: ${err.message}`);
    else console.error('IA: erro', err);
    return { ...ruleBased(ctx), handoff: true, summary: 'Falha ao chamar a IA; responda manualmente.' };
  }
}

const STOP_RE = /\b(n[aã]o (tenho|temos) interesse|sem interesse|pare|parar|para de|remove|remover|sair da lista|n[aã]o me (mande|envie|chame)|descadastr|spam|bloque)/i;

/** Sem IA configurada: só trata pedidos de parada e avisa o dono. */
function ruleBased({ history }) {
  const last = [...history].reverse().find((m) => m.direction === 'in');
  const text = last?.body || '';
  if (STOP_RE.test(text)) {
    return {
      intent: 'pediu_para_parar',
      reply: 'Sem problemas, desculpe o incômodo! Não vou mais te enviar mensagens. Abraço!',
      slot_id: '',
      contact_name: '',
      handoff: false,
      summary: 'Pediu para não receber mensagens.',
      referral_phone: '',
      referral_name: '',
      referrer_name: '',
      referral_company: '',
    };
  }
  return { intent: 'outro', reply: '', slot_id: '', contact_name: '', handoff: true, summary: 'Lead respondeu. Assuma a conversa.', referral_phone: '', referral_name: '', referrer_name: '', referral_company: '' };
}

export function leadLabel(lead) {
  const nome = firstName(lead.contato_nome);
  if (!lead.empresa && !lead.nome_fantasia) return lead.contato_nome || lead.telefone || `contato #${lead.id}`;
  return `${displayCompany(lead)}${nome ? ` (${nome})` : ''}`;
}

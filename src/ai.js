import Anthropic from '@anthropic-ai/sdk';
import { getSetting } from './settings.js';
import { displayCompany, firstName } from './templates.js';

const MODEL = process.env.AI_MODEL || 'claude-opus-5-5';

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
  'outro',
];

const SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['intent', 'reply', 'slot_id', 'contact_name', 'handoff', 'summary'],
  properties: {
    intent: { type: 'string', enum: INTENTS },
    reply: { type: 'string', description: 'Mensagem de WhatsApp a enviar ao lead. Vazio se não deve responder.' },
    slot_id: { type: 'string', description: 'ID "YYYY-MM-DD HH:MM" do horário escolhido pelo lead, ou vazio.' },
    contact_name: { type: 'string', description: 'Primeiro nome do interlocutor se ele se apresentou, ou vazio.' },
    handoff: { type: 'boolean', description: 'true se o dono precisa assumir a conversa.' },
    summary: { type: 'string', description: 'Resumo curto (1 frase) da situação para o CRM.' },
  },
};

function buildSystem() {
  return `Você é ${getSetting('meu_nome')}, da ${getSetting('empresa_nome')}, conversando pelo WhatsApp com um possível cliente (dono ou gestor de um provedor de internet). Escreva como uma pessoa real escreveria no WhatsApp, em português do Brasil.

SOBRE A EMPRESA E A OFERTA:
${getSetting('contexto_oferta')}

COMO CONDUZIR:
- Objetivo: entender rapidamente a situação comercial do provedor e AGENDAR uma conversa de diagnóstico (vídeo chamada) usando os horários livres informados.
- Mensagens curtas (1 a 3 frases), tom cordial e direto, no máximo 1 emoji ocasional. Nada de listas, negrito ou textão.
- Uma pergunta por mensagem. Não repita informações já ditas na conversa.
- Se a pessoa demonstrar interesse, ofereça 2 ou 3 horários da lista (use o texto legível, ex.: "terça (12/03) às 10h").
- Se a pessoa escolher um horário da lista, preencha slot_id com o ID exato e confirme o agendamento na resposta.
- Se ela sugerir um horário que não está na lista, ofereça os horários livres mais próximos; só preencha slot_id se o horário estiver na lista.
- Se não for o responsável, pergunte com educação quem é o responsável e o melhor contato.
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
    const response = await getClient().beta.messages.create({
      model: MODEL,
      max_tokens: 16000,
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      output_config: { effort: 'medium', format: { type: 'json_schema', schema: SCHEMA } },
      system: buildSystem(),
      messages: [{ role: 'user', content: buildUser(ctx) }],
    });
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
    };
  }
  return { intent: 'outro', reply: '', slot_id: '', contact_name: '', handoff: true, summary: 'Lead respondeu. Assuma a conversa.' };
}

export function leadLabel(lead) {
  const nome = firstName(lead.contato_nome);
  return `${displayCompany(lead)}${nome ? ` (${nome})` : ''}`;
}

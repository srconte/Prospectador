/**
 * Detecta respostas automáticas (robôs/URA de atendimento, mensagens de ausência
 * do WhatsApp Business) sem usar a IA, para não gastar tokens respondendo robôs.
 */

const norm = (s) =>
  String(s || '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase();

// Sinais fortes: basta um
const STRONG = [
  /\b(digite|tecle|responda com|envie|escolha|selecione|informe)\b[^\n]{0,40}\b(\d|o numero|a opcao|uma das opcoes|opcao)/,
  /\bopcao\s*\d/,
  /\bprotocolo\b[^\n]{0,25}(\d{4,}|:|n[ºo°]|#)/,
  /\b(mensagem|resposta) automatica\b/,
  /\batendimento (automatico|automatizado|virtual)\b/,
  /\b(assistente|atendente|agente) virtual\b/,
  /\bcentral de (atendimento|relacionamento)\b/,
  /\b(estamos|vamos|irei|vou) (te |lhe )?transferi(ndo|r)\b|\btransferindo (voce|seu atendimento|a conversa)\b/,
  /\biniciou o atendimento\b|\batendimento (foi )?(iniciado|encerrado|finalizado)\b/,
  /\bainda (esta|estas|continua) (ai|por ai|online)\b/,
  /\b(encerrad[oa]|finalizad[oa]) por inatividade\b/,
  /\bchat ?bot\b/,
  /\bsou (o|a) (robo|bot|assistente)\b/,
  /\b(voce esta|esta) na fila\b|\bposicao na fila\b/,
  /\bum de nossos (atendentes|consultores|colaboradores)\b/,
  /\b(em breve|logo|assim que possivel) (um|uma|nosso|nossa|o|a) (atendente|consultor|colaborador|equipe)/,
  /\baguarde\b[^\n]{0,30}\b(atendente|atendimento|retorno|ser atendido)/,
  /\b(fora do|nosso) horario de atendimento\b/,
  /\bno momento (nao estamos|estamos fora|nao podemos)/,
  /\bpara (2a|segunda) via\b|\b2a via (do )?boleto\b/,
  /\bmenu (principal|inicial)\b|\bvoltar ao menu\b/,
];

// Sinais fracos: precisam de dois, ou de um + resposta instantânea
const WEAK = [
  /\b(seja|sejam) bem[- ]?vind[oa]s?\b/,
  /\bhorario de atendimento\b|\b(segunda|seg)\.? a (sexta|sex)\b/,
  /\b(financeiro|suporte tecnico|suporte|comercial|cancelamento)\b[^\n]{0,15}\n/,
  /\bobrigad[oa] (pelo|por) (seu )?contato\b|\bagradecemos (o|seu) contato\b/,
  /\bretornaremos\b|\bresponderemos\b/,
  /\bcomo (posso|podemos) (te |lhe )?ajudar\b/,
  /https?:\/\//,
];

function numberedItems(text) {
  const lines = text.split('\n');
  const n = lines.filter((l) => /^\s*[*_]?\s*\d{1,2}\s*[*_]?\s*[-–—).:️⃣]/.test(l)).length;
  const keycaps = (text.match(/[0-9]️?⃣/g) || []).length;
  return Math.max(n, keycaps);
}

/**
 * @param {string} text mensagem recebida
 * @param {{ secondsSinceOurMessage?: number|null }} ctx
 * @returns {{ bot: boolean, reason: string }}
 */
export function detectBot(text, { secondsSinceOurMessage = null } = {}) {
  const t = norm(text);
  if (!t.trim()) return { bot: false, reason: '' };
  for (const re of STRONG) if (re.test(t)) return { bot: true, reason: `padrão: ${re.source.slice(0, 40)}` };
  if (numberedItems(text) >= 3) return { bot: true, reason: 'menu numerado' };
  const weak = WEAK.filter((re) => re.test(t)).length;
  const instant = secondsSinceOurMessage != null && secondsSinceOurMessage < 15;
  if (weak >= 2) return { bot: true, reason: 'vários sinais de mensagem automática' };
  if (weak >= 1 && instant) return { bot: true, reason: 'resposta instantânea com texto padrão' };
  if (instant && text.length > 180) return { bot: true, reason: 'resposta longa instantânea' };
  return { bot: false, reason: '' };
}

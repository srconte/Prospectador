/**
 * Navega menus de robôs de atendimento dos provedores SEM usar IA:
 * escolhe "Comercial" / "Vendas" / "Falar com atendente" e responde perguntas
 * simples (nome, assunto, se é cliente) para chegar numa pessoa.
 */

const norm = (s) =>
  String(s || '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase();

/** Opções do menu: [{ key: '3', label: 'Comercial' }] ou, para botões/listas, key = texto. */
export function parseOptions(text) {
  const out = [];
  for (const raw of String(text || '').split('\n')) {
    const line = raw.replace(/[*_~]/g, '').trim();
    // 1 - Financeiro | 1) Suporte | [1] Comercial | 1️⃣ Vendas | *1* Outros | Opção 1: ...
    let m = /^(?:op[cç][aã]o\s*)?\[?(\d{1,2})(?:\s*️?⃣)?\]?(?:\s*[-–—).:=]\s*|\s+)(.{2,80})$/i.exec(line);
    if (m && /[a-zà-ú]/i.test(m[2])) {
      out.push({ key: m[1], label: m[2].trim() });
      continue;
    }
    m = /^[•●▪◦>-]\s*(.{2,80})$/.exec(line);
    if (m) out.push({ key: m[1].trim(), label: m[1].trim() });
  }
  return out.length >= 2 ? out : [];
}

// em ordem de preferência: comercial/vendas, depois "falar com pessoa", depois "outros assuntos"
const PREFS = [
  /\b(comercial|vendas?|contrat|assin(ar|atura)|seja (nosso )?cliente|quero ser cliente|novo cliente|nao sou cliente|ainda nao sou|planos?)\b/,
  /\b(falar com (um |uma |o |a )?(atendente|pessoa|humano|consultor|colaborador)|atendimento humano|atendente|consultor)\b/,
  /\b(outros?( assuntos)?|outras? (opcoes|duvidas|solicitacoes)|demais assuntos|diretoria|administra|gerencia|parcerias?|fornecedor)\b/,
];
const AVOID = /\b(suporte|tecnico|financeiro|boleto|2a via|segunda via|fatura|cancel|sem (sinal|internet)|lentid|reparo|pix|pagamento)\b/;

export function pickOption(options) {
  for (const re of PREFS) {
    const hit = options.find((o) => re.test(norm(o.label)) && !AVOID.test(norm(o.label)));
    if (hit) return hit;
  }
  return null;
}

/** Resposta para perguntas abertas do robô (sem menu). */
export function freeTextAnswer(text, { meuNome, minhaEmpresa, dono }) {
  const t = norm(text);
  if (/\b(ja e|voce e|e) (nosso )?cliente\b|\bcliente (da|de nossa|nosso)\b.*\?/.test(t) && !/cpf|cnpj/.test(t)) {
    return `Não sou cliente. É um assunto comercial, preciso falar com o ${dono}.`;
  }
  if (/\b(cpf|cnpj|codigo do cliente|numero do contrato|contrato)\b/.test(t)) {
    return `Não sou cliente. É um assunto comercial: preciso falar com o ${dono}.`;
  }
  if (/\b(seu nome|nome completo|com quem (eu )?falo|quem (esta|e que esta) falando|qual (e )?o seu nome|me informe (o )?seu nome|digite (o )?seu nome)\b/.test(t)) {
    return `${meuNome}, da ${minhaEmpresa}.`;
  }
  if (/\b(assunto|motivo|descreva|como (podemos|posso) (te |lhe )?ajudar|em que (podemos|posso) (te |lhe )?ajudar|qual (a |sua )?(duvida|solicitacao|necessidade)|digite sua (mensagem|duvida))\b/.test(t)) {
    return `Gostaria de falar com o ${dono} sobre o treinamento da equipe de vendas. É um assunto comercial.`;
  }
  return null;
}

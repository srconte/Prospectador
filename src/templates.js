import { getSetting } from './settings.js';

const SMALL_WORDS = new Set(['da', 'de', 'do', 'das', 'dos', 'e']);

export function titleCase(s) {
  return String(s || '')
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .map((w, i) => (i > 0 && SMALL_WORDS.has(w) ? w : w.charAt(0).toUpperCase() + w.slice(1)))
    .join(' ');
}

export function firstName(fullName) {
  const first = String(fullName || '').trim().split(/\s+/)[0];
  if (!first || first.length < 2) return '';
  return titleCase(first);
}

/** Nome "bonito" da empresa: prefere nome fantasia, remove LTDA/ME/EIRELI etc. */
export function displayCompany(lead) {
  let name = lead.nome_fantasia || lead.empresa || '';
  name = name.replace(/\b(LTDA|ME|EPP|EIRELI|S\/?A|S\.A\.?|SOCIEDADE LIMITADA|MEI)\b\.?/gi, '');
  name = name.replace(/\s+-\s*$/, '').replace(/[\s,.-]+$/, '').trim();
  if (name === name.toUpperCase()) name = titleCase(name);
  return name || 'sua empresa';
}

function greeting(d = new Date()) {
  const h = d.getHours();
  if (h < 12) return 'Bom dia';
  if (h < 18) return 'Boa tarde';
  return 'Boa noite';
}

/** Escolhe aleatoriamente entre variações [[a|b|c]]. */
function spin(text) {
  return text.replace(/\[\[([^\]]+)\]\]/g, (_, opts) => {
    const parts = opts.split('|');
    return parts[Math.floor(Math.random() * parts.length)];
  });
}

export function pickVariant(templateBlock) {
  const variants = String(templateBlock || '')
    .split(/\n-{3,}\n/)
    .map((s) => s.trim())
    .filter(Boolean);
  if (!variants.length) return '';
  return variants[Math.floor(Math.random() * variants.length)];
}

export function render(template, lead, extra = {}) {
  const nome = firstName(lead.contato_nome);
  const cidade = lead.cidade ? titleCase(lead.cidade) : '';
  const vars = {
    saudacao: greeting(),
    saudacao_min: greeting().toLowerCase(),
    nome,
    nome_virgula: nome ? `, ${nome}` : '',
    nome_ou_oi: nome || 'Oi',
    empresa: displayCompany(lead),
    cidade: cidade,
    cidade_ou_regiao: cidade ? `${cidade} e região` : 'a sua região',
    uf: lead.uf || '',
    meu_nome: getSetting('meu_nome'),
    minha_empresa: getSetting('empresa_nome'),
    ...extra,
  };
  const out = spin(template).replace(/\{(\w+)\}/g, (m, k) => (k in vars ? String(vars[k]) : m));
  return out.replace(/[ \t]+/g, ' ').replace(/ ([,.!?])/g, '$1').trim();
}

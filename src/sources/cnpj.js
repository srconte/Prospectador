import { onlyDigits, normalizeBR, isMobile } from '../phone.js';
import { titleCase } from '../templates.js';

/**
 * Consulta dados públicos de CNPJ (telefone, e-mail, sócios).
 * 1º BrasilAPI (gratuita), 2º publica.cnpj.ws (gratuita, 3 consultas/min).
 */
export async function lookupCnpj(cnpjRaw) {
  const cnpj = onlyDigits(cnpjRaw).padStart(14, '0');
  if (cnpj.length !== 14) throw new Error('CNPJ inválido');

  try {
    const r = await fetch(`https://brasilapi.com.br/api/cnpj/v1/${cnpj}`, {
      headers: { 'User-Agent': 'prospectador-crm/1.0', Accept: 'application/json' },
      signal: AbortSignal.timeout(20000),
    });
    if (r.status === 404) return null;
    if (r.ok) return fromBrasilApi(await r.json());
  } catch {
    /* tenta o próximo */
  }

  const r2 = await fetch(`https://publica.cnpj.ws/cnpj/${cnpj}`, {
    headers: { 'User-Agent': 'prospectador-crm/1.0', Accept: 'application/json' },
    signal: AbortSignal.timeout(20000),
  });
  if (r2.status === 404) return null;
  if (r2.status === 429) throw new Error('Limite de consultas de CNPJ atingido, tentando depois');
  if (!r2.ok) throw new Error(`Consulta CNPJ falhou (${r2.status})`);
  return fromCnpjWs(await r2.json());
}

function pickOwner(socios) {
  if (!Array.isArray(socios) || !socios.length) return null;
  const pref = socios.find((s) => /administrador|s[óo]cio-administrador|titular|presidente|diretor/i.test(s.qual || '')) || socios[0];
  return pref?.nome ? titleCase(pref.nome) : null;
}

function sortPhones(list) {
  const uniq = [...new Set(list.map(normalizeBR).filter(Boolean))];
  return uniq.sort((a, b) => Number(isMobile(b)) - Number(isMobile(a)));
}

function fromBrasilApi(j) {
  const phones = sortPhones([j.ddd_telefone_1, j.ddd_telefone_2]);
  return {
    empresa: j.razao_social || null,
    nome_fantasia: j.nome_fantasia || null,
    email: (j.email || '').toLowerCase() || null,
    cidade: j.municipio ? titleCase(j.municipio) : null,
    uf: j.uf || null,
    situacao: j.descricao_situacao_cadastral || null,
    contato_nome: pickOwner((j.qsa || []).map((s) => ({ nome: s.nome_socio, qual: s.qualificacao_socio }))),
    telefones: phones,
  };
}

function fromCnpjWs(j) {
  const e = j.estabelecimento || {};
  const phones = sortPhones([`${e.ddd1 || ''}${e.telefone1 || ''}`, `${e.ddd2 || ''}${e.telefone2 || ''}`]);
  return {
    empresa: j.razao_social || null,
    nome_fantasia: e.nome_fantasia || null,
    email: (e.email || '').toLowerCase() || null,
    cidade: e.cidade?.nome ? titleCase(e.cidade.nome) : null,
    uf: e.estado?.sigla || null,
    situacao: e.situacao_cadastral || null,
    contato_nome: pickOwner((j.socios || []).map((s) => ({ nome: s.nome, qual: s.qualificacao_socio?.descricao }))),
    telefones: phones,
  };
}

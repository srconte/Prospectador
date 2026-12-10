import { parse } from 'csv-parse/sync';
import { db, insertLead, logActivity } from '../db.js';
import { onlyDigits, normalizeBR } from '../phone.js';
import { titleCase } from '../templates.js';

const norm = (s) =>
  String(s || '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');

const ALIASES = {
  empresa: ['empresa', 'razaosocial', 'provedor', 'nome', 'nomeempresa'],
  nome_fantasia: ['nomefantasia', 'fantasia'],
  cnpj: ['cnpj'],
  telefone: ['whatsapp', 'telefone', 'celular', 'fone', 'tel', 'phone', 'contatotelefone'],
  contato_nome: ['contato', 'nomecontato', 'responsavel', 'dono', 'socio', 'proprietario'],
  cidade: ['cidade', 'municipio'],
  uf: ['uf', 'estado'],
  email: ['email', 'e-mail'],
  acessos: ['acessos', 'clientes'],
  notes: ['obs', 'observacao', 'observacoes', 'notas'],
};

/** Importa CSV (separador ; ou ,). Retorna { importados, ignorados }. */
export function importCsv(buffer) {
  let text;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(buffer);
  } catch {
    text = new TextDecoder('windows-1252').decode(buffer);
  }
  text = text.replace(/^﻿/, '');
  const firstLine = text.split(/\r?\n/)[0];
  const delimiter = (firstLine.match(/;/g) || []).length >= (firstLine.match(/,/g) || []).length ? ';' : ',';
  const rows = parse(text, { delimiter, columns: true, skip_empty_lines: true, relax_column_count: true, trim: true });

  const existingCnpj = new Set(db.prepare('SELECT cnpj FROM leads WHERE cnpj IS NOT NULL').all().map((r) => r.cnpj));
  const existingTel = new Set(db.prepare('SELECT telefone FROM leads WHERE telefone IS NOT NULL').all().map((r) => r.telefone));

  let importados = 0;
  let ignorados = 0;
  const tx = db.transaction(() => {
    for (const row of rows) {
      const lead = {};
      for (const [col, val] of Object.entries(row)) {
        if (val == null || String(val).trim() === '') continue;
        const n = norm(col);
        for (const [field, aliases] of Object.entries(ALIASES)) {
          if (lead[field] == null && aliases.some((a) => n === a)) lead[field] = val;
        }
      }
      if (lead.cnpj) lead.cnpj = onlyDigits(lead.cnpj).padStart(14, '0');
      if (lead.cnpj && lead.cnpj.length !== 14) lead.cnpj = null;
      if (lead.telefone) lead.telefone = normalizeBR(lead.telefone);
      if (!lead.empresa && !lead.nome_fantasia && !lead.cnpj) {
        ignorados++;
        continue;
      }
      if ((lead.cnpj && existingCnpj.has(lead.cnpj)) || (lead.telefone && existingTel.has(lead.telefone))) {
        ignorados++;
        continue;
      }
      if (lead.uf) lead.uf = lead.uf.toUpperCase().slice(0, 2);
      if (lead.cidade) lead.cidade = titleCase(lead.cidade);
      if (lead.contato_nome) lead.contato_nome = titleCase(lead.contato_nome);
      if (lead.acessos) lead.acessos = Number(onlyDigits(lead.acessos)) || null;
      lead.origem = 'csv';
      // com telefone já pode ser contatado; só com CNPJ passa pelo enriquecimento
      lead.status = lead.telefone ? 'pronto' : 'novo';
      if (lead.telefone) lead.enriched_at = lead.cnpj ? null : 'manual';
      insertLead(lead);
      if (lead.cnpj) existingCnpj.add(lead.cnpj);
      if (lead.telefone) existingTel.add(lead.telefone);
      importados++;
    }
  });
  tx();
  logActivity('importacao', `CSV: ${importados} leads importados, ${ignorados} ignorados`);
  return { importados, ignorados };
}

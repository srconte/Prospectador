/**
 * Importação de provedores a partir dos DADOS ABERTOS da Anatel
 * (conjunto "Acessos - Banda Larga Fixa"), que lista todas as prestadoras
 * com CNPJ, porte, UF, município e quantidade de acessos (clientes).
 *
 * O arquivo é grande (centenas de MB). Ele é baixado uma vez, processado em
 * streaming e o resumo por CNPJ fica salvo em data/anatel-resumo.json.
 */
import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import yauzl from 'yauzl';
import { parse } from 'csv-parse';
import { DATA_DIR, db, insertLead, logActivity } from '../db.js';
import { onlyDigits } from '../phone.js';
import { titleCase } from '../templates.js';

export const ANATEL_URL =
  process.env.ANATEL_URL || 'https://www.anatel.gov.br/dadosabertos/paineis_de_dados/acessos/acessos_banda_larga_fixa.zip';

const ZIP_PATH = path.join(DATA_DIR, 'anatel-banda-larga.zip');
const SUMMARY_PATH = path.join(DATA_DIR, 'anatel-resumo.json');

export const job = { running: false, message: 'Nenhuma importação em andamento.', updatedAt: null };

function setMsg(m) {
  job.message = m;
  job.updatedAt = new Date();
  console.log('[anatel]', m);
}

const norm = (s) =>
  String(s || '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');

export function summaryInfo() {
  if (!fs.existsSync(SUMMARY_PATH)) return null;
  const st = fs.statSync(SUMMARY_PATH);
  try {
    const data = JSON.parse(fs.readFileSync(SUMMARY_PATH, 'utf8'));
    return { total: data.providers.length, period: data.period, generatedAt: st.mtime };
  } catch {
    return null;
  }
}

async function download(url, dest) {
  setMsg('Baixando base da Anatel (pode levar alguns minutos)...');
  const res = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0 prospectador-crm' } });
  if (!res.ok || !res.body) throw new Error(`Download falhou: HTTP ${res.status}`);
  const total = Number(res.headers.get('content-length')) || 0;
  let done = 0;
  let lastLog = 0;
  const tmp = dest + '.part';
  const counter = new TransformStream({
    transform(chunk, ctrl) {
      done += chunk.length;
      if (Date.now() - lastLog > 3000) {
        lastLog = Date.now();
        setMsg(`Baixando base da Anatel: ${(done / 1e6).toFixed(0)} MB${total ? ` de ${(total / 1e6).toFixed(0)} MB` : ''}`);
      }
      ctrl.enqueue(chunk);
    },
  });
  await pipeline(Readable.fromWeb(res.body.pipeThrough(counter)), fs.createWriteStream(tmp));
  fs.renameSync(tmp, dest);
}

function openZip(file) {
  return new Promise((resolve, reject) =>
    yauzl.open(file, { lazyEntries: true, autoClose: false }, (err, zip) => (err ? reject(err) : resolve(zip))),
  );
}

async function listEntries(zip) {
  return new Promise((resolve, reject) => {
    const out = [];
    zip.on('entry', (e) => {
      out.push(e);
      zip.readEntry();
    });
    zip.on('end', () => resolve(out));
    zip.on('error', reject);
    zip.readEntry();
  });
}

function chooseEntry(entries) {
  const csvs = entries.filter((e) => /\.csv$/i.test(e.fileName) && !/dicionario|colunas|readme/i.test(e.fileName));
  if (!csvs.length) throw new Error('Nenhum CSV encontrado no ZIP da Anatel');
  const year = (e) => Math.max(0, ...[...e.fileName.matchAll(/(20\d{2})/g)].map((m) => Number(m[1])));
  csvs.sort((a, b) => year(b) - year(a) || b.uncompressedSize - a.uncompressedSize);
  return csvs[0];
}

async function* decodeStream(stream) {
  let decoder = null;
  for await (const chunk of stream) {
    if (!decoder) {
      try {
        new TextDecoder('utf-8', { fatal: true }).decode(chunk.subarray(0, Math.min(chunk.length, 200000)), { stream: true });
        decoder = new TextDecoder('utf-8');
      } catch {
        decoder = new TextDecoder('windows-1252');
      }
    }
    yield decoder.decode(chunk, { stream: true });
  }
  if (decoder) yield decoder.decode();
}

/** Lê um CSV (stream de bytes) da Anatel e agrega por CNPJ. */
async function aggregate(byteStream) {
  const it = decodeStream(byteStream)[Symbol.asyncIterator]();
  const first = await it.next();
  if (first.done) throw new Error('CSV vazio');
  let head = first.value.replace(/^﻿/, '');
  const firstLine = head.split(/\r?\n/)[0];
  const delimiter = (firstLine.match(/;/g) || []).length >= (firstLine.match(/,/g) || []).length ? ';' : ',';

  async function* rest() {
    yield head;
    for (;;) {
      const n = await it.next();
      if (n.done) return;
      yield n.value;
    }
  }

  const parser = Readable.from(rest()).pipe(
    parse({ delimiter, columns: (h) => h.map(norm), relax_column_count: true, skip_empty_lines: true, trim: true }),
  );

  const providers = new Map();
  let cols = null;
  let rows = 0;
  let maxPeriod = 0;
  for await (const r of parser) {
    if (!cols) {
      const keys = Object.keys(r);
      const find = (...cands) => keys.find((k) => cands.some((c) => k === c)) || keys.find((k) => cands.some((c) => k.includes(c)));
      cols = {
        cnpj: find('cnpj'),
        empresa: find('empresa', 'razaosocial', 'prestadora'),
        grupo: find('grupoeconomico'),
        porte: find('portedaprestadora', 'porte'),
        uf: find('uf', 'siglauf'),
        municipio: find('municipio'),
        acessos: find('acessos', 'quantidade'),
        ano: find('ano'),
        mes: find('mes'),
      };
      if (!cols.cnpj || !cols.acessos) throw new Error(`Colunas inesperadas no CSV da Anatel: ${keys.join(', ')}`);
      setMsg(`Processando CSV (colunas: ${Object.entries(cols).filter(([, v]) => v).map(([k]) => k).join(', ')})...`);
    }
    rows++;
    if (rows % 500000 === 0) setMsg(`Processando CSV: ${(rows / 1e6).toFixed(1)} milhões de linhas lidas...`);

    const cnpj = onlyDigits(r[cols.cnpj]).padStart(14, '0');
    if (cnpj.length !== 14 || /^0+$/.test(cnpj)) continue;
    const period = (Number(r[cols.ano]) || 0) * 100 + (Number(r[cols.mes]) || 0);
    const acessos = Number(String(r[cols.acessos] || '0').replace(/\./g, '').replace(',', '.')) || 0;
    if (period > maxPeriod) maxPeriod = period;

    let p = providers.get(cnpj);
    if (!p) {
      p = { cnpj, empresa: r[cols.empresa] || '', grupo: cols.grupo ? r[cols.grupo] : '', porte: cols.porte ? r[cols.porte] : '', period: 0, acessos: 0, cidades: {} };
      providers.set(cnpj, p);
    }
    if (period > p.period) {
      p.period = period;
      p.acessos = 0;
      p.cidades = {};
      if (cols.porte && r[cols.porte]) p.porte = r[cols.porte];
      if (r[cols.empresa]) p.empresa = r[cols.empresa];
    }
    if (period === p.period) {
      p.acessos += acessos;
      const key = `${r[cols.municipio] || ''}|${r[cols.uf] || ''}`;
      p.cidades[key] = (p.cidades[key] || 0) + acessos;
    }
  }

  const list = [];
  for (const p of providers.values()) {
    // considera só quem ainda aparece nos 12 meses mais recentes da base
    if (maxPeriod && p.period < maxPeriod - 100) continue;
    const [cidadeKey] = Object.entries(p.cidades).sort((a, b) => b[1] - a[1])[0] || [''];
    const [cidade, uf] = cidadeKey.split('|');
    list.push({
      cnpj: p.cnpj,
      empresa: p.empresa,
      grupo: p.grupo,
      porte: p.porte,
      acessos: Math.round(p.acessos),
      cidade: cidade ? titleCase(cidade) : '',
      uf: (uf || '').toUpperCase(),
      municipios: Object.keys(p.cidades).length,
    });
  }
  return { providers: list, period: maxPeriod, rows };
}

/** Gera (ou regera) o resumo a partir do ZIP/CSV local ou baixando da Anatel. */
export async function buildSummary({ filePath = null, forceDownload = false } = {}) {
  let source = filePath;
  if (!source) {
    if (forceDownload || !fs.existsSync(ZIP_PATH)) await download(ANATEL_URL, ZIP_PATH);
    source = ZIP_PATH;
  }
  let result;
  if (/\.zip$/i.test(source) || isZip(source)) {
    const zip = await openZip(source);
    const entries = await listEntries(zip);
    const entry = chooseEntry(entries);
    setMsg(`Lendo ${entry.fileName} (${(entry.uncompressedSize / 1e6).toFixed(0)} MB)...`);
    const stream = await new Promise((resolve, reject) => zip.openReadStream(entry, (err, s) => (err ? reject(err) : resolve(s))));
    result = await aggregate(stream);
    zip.close();
  } else {
    result = await aggregate(fs.createReadStream(source));
  }
  fs.writeFileSync(SUMMARY_PATH, JSON.stringify(result));
  setMsg(`Base processada: ${result.providers.length} prestadoras (${result.rows} linhas, período ${result.period}).`);
  return result;
}

function isZip(file) {
  try {
    const fd = fs.openSync(file, 'r');
    const buf = Buffer.alloc(4);
    fs.readSync(fd, buf, 0, 4, 0);
    fs.closeSync(fd);
    return buf[0] === 0x50 && buf[1] === 0x4b;
  } catch {
    return false;
  }
}

function loadSummary() {
  if (!fs.existsSync(SUMMARY_PATH)) return null;
  return JSON.parse(fs.readFileSync(SUMMARY_PATH, 'utf8'));
}

/**
 * Seleciona provedores do resumo com filtros e cria leads novos.
 * Grandes operadoras (porte "Grande") ficam de fora por padrão.
 */
export function importFromSummary({ ufs = [], minAcessos = 0, maxAcessos = 0, limite = 100, incluirGrandes = false, cidade = '' }) {
  const summary = loadSummary();
  if (!summary) throw new Error('Base da Anatel ainda não processada.');
  const existing = new Set(db.prepare('SELECT cnpj FROM leads WHERE cnpj IS NOT NULL').all().map((r) => r.cnpj));
  const ufSet = new Set(ufs.map((u) => u.toUpperCase()));
  const cidadeNorm = norm(cidade);

  const filtered = summary.providers
    .filter((p) => !existing.has(p.cnpj))
    .filter((p) => incluirGrandes || !/grande/i.test(p.porte || ''))
    .filter((p) => !ufSet.size || ufSet.has(p.uf))
    .filter((p) => !cidadeNorm || norm(p.cidade) === cidadeNorm)
    .filter((p) => !minAcessos || p.acessos >= minAcessos)
    .filter((p) => !maxAcessos || p.acessos <= maxAcessos)
    .sort((a, b) => b.acessos - a.acessos)
    .slice(0, limite);

  const tx = db.transaction(() => {
    for (const p of filtered) {
      insertLead({
        empresa: titleCase(p.empresa),
        cnpj: p.cnpj,
        cidade: p.cidade,
        uf: p.uf,
        acessos: p.acessos,
        porte: p.porte,
        origem: 'anatel',
        status: 'novo',
      });
    }
  });
  tx();
  logActivity('importacao', `${filtered.length} provedores importados da base Anatel`);
  return filtered.length;
}

export async function runAnatelJob(opts) {
  if (job.running) throw new Error('Já existe uma importação em andamento');
  job.running = true;
  try {
    if (opts.rebuild || opts.filePath || !loadSummary()) {
      await buildSummary({ filePath: opts.filePath, forceDownload: opts.forceDownload });
    }
    if (!opts.limite) {
      setMsg(`${job.message} Agora escolha os filtros e clique em "Importar provedores".`);
      return { ok: true, n: 0 };
    }
    const n = importFromSummary(opts);
    setMsg(`Concluído: ${n} novos provedores importados. Eles serão enriquecidos (telefone/sócio) automaticamente.`);
    return { ok: true, n };
  } catch (err) {
    setMsg(`Erro: ${err.message}`);
    logActivity('erro', `Importação Anatel: ${err.message}`);
    return { ok: false, n: 0, error: err.message };
  } finally {
    job.running = false;
    if (opts.filePath && opts.filePath.includes('upload-')) fs.rmSync(opts.filePath, { force: true });
  }
}

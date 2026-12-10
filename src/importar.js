// Importa provedores da Anatel pelo terminal, mostrando o andamento.
// Uso (Docker): docker exec prospectador node src/importar.js --ufs RO,AC --min 300 --max 8000 --limite 50
import { runAnatelJob, job, ANATEL_URL } from './sources/anatel.js';

const args = process.argv.slice(2);
const opt = (name, def) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : def;
};
const flag = (name) => args.includes(`--${name}`);

const opts = {
  ufs: opt('ufs', '').split(',').map((s) => s.trim().toUpperCase()).filter(Boolean),
  cidade: opt('cidade', ''),
  minAcessos: Number(opt('min', 300)),
  maxAcessos: Number(opt('max', 8000)),
  limite: Number(opt('limite', 50)),
  incluirGrandes: flag('grandes'),
  rebuild: flag('rebuild') || flag('download'),
  forceDownload: flag('download'),
  filePath: opt('arquivo', null),
};

console.log(`Fonte: ${opts.filePath || ANATEL_URL}`);
console.log(`Filtros: UFs=${opts.ufs.join(',') || 'todas'} clientes=${opts.minAcessos}-${opts.maxAcessos || '∞'} limite=${opts.limite}`);
await runAnatelJob(opts);
console.log(job.message);
process.exit(/^Erro/.test(job.message) ? 1 : 0);

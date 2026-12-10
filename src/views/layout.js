export function esc(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export const STATUS = {
  novo: { label: 'Novo (buscando dados)', color: '#94a3b8' },
  pronto: { label: 'Pronto p/ contato', color: '#0ea5e9' },
  contatado: { label: 'Mensagem enviada', color: '#6366f1' },
  respondeu: { label: 'Em conversa', color: '#f59e0b' },
  agendado: { label: 'Reunião agendada', color: '#10b981' },
  reuniao: { label: 'Reunião feita', color: '#14b8a6' },
  ganho: { label: 'Fechado ✅', color: '#16a34a' },
  perdido: { label: 'Perdido', color: '#ef4444' },
  invalido: { label: 'Inválido', color: '#64748b' },
};

export function statusBadge(st) {
  const s = STATUS[st] || { label: st, color: '#999' };
  return `<span class="badge" style="background:${s.color}">${esc(s.label)}</span>`;
}

const NAV = [
  ['/', 'Painel'],
  ['/funil', 'Funil'],
  ['/leads', 'Leads'],
  ['/conversas', 'Conversas'],
  ['/agenda', 'Agenda'],
  ['/importar', 'Importar'],
  ['/whatsapp', 'WhatsApp'],
  ['/config', 'Configurações'],
];

export function layout({ title, active = '', body, flash = null, waStatus = null }) {
  const waDot = waStatus
    ? `<a href="/whatsapp" class="wa-pill ${waStatus === 'conectado' || waStatus === 'simulado' ? 'ok' : 'off'}">WhatsApp: ${esc(waStatus)}</a>`
    : '';
  return `<!DOCTYPE html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)} · Prospectador E10</title>
<link rel="stylesheet" href="/static/style.css">
</head>
<body>
<header class="top">
  <div class="brand">Prospectador <span>E10</span></div>
  <nav>${NAV.map(([href, label]) => `<a href="${href}" class="${active === href ? 'active' : ''}">${label}</a>`).join('')}</nav>
  <div class="top-right">${waDot}<a href="/logout" class="muted">Sair</a></div>
</header>
<main>
${flash ? `<div class="flash ${esc(flash.type || 'ok')}">${esc(flash.text)}</div>` : ''}
${body}
</main>
<script src="/static/app.js"></script>
</body>
</html>`;
}

export function loginPage(error) {
  return `<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Entrar · Prospectador E10</title><link rel="stylesheet" href="/static/style.css"></head>
<body class="login"><form method="post" action="/login" class="card login-card">
<h1>Prospectador <span>E10</span></h1>
${error ? `<div class="flash err">${esc(error)}</div>` : ''}
<label>Senha<input type="password" name="senha" autofocus required></label>
<button class="btn primary">Entrar</button></form></body></html>`;
}

export function fmtDate(s) {
  if (!s) return '';
  const [d, t = ''] = String(s).split(' ');
  const [y, m, dd] = d.split('-');
  return `${dd}/${m}${y !== String(new Date().getFullYear()) ? '/' + y : ''} ${t.slice(0, 5)}`.trim();
}

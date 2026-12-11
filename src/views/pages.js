import { esc, STATUS, statusBadge, fmtDate } from './layout.js';
import { formatBR } from '../phone.js';
import { displayCompany } from '../templates.js';

const UFS = ['AC', 'AL', 'AP', 'AM', 'BA', 'CE', 'DF', 'ES', 'GO', 'MA', 'MT', 'MS', 'MG', 'PA', 'PB', 'PR', 'PE', 'PI', 'RJ', 'RN', 'RS', 'RO', 'RR', 'SC', 'SP', 'SE', 'TO'];
const DIAS = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
export const DIAS_LONGOS = ['Domingo', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado'];
/** Nome para mostrar: provedor, ou a pessoa/telefone nas conversas manuais. */
const titleOf = (l) => (l.empresa || l.nome_fantasia ? displayCompany(l) : l.contato_nome || formatBR(l.telefone) || `#${l.id}`);
const usd = (v) => `US$ ${Number(v || 0).toFixed(2).replace('.', ',')}`;

/** Botão pequeno de pausar/retomar o robô de um lead. */
function botButton(l, small = true) {
  return `<form method="post" action="/leads/${l.id}/bot" class="inline-form"><input type="hidden" name="acao" value="${l.bot_active ? 'pausar' : 'retomar'}"><button class="btn ${small ? 'sm' : ''} ${l.bot_active ? '' : 'ok'}" title="${l.bot_active ? 'Parar mensagens automáticas para este contato' : 'Voltar a mandar mensagens automáticas para este contato'}">${l.bot_active ? '⏸ Parar' : '▶ Retomar'}</button></form>`;
}

function ufChecks(name, selected = []) {
  return `<div class="checks">${UFS.map((u) => `<label><input type="checkbox" name="${name}" value="${u}" ${selected.includes(u) ? 'checked' : ''}>${u}</label>`).join('')}</div>`;
}
function dayChecks(name, selected = []) {
  return `<div class="checks">${DIAS.map((d, i) => `<label><input type="checkbox" name="${name}" value="${i}" ${selected.includes(i) ? 'checked' : ''}>${d}</label>`).join('')}</div>`;
}

// ------------------------------------------------------------------ painel
export function dashboardPage({ counts, sentToday, limit, nextSendAt, inWindow, upcoming, activity, ai, wa, prospeccaoAtiva, iaAtiva, usage, budget, maxDay, pausedLeads, replyRate, warnings }) {
  const total = Object.values(counts).reduce((a, b) => a + b, 0);
  return `
<div class="inline" style="justify-content:space-between;margin-bottom:12px">
  <h1 style="margin:0">Painel</h1>
  ${prospeccaoAtiva || iaAtiva
    ? `<form method="post" action="/parar-tudo" class="inline-form"><input type="hidden" name="acao" value="parar"><button class="btn danger" data-confirm="Parar TODAS as mensagens automáticas (1ª mensagem, follow-ups e IA) até você religar?">⛔ Parar tudo</button></form>`
    : `<form method="post" action="/parar-tudo" class="inline-form"><input type="hidden" name="acao" value="ligar"><button class="btn ok">▶ Ligar tudo de novo</button></form>`}
</div>
${!prospeccaoAtiva && !iaAtiva ? '<div class="flash err">⛔ Tudo parado: nenhuma mensagem automática está saindo. Clique em "Ligar tudo de novo" quando quiser voltar.</div>' : ''}
${warnings.map((w) => `<div class="flash warn">${w}</div>`).join('')}
<div class="stats">
  <div class="stat"><b>${sentToday}/${limit}</b><span>1ªs mensagens hoje</span></div>
  <div class="stat"><b>${counts.pronto || 0}</b><span>Leads prontos p/ contato</span></div>
  <div class="stat"><b>${counts.contatado || 0}</b><span>Aguardando resposta</span></div>
  <div class="stat"><b>${counts.respondeu || 0}</b><span>Em conversa</span></div>
  <div class="stat"><b>${counts.agendado || 0}</b><span>Reuniões agendadas</span></div>
  <div class="stat"><b>${replyRate}</b><span>Taxa de resposta</span></div>
  <div class="stat"><b>${counts.ganho || 0}</b><span>Fechados</span></div>
  <div class="stat"><b>${total}</b><span>Total de leads</span></div>
</div>
<div class="grid g2">
  <div class="card">
    <h2>Automação</h2>
    <p>Prospecção automática: <b>${prospeccaoAtiva ? '<span style="color:var(--ok)">LIGADA</span>' : '<span style="color:var(--err)">DESLIGADA</span>'}</b>
      <form method="post" action="/prospeccao/toggle" class="inline-form"><button class="btn sm">${prospeccaoAtiva ? 'Pausar' : 'Ligar'}</button></form></p>
    <p>IA respondendo sozinha: <b>${iaAtiva ? '<span style="color:var(--ok)">LIGADA</span>' : '<span style="color:var(--err)">DESLIGADA</span>'}</b>
      <form method="post" action="/ia/toggle" class="inline-form"><button class="btn sm">${iaAtiva ? 'Pausar' : 'Ligar'}</button></form></p>
    <p>WhatsApp: <b>${esc(wa)}</b> · IA: <b>${ai ? 'configurada' : '<span style="color:var(--warn)">sem chave (respostas vão para você)</span>'}</b>${pausedLeads ? ` · <a href="/leads?robo=pausado">${pausedLeads} contato(s) com robô parado</a>` : ''}</p>
    <p>💰 Gasto da IA: hoje <b>${usd(usage.todayUsd)}</b> (${usage.todayCalls}${maxDay ? `/${maxDay}` : ''} respostas) · no mês <b>${usd(usage.monthUsd)}</b>${budget ? ` de ${usd(budget)}` : ''}</p>
    <p>Janela de envio agora: <b>${inWindow ? 'dentro do horário' : 'fora do horário'}</b><br>
    Próximo envio automático a partir de: <b>${esc(nextSendAt)}</b></p>
    <p class="muted small">Leads "novos" são enriquecidos sozinhos (telefone e sócio pelo CNPJ). Leads "prontos" recebem a 1ª mensagem dentro da janela de envio, com intervalos aleatórios, até o limite diário. Follow-ups saem sozinhos e param quando o lead responde.</p>
    <h3>Próximas reuniões</h3>
    ${upcoming.length ? `<table>${upcoming.map((m) => `<tr><td>${fmtDate(m.start_at)}</td><td><a href="/leads/${m.lead_id}">${esc(displayCompany(m))}</a></td><td>${esc(m.contato_nome || '')}</td></tr>`).join('')}</table>` : '<p class="muted">Nenhuma reunião agendada.</p>'}
  </div>
  <div class="card">
    <h2>Atividade recente</h2>
    <ul class="activity">${activity.map((a) => `<li><span class="muted small">${fmtDate(a.created_at)}</span> ${a.lead_id ? `<a href="/leads/${a.lead_id}">${esc(a.text)}</a>` : esc(a.text)}</li>`).join('') || '<li class="muted">Nada ainda.</li>'}</ul>
  </div>
</div>`;
}

// ------------------------------------------------------------------- funil
const FUNNEL = ['pronto', 'contatado', 'respondeu', 'agendado', 'reuniao', 'ganho', 'perdido'];

export function funnelPage({ byStatus, counts }) {
  const card = (l) => `
<div class="kcard" draggable="true" data-id="${l.id}">
  <a class="t" href="/leads/${l.id}">${esc(displayCompany(l))}</a>
  <div class="m">${esc([l.cidade, l.uf].filter(Boolean).join('/'))}${l.acessos ? ` · ${l.acessos.toLocaleString('pt-BR')} clientes` : ''}</div>
  <div class="m">${esc(l.contato_nome || '')}</div>
  <div class="m">${!l.bot_active ? '<span class="tag warn">robô parado</span>' : ''}${l.followups_sent ? `<span class="tag">follow-up ${l.followups_sent}</span>` : ''}${l.pending_reply_at ? '<span class="tag">IA respondendo</span>' : ''}</div>
  ${['contatado', 'respondeu', 'agendado', 'pronto'].includes(l.status) ? `<div class="m" style="margin-top:4px">${botButton(l)}</div>` : ''}
  ${l.last_body ? `<div class="last">${l.last_dir === 'in' ? '💬 ' : '➡️ '}${esc(l.last_body.slice(0, 110))}</div>` : ''}
</div>`;
  return `
<div class="inline" style="justify-content:space-between;margin-bottom:12px">
  <h1 style="margin:0">Funil de prospecção</h1>
  <div class="muted">Novos (sendo enriquecidos): <a href="/leads?status=novo">${counts.novo || 0}</a> · Inválidos: <a href="/leads?status=invalido">${counts.invalido || 0}</a> · Arraste os cartões para mudar de etapa.</div>
</div>
<div class="kanban">
${FUNNEL.map(
  (st) => `<div class="col"><div class="col-head" style="border-color:${STATUS[st].color}">${STATUS[st].label}<span class="count badge" style="background:${STATUS[st].color}">${counts[st] || 0}</span></div>
  <div class="col-body" data-status="${st}">${(byStatus[st] || []).map(card).join('')}</div></div>`,
).join('')}
</div>`;
}

// ------------------------------------------------------------------- leads
export function leadsPage({ leads, q, status, robo = '', total }) {
  return `
<div class="inline" style="justify-content:space-between;margin-bottom:12px">
  <h1 style="margin:0">Leads <span class="muted small">(${total})</span></h1>
  <a class="btn primary" href="/leads/novo">+ Adicionar lead</a>
</div>
<form class="card inline" method="get">
  <input type="search" name="q" placeholder="Buscar empresa, cidade, contato, telefone, CNPJ" value="${esc(q)}" style="flex:1;min-width:240px;margin:0">
  <select name="robo" style="width:auto;margin:0"><option value="">Robô: todos</option><option value="pausado" ${robo === 'pausado' ? 'selected' : ''}>Robô parado</option><option value="ativo" ${robo === 'ativo' ? 'selected' : ''}>Robô ativo</option></select>
  <select name="status" style="width:auto;margin:0"><option value="">Todos os status</option>${Object.entries(STATUS).map(([k, v]) => `<option value="${k}" ${status === k ? 'selected' : ''}>${v.label}</option>`).join('')}</select>
  <button class="btn">Filtrar</button>
</form>
<div class="card" style="padding:0;overflow-x:auto">
<table>
<tr><th>Empresa</th><th>Cidade</th><th>Contato</th><th>Telefone</th><th>Clientes</th><th>Status</th><th>Robô</th><th>Atualizado</th></tr>
${leads
  .map(
    (l) => `<tr><td><a href="/leads/${l.id}">${esc(titleOf(l))}</a><div class="muted small">${esc(l.empresa || '')}</div></td>
<td>${esc([l.cidade, l.uf].filter(Boolean).join('/'))}</td><td>${esc(l.contato_nome || '')}</td><td>${esc(formatBR(l.telefone))}</td>
<td>${l.acessos ? l.acessos.toLocaleString('pt-BR') : ''}</td><td>${statusBadge(l.status)}${l.invalid_reason ? `<div class="muted small">${esc(l.invalid_reason)}</div>` : ''}</td>
<td>${['invalido', 'perdido', 'ganho'].includes(l.status) ? '' : botButton(l)}</td><td class="muted small">${fmtDate(l.updated_at)}</td></tr>`,
  )
  .join('')}
</table>
${leads.length ? '' : '<p class="muted" style="padding:16px">Nenhum lead encontrado. Vá em <a href="/importar">Importar</a>.</p>'}
</div>`;
}

export function newLeadPage() {
  return `
<h1>Adicionar lead</h1>
<form class="card" method="post" action="/leads" style="max-width:640px">
  <label>Empresa / Provedor<input type="text" name="empresa" required></label>
  <label>Nome do contato (dono)<input type="text" name="contato_nome"></label>
  <label>WhatsApp / Telefone<small>Com DDD. Ex.: (44) 99999-8888</small><input type="text" name="telefone"></label>
  <label>CNPJ<small>Opcional. Se informado sem telefone, buscamos o telefone automaticamente.</small><input type="text" name="cnpj"></label>
  <div class="grid g2"><label>Cidade<input type="text" name="cidade"></label><label>UF<input type="text" name="uf" maxlength="2"></label></div>
  <label>Observações<textarea name="notes"></textarea></label>
  <button class="btn primary">Salvar</button>
</form>`;
}

export function leadPage({ lead, messages, meetings, waReady, simulado, aiOn }) {
  const field = (name, label, val, type = 'text') => `<label>${label}<input type="${type}" name="${name}" value="${esc(val ?? '')}"></label>`;
  return `
<div class="inline" style="justify-content:space-between;margin-bottom:12px">
  <h1 style="margin:0">${esc(titleOf(lead))} ${statusBadge(lead.status)}${lead.origem === 'conversa_manual' ? ' <a class="tag" href="/conversas">conversa sua</a>' : ''}</h1>
  <div class="inline">
    ${lead.status === 'pronto' || lead.status === 'novo' ? `<form method="post" action="/leads/${lead.id}/primeira" class="inline-form"><button class="btn primary" ${waReady ? '' : 'disabled'}>Enviar 1ª mensagem agora</button></form>` : ''}
    ${botButton(lead, false)}
    <form method="post" action="/leads/${lead.id}/recomecar" class="inline-form"><button class="btn" data-confirm="Recomeçar este contato do zero? Ele volta para a fila e recebe a 1ª mensagem de novo (o histórico da conversa continua salvo).">↺ Recomeçar do zero</button></form>
    <form method="post" action="/leads/${lead.id}/excluir" class="inline-form"><button class="btn danger" data-confirm="Excluir este lead e todo o histórico?">Excluir</button></form>
  </div>
</div>
${!lead.bot_active ? '<div class="flash warn">⏸ Robô parado para este contato: nenhuma mensagem automática (follow-up ou IA) vai para ele. Você conduz a conversa. Clique em "▶ Retomar" para a IA voltar a responder.</div>' : ''}
${lead.opt_out ? '<div class="flash err">Este lead pediu para não receber mensagens.</div>' : ''}
<form class="card" method="post" action="/leads/${lead.id}/ia-assumir">
  <div class="inline" style="justify-content:space-between">
    <h2 style="margin:0">${lead.bot_active ? '🤖 A IA está conduzindo esta conversa' : '✋ Você está conduzindo esta conversa'}</h2>
    ${lead.bot_active ? '' : '<button class="btn ok">🤖 IA assume a partir daqui</button>'}
  </div>
  <label style="margin-top:8px">O que a IA deve buscar nesta conversa (opcional)<small>Ex.: "Já expliquei o projeto, ele pediu para falar semana que vem. Marcar reunião." A IA segue isso com prioridade.</small>
    <textarea name="instrucao" rows="2">${esc(lead.ia_instrucao || '')}</textarea></label>
  ${lead.bot_active ? `<button class="btn" formaction="/leads/${lead.id}/instrucao">Salvar instrução</button>` : ''}
</form>
<div class="grid g2">
  <div>
    <div class="card">
      <h2>Conversa</h2>
      <div class="chat">
        ${messages.map((m) => `<div class="msg ${m.direction}">${esc(m.body)}<div class="meta">${fmtDate(m.created_at)} · ${esc(m.kind)}</div></div>`).join('') || '<p class="muted">Nenhuma mensagem ainda.</p>'}
      </div>
      <form method="post" action="/leads/${lead.id}/enviar" style="margin-top:12px">
        <textarea name="texto" placeholder="Escreva uma mensagem para enviar pelo WhatsApp..." required style="min-height:70px"></textarea>
        <div class="inline" style="margin-top:8px"><button class="btn primary" ${waReady ? '' : 'disabled'}>Enviar</button><span class="muted small">Enviar manualmente pausa o robô para este lead.</span></div>
      </form>
      ${
        simulado
          ? `<form method="post" action="/leads/${lead.id}/simular" style="margin-top:14px;border-top:1px dashed var(--line);padding-top:12px">
        <label>🧪 Simular resposta do lead (modo de teste)<input type="text" name="texto" placeholder="Ex.: Oi, sou eu sim. Do que se trata?" required></label>
        <button class="btn">Simular</button> <span class="muted small">${aiOn ? 'A IA responde em ~1 min (tempo de espera configurado).' : 'Sem chave de IA: o aviso vai para você.'}</span>
      </form>`
          : ''
      }
    </div>
    <div class="card">
      <h2>Reuniões</h2>
      ${meetings.length ? `<table>${meetings.map((m) => `<tr><td>${fmtDate(m.start_at)}</td><td>${esc(m.status)}</td><td><a href="/reunioes/${m.id}/google" target="_blank">Google Agenda</a> · <a href="/reunioes/${m.id}/ics">.ics</a></td></tr>`).join('')}</table>` : '<p class="muted">Nenhuma.</p>'}
      <form method="post" action="/leads/${lead.id}/reuniao" class="inline" style="margin-top:10px">
        <input type="datetime-local" name="inicio" required style="width:auto;margin:0"><button class="btn">Agendar manualmente</button>
      </form>
    </div>
  </div>
  <div>
    <form class="card" method="post" action="/leads/${lead.id}">
      <h2>Dados</h2>
      <div class="grid g2">
        ${field('empresa', 'Razão social', lead.empresa)}
        ${field('nome_fantasia', 'Nome fantasia', lead.nome_fantasia)}
        ${field('contato_nome', 'Contato (dono)', lead.contato_nome)}
        ${field('telefone', 'Telefone / WhatsApp', lead.telefone)}
        ${field('email', 'E-mail', lead.email)}
        ${field('cnpj', 'CNPJ', lead.cnpj)}
        ${field('cidade', 'Cidade', lead.cidade)}
        ${field('uf', 'UF', lead.uf)}
      </div>
      <label>Status<select name="status">${Object.entries(STATUS).map(([k, v]) => `<option value="${k}" ${lead.status === k ? 'selected' : ''}>${v.label}</option>`).join('')}</select></label>
      <label>Anotações<textarea name="notes">${esc(lead.notes || '')}</textarea></label>
      <p class="muted small">Origem: ${esc(lead.origem || '')} · Clientes (Anatel): ${lead.acessos ?? '-'} · Porte: ${esc(lead.porte || '-')} · Outros telefones: ${esc(lead.telefones_extra || '-')}<br>
      WhatsApp: ${esc(lead.whatsapp_jid || 'não verificado')}${lead.tipo_numero ? ` (${lead.tipo_numero === 'empresa' ? 'número de EMPRESA' : lead.tipo_numero === 'pessoal' ? 'número PESSOAL' : '?'})` : ''}${lead.indicado_por ? ` · Indicado por ${esc(lead.indicado_por)}${lead.indicado_empresa ? ` da ${esc(lead.indicado_empresa)}` : ''}` : ''} · Follow-ups enviados: ${lead.followups_sent} · Próximo follow-up: ${fmtDate(lead.next_followup_at) || '-'}
      ${lead.invalid_reason ? `<br>Motivo: ${esc(lead.invalid_reason)}` : ''}</p>
      <button class="btn primary">Salvar</button>
    </form>
  </div>
</div>`;
}

// ---------------------------------------------------------------- importar
export function importPage({ summary, job, anatelUrl, settings }) {
  return `
<h1>Importar leads</h1>
<div id="anatel-job" class="flash ${job.running ? 'warn' : /^Erro/.test(job.message) ? 'err' : 'ok'}">${esc(job.message)}</div>
<div class="grid g2">
  <form class="card" method="post" action="/importar/anatel">
    <h2>📡 Provedores da base Anatel (automático)</h2>
    <p class="muted small">Usa os dados abertos da Anatel (Acessos de Banda Larga Fixa): todas as prestadoras com CNPJ, cidade e número de clientes. Depois o sistema busca telefone e sócio pelo CNPJ e coloca no funil.<br>
    ${summary ? `Base carregada: <b>${summary.total}</b> prestadoras (período ${summary.period}, processada em ${summary.generatedAt.toLocaleDateString('pt-BR')}).` : 'A base ainda não foi baixada. A primeira importação baixa o arquivo (~centenas de MB) e pode levar de 5 a 15 minutos.'}</p>
    <label>Estados (UF)<small>Nenhum marcado = Brasil todo</small>${ufChecks('ufs', settings.ufs_prioridade)}</label>
    <label>Cidade (opcional)<input type="text" name="cidade" placeholder="Ex.: Maringá"></label>
    <div class="grid g2">
      <label>Mínimo de clientes<input type="number" name="min" value="300"></label>
      <label>Máximo de clientes<small>Até ~3 mil clientes a chance do telefone do CNPJ ser do dono é bem maior. 0 = sem limite</small><input type="number" name="max" value="3000"></label>
    </div>
    <label>Quantidade máxima a importar agora<input type="number" name="limite" value="100"></label>
    <div class="checks" style="margin-bottom:12px">
      <label><input type="checkbox" name="grandes"> Incluir grandes operadoras</label>
      <label><input type="checkbox" name="rebuild"> Reprocessar a base</label>
      <label><input type="checkbox" name="download"> Baixar a base novamente</label>
    </div>
    <button class="btn primary" ${job.running ? 'disabled' : ''}>Importar provedores</button>
    <p class="muted small">Fonte: ${esc(anatelUrl)}</p>
  </form>
  <div>
    <form class="card" method="post" action="/importar/csv" enctype="multipart/form-data">
      <h2>📄 Importar planilha CSV</h2>
      <p class="muted small">Colunas aceitas (cabeçalho): <b>empresa</b>, <b>telefone</b> (ou whatsapp/celular), contato, cnpj, cidade, uf, email, acessos, obs. Separador ; ou ,. Leads com telefone já ficam prontos para contato.</p>
      <input type="file" name="arquivo" accept=".csv,text/csv" required>
      <div style="margin-top:10px"><button class="btn primary">Importar CSV</button></div>
    </form>
    <form class="card" method="post" action="/importar/anatel-arquivo" enctype="multipart/form-data">
      <h2>📦 Enviar arquivo da Anatel manualmente</h2>
      <p class="muted small">Se o download automático falhar, baixe o ZIP/CSV de "Acessos - Banda Larga Fixa" em dados.gov.br / anatel.gov.br/dadosabertos e envie aqui. Depois use o formulário ao lado para filtrar e importar.</p>
      <input type="file" name="arquivo" accept=".zip,.csv" required>
      <div style="margin-top:10px"><button class="btn" ${job.running ? 'disabled' : ''}>Enviar e processar</button></div>
    </form>
  </div>
</div>`;
}

// ------------------------------------------------------------------ agenda
export function agendaPage({ meetings, slots, settings }) {
  return `
<div class="inline" style="justify-content:space-between;margin-bottom:12px">
  <h1 style="margin:0">Agenda</h1>
  <a class="btn primary" href="/disponibilidade">📅 Minha disponibilidade</a>
</div>
<div class="grid g2">
  <div class="card">
    <h2>Reuniões</h2>
    <table><tr><th>Quando</th><th>Lead</th><th>Status</th><th></th></tr>
    ${meetings
      .map(
        (m) => `<tr><td>${fmtDate(m.start_at)}</td><td><a href="/leads/${m.lead_id}">${esc(displayCompany(m))}</a><div class="muted small">${esc(m.contato_nome || '')} · ${esc(formatBR(m.telefone))}</div></td>
<td>${esc(m.status)}</td><td class="small"><a href="/reunioes/${m.id}/google" target="_blank">Google Agenda</a> · <a href="/reunioes/${m.id}/ics">.ics</a><br>
${m.status === 'agendada' ? `<form method="post" action="/reunioes/${m.id}/status" class="inline-form"><input type="hidden" name="status" value="realizada"><button class="btn sm ok">Realizada</button></form>
<form method="post" action="/reunioes/${m.id}/status" class="inline-form"><input type="hidden" name="status" value="faltou"><button class="btn sm">Faltou</button></form>
<form method="post" action="/reunioes/${m.id}/status" class="inline-form"><input type="hidden" name="status" value="cancelada"><button class="btn sm danger">Cancelar</button></form>` : ''}</td></tr>`,
      )
      .join('')}
    </table>
    ${meetings.length ? '' : '<p class="muted">Nenhuma reunião ainda.</p>'}
  </div>
  <div class="card">
    <h2>Próximos horários livres oferecidos pela IA</h2>
    <ul>${slots.map((s) => `<li>${esc(s)}</li>`).join('') || '<li class="muted">Nenhum horário livre na janela configurada.</li>'}</ul>
    <p class="muted small">Duração ${settings.reuniao_duracao_min} min · antecedência mínima ${settings.reuniao_antecedencia_horas}h.
    ${settings.agenda_ics_url ? 'Conflitos com seu Google Agenda são evitados.' : ''} Para mudar seus horários ou bloquear um dia, abra <a href="/disponibilidade">Minha disponibilidade</a>.</p>
  </div>
</div>`;
}

// --------------------------------------------------------------- conversas
export function conversationsPage({ convs, waReady, capturar }) {
  const nome = (l) => esc(l.contato_nome || formatBR(l.telefone) || `#${l.id}`);
  return `
<h1>💬 Minhas conversas</h1>
<p class="muted">Conversas que <b>você</b> começou (pelo celular do chip de prospecção ou por aqui). Ficam separadas do funil. Em cada uma você escolhe: <b>🤖 IA assume</b> (ela continua de onde você parou e tenta marcar a reunião) ou <b>✋ Eu assumo</b>. Se você escrever pelo celular, a IA para sozinha naquela conversa.</p>
<div class="grid g2">
  <div class="card" style="padding:0;overflow-x:auto">
    <table>
      <tr><th>Contato</th><th>Última mensagem</th><th>Quem conduz</th></tr>
      ${convs
        .map(
          (l) => `<tr><td><a href="/leads/${l.id}"><b>${nome(l)}</b></a><div class="muted small">${esc(l.empresa || '')} ${esc(formatBR(l.telefone))}</div>${statusBadge(l.status)}</td>
<td class="small">${l.last_body ? `${l.last_dir === 'in' ? '💬 ' : '➡️ '}${esc(l.last_body.slice(0, 120))}<div class="muted">${fmtDate(l.last_at)}</div>` : ''}</td>
<td>${l.bot_active ? '<span class="tag">🤖 IA</span>' : '<span class="tag warn">✋ Você</span>'}<div style="margin-top:4px">
${l.bot_active
  ? `<form method="post" action="/leads/${l.id}/bot" class="inline-form"><input type="hidden" name="acao" value="pausar"><button class="btn sm">✋ Eu assumo</button></form>`
  : `<form method="post" action="/leads/${l.id}/ia-assumir" class="inline-form"><button class="btn sm ok">🤖 IA assume</button></form>`}</div></td></tr>`,
        )
        .join('')}
    </table>
    ${convs.length ? '' : '<p class="muted" style="padding:16px">Nenhuma conversa ainda. Comece uma ao lado, ou mande mensagem pelo celular do chip para alguém que não está nos leads.</p>'}
  </div>
  <div>
    <form class="card" method="post" action="/conversas/nova">
      <h2>Começar conversa</h2>
      <label>WhatsApp (com DDD)<input type="text" name="telefone" placeholder="(69) 99999-8888" required></label>
      <div class="grid g2">
        <label>Nome<input type="text" name="nome" placeholder="Ex.: João"></label>
        <label>Empresa / provedor<input type="text" name="empresa"></label>
      </div>
      <label>Mensagem<textarea name="texto" rows="4" required placeholder="Oi João, tudo bem? Aqui é o Eduardo da E10..."></textarea></label>
      <label style="display:flex;gap:6px;align-items:center"><input type="hidden" name="ia" value="false"><input type="checkbox" name="ia" value="true" checked> 🤖 A IA assume quando a pessoa responder</label>
      <label>O que a IA deve buscar nesta conversa (opcional)<small>Ex.: "Ele já conhece meu trabalho, foi indicação do Pedro. Marcar reunião esta semana."</small><textarea name="instrucao" rows="2"></textarea></label>
      <button class="btn primary" ${waReady ? '' : 'disabled'}>Enviar</button>
    </form>
    <div class="card">
      <h2>Conversas pelo celular</h2>
      <p class="small">Quando você manda mensagem pelo celular do chip para alguém que não está nos leads, ela aparece aqui sozinha: <b>${capturar ? 'LIGADO' : 'DESLIGADO'}</b>
      <form method="post" action="/conversas/capturar" class="inline-form"><button class="btn sm">${capturar ? 'Desligar' : 'Ligar'}</button></form></p>
    </div>
  </div>
</div>`;
}

// ------------------------------------------------------- disponibilidade
export function availabilityPage({ week, byDay, bloqueios, s }) {
  const p = (n) => String(n).padStart(2, '0');
  const ymd = (d) => `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
  const hm = (d) => `${p(d.getHours())}:${p(d.getMinutes())}`;
  const dur = Number(s.reuniao_duracao_min) || 30;
  const order = [1, 2, 3, 4, 5, 6, 0];
  const t = (k, label, help = '', type = 'text') => `<label>${label}${help ? `<small>${help}</small>` : ''}<input type="${type}" name="${k}" value="${esc(s[k])}"></label>`;
  const blockBtn = (d) => {
    const e = new Date(d.getTime() + dur * 60000);
    return `<form method="post" action="/disponibilidade/bloquear" class="inline-form"><input type="hidden" name="data" value="${ymd(d)}"><input type="hidden" name="de" value="${hm(d)}"><input type="hidden" name="ate" value="${hm(e)}"><input type="hidden" name="motivo" value="Bloqueado pela lista"><button class="btn sm" title="Bloquear este horário">${hm(d)} ✕</button></form>`;
  };
  return `
<div class="inline" style="justify-content:space-between;margin-bottom:12px">
  <h1 style="margin:0">📅 Minha disponibilidade</h1>
  <a class="btn" href="/agenda">← Agenda</a>
</div>
<p class="muted">A IA só oferece aos leads horários que estão <b>dentro dos seus horários de atendimento</b>, que <b>não estão bloqueados</b> e que não têm outra reunião. Se você ligar o Google Agenda (abaixo), ela também pula os compromissos de lá.</p>
<div class="grid g2">
  <form class="card" method="post" action="/disponibilidade">
    <h2>1. Horários em que posso fazer reunião</h2>
    <p class="muted small">Marque os dias e escreva os horários. Exemplo: <code>09:00-12:00, 14:00-18:00</code> (manhã e tarde) ou <code>14:00-17:00</code> (só à tarde).</p>
    <table>
      ${order
        .map(
          (d) => `<tr><td style="width:120px"><label style="display:flex;gap:6px;align-items:center;margin:0"><input type="hidden" name="atende_${d}" value="false"><input type="checkbox" name="atende_${d}" value="true" ${week[d] ? 'checked' : ''}> ${DIAS_LONGOS[d]}</label></td>
<td><input type="text" name="horas_${d}" value="${esc(week[d] || '')}" placeholder="${d === 0 || d === 6 ? 'não atendo' : '09:00-12:00, 14:00-18:00'}" style="margin:0"></td></tr>`,
        )
        .join('')}
    </table>
    <div class="grid g2" style="margin-top:12px">
      ${t('reuniao_duracao_min', 'Duração da reunião (min)', '', 'number')}
      ${t('reuniao_antecedencia_horas', 'Antecedência mínima (horas)', 'Ex.: 3 = não marca nada nas próximas 3h', 'number')}
      ${t('reuniao_janela_dias', 'Oferecer horários dos próximos (dias)', '', 'number')}
      ${t('lembrete_minutos_antes', 'Lembrete ao lead (min antes, 0 = não)', '', 'number')}
    </div>
    ${t('reuniao_link', 'Link fixo da reunião (Google Meet / Zoom)', 'Enviado ao lead na confirmação e no lembrete.')}
    ${t('agenda_ics_url', 'Google Agenda (opcional): endereço secreto iCal', 'No computador: Google Agenda → ⚙ Configurações → clique na sua agenda → "Endereço secreto no formato iCal" → copie e cole aqui. Assim a IA nunca marca em cima de um compromisso seu.')}
    <button class="btn primary">Salvar horários</button>
  </form>
  <div>
    <form class="card" method="post" action="/disponibilidade/bloquear">
      <h2>2. Bloquear um dia ou período</h2>
      <p class="muted small">Folga, viagem, médico, outro compromisso... Deixe as horas em branco para bloquear o dia inteiro.</p>
      <div class="grid g2">
        <label>De (data)<input type="date" name="data" required></label>
        <label>Até (data)<small>Em branco = mesmo dia</small><input type="date" name="data_fim"></label>
        <label>Das (hora)<input type="time" name="de"></label>
        <label>Até (hora)<input type="time" name="ate"></label>
      </div>
      <label>Motivo (opcional)<input type="text" name="motivo" placeholder="Ex.: viagem"></label>
      <button class="btn primary">Bloquear</button>
      ${bloqueios.length ? `<h3>Bloqueios ativos</h3><table>${bloqueios
        .map(
          (b) => `<tr><td>${fmtDate(b.inicio)} → ${fmtDate(b.fim)}</td><td class="muted small">${esc(b.motivo || '')}</td>
<td><form method="post" action="/disponibilidade/bloqueios/${b.id}/remover" class="inline-form"><button class="btn sm">Desbloquear</button></form></td></tr>`,
        )
        .join('')}</table>` : '<p class="muted small">Nenhum bloqueio.</p>'}
    </form>
    <div class="card">
      <h2>3. Horários livres nos próximos 14 dias</h2>
      <p class="muted small">É daqui que a IA escolhe o que oferecer. Clique num horário para bloqueá-lo, ou em "Bloquear dia".</p>
      ${byDay.length
        ? byDay
            .map(
              (g) => `<div style="margin-bottom:10px"><b>${DIAS_LONGOS[g.date.getDay()]} ${p(g.date.getDate())}/${p(g.date.getMonth() + 1)}</b>
<form method="post" action="/disponibilidade/bloquear" class="inline-form"><input type="hidden" name="data" value="${ymd(g.date)}"><input type="hidden" name="motivo" value="Dia bloqueado"><button class="btn sm danger">Bloquear dia</button></form>
<div class="inline" style="gap:4px;margin-top:4px">${g.slots.map(blockBtn).join('')}</div></div>`,
            )
            .join('')
        : '<p class="muted">Nenhum horário livre. Confira os horários de atendimento ao lado.</p>'}
    </div>
  </div>
</div>`;
}

// ---------------------------------------------------------------- whatsapp
export function whatsappPage({ mode }) {
  return `
<h1>Conexão do WhatsApp</h1>
<div class="grid g2">
  <div class="card" id="wa-live">
    <p>Status: <b id="wa-status">...</b> <span class="muted" id="wa-me"></span></p>
    ${mode === 'simulado' ? '<div class="flash warn">Modo SIMULADO (WA_MODE=simulado): nenhuma mensagem real é enviada. Use "Simular resposta" na página do lead para testar.</div>' : ''}
    <div class="qr"><img id="wa-qr" style="display:none" width="320" height="320" alt="QR Code"></div>
    <form method="post" action="/whatsapp/logout"><button class="btn danger" data-confirm="Desconectar este número? Será preciso ler o QR Code de novo.">Desconectar número</button></form>
  </div>
  <div class="card">
    <h2>Como conectar</h2>
    <ol>
      <li>Use um <b>chip só para prospecção</b> (nunca o seu número principal) com WhatsApp ou WhatsApp Business instalado.</li>
      <li>No celular: <b>Configurações → Aparelhos conectados → Conectar um aparelho</b>.</li>
      <li>Aponte a câmera para o QR Code ao lado. Ele atualiza sozinho.</li>
    </ol>
    <h3>Boas práticas para não ser bloqueado</h3>
    <ul>
      <li>Antes de prospectar, "aqueça" o chip por 1 ou 2 semanas: use normalmente, converse com contatos, entre em grupos.</li>
      <li>Coloque foto, nome e recado no perfil (de preferência WhatsApp Business com dados da empresa).</li>
      <li>Comece com 3 a 5 primeiras mensagens por dia e aumente aos poucos até 10.</li>
      <li>Mensagens curtas e personalizadas, sem links na primeira mensagem.</li>
      <li>Respeite quem pedir para parar (o sistema já faz isso sozinho).</li>
    </ul>
  </div>
</div>`;
}

// ------------------------------------------------------------------ config
export function configPage({ s, aiOn, models = {}, model = '', usage = null }) {
  const t = (k, label, help = '', type = 'text') => `<label>${label}${help ? `<small>${help}</small>` : ''}<input type="${type}" name="${k}" value="${esc(s[k])}"></label>`;
  const ta = (k, label, help = '', rows = 5) => `<label>${label}${help ? `<small>${help}</small>` : ''}<textarea name="${k}" rows="${rows}">${esc(s[k])}</textarea></label>`;
  const cb = (k, label) => `<label style="display:flex;gap:6px;align-items:center"><input type="hidden" name="${k}" value="false"><input type="checkbox" name="${k}" value="true" ${s[k] ? 'checked' : ''}> ${label}</label>`;
  return `
<h1>Configurações</h1>
<form method="post" action="/config">
<div class="grid g2">
  <div class="card">
    <h2>Identidade e avisos</h2>
    ${t('meu_nome', 'Seu nome (assina as mensagens)')}
    ${t('empresa_nome', 'Nome da empresa')}
    ${t('numero_dono', 'Seu WhatsApp pessoal para receber avisos', 'Com DDD. Ex.: 44999998888. Você recebe aviso de reunião agendada e quando um lead precisa de você.')}
    ${t('site_url', 'Seu site', 'A IA manda quando pedirem mais informações ou para o atendente repassar ao dono.')}
    ${t('instagram_url', 'Seu Instagram')}
  </div>
  <div class="card">
    <h2>Prospecção automática</h2>
    ${cb('prospeccao_ativa', 'Prospecção automática ligada')}
    <div class="grid g2">
      ${t('limite_diario', '1ªs mensagens por dia', 'Recomendado: 5 a 10', 'number')}
      ${t('followup1_dias', 'Follow-up 1 após (dias)', '', 'number')}
      ${t('intervalo_min_minutos', 'Intervalo mínimo entre envios (min)', '', 'number')}
      ${t('intervalo_max_minutos', 'Intervalo máximo entre envios (min)', '', 'number')}
      ${t('hora_inicio', 'Enviar a partir de', '', 'time')}
      ${t('hora_fim', 'Enviar até', '', 'time')}
      ${t('followup2_dias', 'Follow-up 2 após (dias desde a 1ª)', '', 'number')}
    </div>
    <label>Dias de envio${dayChecks('dias_envio', s.dias_envio)}</label>
    <label>Estados com prioridade<small>Leads destes estados são contatados primeiro.</small>${ufChecks('ufs_prioridade', s.ufs_prioridade)}</label>
  </div>
  <div class="card">
    <h2>Importação automática de provedores</h2>
    ${cb('importacao_automatica', 'Buscar provedores novos sozinho (base da Anatel)')}
    <p class="muted small">Todo dia o sistema confere a fila. Se houver menos leads novos/prontos que o mínimo, importa um novo lote com os filtros abaixo. A base da Anatel é atualizada sozinha uma vez por mês.</p>
    <label>Estados onde prospectar<small>Nenhum marcado = Brasil todo</small>${ufChecks('import_ufs', s.import_ufs)}</label>
    <div class="grid g2">
      ${t('import_min_clientes', 'Mínimo de clientes do provedor', '', 'number')}
      ${t('import_max_clientes', 'Máximo de clientes do provedor', 'Recomendado: 3000 (mais chance do telefone ser do dono)', 'number')}
      ${t('import_estoque_minimo', 'Importar quando a fila ficar abaixo de', '', 'number')}
      ${t('import_lote', 'Quantos importar por vez', '', 'number')}
    </div>
    ${s.ultima_importacao_auto ? `<p class="muted small">Última importação automática: ${esc(s.ultima_importacao_auto)}</p>` : ''}
    <button class="btn" formaction="/importar/auto" formmethod="post">Salvar e importar agora</button>
  </div>
  <div class="card">
    <h2>Mensagens</h2>
    <p class="muted small">Variáveis: {saudacao} (Bom dia/Boa tarde), {saudacao_min}, {nome}, {nome_virgula} (", João" ou vazio), {nome_ou_oi}, {empresa}, {cidade}, {cidade_ou_regiao}, {meu_nome}, {minha_empresa}. Variações aleatórias: [[Oi|Olá]]. Para várias versões da 1ª mensagem, separe com uma linha contendo <code>---</code>.</p>
    ${ta('msg_inicial', 'Primeira mensagem (sorteia uma versão)', '', 9)}
    ${ta('msg_atendimento', '1ª mensagem quando o número é de EMPRESA (atendimento)', 'O sistema testa os telefones do CNPJ: se achar um WhatsApp pessoal (provável dono) usa a 1ª mensagem normal; se só tiver WhatsApp de empresa, usa esta, pedindo o dono pelo nome. Variável extra: {dono}.', 5)}
    ${cb('navegar_menus', 'Quando cair em robô com menu, escolher sozinho "Comercial" / "Falar com atendente" (sem gastar IA)')}
    ${ta('msg_indicacao_outro', 'Mensagem para dono indicado por outro dono', 'Variáveis extras: {quem_indicou}, {empresa_quem_indicou}.', 4)}
    ${ta('msg_indicacao', 'Mensagem para contato indicado', 'Quando alguém da empresa passa o número do dono/gerente. Variável extra: {quem_indicou} (ex.: "o Gabriel").', 4)}
    ${ta('msg_followup1', 'Follow-up 1', '', 4)}
    ${cb('enviar_links_encerramento', 'No fim de toda conversa (sem interesse, reunião marcada ou contato indicado), enviar site e Instagram')}
    ${ta('msg_encerramento', 'Mensagem de encerramento com site e Instagram', 'Variáveis extras: {site}, {instagram}. Não é enviada para quem pediu para parar.', 4)}
    ${ta('msg_followup2', 'Follow-up 2', '', 4)}
    ${cb('followup2_com_links', 'Colocar site e Instagram no final do follow-up 2 (última mensagem para quem não respondeu)')}
    ${ta('msg_links_followup', 'Texto dos links no follow-up 2', 'Variáveis: {site}, {instagram}', 3)}
    ${ta('msg_lembrete', 'Lembrete de reunião', 'Variáveis extras: {hora}, {link}', 3)}
  </div>
  <div class="card">
    <h2>IA (respostas e agendamento)</h2>
    ${aiOn ? '<div class="flash">Chave da IA configurada.</div>' : '<div class="flash warn">Defina ANTHROPIC_API_KEY no arquivo .env para a IA responder e agendar sozinha. Sem ela, você recebe um aviso e responde pelo painel ou celular.</div>'}
    ${cb('ia_ativa', 'IA responde automaticamente')}
    <h3>💰 Controle de gasto</h3>
    ${usage ? `<p class="small">Gasto até agora: hoje <b>${usd(usage.todayUsd)}</b> (${usage.todayCalls} respostas) · neste mês <b>${usd(usage.monthUsd)}</b> (${usage.monthCalls} respostas)</p>` : ''}
    <label>Modelo da IA<small>Quanto mais barato, mais simples a conversa. Para 5 a 10 leads por dia o gasto costuma ser de poucos dólares por mês em qualquer um.</small>
      <select name="ia_modelo">${Object.entries(models).map(([k, v]) => `<option value="${k}" ${k === model ? 'selected' : ''}>${esc(v.label)}</option>`).join('')}</select></label>
    <div class="grid g2">
      ${t('ia_orcamento_mensal_usd', 'Gasto máximo por mês (US$)', 'Ao atingir, a IA para e as respostas vão para você.', 'number')}
      ${t('ia_limite_diario', 'Máximo de respostas da IA por dia', 'Somando todos os leads.', 'number')}
      ${t('ia_max_por_lead_dia', 'Máximo de respostas por lead em 24h', 'Evita conversa infinita com robô de atendimento.', 'number')}
    </div>
    ${ta('contexto_oferta', 'Sobre a sua oferta (a IA usa isso para conversar)', 'Descreva a E10, a mentoria, os pacotes, diferenciais, para quem é, o que NÃO dizer etc.', 12)}
    <div class="grid g2">
      ${t('resposta_hora_inicio', 'IA responde a partir de', '', 'time')}
      ${t('resposta_hora_fim', 'IA responde até', '', 'time')}
      ${t('resposta_espera_segundos', 'Esperar antes de responder (s)', 'Dá tempo do lead terminar de escrever', 'number')}
    </div>
  </div>
  <div class="card">
    <h2>Agenda de reuniões</h2>
    <p>Os dias e horários em que você atende, os bloqueios (folga, viagem, compromisso), a duração da reunião e o link do Meet ficam na página <b>Minha disponibilidade</b>.</p>
    <a class="btn" href="/disponibilidade">📅 Abrir Minha disponibilidade</a>
  </div>
</div>
<button class="btn primary" style="font-size:15px;padding:10px 24px">Salvar configurações</button>
</form>`;
}

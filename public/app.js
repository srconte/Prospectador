// Kanban: arrastar e soltar cartões para mudar o status
document.querySelectorAll('.kcard[draggable]').forEach((card) => {
  card.addEventListener('dragstart', (e) => {
    e.dataTransfer.setData('text/plain', card.dataset.id);
    card.style.opacity = '0.5';
  });
  card.addEventListener('dragend', () => (card.style.opacity = '1'));
});

document.querySelectorAll('.col-body[data-status]').forEach((col) => {
  col.addEventListener('dragover', (e) => {
    e.preventDefault();
    col.classList.add('over');
  });
  col.addEventListener('dragleave', () => col.classList.remove('over'));
  col.addEventListener('drop', async (e) => {
    e.preventDefault();
    col.classList.remove('over');
    const id = e.dataTransfer.getData('text/plain');
    const card = document.querySelector(`.kcard[data-id="${id}"]`);
    if (!card) return;
    const res = await fetch(`/leads/${id}/status`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
      body: new URLSearchParams({ status: col.dataset.status }),
    });
    if (res.ok) {
      col.prepend(card);
      document.querySelectorAll('.col').forEach((c) => {
        const n = c.querySelectorAll('.kcard').length;
        const cnt = c.querySelector('.count');
        if (cnt) cnt.textContent = n;
      });
    } else {
      alert('Não foi possível mover o lead.');
    }
  });
});

// Página do WhatsApp: atualiza o QR Code / status automaticamente
const waBox = document.getElementById('wa-live');
if (waBox) {
  const tick = async () => {
    try {
      const r = await fetch('/api/whatsapp');
      const s = await r.json();
      document.getElementById('wa-status').textContent = s.status;
      const img = document.getElementById('wa-qr');
      if (s.qr) {
        img.src = s.qr;
        img.style.display = 'inline-block';
      } else {
        img.style.display = 'none';
      }
      document.getElementById('wa-me').textContent = s.me || '';
    } catch {}
  };
  tick();
  setInterval(tick, 3000);
}

// Importação Anatel: atualiza o andamento
const job = document.getElementById('anatel-job');
if (job) {
  setInterval(async () => {
    try {
      const r = await fetch('/api/anatel');
      const s = await r.json();
      job.textContent = s.message;
      job.className = 'flash ' + (s.running ? 'warn' : /^Erro/.test(s.message) ? 'err' : 'ok');
    } catch {}
  }, 3000);
}

// Chat: rola para o fim
const chat = document.querySelector('.chat');
if (chat) chat.scrollTop = chat.scrollHeight;

// Confirmações
document.querySelectorAll('[data-confirm]').forEach((el) =>
  el.addEventListener('click', (e) => {
    if (!confirm(el.dataset.confirm)) e.preventDefault();
  }),
);

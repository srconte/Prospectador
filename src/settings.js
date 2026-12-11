import crypto from 'node:crypto';
import { db } from './db.js';

/**
 * Configurações editáveis pelo painel (/config). Ficam salvas no banco.
 * Os valores abaixo são o padrão da primeira execução.
 */
export const DEFAULTS = {
  // --- Identidade ---
  meu_nome: 'Eduardo',
  empresa_nome: 'E10 Educacional',
  numero_dono: '', // seu WhatsApp pessoal p/ receber avisos (ex: 5544999998888)
  site_url: 'https://empresa.e10educacional.com/',
  instagram_url: 'https://www.instagram.com/e10.educacional/',

  // --- Prospecção ---
  prospeccao_ativa: true,
  limite_diario: 8, // primeiras mensagens por dia
  intervalo_min_minutos: 25, // intervalo aleatório entre envios automáticos
  intervalo_max_minutos: 55,
  dias_envio: [1, 2, 3, 4, 5], // 0=domingo ... 6=sábado
  hora_inicio: '09:00',
  hora_fim: '17:30',
  followup1_dias: 2,
  followup2_dias: 5,
  ufs_prioridade: [], // vazio = qualquer UF

  // --- Importação automática da Anatel ---
  importacao_automatica: true,
  import_ufs: [], // estados de onde buscar provedores (vazio = Brasil todo)
  import_min_clientes: 300,
  import_max_clientes: 3000, // pequenos: maior chance do telefone do CNPJ ser do dono
  import_estoque_minimo: 40, // se a fila (novos + prontos) ficar abaixo disso, importa mais
  import_lote: 40,
  ultima_importacao_auto: '', // controle interno

  // --- Respostas automáticas (IA) ---
  ia_ativa: true,
  resposta_hora_inicio: '07:30',
  resposta_hora_fim: '21:30',
  resposta_espera_segundos: 60, // espera o lead terminar de digitar antes de responder
  ia_modelo: 'claude-opus-5-5',
  capturar_conversas_manuais: true, // conversas que você inicia pelo celular aparecem em "Conversas"
  ia_limite_diario: 40, // respostas da IA por dia (todos os leads somados)
  ia_max_por_lead_dia: 5, // respostas da IA por lead em 24h
  ia_orcamento_mensal_usd: 15, // gasto máximo da IA no mês (US$)

  // --- Agenda ---
  reuniao_duracao_min: 30,
  reuniao_dias: [1, 2, 3, 4, 5],
  reuniao_horarios: '09:00-12:00,14:00-18:00',
  horarios_semana: {}, // { "1": "09:00-12:00,14:00-18:00", ... } (vazio = usa reuniao_dias/reuniao_horarios)
  reuniao_antecedencia_horas: 3,
  reuniao_janela_dias: 7,
  reuniao_link: '', // link fixo do Google Meet / Zoom
  agenda_ics_url: '', // endereço secreto iCal do Google Agenda (para não marcar em horário ocupado)
  lembrete_minutos_antes: 60,

  // --- Mensagens (variáveis: {saudacao} {nome} {nome_virgula} {empresa} {cidade} {meu_nome} {minha_empresa}; variações: [[opção 1|opção 2]]) ---
  msg_inicial: [
    '{saudacao}{nome_virgula}! Tudo bem? Aqui é o {meu_nome}, da {minha_empresa}. Falo com o responsável pelo comercial da {empresa}?',
    '[[Oi|Olá]]{nome_virgula}, {saudacao_min}! Sou o {meu_nome}, da {minha_empresa}. Trabalho com o desenvolvimento comercial de provedores em {cidade_ou_regiao}. Você é quem cuida da parte de vendas da {empresa}?',
    '{saudacao}{nome_virgula}! Aqui é o {meu_nome} da {minha_empresa} 👋 Vi que a {empresa} atende {cidade_ou_regiao}. Posso te fazer uma pergunta rápida sobre a equipe de vendas de vocês?',
  ].join('\n---\n'),
  // quando o número do CNPJ é de empresa (atendimento): pede o dono pelo nome
  msg_atendimento: [
    '{saudacao}! Tudo bem? Aqui é o {meu_nome}, da {minha_empresa}. Preciso falar com o {dono} sobre um assunto comercial. Você consegue me passar o WhatsApp dele ou pedir pra ele me chamar aqui?',
    '{saudacao}! Sou o {meu_nome}, da {minha_empresa}. Consegue me ajudar? Estou tentando falar com o {dono}, é sobre a equipe comercial de vocês. Pode me passar o contato dele?',
  ].join('\n---\n'),
  navegar_menus: true, // responde menus de robô escolhendo "comercial"/"atendente" (sem gastar IA)
  msg_indicacao_outro:
    '{saudacao}{nome_virgula}! Tudo bem? Aqui é o {meu_nome}, da {minha_empresa}. Quem me passou seu contato foi {quem_indicou}, da {empresa_quem_indicou}. Eu treino equipes comerciais de provedores pequenos e ele achou que podia fazer sentido pra vocês. Posso te fazer uma pergunta rápida?',
  msg_indicacao:
    '{saudacao}{nome_virgula}! Tudo bem? Aqui é o {meu_nome}, da {minha_empresa}. Falei agora há pouco com {quem_indicou} da {empresa}, que me passou seu contato como responsável pelo comercial. Posso te fazer uma pergunta rápida sobre a equipe de vendas de vocês?',
  msg_followup1:
    '{nome_ou_oi}, passando só pra sua mensagem não se perder 🙂 Eu trabalho com provedores pequenos, de 1 a 5 vendedores: organizo o processo comercial e treino pessoalmente a equipe de vendas, acompanhando o dono por 30 dias. Faz sentido a gente conversar 20 minutinhos para eu entender como está o comercial de vocês hoje?',
  msg_followup2:
    'Última mensagem por aqui, prometo! Se em algum momento fizer sentido treinar e organizar a equipe de vendas da {empresa}, é só me responder que te mando uns horários. Se não for o momento, sem problema nenhum 👍',
  enviar_links_encerramento: true,
  msg_encerramento:
    '[[Se quiser conhecer melhor|Pra você conhecer melhor]] o trabalho que faço com equipes comerciais de provedores:\n🌐 {site}\n📸 {instagram}\n[[Segue a gente lá|Me segue lá no Instagram]], sempre tem conteúdo sobre vendas para provedor 🙂',
  followup2_com_links: true,
  msg_links_followup: 'Enquanto isso, se quiser acompanhar o trabalho que faço com provedores:\n🌐 {site}\n📸 {instagram}',
  msg_lembrete:
    'Oi{nome_virgula}! Passando pra lembrar da nossa conversa hoje às {hora} 🙂 Link: {link}',

  // --- Contexto para a IA ---
  contexto_oferta: `QUEM SOMOS
E10 Educacional — E10 PARA EMPRESAS: desenvolvimento comercial para provedores de internet.
Norte: "A E10 ajuda provedores a transformar treinamento em processo e processo em uma rotina comercial mais preparada."
Lema: "Menos improviso. Mais processo. Mais evolução comercial."
Nosso território é o COMERCIAL DE PROVEDOR: atendimento, WhatsApp, follow-up, objeções, metas, renovação, PAP, processo e gestão da equipe de vendas.
O Eduardo tem vivência prática no comercial de telecom (vendedor, supervisão, metas, PAP, renovações, pós-venda, atendimento e gestão de equipe).
NÃO somos empresa de tecnologia: não vendemos CRM, software, IA, nem consultoria de rede/infraestrutura (OLT, BGP etc.).

PARA QUEM (FOCO)
PEQUENOS provedores regionais com 1 a 5 vendedores, em que o dono ainda participa ou acompanha de perto o comercial (às vezes o próprio dono vende junto com a equipe).
É o Eduardo quem TREINA PESSOALMENTE a equipe de vendas e acompanha o dono durante o projeto. Isso é um diferencial: não é um curso gravado e pronto, é alguém de vendas de telecom trabalhando junto com a equipe dele.

DORES TÍPICAS (use para fazer perguntas, não para despejar tudo)
- Cada vendedor atende de um jeito; um vende bem, outro não sabe conduzir a conversa.
- Cliente pergunta preço e some; propostas sem retorno; follow-up fraco.
- Vendedores não sabem trabalhar objeções.
- O dono cobra vendas mas não sabe exatamente onde está o problema.
- Toda vez que contrata um vendedor novo precisa explicar tudo de novo.

OFERTA ÚNICA: E10 Performance Comercial ISP — 30 dias
Diagnosticar → Organizar → Treinar → Aplicar → Acompanhar → Corrigir.
O que está incluído:
- Diagnóstico Comercial (conversa com o dono/gestor, equipe, metas e gargalos)
- Análise/auditoria de atendimentos (amostras de conversas, com autorização)
- Playbook Comercial adaptado ao provedor (abordagem, perguntas, apresentação de planos, objeções, follow-up, fechamento, pós-venda)
- 2 treinamentos ao vivo com a equipe, trabalhando problemas reais
- Acesso à Academia de Vendas Telecom (treinamento contínuo: rapport, SPIN Selling, objeções, fechamento, retenção, pós-venda, PAP...)
- Desafio E10 de 7 dias (uma atividade prática por dia na rotina do vendedor)
- Acompanhamento semanal com o gestor
- Relatório final com o que melhorou e os próximos passos
Provedor do Zero (em desenvolvimento): trilha de integração do vendedor novo (como funciona um provedor, fibra/rádio/Wi-Fi, instalação, planos e contratos, rotina do vendedor). Resolve o "contratei alguém e tenho que explicar tudo de novo".
Tudo isso são peças de UMA solução, não produtos separados.
Depois dos 30 dias, quem quiser pode continuar com o E10 Acompanhamento Comercial (reuniões periódicas, análise dos números, auditoria de conversas, treinamento contínuo).

SISTEMAS
O provedor continua com o sistema que já usa (OPA Suite, IXC, SGP, Hubsoft, Voalle etc.). Trabalhamos o processo comercial em cima da estrutura existente.
Frase-chave: "Seu sistema registra o atendimento. A E10 ajuda você a desenvolver sua equipe a partir dele."

OBJETIVO DA CONVERSA NO WHATSAPP
Gerar curiosidade, entender o cenário com no máximo 1 ou 2 perguntas (quantos vendedores, se o dono participa das vendas, qual a maior dificuldade hoje) e AGENDAR uma conversa inicial de diagnóstico, gratuita, de 30 minutos por vídeo chamada com o Eduardo. Não tente vender o projeto pelo WhatsApp: venda a conversa.

REGRAS
- Preço ainda NÃO está definido: nunca informe valores. Diga que depende do tamanho e do momento do provedor e que isso é apresentado depois da conversa de diagnóstico.
- Nunca prometa aumento garantido de vendas, números ou resultados.
- Não ofereça cursos avulsos para vendedores; o foco é o provedor/empresa.
- Não diga que a E10 tem CRM, software ou IA própria.
- Se perguntarem sobre análise de conversas/dados: só com autorização do provedor e respeitando a LGPD.
- Qualificação: o ideal é ter de 1 a 5 vendedores. Se o dono vende sozinho e está pensando em contratar, também serve (o projeto ajuda a montar o processo e preparar quem entrar). Se o provedor for maior (muitos vendedores, gerência estruturada), seja cordial e ofereça a conversa do mesmo jeito, sem forçar.`,

};

// Textos padrão antigos: se o banco ainda tem exatamente o texto antigo
// (nunca editado), ele é removido para valer o texto padrão novo.
const OLD_DEFAULT_HASHES = {
  msg_inicial: 'df22d34fcfad98b9269c5574674c40a7f02cbd765bf4ecaa87f73aa837a231a1',
  msg_followup1: [
    '0db11b9ac54d91bbce970ff9971cda2cd67e8c6f866ed8f8fd387cf846fe0ca1',
    'e45128bc67beb151fa60c0450b3a28c93adde4a24448154c02839327cdf05e96',
  ],
  msg_followup2: [
    '2cbfc5cad64ef440a4b3f12cf19e043a75ebfed3f7daf4764e98372cf48c86c8',
    'b10a73d226227187bee780039ff7a1e992cad252a5d0e1e5a63d9fea2f893a7a',
  ],
  import_max_clientes: 'ad5f9478d603fe97eae2bbff07f76fe7f18610343b5f3bc8e00945ee51b30d2c', // 8000 → novo padrão 3000
  contexto_oferta: [
    'badc216f3dc152f0a50198cda1e1b861dbe02d69c8ab4f83dd616311d3adba7b',
    '4e3fe749c04d7d8a3b576a07bba835f4255f371bbdd79288224e3b2c976c8e71',
    'cd999f3a0fb3edd4c556df7990239cf169480dd5f17e462d462acae6199cd34c',
  ],
};
for (const [key, hashes] of Object.entries(OLD_DEFAULT_HASHES)) {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key);
  if (row && [hashes].flat().includes(crypto.createHash('sha256').update(row.value).digest('hex'))) {
    db.prepare('DELETE FROM settings WHERE key = ?').run(key);
  }
}

const cache = new Map();

export function getSetting(key) {
  if (cache.has(key)) return cache.get(key);
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key);
  const val = row ? JSON.parse(row.value) : DEFAULTS[key];
  cache.set(key, val);
  return val;
}

export function getAllSettings() {
  const out = {};
  for (const key of Object.keys(DEFAULTS)) out[key] = getSetting(key);
  return out;
}

export function setSetting(key, value) {
  if (!(key in DEFAULTS)) return;
  db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
    .run(key, JSON.stringify(value));
  cache.set(key, value);
}

/** Converte um valor vindo do formulário no tipo do valor padrão. */
export function coerceSetting(key, raw) {
  const def = DEFAULTS[key];
  if (typeof def === 'boolean') return raw === 'on' || raw === 'true' || raw === true || (Array.isArray(raw) && raw.includes('on'));
  if (typeof def === 'number') {
    const n = Number(String(raw).replace(',', '.'));
    return Number.isFinite(n) ? n : def;
  }
  if (Array.isArray(def)) {
    const arr = Array.isArray(raw) ? raw : raw == null || raw === '' ? [] : String(raw).split(',');
    const clean = arr.map((s) => String(s).trim()).filter(Boolean);
    return typeof def[0] === 'number' || key.startsWith('dias') || key.endsWith('_dias') ? clean.map(Number) : clean.map((s) => s.toUpperCase());
  }
  return raw == null ? '' : String(raw).replace(/\r\n/g, '\n');
}

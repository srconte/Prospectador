# Prospectador E10 — Mini CRM de prospecção via WhatsApp

Sistema simples para a **E10 Educacional** prospectar donos de provedores de internet (ISP) de forma automática:

1. **Encontra provedores** na base oficial da Anatel (todas as prestadoras de banda larga, com CNPJ, cidade e nº de clientes) ou numa planilha CSV.
2. **Enriquece** cada provedor pelo CNPJ: telefone, e-mail e nome do sócio (dono).
3. **Envia a 1ª mensagem no WhatsApp** sozinho, de 5 a 10 por dia, em horário comercial, com intervalos aleatórios e "digitando...".
4. **Faz follow-up** (2 e 5 dias depois) se não houver resposta. Para quando o lead responde.
5. **IA responde e agenda**: quando o lead responde, a IA (Claude) conversa, oferece horários livres da sua agenda e marca a reunião de diagnóstico.
6. **Te avisa no seu WhatsApp** quando uma reunião é marcada (com link para adicionar ao Google Agenda) ou quando precisa de você.
7. **Funil (kanban)**: Pronto → Mensagem enviada → Em conversa → Reunião agendada → Reunião feita → Fechado / Perdido.

WhatsApp **sem API oficial**: conecta pelo QR Code, como o WhatsApp Web (biblioteca Baileys).

---

## Instalação na VPS (Docker, recomendado)

Pré-requisitos: VPS Linux (Ubuntu) com Docker instalado. Se ainda não tiver Docker:

```bash
curl -fsSL https://get.docker.com | sh
```

1. Baixe o projeto e entre na pasta:

```bash
git clone https://github.com/srconte/Prospectador.git && cd Prospectador
```

2. Crie o arquivo de configuração e edite a senha e a chave da IA:

```bash
cp .env.example .env && nano .env
```

3. Suba o sistema:

```bash
docker compose up -d --build
```

4. Acesse `http://IP-DA-VPS:3000`, entre com a senha do `.env` e siga o **Primeiro uso** abaixo.

Ver logs: `docker compose logs -f` · Atualizar: `git pull && docker compose up -d --build`

Os dados (banco, sessão do WhatsApp, base Anatel) ficam na pasta `data/`. **Faça backup dela.**

### Sem Docker (Node.js 20+)

```bash
npm ci --omit=dev && cp .env.example .env && nano .env
```

```bash
npx pm2 start src/server.js --name prospectador && npx pm2 save
```

### HTTPS (recomendado)

Coloque um domínio apontando para a VPS e use um proxy como Caddy (`caddy reverse-proxy --from crm.seudominio.com.br --to localhost:3000`) para ter HTTPS automático.

---

## Primeiro uso

1. **Configurações**: preencha seu nome, **seu WhatsApp pessoal** (para receber avisos), horários de reunião, link fixo do Google Meet e, principalmente, o texto **"Sobre a sua oferta"**, que a IA usa para conversar.
2. **WhatsApp**: abra a página, leia o QR Code com o **chip de prospecção** (Configurações → Aparelhos conectados).
3. **Importar**: escolha os estados (UF), faixa de clientes (ex.: 300 a 30.000) e clique em **Importar provedores**. Na primeira vez o sistema baixa a base da Anatel (pode levar de 5 a 15 min).
   - Os leads entram como **Novo** e em poucos minutos viram **Pronto p/ contato** (o sistema busca telefone e sócio pelo CNPJ, 1 por vez).
   - Também dá para importar uma planilha CSV (veja `exemplo-leads.csv`) ou adicionar leads manualmente.
4. Pronto! Dentro da janela de envio (padrão: seg a sex, 9h às 17h30) o sistema manda as primeiras mensagens até o limite diário.

Para testar antes, abra um lead e clique em **Enviar 1ª mensagem agora**.

### Modo de teste (sem enviar nada de verdade)

Coloque `WA_MODE=simulado` no `.env`. Nada vai para o WhatsApp, e na página de cada lead aparece **"Simular resposta do lead"** para você ver como a IA conversa e agenda.

---

## Como a automação funciona

| Etapa | O que acontece |
|---|---|
| Novo | Busca telefone/sócio no CNPJ (BrasilAPI / CNPJ.ws). Sem telefone ou CNPJ inativo → Inválido |
| Pronto | Na janela de envio, verifica se o número tem WhatsApp e envia a 1ª mensagem (sorteia entre as versões) |
| Mensagem enviada | Follow-up 1 após 2 dias, follow-up 2 após 5 dias. Sem resposta 3 dias depois → Perdido |
| Em conversa | Espera ~1 min (o lead pode mandar várias mensagens) e a IA responde |
| Reunião agendada | Confirma com o link, te avisa, envia lembrete ao lead 1h antes |

- **Você assume quando quiser**: se responder o lead pelo celular ou pelo painel, o robô pausa para aquele lead.
- A IA passa a conversa para você (e te avisa) em casos delicados: preço fechado, reclamação, áudio etc.
- Quem pede para parar é marcado e **nunca mais recebe mensagem**.
- Sem chave de IA, o sistema continua prospectando; as respostas viram aviso no seu WhatsApp para você responder.

### Chave da IA (Claude)

A IA usa a API da Anthropic. Crie uma chave em https://console.anthropic.com (API Keys), coloque em `ANTHROPIC_API_KEY` no `.env` e reinicie. Com 5 a 10 leads por dia, o custo é de poucos dólares por mês.

### Agenda

- A IA só oferece horários livres dentro do que você configurou (ex.: `09:00-12:00,14:00-18:00`, seg a sex).
- Para não marcar em cima de compromissos seus, cole o **endereço secreto iCal** do seu Google Agenda em Configurações (Google Agenda → Configurações → sua agenda → "Endereço secreto no formato iCal").
- Cada reunião tem botão **Google Agenda** (adiciona com 1 clique) e arquivo **.ics**.

---

## Cuidados com o WhatsApp

- Use **um chip só para prospecção**, nunca o seu número principal. Conexões não oficiais podem ser bloqueadas pelo WhatsApp.
- "Aqueça" o chip 1 a 2 semanas antes (uso normal), coloque foto e dados da empresa (de preferência WhatsApp Business).
- Comece com **3 a 5 mensagens/dia** e suba aos poucos até 10.
- Mensagens curtas, personalizadas e **sem link** na primeira abordagem.

## LGPD

A prospecção usa dados públicos de empresas (Anatel e cadastro de CNPJ) para contato B2B, e o sistema respeita imediatamente quem pede para não ser contatado.

---

## Estrutura

```
src/server.js        painel web (Express) e rotas
src/engine.js        automação: envios, follow-ups, IA, agenda, lembretes
src/whatsapp.js      conexão WhatsApp (Baileys, QR Code)
src/ai.js            IA (Claude) que decide a resposta e o agendamento
src/calendar.js      horários livres, agendamento, Google Agenda/.ics
src/sources/         Anatel, consulta CNPJ e importação CSV
src/settings.js      configurações padrão (editáveis no painel)
src/views/           páginas do painel
```

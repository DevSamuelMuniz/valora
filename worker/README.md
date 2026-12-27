# Worker WhatsApp da Valora Beauty

Processo pequeno e persistente que mantém a conexão do WhatsApp automático
(Baileys, aparelho conectado) e envia as mensagens da fila `whatsapp_outbox`
do Supabase. O site fica na Vercel (serverless, não mantém socket); este
worker roda no Render gratuito, dorme sem tráfego e acorda por HTTP chamado
pela Vercel. No boot, se já houver sessão pareada, ele restaura e drena a fila.

É conexão **não oficial**: só conecta com aceite explícito de risco
(`POST /connect` com `acceptRisk: true`), sem blast/marketing — só as
mensagens transacionais que o site enfileirar. A sessão fica cifrada
(AES-256-GCM) na tabela `whatsapp_connection`, nunca em disco.

## Variáveis de ambiente (Render)

| Variável | O que é |
| --- | --- |
| `SUPABASE_URL` | URL do projeto Supabase da Valora |
| `SUPABASE_SERVICE_ROLE_KEY` | Chave service-role/secret do Supabase (só servidor) |
| `VALORA_WHATSAPP_WORKER_SECRET` | Segredo compartilhado com a Vercel; vai no header `x-valora-worker-secret` |
| `VALORA_WHATSAPP_ENCRYPTION_KEY` | Chave AES-256 da sessão: 64 hex ou base64 de 32 bytes |
| `PORT` | Definida pelo Render (não preencher) |

Gerar os segredos (valores diferentes para cada um):

```bash
openssl rand -hex 32   # VALORA_WHATSAPP_WORKER_SECRET
openssl rand -hex 32   # VALORA_WHATSAPP_ENCRYPTION_KEY
```

⚠️ Se a `VALORA_WHATSAPP_ENCRYPTION_KEY` mudar, a sessão salva não abre mais:
o worker mostra o erro em `/status` e é preciso desconectar e parear de novo.
Guarde a chave junto dos outros segredos da loja.

Na Vercel (lado do site) vão a URL pública deste worker e o **mesmo**
`VALORA_WHATSAPP_WORKER_SECRET`, para o site chamar `/status`, `/connect`,
`/disconnect` e `/wake` sempre com o header `x-valora-worker-secret`.

## Subir no Render (passo a passo)

1. No Render: **New → Blueprint**, conecte o repositório da Valora. O
   `render.yaml` da raiz já define o serviço `valora-whatsapp-worker`
   (web, plano free, `rootDir: worker`, health check em `/health`).
2. Preencha as 4 variáveis acima quando o painel pedir (`sync: false`).
3. Deploy. Confira `GET https://<worker>.onrender.com/health` → `{"ok":true}`.
4. No painel admin da loja, conecte o WhatsApp: o site chama
   `POST /connect` com o aceite de risco e mostra o QR de `/status`
   (`qrDataUrl`) para parear em **WhatsApp → Aparelhos conectados**.
   O QR expira em ~3 minutos; expirado, toque em conectar de novo.
5. Faça um pedido de teste: o site enfileira na outbox e chama `POST /wake`;
   a mensagem deve chegar e a linha virar `sent`.

Plano free: o serviço dorme após ~15 min sem tráfego e o primeiro `/wake`
pode levar ~1 min para acordar (o site deve tolerar/repetir o wake; a
mensagem fica na fila e sai no boot ou no próximo wake). Mantenha **uma**
instância — duas brigariam pela mesma sessão (erro 440).

## Rotas HTTP

Todas, exceto `/health`, exigem `x-valora-worker-secret` (401 sem ele).

| Rota | Resposta |
| --- | --- |
| `GET /health` | `{ ok: true }` (sem segredo) |
| `GET /status` | `{ status, phoneNumber, qrDataUrl, lastError, pending, failed, ... }` |
| `POST /connect` `{ acceptRisk: true }` | status (com QR quando houver); sem aceite → 400 |
| `POST /disconnect` | status; despareia e apaga a sessão do banco |
| `POST /wake` | `{ ok, connected, status, sent, retried, failed, expired, recovered, skipped, pending }` |

`status` é um de: `disconnected`, `connecting`, `awaiting_qr`, `connected`,
`error` (com o motivo em `lastError`). Erros de configuração retornam 503
listando as envs faltantes; Supabase inacessível retorna 502.

## Comportamento da fila

- Claim atômico `queued → sending` (PATCH condicionado): dois processos
  nunca enviam a mesma mensagem; claim preso em `sending` por >10 min volta
  para a fila (entrega at-least-once: se o worker cair logo após enviar e
  antes de marcar `sent`, pode duplicar — o `dedupe_key` protege o enqueue).
- Falha de envio: retry com backoff de 1/5/15/60/240 min, máximo de
  5 tentativas, depois `failed` com `last_error`.
- Desconectado: a mensagem espera em `queued` **sem queimar tentativa**;
  depois de 24h na fila ela vira `failed` com motivo visível (não manda
  resumo velho).
- Destinatário já vem normalizado com DDI; o worker valida os dígitos
  (10–15, sem letra) e falha na hora se estiver inválido.
- Enquanto acordado, processa a fila a cada 30s, em lotes de 10, em ordem.

Reconexão do socket: backoff de 5s/15s/45s/120s/300s (máx. 5). Código 401
(aparelho removido) apaga a sessão e pede repareamento; 403/411/440 param
sem insistir e pedem reconexão manual — insistir aumenta o risco de bloqueio
do número.

## Desenvolvimento

```bash
cd worker
npm install
npm test        # unitários sem rede (crypto, telefone, backoff, HTTP, outbox)
npm start       # precisa das envs acima; sem elas, /health responde e o resto dá 503
```

Estrutura: `src/index.js` (boot), `src/server.js` (HTTP + segredo),
`src/worker.js` (socket Baileys + outbox), `src/supabase.js` (PostgREST),
`src/crypto.js` / `src/phone.js` / `src/backoff.js` (regras puras testadas).

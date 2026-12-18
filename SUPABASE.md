# Valora — Supabase Auth + Postgres: o que configurar

O código já está pronto: cadastro com nome/e-mail/senha, confirmação por
e-mail em página própria (`/confirmar-conta`), login, recuperação e
redefinição de senha, logout, sessão persistente (cookies HttpOnly com
refresh) e sacola/favoritos/pedidos no Postgres. Falta só criar o projeto
e colar as chaves — sem isso, login/cadastro respondem “autenticação ainda
não configurada” em vez de quebrar.

## 1. Criar o projeto

1. Em https://supabase.com/dashboard, crie um projeto (ex.: `valora`).
   Guarde a senha do banco que você definir.
2. Em **Project Settings → API**, copie:
   - **Project URL** → `SUPABASE_URL`
   - **Publishable key** (`sb_publishable_...`) ou anon key legada → `SUPABASE_ANON_KEY`
   - **Secret key** (`sb_secret_...`) ou service_role legada → `SUPABASE_SERVICE_ROLE_KEY`
     (somente servidor; nunca no navegador nem em variável pública)

## 2. Criar as tabelas

No **SQL Editor** do Supabase, cole e rode
`supabase/migrations/20261218000000_valora_auth_accounts.sql`
(ou `supabase db push` com a CLI). Isso cria `profiles`, `account_cart`,
`account_favorites`, `account_imports`, `checkouts` e `reviews`, com RLS
ligada e sem acesso público — só o servidor da Vercel acessa.

## 3. URLs de autenticação

Em **Authentication → URL Configuration**:

- **Site URL**: URL de produção da loja (ex.: `https://SUA-LOJA.vercel.app`).
  Não deixe `http://localhost:3000`, senão o link do e-mail aponta para localhost.
- **Redirect URLs**: adicione
  - `https://SUA-LOJA.vercel.app/confirmar-conta`
  - `https://SUA-LOJA.vercel.app/redefinir-senha`
  - `http://localhost:3000/**` (desenvolvimento)

## 4. Templates de e-mail (link no domínio da loja)

Em **Authentication → Emails → Templates**:

- **Confirm signup**: troque o link `{{ .ConfirmationURL }}` por
  `{{ .SiteURL }}/confirmar-conta?token_hash={{ .TokenHash }}&type=email`
- **Reset password**: troque por
  `{{ .SiteURL }}/redefinir-senha?token_hash={{ .TokenHash }}&type=recovery`

Assim o link abre a página da Valora (com botão de confirmar, que scanner
de e-mail não consome sozinho), funciona em qualquer aparelho e a sessão
vira cookie HttpOnly. O link é de uso único e expira em 1 hora por padrão
(**Authentication → Sign In / Providers → Email → Email OTP expiration**).

> Sem trocar o template, o link padrão do Supabase também funciona: ele
> volta para `/confirmar-conta` ou `/redefinir-senha` com os tokens no
> fragmento da URL, e a página troca por cookies e limpa a URL.

## 5. Remetente de e-mail (obrigatório para clientes reais)

O remetente embutido do Supabase só entrega para membros da equipe do
projeto e tem limite de 2 e-mails/hora. Para clientes de verdade:

1. Tenha um domínio próprio com SPF/DKIM/DMARC verificados num provedor
   de e-mail transacional (Resend, SendGrid, Amazon SES, etc.).
2. Em **Authentication → Emails → SMTP Settings**, configure host, porta,
   usuário, senha, **sender email** (ex.: `loja@seudominio.com.br`) e
   **sender name** (`Valora Beauty`).
3. Desligue rastreamento/reescrita de links no provedor (quebra a confirmação).
4. Se precisar de mais volume, suba **Authentication → Rate Limits**.

## 6. Variáveis na Vercel

Em **Vercel → projeto → Settings → Environment Variables** (Production e
Preview), cadastre as de `.env.example`:

```
SUPABASE_URL=https://SEU-PROJETO.supabase.co
SUPABASE_ANON_KEY=sb_publishable_...
SUPABASE_SERVICE_ROLE_KEY=sb_secret_...
SITE_URL=https://SUA-LOJA.vercel.app
```

Depois faça um novo deploy. `SITE_URL` precisa ser igual à Site URL do
Supabase; sem ela, o código usa o domínio de produção da Vercel.

## 7. Conferir ponta a ponta

1. Abra `/cadastro`, crie uma conta com um e-mail seu.
2. Clique no link do e-mail → cai em `/confirmar-conta` → **Confirmar e entrar**.
3. Confira que entrou, adicione um item à sacola e favorite um produto.
4. Saia, entre de novo e confira sacola/favoritos/pedidos preservados.
5. Teste **Esqueci minha senha** → link → `/redefinir-senha` → nova senha.
6. Clique de novo num link já usado: deve mostrar “link expirou ou já foi
   usado” com opção de pedir outro.

## Notas

- Sacola e favoritos de visitante migram para a conta no primeiro login
  (maior quantidade vence, sem duplicar em nova tentativa).
- Pedidos/checkouts criados logado ficam vinculados ao usuário do Supabase.
  Dados antigos do banco em memória não são recuperáveis.
- Se o CAPTCHA for ligado no Supabase, os formulários precisarão enviar
  `captcha_token`; hoje ele deve ficar desligado.

## Painel admin (/admin)

1. Rode também `supabase/migrations/20261218010000_valora_admin_catalog.sql`
   (categorias, produtos, configurações + seed) e
   `supabase/migrations/20261218020000_valora_customer_roles.sql`
   (`profiles.role` + função atômica de troca de role) no SQL Editor.
2. Acesso: entrar em `/entrar` com e-mail confirmado e `profiles.role='admin'`
   e abrir `/admin` (ou pelo link Admin na conta). Em **Clientes**, um admin
   torna outro cliente administrador ou remove a administração, com
   confirmação; ninguém remove o próprio acesso e a loja mantém pelo menos
   um administrador. `ADMIN_EMAILS` (padrão: loja + Samuel Gmail/Hotmail) é
   só bootstrap/recuperação enquanto não existe nenhum admin persistido —
   não desfaz uma remoção feita no painel.
3. O painel gerencia produtos (preço/estoque/foto/status), categorias, pedidos
   (status), clientes e suas roles, avaliações (moderação) e configurações.
4. A loja lê o catálogo do banco via `/api/catalog`; sem a migração, usa o
   catálogo estático de `public/catalog.js` como fallback.

## Frete híbrido (motoboy + Melhor Envio)
- Migração `20261218030000_valora_shipping.sql`: colunas de entrega no pedido
  (método, cidade/UF, CEP, prazo) e seed da configuração.
- Admin > Configurações: ativar/desativar motoboy, horário de corte, frete
  grátis a partir de, CEP de origem e cidades com preço fixo/prazo
  (uma por linha: `Cidade/UF; preço; prazo`). Padrão: Jaboatão R$ 15,
  Recife R$ 20, Olinda R$ 25 — confirmar preços reais com a dona da loja.
- Correios/transportadora: cotação real via API do Melhor Envio
  (`POST /api/v2/me/shipment/calculate`) quando `MELHOR_ENVIO_TOKEN` e CEP de
  origem estiverem na Vercel. Sem token, nenhuma cotação é inventada.
  Falta da loja: conta Melhor Envio + token, CEP de origem confirmado,
  peso/medidas reais dos produtos (hoje pacote padrão 15×20×5 cm, ~300 g).
  Etiqueta/compra de frete ainda não automatizadas: gerar no painel Melhor Envio.

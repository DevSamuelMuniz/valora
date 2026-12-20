# Valora Beauty

Loja Valora Beauty, com identidade vinho e champanhe, catálogo de maquiagem e cuidados com a pele.

## Autenticação e banco (Supabase)

Login/cadastro com e-mail e senha usam **Supabase Auth**; sacola, favoritos
e pedidos ficam no **Postgres** do Supabase. O navegador só fala com
`/api/*` e a sessão fica em cookies HttpOnly — a chave secreta nunca vai
para o frontend.

Para ligar num ambiente novo, siga **[SUPABASE.md](SUPABASE.md)**:
criar o projeto, rodar a migração em `supabase/migrations/`, configurar
Site URL/redirects, templates de e-mail, SMTP e as variáveis da Vercel
(modelo em `.env.example`). Sem as variáveis, as telas de conta avisam que
a autenticação ainda não foi configurada, em vez de quebrar.

## Executar localmente

Node.js 18 ou superior. Sem dependências npm. Copie `.env.example` para `.env` e preencha as chaves do Supabase para testar login/cadastro.

```bash
npm install -g vercel
vercel dev
```

A loja local abre em `http://localhost:3000`.

## Deploy na Vercel

1. Envie este diretório para um repositório Git.
2. Conecte o repositório na Vercel (Import → selecione o repo).
3. O Vercel detecta automaticamente o `@vercel/node` e a configuração em `vercel.json`.
4. Faça o deploy.

Ou via CLI:

```bash
vercel --prod
```

## Páginas

- `/`: catálogo e filtros.
- `/produto/:id`: galeria, especificações, quantidade, cálculo de frete, recomendações e avaliações.
- `/sacola`: itens e quantidade.
- `/checkout/:uuid`: dados, entrega e revisão, com ID do servidor e acesso vinculado à sessão.
- `/pedido/:uuid`: resumo e andamento do pedido.
- `/privacidade`: tratamento de dados e exclusão da própria conta/sessão.
- `/conta`: meus pedidos, sacola, favoritos, dados e privacidade.
- `/favoritos`: produtos salvos.
- `/entrar`, `/cadastro`: login e cadastro com e-mail e senha (Supabase Auth).
- `/confirmar-conta`: confirmação do e-mail pelo link enviado.
- `/recuperar-senha`, `/redefinir-senha`: recuperação de senha.

Checkout grava nome, e-mail, celular e endereço completo no pedido. Pagamento por Pix/cartão via Asaas (sem a chave no servidor, retorna erro amigável e o pedido fica salvo para finalizar pelo WhatsApp) ou finalização pelo WhatsApp, que também registra o pedido. Antes de publicar, rode as migrations de `supabase/migrations/` — em especial `20261219010000_valora_order_customer.sql`.

Pós-venda em `/pedido/<id>` e `/conta`: progress bar com etapas reais (aceito → em preparo → pronto para entrega/entregador chamado → em rota/entregador pegou → entregue), avançadas uma a uma pela loja no Admin, sem integração automática com Uber/motoboy. Rode `20261220000000_valora_order_progress.sql` para gravar horários e histórico de cada etapa.

## Estrutura

```
public/        # Frontend estático (HTML, CSS, JS, imagens)
api/           # Serverless functions da API (@vercel/node)
api/_utils.js  # Utilitários compartilhados (sessão CSRF, conta, JSON)
api/_supabase.js # Supabase Auth + Postgres (somente servidor)
api/auth/      # Cadastro, login, confirmação, recuperação, logout
supabase/      # Migração SQL das tabelas da conta
vercel.json    # Rotas e config do Vercel
package.json   # Scripts e engine Node
```

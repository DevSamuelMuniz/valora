# Valora Beauty

Loja de demonstração com identidade vinho e champanhe, catálogo de maquiagem e cuidados com a pele.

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

A prévia local abre em `http://localhost:3000`.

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
- `/produto/:id`: galeria, especificações, quantidade, simulação de frete, recomendações e avaliações.
- `/sacola`: itens e quantidade.
- `/checkout/:uuid`: dados, entrega e revisão, com ID do servidor e acesso vinculado à sessão.
- `/pedido/:uuid`: resumo de demonstração.
- `/privacidade`: tratamento de dados da prévia e exclusão da própria sessão.
- `/conta`: meus pedidos, sacola, favoritos, dados e privacidade.
- `/favoritos`: produtos salvos.
- `/entrar`, `/cadastro`: login e cadastro com e-mail e senha (Supabase Auth).
- `/confirmar-conta`: confirmação do e-mail pelo link enviado.
- `/recuperar-senha`, `/redefinir-senha`: recuperação de senha.

Todos os produtos, marcas, preços e fotos são ilustrativos. Frete não consulta transportadora. Pagamento não está conectado: nenhuma cobrança é criada.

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

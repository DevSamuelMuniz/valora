# Valora Beauty

Loja de demonstração com identidade vinho e champanhe, catálogo de maquiagem e cuidados com a pele.

## ⚠️ Adaptação para Vercel

Este projeto foi originalmente desenvolvido para **Cloudflare Workers + D1** (banco `env.DB`). Para rodar no **Vercel**, foi adaptado:

- O frontend estático (`public/`) é servido diretamente pelo Vercel.
- A API do Worker foi convertida em **serverless functions** em `api/` (`@vercel/node`).
- O banco D1 foi substituído por um **banco em memória** (`db.js`) para demonstração.
- `vercel.json` define as rotas de fallback (SPA) e de arquivos estáticos.

### Limitação do banco em memória

Funções serverless do Vercel são **stateless**. Dados gravados no banco em memória persistem apenas enquanto a instância da função estiver "quente" (reusada). Em um **cold start** o estado é resetado (sessões, checkouts e pedidos não sobrevivem à reinicialização).

Para produção, substitua `db.js` por um banco persistente (Vercel Postgres, Neon, Supabase etc.) mantendo a mesma interface (`prepare`, `bind`, `first`, `all`, `run`, `batch`).

## Executar localmente

Node.js 18 ou superior. Sem dependências npm.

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
- `/entrar`, `/cadastro`: login com ChatGPT.

Todos os produtos, marcas, preços e fotos são ilustrativos. Frete não consulta transportadora. Pagamento não está conectado: nenhuma cobrança é criada.

## Estrutura

```
public/        # Frontend estático (HTML, CSS, JS, imagens)
api/           # Serverless functions da API (@vercel/node)
api/_utils.js  # Utilitários compartilhados (banco, sessão, CSRF, JSON)
db.js          # Banco em memória para demonstração
vercel.json    # Rotas e config do Vercel
package.json   # Scripts e engine Node
```

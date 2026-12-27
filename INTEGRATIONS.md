# Infraestrutura e integrações

## Implementado nesta entrega

- Autenticação por e-mail/senha no Supabase Auth, com confirmação por link de uso único, recuperação de senha e sessão persistente em cookies HttpOnly (ver SUPABASE.md).
- Sacola, favoritos, importações, checkouts/pedidos e avaliações no Postgres do Supabase, acessados só pelo servidor com a chave secreta; RLS ligada sem acesso público.
- Catálogo compartilhado com validação de preço e quantidade no servidor.
- Cookies `__Host-`, Secure, HttpOnly e SameSite=Lax para sessão da conta e CSRF da sessão anônima.
- Checkouts com UUID v4, autorização por proprietário da sessão, expiração em 24 horas e criação idempotente.
- Páginas de produto, sacola, checkout, resumo de simulação e privacidade.
- Cotação de frete demonstrativa; seleção e total conferidos no servidor.
- Notas de 1 a 5 estrelas, comentários pendentes de moderação, sem avaliações fictícias ou selo de compra verificada.
- Exclusão dos registros da própria sessão. Sem captura de dados de cartão. Nome, endereço e contatos da demonstração não são enviados.
- CSP e demais cabeçalhos de segurança. Sem fontes remotas ou analytics adicionados pela aplicação.

## Pagamento: Asaas ou Pagar.me

O provedor ainda não foi escolhido nem conectado. `POST /api/checkouts/:id/payment` falha com 503 e não cria cobrança. Não há código de pagamento ativo, webhook financeiro ou credencial de gateway nesta entrega.

A integração deve usar checkout hospedado para evitar o trânsito de dados de cartão na Valora. O pedido precisa ser recalculado e gravado antes de criar a cobrança. Salvar o ID do checkout externo e a referência do pedido. A confirmação virá de evento autenticado no servidor, com idempotência por ID de evento, comparação de valor/moeda e transições de estado válidas. Nunca confirmar pagamento por uma URL de retorno ou por informação enviada pelo navegador.

No Asaas, o endpoint documentado é `POST /v3/checkouts`; o checkout hospedado admite PIX e cartão. Webhooks usam um token de autenticação próprio no header `asaas-access-token`; esse token não deve ser a chave de API. Os eventos de checkout incluem `CHECKOUT_PAID`, mas é preciso validar o objeto recebido e a referência financeira antes de atualizar o pedido.

Fontes: https://docs.asaas.com/reference/criar-novo-checkout , https://docs.asaas.com/docs/faq-do-asaas-checkout , https://docs.asaas.com/docs/webhooks-faq . Confirmar a documentação do provedor escolhido na implementação e testar em sandbox.

Credenciais deverão ser configuradas como segredos do servidor; nunca em `public/`, no Git ou no chat. O webhook real precisará de um endpoint acessível pelo provedor; a prévia privada exige login e não está preparada para notificações externas.

## Frete, envio e entrega

O calculador atual retorna duas opções ilustrativas e não consulta uma transportadora. Para operar: CEP de origem, dimensões e peso por SKU, estoque real, embalagens, modalidades e credencial do serviço escolhido. Persistir uma cotação com validade e vínculo ao endereço e aos itens, validando-a novamente ao pagar.

Após o pagamento: reserva/baixa de estoque de forma transacional, separação, emissão/compra de etiqueta pelo operador, rastreio, eventos de transporte, entrega e comunicação ao cliente. Esses processos NÃO são executados nesta prévia. Não existe painel de expedição ou integração logística ativa.

## LGPD e produção

A página de privacidade descreve o tratamento efetivo da prévia. Ela não certifica conformidade. Antes de coletar dados reais, definir o controlador, a identificação comercial e contato de privacidade, finalidades e bases legais, retenção por obrigação comercial/fiscal, operadores, direitos do titular e resposta a incidentes. A retenção de 24h desta demonstração não é a política de pedidos reais.

A sacola permanece no navegador; o token de sessão é essencial. A rotina de expurgo é limitada a 100 registros por tipo na abertura de novas sessões, não um cron com prazo garantido. No ambiente público, adicionar rate limiting de borda e proteção contra automação, monitoração, alertas e testes com os provedores; criar mecanismos seguros de recuperação do pedido para o comprador e de administração/expedição para a loja.

Fontes: https://www.gov.br/anpd/pt-br/centrais-de-conteudo/materiais-educativos-e-publicacoes/guia_lgpd_final.pdf , https://api-security.owasp.org/editions/2023/en/0xa1-broken-object-level-authorization/ .

## Asaas + WhatsApp (19/12/2026)
Env na Vercel: ASAAS_API_KEY, ASAAS_ENV=sandbox|production, ASAAS_WEBHOOK_TOKEN, VALORA_WHATSAPP=5585999572599.
Webhook Asaas: POST https://valorabeauty.vercel.app/api/webhooks/asaas com token igual ASAAS_WEBHOOK_TOKEN, eventos PAYMENT_CONFIRMED/PAYMENT_RECEIVED.
Rodar migration 20261219000000_valora_asaas.sql no Supabase. Sem chave, pagamento retorna 503 e WhatsApp segue se número configurado.

## Loja real: dados do pedido (19/12/2026)

- UI pública sem textos de prévia/demonstração: a Valora é loja real.
- `POST /api/checkouts/:id/payment` exige e grava nome, e-mail, celular e
  endereço completo (CEP, rua, número, complemento, bairro, cidade, estado)
  em `public.checkouts` antes de cobrar — migration
  `20261219010000_valora_order_customer.sql`, que deve rodar no Supabase
  antes do deploy deste código.
- WhatsApp grava o pedido como `pending` (aguardando confirmação) e só
  então devolve o link wa.me; repetir devolve o mesmo link, sem duplicar.
- Pix/cartão sem `ASAAS_API_KEY`: 503 `payment_not_configured` com mensagem
  amigável; os dados ficam salvos e o checkout continua aberto para a
  cliente finalizar pelo WhatsApp. Com cobrança criada, o pedido vira
  `pending` e o webhook (`PAYMENT_CONFIRMED`/`PAYMENT_RECEIVED`) marca `paid`.
- Admin (Pedidos) mostra nome, e-mail, celular, endereço completo, entrega
  e método/status de pagamento de cada pedido.

## WhatsApp automático (27/12/2026)

Mesma lógica do Mangora, adaptada: a Vercel enfileira em
`whatsapp_outbox` (Supabase) e o worker em `worker/` (Render gratuito)
mantém o socket Baileys, com sessão cifrada em `whatsapp_connection`.
Pedido novo (WhatsApp ou Asaas) gera comanda para a dona e confirmação
para a cliente; cada etapa do pós-venda gera mensagem de progresso,
sempre com link público `/acompanhar/<token>`. Falha de WhatsApp nunca
derruba compra nem etapa; fila com dedupe/retry e erros visíveis no
Admin > WhatsApp, onde também conecta por QR, desconecta e configura
número/interruptores (lugar único).

Para ligar: rodar `supabase/migrations/20261227000000_valora_whatsapp.sql`
(inclui o pós-venda de 20/12 se ainda não rodou), publicar o worker pelo
`render.yaml`, definir no Render SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY,
VALORA_WHATSAPP_WORKER_SECRET e VALORA_WHATSAPP_ENCRYPTION_KEY, e na
Vercel VALORA_WHATSAPP_WORKER_URL + o mesmo VALORA_WHATSAPP_WORKER_SECRET.
Depois, Admin > WhatsApp > aceitar o risco > escanear o QR com o número
da loja (de preferência dedicado: conexão não oficial, risco de bloqueio).

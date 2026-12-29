/**
 * Painel admin da Valora (/admin).
 * Acesso controlado no servidor (/api/admin): sessão + profiles.role='admin'.
 * Sem login -> /entrar?retorno=/admin. Logado sem permissão -> acesso negado.
 */

const ORDER_LABELS = {
  draft: 'Checkout em aberto', pending: 'Aguardando confirmação',
  accepted: 'Pedido aceito', preparing: 'Em preparo',
  ready_for_delivery: 'Pronto para entrega — entregador chamado',
  out_for_delivery: 'Em rota — entregador pegou',
  delivered: 'Entregue', cancelled: 'Cancelado'
};
// Só a próxima etapa real aparece: nada de pular direto para entregue.
const ORDER_NEXT = {
  draft: ['cancelled'], pending: ['accepted', 'cancelled'],
  accepted: ['preparing', 'cancelled'],
  preparing: ['ready_for_delivery', 'cancelled'],
  ready_for_delivery: ['out_for_delivery', 'preparing', 'cancelled'],
  out_for_delivery: ['delivered'], delivered: [], cancelled: []
};
const REVIEW_LABELS = { pending: 'Pendente', approved: 'Aprovada', rejected: 'Rejeitada' };

export async function adminPage({ main, esc, api, money, toast }) {
  document.title = 'Painel da loja | Valora Beauty';
  main.innerHTML = '<section class="wrap empty"><h1>Painel da loja</h1><p role="status">Carregando…</p></section>';
  let data;
  try {
    data = await api('/api/admin');
  } catch (error) {
    if (error.status === 401) { location.replace('/entrar?retorno=/admin'); return; }
    main.innerHTML = `<section class="wrap empty"><h1>Acesso restrito</h1>
      <p>${esc(error.message)}</p>
      <p class="muted">Entre com o e-mail da loja autorizado para gerenciar produtos, pedidos e configurações.</p>
      <a class="button" href="/entrar?retorno=/admin">Entrar com outra conta</a>
      <a class="text-link" href="/">Voltar para a loja</a></section>`;
    return;
  }

  const m = data.metrics;
  const cents = (value) => Math.round(Number(String(value).replace(',', '.')) * 100) || 0;
  const reais = (value) => (value / 100).toFixed(2).replace('.', ',');

  const sections = [['produtos', 'Produtos'], ['categorias', 'Categorias'], ['pedidos', 'Pedidos'],
    ['clientes', 'Clientes'], ['avaliacoes', 'Avaliações'], ['whatsapp', 'WhatsApp'], ['config', 'Configurações']];
  main.innerHTML = `<div class="admin-shell">
    <aside class="admin-sidebar">
      <a class="admin-brand" href="/" aria-label="Valora Beauty, voltar para a loja">
        <img src="/assets/logo-gold.webp" width="150" height="81" alt="Valora Beauty">
      </a>
      <p class="admin-sidebar-note">Painel da loja</p>
      <nav class="admin-nav" aria-label="Seções do painel">
        ${sections.map(([id, label], i) => `<button type="button" data-tab="${id}" aria-pressed="${i === 0}"><span>${label}</span></button>`).join('')}
      </nav>
      <div class="admin-sidebar-foot">
        <a href="/conta">Minha conta</a>
        <a href="/">Ver a loja</a>
      </div>
    </aside>
    <div class="admin-main">
      <header class="admin-topbar">
        <div><p class="section-note">Administração</p><h1>Gerenciar a Valora</h1></div>
        <div class="admin-user-chip"><span class="admin-avatar" aria-hidden="true">${esc((data.admin || 'V').slice(0, 1).toUpperCase())}</span>
          <span><strong>Admin</strong><small>${esc(data.admin)}</small></span></div>
      </header>
      <div class="admin-content">
        <p class="admin-source">Catálogo ${data.source === 'database' ? 'no banco de dados' : 'estático (rode a migração do admin no Supabase)'}</p>
        <div class="admin-metrics">
          ${[['Produtos ativos', m.activeProducts], ['Estoque baixo', m.lowStock],
             ['Pedidos', m.orders], ['Receita (pedidos)', money(m.revenueCents)],
             ['Clientes', m.customers], ['Avaliações pendentes', m.pendingReviews]]
            .map(([label, value]) => `<article><strong>${esc(value)}</strong><span>${label}</span></article>`).join('')}
        </div>
        <p class="form-message" id="admin-message" role="status"></p>

    <section data-panel="produtos">
      <div class="section-head"><h2>Produtos</h2>
        <button class="button" id="new-product" type="button">Novo produto</button></div>
      <div class="admin-table-wrap"><table class="admin-table"><thead><tr>
        <th>Produto</th><th>Categoria</th><th>Preço</th><th>Estoque</th><th>Status</th><th></th>
      </tr></thead><tbody>
      ${data.products.map((p) => `<tr>
        <td><strong>${esc(p.name)}</strong><br><span class="muted">${esc(p.brand)} · ${esc(p.id)}</span></td>
        <td>${esc(p.category)}</td><td>${money(p.price)}</td>
        <td>${p.stock}${p.stock <= 3 ? ' ⚠' : ''}</td>
        <td>${p.active === false ? 'Oculto' : 'Na loja'}</td>
        <td><button class="text-link" data-edit="${esc(p.id)}" type="button">Editar</button></td>
      </tr>`).join('')}
      </tbody></table></div>
      <form id="product-form" class="admin-form" hidden>
        <h3 id="product-form-title">Novo produto</h3>
        <input type="hidden" name="id">
        <label>Nome <input name="name" required maxlength="120"></label>
        <label>Marca <input name="brand" maxlength="60"></label>
        <label>Categoria <select name="categoryId">
          <option value="">Sem categoria</option>
          ${data.categories.map((c) => `<option value="${esc(c.id)}">${esc(c.name)}</option>`).join('')}
        </select></label>
        <label>Preço (R$) <input name="price" inputmode="decimal" required placeholder="24,90"></label>
        <label>Preço anterior (R$, opcional) <input name="compareAt" inputmode="decimal"></label>
        <label>Estoque <input name="stock" type="number" min="0" step="1" value="0"></label>
        <label>Tamanho <input name="size" maxlength="40" placeholder="30 ml"></label>
        <label>Variação <input name="variant" maxlength="60" value="Única"></label>
        <label>Link da foto <input name="image" maxlength="500" placeholder="/assets/batom.webp"></label>
        <label>Anexar foto do dispositivo
          <input name="imageFile" type="file" accept="image/jpeg,image/png,image/webp" aria-describedby="product-image-help">
        </label>
        <p class="fine" id="product-image-help">JPEG, PNG ou WebP de até 3 MB. A imagem será enviada ao salvar.</p>
        <img id="product-image-preview" alt="Foto selecionada para o produto" width="120" hidden>
        <label>Chamada <input name="tag" maxlength="60"></label>
        <label>Acabamento <input name="finish" maxlength="60"></label>
        <label>Descrição <textarea name="description" rows="3" maxlength="2000"></textarea></label>
        <label class="admin-check"><input type="checkbox" name="active" checked> Visível na loja</label>
        <label class="admin-check"><input type="checkbox" name="featured"> Destaque</label>
        <div class="admin-actions">
          <button class="button" type="submit">Salvar produto</button>
          <button class="button secondary" id="delete-product" type="button" hidden>Excluir</button>
          <button class="text-link" id="cancel-product" type="button">Cancelar</button>
        </div>
      </form>
    </section>

    <section data-panel="categorias" hidden>
      <h2>Categorias</h2>
      <ul class="admin-list">${data.categories.map((c) => `<li><strong>${esc(c.name)}</strong>
        <span class="muted">${esc(c.id)}</span>
        <button class="text-link" data-delete-category="${esc(c.id)}" type="button">Excluir</button></li>`).join('')}</ul>
      <form id="category-form" class="admin-form">
        <label>Nova categoria <input name="name" required maxlength="60"></label>
        <button class="button" type="submit">Adicionar categoria</button>
      </form>
    </section>

    <section data-panel="pedidos" hidden>
      <h2>Pedidos</h2>
      ${data.orders.length ? `<div class="admin-table-wrap"><table class="admin-table"><thead><tr>
        <th>Data</th><th>Cliente</th><th>Itens</th><th>Entrega</th><th>Pagamento</th><th>Total</th><th>Status</th></tr></thead><tbody>
        ${data.orders.map((o) => `<tr>
          <td>${new Date(o.createdAt).toLocaleDateString('pt-BR')}</td>
          <td>${o.customerName ? `<strong>${esc(o.customerName)}</strong><br>` : ''}<span class="muted">${esc(o.customerEmail || '—')}${o.customerPhone ? `<br>${esc(o.customerPhone)}` : ''}</span></td>
          <td>${o.items.map((i) => `${i.quantity}× ${esc(i.name)}`).join('<br>')}</td>
          <td>${o.address?.street ? `${esc(o.address.street)}, ${esc(o.address.number)}${o.address.complement ? ' · ' + esc(o.address.complement) : ''}<br><span class="muted">${esc(o.address.neighborhood)} · ${esc(o.address.city)}/${esc(o.address.state)} · CEP ${esc(o.address.cep)}</span><br>` : ''}${o.shippingLabel ? `${esc(o.shippingLabel)}<br><span class="muted">${esc(o.shippingEta)} · frete ${money(o.shipping)}</span>` : '<span class="muted">Frete a calcular</span>'}</td>
          <td>${o.paymentMethod ? `${esc({ pix: 'Pix', card: 'Cartão', whatsapp: 'WhatsApp' }[o.paymentMethod] || o.paymentMethod)}${o.paymentStatus ? `<br><span class="muted">${esc(o.paymentStatus)}</span>` : ''}` : '<span class="muted">—</span>'}</td>
          <td>${money(o.total)}</td>
          <td><strong>${esc(o.progress?.label || ORDER_LABELS[o.status] || o.status)}</strong>
          ${(o.nextStatuses || ORDER_NEXT[o.status] || []).length ? `<select data-order-status="${esc(o.id)}" aria-label="Avançar etapa do pedido">
            <option value="">Avançar etapa…</option>
            ${(o.nextStatuses || ORDER_NEXT[o.status]).map((value) =>
              `<option value="${value}">${ORDER_LABELS[value] || value}</option>`).join('')}
          </select>` : '<br><span class="muted">Etapa final</span>'}
          <br><span class="muted">Marque “pronto” só após chamar o entregador e “em rota” só após ele pegar.</span></td></tr>`).join('')}
        </tbody></table></div>` : '<p class="muted">Nenhum pedido ainda.</p>'}
    </section>

    <section data-panel="clientes" hidden>
      <h2>Clientes</h2>
      <p class="muted">Torne um cliente administrador para ele acessar este painel, ou remova a administração. Você não pode remover o seu próprio acesso, e a loja sempre mantém pelo menos um administrador.</p>
      ${data.customers.length ? `<ul class="admin-list">${data.customers.map((c) => {
        const admin = c.role === 'admin' || c.isAdmin;
        const self = c.isSelf || c.id === data.adminId;
        return `<li>
        <strong>${esc(c.full_name || 'Sem nome')}</strong> <span class="muted">${esc(c.email || '')}</span>
        <span class="admin-role-badge ${admin ? 'is-admin' : ''}">${admin ? 'Administrador' : 'Cliente'}</span>
        ${self ? '<span class="muted">(você)</span>' : ''}
        <span class="muted">${c.created_at ? new Date(c.created_at).toLocaleDateString('pt-BR') : ''}</span>
        <button class="button secondary" type="button" data-customer-role="${esc(c.id)}"
          data-next-role="${admin ? 'customer' : 'admin'}" data-customer-email="${esc(c.email || '')}"
          ${self && admin ? 'disabled title="Você não pode remover o seu próprio acesso"' : ''}>
          ${admin ? 'Remover administração' : 'Tornar administrador'}</button></li>`;
      }).join('')}</ul>`
        : '<p class="muted">Nenhuma conta cadastrada ainda.</p>'}
    </section>

    <section data-panel="avaliacoes" hidden>
      <h2>Avaliações</h2>
      ${data.reviews.length ? `<ul class="admin-list">${data.reviews.map((r) => `<li>
        <strong>${'★'.repeat(r.rating)}${'☆'.repeat(5 - r.rating)}</strong>
        <span class="muted">${esc(r.product_id)} · ${REVIEW_LABELS[r.status] || esc(r.status)}</span>
        <p>${esc(r.comment)}</p>
        <select data-review-status="${esc(r.id)}" aria-label="Moderação da avaliação">
          ${Object.entries(REVIEW_LABELS).map(([value, label]) =>
            `<option value="${value}" ${r.status === value ? 'selected' : ''}>${label}</option>`).join('')}
        </select>
        <button class="text-link" data-delete-review="${esc(r.id)}" type="button">Excluir</button></li>`).join('')}</ul>`
        : '<p class="muted">Nenhuma avaliação recebida.</p>'}
    </section>

    <section data-panel="whatsapp" hidden>
      <h2>WhatsApp da loja</h2>
      <p class="muted">Conecte o número da loja para receber a comanda de cada pedido novo e avisar a cliente a cada etapa, sem digitar nada. A conexão é não oficial (aparelho conectado): use de preferência um número dedicado da loja, porque o WhatsApp pode bloquear números que enviam mensagens automáticas.</p>
      <div id="whatsapp-box"></div>
      <form id="whatsapp-settings" class="admin-form">
        <label>WhatsApp da loja (número que a cliente chama)
          <input name="storePhone" maxlength="30" value="${esc(data.whatsapp?.storePhone || '')}" placeholder="+55 85 99957-2599"></label>
        <label class="admin-check"><input type="checkbox" name="ownerMessages" ${data.whatsapp?.ownerMessagesEnabled !== false ? 'checked' : ''}> Receber comanda de pedido novo neste WhatsApp</label>
        <label class="admin-check"><input type="checkbox" name="customerMessages" ${data.whatsapp?.customerMessagesEnabled !== false ? 'checked' : ''}> Enviar confirmação e progresso do pedido para a cliente</label>
        <button class="button" type="submit">Salvar WhatsApp</button>
      </form>
      <p class="fine" id="whatsapp-queue"></p>
      <div id="whatsapp-recent"></div>
    </section>

    <section data-panel="config" hidden>
      <h2>Configurações da loja</h2>
      <form id="settings-form" class="admin-form">
        <label>Nome da loja <input name="storeName" maxlength="80" value="${esc(data.settings.storeName || 'Valora Beauty')}"></label>
        <label>Instagram <input name="instagram" maxlength="60" value="${esc(data.settings.instagram || '')}" placeholder="@valorabeauty"></label>
        <label>Aviso no topo da loja <input name="announcement" maxlength="200" value="${esc(data.settings.announcement || '')}"></label>
        <label>Frete grátis a partir de (R$, 0 = desligado)
          <input name="freeShippingFrom" inputmode="decimal" value="${reais(data.settings.shipping?.freeShippingFromCents ?? data.settings.freeShippingFromCents ?? 0)}"></label>
        <h3>Frete — motoboy hoje + Correios/transportadora</h3>
        <label class="admin-check"><input type="checkbox" name="motoboyEnabled" ${data.settings.shipping?.motoboyEnabled !== false ? 'checked' : ''}> Motoboy hoje ativo (preço fixo por cidade; você chama o motoboy após embalar)</label>
        <label>Horário de corte para entrega hoje <input name="cutoffTime" type="time" value="${esc(data.settings.shipping?.cutoffTime || '15:00')}"></label>
        <label>CEP de origem (sua casa/loja, para cotar Correios/transportadora)
          <input name="originCep" inputmode="numeric" maxlength="9" value="${esc(data.settings.shipping?.originCep || '')}" placeholder="54430-230"></label>
        <label>Cidades do motoboy — uma por linha: Cidade/UF; preço; prazo
          <textarea name="zones" rows="5" placeholder="Olinda/PE; 25,00; Hoje, em até 4h">${esc((data.settings.shipping?.zones || []).map((z) => `${z.city}/${z.state}; ${(z.priceCents / 100).toFixed(2).replace('.', ',')}; ${z.eta}`).join('\n'))}</textarea></label>
        <p class="fine">Correios/transportadora cotam pelo CEP via Melhor Envio quando o token da conta da loja estiver configurado no servidor (MELHOR_ENVIO_TOKEN). Sem token, o checkout mostra só o motoboy e avisa que a cotação está aguardando configuração — nenhum preço é inventado.</p>
        <button class="button" type="submit">Salvar configurações</button>
      </form>
      <p class="fine">Quem pode entrar neste painel: contas com role de administrador (gerencie em Clientes), com a senha da própria conta. ADMIN_EMAILS é só bootstrap/recuperação.</p>
    </section>
      </div>
    </div>
  </div>`;

  const message = main.querySelector('#admin-message');
  const done = (text) => { message.textContent = text; toast(text); };
  const fail = (error) => { message.textContent = error.message; };

  main.querySelectorAll('[data-tab]').forEach((button) => {
    button.onclick = () => {
      main.querySelectorAll('[data-tab]').forEach((b) => b.setAttribute('aria-pressed', String(b === button)));
      main.querySelectorAll('[data-panel]').forEach((panel) => {
        panel.hidden = panel.dataset.panel !== button.dataset.tab;
      });
    };
  });

  const form = main.querySelector('#product-form');
  const imageFile = form.elements.imageFile;
  const imagePreview = form.querySelector('#product-image-preview');
  const saveProduct = form.querySelector('button[type="submit"]');
  let localPreview;
  const showImage = (url) => {
    if (localPreview) URL.revokeObjectURL(localPreview);
    localPreview = url?.startsWith('blob:') ? url : null;
    imagePreview.hidden = !url;
    if (url) imagePreview.src = url;
    else imagePreview.removeAttribute('src');
  };
  imageFile.onchange = () => {
    imageFile.setCustomValidity('');
    const file = imageFile.files[0];
    if (file && (!imageFile.accept.split(',').includes(file.type) || !file.size || file.size > 3 * 1024 * 1024)) {
      imageFile.setCustomValidity('Use JPEG, PNG ou WebP com até 3 MB.');
      imageFile.reportValidity();
      showImage(form.image.value);
      return;
    }
    showImage(file ? URL.createObjectURL(file) : form.image.value);
  };
  const openForm = (product) => {
    if (saveProduct.disabled) return;
    form.hidden = false;
    main.querySelector('#product-form-title').textContent = product ? `Editar ${product.name}` : 'Novo produto';
    form.id.value = product?.id || '';
    form.name.value = product?.name || '';
    form.brand.value = product?.brand || '';
    form.categoryId.value = product?.categoryId || '';
    form.price.value = product ? reais(product.price) : '';
    form.compareAt.value = product?.compareAt ? reais(product.compareAt) : '';
    form.stock.value = product?.stock ?? 0;
    form.size.value = product?.size || '';
    form.variant.value = product?.variant || 'Única';
    form.image.value = product?.image || '';
    imageFile.value = '';
    imageFile.setCustomValidity('');
    showImage(form.image.value);
    form.tag.value = product?.tag || '';
    form.finish.value = product?.finish || '';
    form.description.value = product?.description || '';
    form.active.checked = product?.active !== false;
    form.featured.checked = Boolean(product?.featured);
    main.querySelector('#delete-product').hidden = !product;
    form.scrollIntoView({ behavior: 'smooth' });
  };
  main.querySelector('#new-product').onclick = () => openForm(null);
  main.querySelector('#cancel-product').onclick = () => {
    if (saveProduct.disabled) return;
    showImage('');
    form.hidden = true;
  };
  main.querySelectorAll('[data-edit]').forEach((button) => {
    button.onclick = () => openForm(data.products.find((p) => p.id === button.dataset.edit));
  });
  form.onsubmit = async (event) => {
    event.preventDefault();
    if (saveProduct.disabled) return;
    const payload = {
      name: form.name.value, brand: form.brand.value, categoryId: form.categoryId.value,
      price: cents(form.price.value),
      compareAt: form.compareAt.value ? cents(form.compareAt.value) : null,
      stock: Number(form.stock.value), size: form.size.value, variant: form.variant.value,
      image: form.image.value, tag: form.tag.value, finish: form.finish.value,
      description: form.description.value,
      active: form.active.checked, featured: form.featured.checked
    };
    const file = imageFile.files[0];
    saveProduct.disabled = true;
    imageFile.disabled = true;
    try {
      if (file) {
        const { url } = await api('/api/admin/product-image', { method: 'POST', file });
        payload.image = url;
        form.image.value = url;
        imageFile.value = '';
        showImage(url);
      }
      if (form.id.value) {
        await api(`/api/admin/products?id=${encodeURIComponent(form.id.value)}`, { method: 'PATCH', data: payload });
        done('Produto atualizado.');
      } else {
        await api('/api/admin/products', { method: 'POST', data: payload });
        done('Produto cadastrado.');
      }
      if (localPreview) URL.revokeObjectURL(localPreview);
      await adminPage({ main, esc, api, money, toast });
    } catch (error) { fail(error); }
    finally {
      saveProduct.disabled = false;
      imageFile.disabled = false;
    }
  };
  main.querySelector('#delete-product').onclick = async () => {
    if (saveProduct.disabled) return;
    if (!confirm('Excluir este produto da loja?')) return;
    try {
      await api(`/api/admin/products?id=${encodeURIComponent(form.id.value)}`, { method: 'DELETE', data: {} });
      done('Produto excluído.');
      adminPage({ main, esc, api, money, toast });
    } catch (error) { fail(error); }
  };

  main.querySelector('#category-form').onsubmit = async (event) => {
    event.preventDefault();
    try {
      await api('/api/admin/categories', { method: 'POST', data: { name: event.target.name.value } });
      done('Categoria adicionada.');
      adminPage({ main, esc, api, money, toast });
    } catch (error) { fail(error); }
  };
  main.querySelectorAll('[data-delete-category]').forEach((button) => {
    button.onclick = async () => {
      if (!confirm('Excluir esta categoria? Os produtos ficam sem categoria.')) return;
      try {
        await api(`/api/admin/categories?id=${encodeURIComponent(button.dataset.deleteCategory)}`,
          { method: 'DELETE', data: {} });
        done('Categoria excluída.');
        adminPage({ main, esc, api, money, toast });
      } catch (error) { fail(error); }
    };
  });

  main.querySelectorAll('[data-order-status]').forEach((select) => {
    select.onchange = async () => {
      if (!select.value) return;
      select.disabled = true;
      try {
        await api(`/api/admin/orders?id=${encodeURIComponent(select.dataset.orderStatus)}`,
          { method: 'PATCH', data: { status: select.value } });
        done('Etapa do pedido atualizada. A cliente já vê no acompanhamento.');
        adminPage({ main, esc, api, money, toast });
      } catch (error) { fail(error); select.disabled = false; select.value = ''; }
    };
  });
  main.querySelectorAll('[data-review-status]').forEach((select) => {
    select.onchange = async () => {
      try {
        await api(`/api/admin/reviews?id=${encodeURIComponent(select.dataset.reviewStatus)}`,
          { method: 'PATCH', data: { status: select.value } });
        done('Avaliação moderada.');
      } catch (error) { fail(error); }
    };
  });
  main.querySelectorAll('[data-delete-review]').forEach((button) => {
    button.onclick = async () => {
      if (!confirm('Excluir esta avaliação?')) return;
      try {
        await api(`/api/admin/reviews?id=${encodeURIComponent(button.dataset.deleteReview)}`,
          { method: 'DELETE', data: {} });
        done('Avaliação excluída.');
        adminPage({ main, esc, api, money, toast });
      } catch (error) { fail(error); }
    };
  });

  main.querySelectorAll('[data-customer-role]').forEach((button) => {
    button.onclick = async () => {
      const nextRole = button.dataset.nextRole;
      const email = button.dataset.customerEmail || 'este cliente';
      const question = nextRole === 'admin'
        ? `Tornar ${email} administrador da Valora? Ele poderá gerenciar produtos, pedidos, clientes e configurações.`
        : `Remover a administração de ${email}? Ele volta a ser apenas cliente e perde o acesso ao painel.`;
      if (!confirm(question)) return;
      button.disabled = true;
      try {
        await api(`/api/admin/customers?id=${encodeURIComponent(button.dataset.customerRole)}`,
          { method: 'PATCH', data: { role: nextRole } });
        done(nextRole === 'admin' ? 'Cliente agora é administrador.' : 'Administração removida.');
        adminPage({ main, esc, api, money, toast });
      } catch (error) { fail(error); button.disabled = false; }
    };
  });

  const waBox = main.querySelector('#whatsapp-box');
  const waQueue = main.querySelector('#whatsapp-queue');
  const waRecent = main.querySelector('#whatsapp-recent');
  let waPoll = null;
  const renderWhatsapp = (wa) => {
    if (!wa) return;
    const connected = wa.status === 'connected';
    const labels = { connected: 'Conectado', connecting: 'Conectando…', awaiting_qr: 'Aguardando leitura do QR', disconnected: 'Desconectado', error: 'Precisa de atenção' };
    waBox.innerHTML = `
      <p><strong>Status:</strong> ${esc(labels[wa.status] || wa.status || 'Desconectado')}
      ${wa.phoneNumber ? ` · número conectado <strong>${esc(wa.phoneNumber)}</strong>` : ''}</p>
      ${wa.lastError ? `<p class="form-message">${esc(wa.lastError)}</p>` : ''}
      ${!wa.workerConfigured ? '<p class="muted">Serviço de WhatsApp ainda não publicado no servidor. As mensagens já ficam na fila e saem quando conectar.</p>' : ''}
      ${wa.qrDataUrl ? `<p>Escaneie com o WhatsApp da loja: <strong>Aparelhos conectados → Conectar um aparelho</strong>.</p>
        <img src="${wa.qrDataUrl}" alt="QR Code para conectar o WhatsApp da loja" width="260" height="260">` : ''}
      ${connected
        ? '<button class="button secondary" id="wa-disconnect" type="button">Desconectar WhatsApp</button>'
        : `<label class="admin-check"><input type="checkbox" id="wa-risk"> Entendo que a conexão é não oficial e o WhatsApp pode bloquear o número; prefiro usar um número dedicado da loja.</label>
           <button class="button" id="wa-connect" type="button">Conectar pelo QR Code</button>`}`;
    waQueue.textContent = `Fila de mensagens: ${wa.queued || 0} aguardando · ${wa.failed || 0} com erro.`;
    waRecent.innerHTML = (wa.recent || []).length
      ? `<h3>Últimas mensagens</h3><ul class="admin-list">${wa.recent.map((m) => `<li><strong>${esc({ owner_order: 'Comanda para a loja', customer_order: 'Confirmação para a cliente', customer_progress: 'Progresso para a cliente' }[m.kind] || m.kind)}</strong>
          <span class="muted">${esc(m.recipient)} · ${esc({ queued: 'aguardando', sending: 'enviando', sent: 'enviada', failed: 'erro' }[m.status] || m.status)}${m.attempts ? ` · ${m.attempts} tentativa(s)` : ''}</span>
          ${m.last_error ? `<br><span class="muted">${esc(m.last_error)}</span>` : ''}</li>`).join('')}</ul>`
      : '';
    const connect = main.querySelector('#wa-connect');
    if (connect) connect.onclick = async () => {
      if (!main.querySelector('#wa-risk').checked) { fail(new Error('Marque que entendeu o risco para conectar.')); return; }
      connect.disabled = true;
      try {
        const r = await api('/api/admin/whatsapp', { method: 'POST', data: { action: 'connect', acceptRisk: true } });
        renderWhatsapp(r.whatsapp); pollWhatsapp();
      } catch (error) { fail(error); connect.disabled = false; pollWhatsapp(); }
    };
    const disconnect = main.querySelector('#wa-disconnect');
    if (disconnect) disconnect.onclick = async () => {
      if (!confirm('Desconectar o WhatsApp da loja? As mensagens automáticas param até conectar de novo.')) return;
      try {
        const r = await api('/api/admin/whatsapp', { method: 'POST', data: { action: 'disconnect' } });
        renderWhatsapp(r.whatsapp); done('WhatsApp desconectado.');
      } catch (error) { fail(error); }
    };
  };
  const pollWhatsapp = () => {
    clearInterval(waPoll);
    let tries = 0;
    waPoll = setInterval(async () => {
      tries += 1;
      try {
        const r = await api('/api/admin/whatsapp', { method: 'POST', data: { action: 'status' } });
        renderWhatsapp(r.whatsapp);
        if (r.whatsapp.status === 'connected' || tries > 40) clearInterval(waPoll);
      } catch { clearInterval(waPoll); }
    }, 4000);
  };
  renderWhatsapp(data.whatsapp);
  main.querySelector('#whatsapp-settings').onsubmit = async (event) => {
    event.preventDefault();
    const f = event.target;
    try {
      const r = await api('/api/admin/whatsapp', {
        method: 'POST',
        data: { action: 'settings', storePhone: f.storePhone.value,
          ownerMessagesEnabled: f.ownerMessages.checked,
          customerMessagesEnabled: f.customerMessages.checked }
      });
      renderWhatsapp(r.whatsapp); done('WhatsApp salvo.');
    } catch (error) { fail(error); }
  };

  main.querySelector('#settings-form').onsubmit = async (event) => {
    event.preventDefault();
    const f = event.target;
    try {
      await api('/api/admin/settings', {
        method: 'PUT',
        data: {
          storeName: f.storeName.value,
          instagram: f.instagram.value, announcement: f.announcement.value,
          freeShippingFromCents: cents(f.freeShippingFrom.value),
          shipping: {
            motoboyEnabled: f.motoboyEnabled.checked,
            cutoffTime: f.cutoffTime.value || '15:00',
            freeShippingFromCents: cents(f.freeShippingFrom.value),
            originCep: f.originCep.value.replace(/\D/g, ''),
            zones: f.zones.value.split('\n').map((line) => line.trim()).filter(Boolean).map((line) => {
              const [place, price, ...eta] = line.split(';').map((x) => x.trim());
              const [city, state] = (place || '').split('/').map((x) => x.trim());
              return { city, state: (state || '').toUpperCase(), priceCents: cents(price || '0'), eta: eta.join('; ') };
            })
          }
        }
      });
      done('Configurações salvas.');
    } catch (error) { fail(error); }
  };
}

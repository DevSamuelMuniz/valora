import { api } from './network.js';

/**
 * Telas de autenticação Valora (Supabase Auth via /api/auth/*).
 * Simples e premium: um formulário por vez, erro/sucesso no lugar,
 * confirmação de e-mail com botão (anti-prefetch de scanner de e-mail).
 */

function field({ id, label, type = 'text', autocomplete, placeholder = '', required = true, hint = '' }) {
  return `<div class="auth-field">
    <label for="${id}">${label}</label>
    <div class="auth-input-wrap">
      <input id="${id}" name="${id}" type="${type}" autocomplete="${autocomplete}"
        placeholder="${placeholder}" ${required ? 'required' : ''}>
      ${type === 'password' ? `<button type="button" class="auth-show" data-show="${id}" aria-label="Mostrar senha">Mostrar</button>` : ''}
    </div>
    ${hint ? `<p class="fine">${hint}</p>` : ''}
  </div>`;
}

function bindShowPassword(root) {
  root.querySelectorAll('[data-show]').forEach((button) => {
    button.onclick = () => {
      const input = root.querySelector(`#${button.dataset.show}`);
      const showing = input.type === 'text';
      input.type = showing ? 'password' : 'text';
      button.textContent = showing ? 'Mostrar' : 'Ocultar';
      button.setAttribute('aria-label', showing ? 'Mostrar senha' : 'Ocultar senha');
      input.focus();
    };
  });
}

function setStatus(root, message, kind = 'error') {
  const box = root.querySelector('.auth-status');
  if (!box) return;
  box.textContent = message || '';
  box.className = `auth-status ${message ? kind : ''}`;
  box.hidden = !message;
}

function setBusy(form, busy, label) {
  const button = form.querySelector('button[type="submit"]');
  if (!button) return;
  if (busy) {
    button.dataset.label = button.textContent;
    button.textContent = label || 'Aguarde…';
  } else if (button.dataset.label) {
    button.textContent = button.dataset.label;
  }
  button.disabled = busy;
  form.querySelectorAll('input').forEach((input) => { input.disabled = busy; });
}

function shell({ esc, icon, eyebrow, title, intro, cardTitle, cardIntro, body }) {
  return `<section class="wrap auth-page">
    <div class="auth-intro">
      <p class="section-note">${esc(eyebrow)}</p>
      <h1>${title}</h1>
      <p>${esc(intro)}</p>
      <div class="auth-benefit">${icon('bag')}Sua sacola continua aqui</div>
      <div class="auth-benefit">${icon('heart')}Favoritos salvos na sua conta</div>
      <div class="auth-benefit">${icon('truck')}Pedidos e acompanhamento</div>
    </div>
    <div class="auth-card">
      <h2>${esc(cardTitle)}</h2>
      ${cardIntro ? `<p>${esc(cardIntro)}</p>` : ''}
      <div class="auth-status" role="alert" aria-live="polite" hidden></div>
      ${body}
    </div>
  </section>`;
}

export function loginPage(ctx, signup = false) {
  const { main, esc, icon, customer, safeReturn } = ctx;
  const params = new URLSearchParams(location.search);
  const returnTo = params.get('continuar') === 'compra' ? '/retomar-compra' : safeReturn(params.get('retorno'));
  if (customer.user && !customer.error) { location.replace(returnTo); return; }
  document.title = `${signup ? 'Criar conta' : 'Entrar'} | Valora Beauty`;
  const query = params.get('continuar') === 'compra' ? '?continuar=compra' : `?retorno=${encodeURIComponent(returnTo)}`;

  main.innerHTML = shell({
    esc, icon,
    eyebrow: 'Seu espaço na Valora',
    title: signup ? 'Seu cuidado merece<br>um lugar só seu.' : 'Seus favoritos.<br>Sempre com você.',
    intro: 'Guarde sua sacola, salve os produtos que você ama e acompanhe seus pedidos em um só lugar.',
    cardTitle: signup ? 'Crie sua conta na Valora' : 'Entre para continuar',
    cardIntro: returnTo === '/retomar-compra'
      ? 'Sua sacola está guardada. Depois de entrar, você volta para finalizar a compra.'
      : 'É bom ter você por aqui. Acesse seu espaço de beleza.',
    body: `
      <form id="auth-form" novalidate>
        ${signup ? field({ id: 'name', label: 'Seu nome', autocomplete: 'name', placeholder: 'Como podemos te chamar?' }) : ''}
        ${field({ id: 'email', label: 'E-mail', type: 'email', autocomplete: 'email', placeholder: 'voce@email.com' })}
        ${field({
          id: 'password', label: 'Senha', type: 'password',
          autocomplete: signup ? 'new-password' : 'current-password',
          placeholder: signup ? 'Mínimo de 8 caracteres' : 'Sua senha',
          hint: signup ? 'Use pelo menos 8 caracteres. Você confirma a conta pelo link enviado ao e-mail.' : ''
        })}
        ${signup ? field({ id: 'password-confirm', label: 'Confirmar senha', type: 'password', autocomplete: 'new-password', placeholder: 'Repita a senha' }) : ''}
        ${signup ? '' : `<p class="auth-forgot"><a class="text-link" href="/recuperar-senha">Esqueci minha senha</a></p>`}
        <button class="button full" type="submit">${signup ? 'Criar minha conta' : 'Entrar'}</button>
      </form>
      <div id="auth-resend" hidden>
        <p class="fine">Não chegou? Confira a caixa de spam ou peça um novo link de confirmação.</p>
        <button class="button secondary full" type="button" id="resend-button">Reenviar link de confirmação</button>
      </div>
      <div class="auth-switch">${signup ? 'Já tem conta?' : 'Primeira vez por aqui?'}
        <a class="text-link" href="/${signup ? 'entrar' : 'cadastro'}${query}">${signup ? 'Entrar' : 'Criar conta'}</a>
      </div>
      <a class="text-link small" href="/#catalogo">Continuar navegando sem login</a>
      <p class="fine">Ao entrar, a sacola e os favoritos deste navegador serão sincronizados com sua conta.
      <a href="/privacidade">Saiba como usamos seus dados.</a></p>`
  });

  const form = main.querySelector('#auth-form');
  bindShowPassword(form);
  const resendBox = main.querySelector('#auth-resend');
  let pendingEmail = '';

  main.querySelector('#resend-button').onclick = async (event) => {
    const button = event.currentTarget;
    button.disabled = true;
    try {
      const result = await api('/api/auth/resend', { method: 'POST', data: { email: pendingEmail } });
      setStatus(main, result.message, 'success');
    } catch (error) {
      setStatus(main, error.message);
    } finally {
      setTimeout(() => { button.disabled = false; }, 30000);
    }
  };

  form.onsubmit = async (event) => {
    event.preventDefault();
    setStatus(main, '');
    const email = form.email.value.trim();
    const password = form.password.value;
    if (signup) {
      if (form.name.value.trim().length < 2) { setStatus(main, 'Informe seu nome.'); form.name.focus(); return; }
      if (password.length < 8) { setStatus(main, 'A senha precisa ter pelo menos 8 caracteres.'); form.password.focus(); return; }
      if (password !== form['password-confirm'].value) {
        setStatus(main, 'As senhas não conferem. Confira e tente de novo.');
        form['password-confirm'].focus();
        return;
      }
    }
    setBusy(form, true, signup ? 'Criando sua conta…' : 'Entrando…');
    try {
      const result = await api(`/api/auth/${signup ? 'signup' : 'login'}`, {
        method: 'POST',
        data: signup ? { name: form.name.value.trim(), email, password } : { email, password }
      });
      if (result.needsConfirmation) {
        pendingEmail = email;
        form.hidden = true;
        resendBox.hidden = false;
        setStatus(main, `Quase lá! Enviamos um link de confirmação para ${email}. Abra o link para ativar sua conta e entrar — ele vale por tempo limitado e só pode ser usado uma vez.`, 'success');
        return;
      }
      location.assign(returnTo);
    } catch (error) {
      setStatus(main, error.message);
      if (error.code === 'email_not_confirmed') {
        pendingEmail = email;
        resendBox.hidden = false;
      }
      setBusy(form, false);
    }
  };
}

export function confirmPage(ctx) {
  const { main, esc, icon, safeReturn } = ctx;
  document.title = 'Confirmar conta | Valora Beauty';
  const params = new URLSearchParams(location.search);
  const hash = new URLSearchParams(location.hash.replace(/^#/, ''));
  const tokenHash = params.get('token_hash');
  const type = params.get('type') || 'email';
  const returnTo = safeReturn(params.get('retorno') || params.get('next'));
  const hashError = hash.get('error_description') || params.get('error_description');

  const showError = (message) => {
    main.innerHTML = shell({
      esc, icon,
      eyebrow: 'Confirmação de conta',
      title: 'Esse link<br>não vale mais.',
      intro: 'Links de confirmação são de uso único e expiram por segurança.',
      cardTitle: 'Solicite um novo link',
      cardIntro: message,
      body: `
        <form id="auth-form" novalidate>
          ${field({ id: 'email', label: 'E-mail da conta', type: 'email', autocomplete: 'email', placeholder: 'voce@email.com' })}
          <button class="button full" type="submit">Enviar novo link de confirmação</button>
        </form>
        <div class="auth-switch">Já confirmou? <a class="text-link" href="/entrar">Entrar</a></div>`
    });
    const form = main.querySelector('#auth-form');
    form.onsubmit = async (event) => {
      event.preventDefault();
      setBusy(form, true, 'Enviando…');
      try {
        const result = await api('/api/auth/resend', { method: 'POST', data: { email: form.email.value.trim() } });
        setStatus(main, result.message, 'success');
        form.hidden = true;
      } catch (error) {
        setStatus(main, error.message);
        setBusy(form, false);
      }
    };
  };

  if (hashError) {
    history.replaceState(null, '', location.pathname);
    showError('Este link expirou ou já foi usado.');
    return;
  }

  // Fluxo com tokens no fragmento (template padrão do Supabase).
  if (hash.get('access_token') && hash.get('refresh_token')) {
    main.innerHTML = shell({
      esc, icon,
      eyebrow: 'Confirmação de conta',
      title: 'Confirmando<br>sua conta…',
      intro: 'Um instante, estamos ativando seu acesso.',
      cardTitle: 'Quase lá',
      cardIntro: '',
      body: '<p role="status">Confirmando…</p>'
    });
    const payload = {
      accessToken: hash.get('access_token'),
      refreshToken: hash.get('refresh_token'),
      expiresIn: Number(hash.get('expires_in')) || 3600,
      purpose: hash.get('type') === 'recovery' ? 'recovery' : 'confirmation'
    };
    history.replaceState(null, '', location.pathname + location.search);
    api('/api/auth/session', { method: 'POST', data: payload })
      .then((result) => {
        if (result.purpose === 'recovery') location.replace('/redefinir-senha');
        else location.replace(returnTo);
      })
      .catch(() => showError('Este link expirou ou já foi usado.'));
    return;
  }

  if (!tokenHash) {
    showError('Não encontramos o código de confirmação neste link.');
    return;
  }

  // Botão explícito: scanner de e-mail não consome o token no GET.
  main.innerHTML = shell({
    esc, icon,
    eyebrow: 'Confirmação de conta',
    title: 'Falta um toque<br>para entrar.',
    intro: 'Confirme seu e-mail para ativar a conta e guardar sacola, favoritos e pedidos.',
    cardTitle: 'Confirmar meu e-mail',
    cardIntro: 'Ao confirmar, você já entra na sua conta neste aparelho.',
    body: `
      <form id="auth-form">
        <button class="button full" type="submit">Confirmar e entrar</button>
      </form>
      <p class="fine">Este link é de uso único e expira por segurança. Se não foi você que criou a conta, ignore o e-mail.</p>
      <div class="auth-switch">Já confirmou? <a class="text-link" href="/entrar">Entrar</a></div>`
  });
  const form = main.querySelector('#auth-form');
  form.onsubmit = async (event) => {
    event.preventDefault();
    setBusy(form, true, 'Confirmando…');
    try {
      const result = await api('/api/auth/verify', { method: 'POST', data: { tokenHash, type } });
      history.replaceState(null, '', location.pathname);
      if (result.purpose === 'recovery') location.replace('/redefinir-senha');
      else location.replace(returnTo);
    } catch (error) {
      showError(error.message);
    }
  };
}

export function recoverPage(ctx) {
  const { main, esc, icon } = ctx;
  document.title = 'Recuperar senha | Valora Beauty';
  main.innerHTML = shell({
    esc, icon,
    eyebrow: 'Recuperar senha',
    title: 'Acontece.<br>A gente resolve.',
    intro: 'Enviamos um link seguro para você criar uma nova senha.',
    cardTitle: 'Esqueci minha senha',
    cardIntro: 'Informe o e-mail da sua conta.',
    body: `
      <form id="auth-form" novalidate>
        ${field({ id: 'email', label: 'E-mail', type: 'email', autocomplete: 'email', placeholder: 'voce@email.com' })}
        <button class="button full" type="submit">Enviar link de recuperação</button>
      </form>
      <div class="auth-switch">Lembrou a senha? <a class="text-link" href="/entrar">Entrar</a></div>`
  });
  const form = main.querySelector('#auth-form');
  form.onsubmit = async (event) => {
    event.preventDefault();
    setBusy(form, true, 'Enviando…');
    try {
      const result = await api('/api/auth/recover', { method: 'POST', data: { email: form.email.value.trim() } });
      form.hidden = true;
      setStatus(main, `${result.message} O link expira por segurança e só pode ser usado uma vez.`, 'success');
    } catch (error) {
      setStatus(main, error.message);
      setBusy(form, false);
    }
  };
}

export function resetPasswordPage(ctx) {
  const { main, esc, icon, customer } = ctx;
  document.title = 'Nova senha | Valora Beauty';
  const hash = new URLSearchParams(location.hash.replace(/^#/, ''));
  const params = new URLSearchParams(location.search);
  const tokenHash = params.get('token_hash');

  const renderForm = () => {
    main.innerHTML = shell({
      esc, icon,
      eyebrow: 'Nova senha',
      title: 'Escolha uma<br>nova senha.',
      intro: 'Depois de salvar, você continua na sua conta neste aparelho.',
      cardTitle: 'Definir nova senha',
      cardIntro: 'Use pelo menos 8 caracteres.',
      body: `
        <form id="auth-form" novalidate>
          ${field({ id: 'password', label: 'Nova senha', type: 'password', autocomplete: 'new-password', placeholder: 'Mínimo de 8 caracteres' })}
          ${field({ id: 'password-confirm', label: 'Confirmar nova senha', type: 'password', autocomplete: 'new-password', placeholder: 'Repita a senha' })}
          <button class="button full" type="submit">Salvar nova senha</button>
        </form>
        <div class="auth-switch">Não pediu isso? <a class="text-link" href="/entrar">Entrar</a></div>`
    });
    const form = main.querySelector('#auth-form');
    bindShowPassword(form);
    form.onsubmit = async (event) => {
      event.preventDefault();
      if (form.password.value.length < 8) { setStatus(main, 'A senha precisa ter pelo menos 8 caracteres.'); return; }
      if (form.password.value !== form['password-confirm'].value) {
        setStatus(main, 'As senhas não conferem. Confira e tente de novo.');
        return;
      }
      setBusy(form, true, 'Salvando…');
      try {
        await api('/api/auth/reset-password', { method: 'POST', data: { password: form.password.value } });
        location.replace('/conta');
      } catch (error) {
        setStatus(main, error.message);
        setBusy(form, false);
      }
    };
  };

  const expired = () => {
    main.innerHTML = shell({
      esc, icon,
      eyebrow: 'Nova senha',
      title: 'Esse link<br>não vale mais.',
      intro: 'Links de recuperação são de uso único e expiram por segurança.',
      cardTitle: 'Solicite um novo link',
      cardIntro: 'Este link expirou ou já foi usado.',
      body: `<a class="button full" href="/recuperar-senha">Pedir novo link</a>
        <div class="auth-switch">Já tem a senha? <a class="text-link" href="/entrar">Entrar</a></div>`
    });
  };

  if (hash.get('error_description') || params.get('error_description')) {
    history.replaceState(null, '', location.pathname);
    expired();
    return;
  }
  if (hash.get('access_token') && hash.get('refresh_token')) {
    const payload = {
      accessToken: hash.get('access_token'),
      refreshToken: hash.get('refresh_token'),
      expiresIn: Number(hash.get('expires_in')) || 3600,
      purpose: 'recovery'
    };
    history.replaceState(null, '', location.pathname);
    api('/api/auth/session', { method: 'POST', data: payload }).then(renderForm).catch(expired);
    return;
  }
  if (tokenHash) {
    main.innerHTML = shell({
      esc, icon,
      eyebrow: 'Nova senha',
      title: 'Um toque<br>para continuar.',
      intro: 'Confirme para abrir a tela de nova senha.',
      cardTitle: 'Continuar',
      cardIntro: '',
      body: `<form id="auth-form"><button class="button full" type="submit">Criar nova senha</button></form>`
    });
    main.querySelector('#auth-form').onsubmit = async (event) => {
      event.preventDefault();
      try {
        await api('/api/auth/verify', { method: 'POST', data: { tokenHash, type: 'recovery' } });
        history.replaceState(null, '', location.pathname);
        renderForm();
      } catch {
        expired();
      }
    };
    return;
  }
  if (customer.user) { renderForm(); return; }
  expired();
}

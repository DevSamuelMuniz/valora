/**
 * Autenticação Valora via Supabase Auth (somente servidor).
 *
 * POST /api/auth/signup           { name, email, password }
 * POST /api/auth/login            { email, password }
 * POST /api/auth/logout
 * POST /api/auth/resend           { email }            (reenvia confirmação)
 * POST /api/auth/recover          { email }            (link de nova senha)
 * POST /api/auth/verify           { tokenHash, type }  (link do e-mail)
 * POST /api/auth/session          { accessToken, refreshToken } (hash do link)
 * POST /api/auth/reset-password   { password }         (sessão de recuperação)
 *
 * Tokens ficam em cookies HttpOnly; nada de token no localStorage.
 * O link de confirmação é de uso único e expira conforme o Supabase
 * (Authentication → Email → OTP expiry). Ver docs em SUPABASE.md.
 */

import { json, body, errorJson, ApiError, requireSameOrigin, accountState, store, legacyAccountId } from '../_utils.js';
import {
  authRequest,
  authErrorMessage,
  siteUrl,
  sessionCookies,
  clearSessionCookies,
  withCookies,
  userView,
  currentIdentity,
  parseCookies,
  supabaseConfig
} from '../_supabase.js';

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function cleanEmail(value) {
  const email = String(value || '').trim().toLowerCase();
  if (!EMAIL.test(email) || email.length > 254) throw new ApiError(422, 'Informe um e-mail válido.');
  return email;
}

function cleanPassword(value) {
  const password = String(value || '');
  if (password.length < 8 || password.length > 72) {
    throw new ApiError(422, 'A senha precisa ter entre 8 e 72 caracteres.');
  }
  return password;
}

async function authenticatedResponse(request, session, extra = {}) {
  const user = userView(session.user);
  if (!user) throw new ApiError(502, 'Não foi possível concluir agora. Tente novamente.');
  await store.upsertProfile(user, await legacyAccountId(request));
  const state = await accountState(user);
  return json(
    { authenticated: true, user, ...state, ...extra },
    200,
    withCookies({}, sessionCookies(session))
  );
}

async function signup(request) {
  const data = await body(request);
  const name = String(data.name || '').trim().slice(0, 80);
  if (name.length < 2) throw new ApiError(422, 'Informe seu nome.');
  const email = cleanEmail(data.email);
  const password = cleanPassword(data.password);
  const redirectTo = `${siteUrl(request)}/confirmar-conta`;
  const result = await authRequest(`/signup?redirect_to=${encodeURIComponent(redirectTo)}`, {
    method: 'POST',
    body: { email, password, data: { full_name: name } }
  });
  if (!result.ok) {
    throw new ApiError(result.status === 422 ? 422 : 400, authErrorMessage(result.data, 'Não foi possível criar sua conta agora.'));
  }
  // Com confirmação por e-mail ligada, o Supabase não devolve sessão:
  // a conta só entra depois de clicar no link (página /confirmar-conta).
  if (result.data?.access_token && result.data?.user) {
    return authenticatedResponse(request, result.data, { needsConfirmation: false });
  }
  return json({
    authenticated: false,
    needsConfirmation: true,
    email,
    message: 'Enviamos um link de confirmação para seu e-mail. Abra o link para ativar sua conta e entrar.'
  }, 201);
}

async function login(request) {
  const data = await body(request);
  const email = cleanEmail(data.email);
  const password = String(data.password || '');
  if (!password) throw new ApiError(422, 'Informe sua senha.');
  const result = await authRequest('/token?grant_type=password', {
    method: 'POST',
    body: { email, password }
  });
  if (!result.ok || !result.data?.access_token) {
    const message = authErrorMessage(result.data, 'E-mail ou senha incorretos.');
    const code = message.startsWith('Confirme seu e-mail') ? 'email_not_confirmed' : 'invalid_credentials';
    throw new ApiError(401, message, code);
  }
  return authenticatedResponse(request, result.data);
}

async function logout(request) {
  const { accessToken } = await currentIdentity(request);
  if (accessToken) {
    // Revoga o refresh token no Supabase; mesmo se falhar, limpamos os cookies.
    await authRequest('/logout?scope=local', { method: 'POST', accessToken }).catch(() => null);
  }
  return json({ authenticated: false }, 200, withCookies({}, clearSessionCookies()));
}

async function resend(request) {
  const data = await body(request);
  const email = cleanEmail(data.email);
  const redirectTo = `${siteUrl(request)}/confirmar-conta`;
  const result = await authRequest(`/resend?redirect_to=${encodeURIComponent(redirectTo)}`, {
    method: 'POST',
    body: { type: 'signup', email }
  });
  if (!result.ok && result.status === 429) {
    throw new ApiError(429, 'Aguarde alguns minutos antes de pedir outro link.');
  }
  // Resposta neutra: não revela se o e-mail existe ou já foi confirmado.
  return json({
    message: 'Se este e-mail estiver aguardando confirmação, um novo link foi enviado. Confira também a caixa de spam.'
  });
}

async function recover(request) {
  const data = await body(request);
  const email = cleanEmail(data.email);
  const redirectTo = `${siteUrl(request)}/redefinir-senha`;
  const result = await authRequest(`/recover?redirect_to=${encodeURIComponent(redirectTo)}`, {
    method: 'POST',
    body: { email }
  });
  if (!result.ok && result.status === 429) {
    throw new ApiError(429, 'Aguarde alguns minutos antes de pedir outro link.');
  }
  return json({
    message: 'Se houver uma conta com este e-mail, enviamos um link para criar uma nova senha.'
  });
}

async function verify(request) {
  const data = await body(request);
  const tokenHash = String(data.tokenHash || '');
  const type = String(data.type || 'email');
  if (!tokenHash || !['email', 'signup', 'recovery', 'invite', 'magiclink', 'email_change'].includes(type)) {
    throw new ApiError(422, 'Este link é inválido. Solicite um novo link.', 'link_invalid');
  }
  const result = await authRequest('/verify', {
    method: 'POST',
    body: { token_hash: tokenHash, type }
  });
  if (!result.ok || !result.data?.access_token) {
    throw new ApiError(400, 'Este link expirou ou já foi usado. Solicite um novo link.', 'link_expired');
  }
  return authenticatedResponse(request, result.data, {
    purpose: type === 'recovery' ? 'recovery' : 'confirmation'
  });
}

async function sessionFromHash(request) {
  // Links padrão do Supabase podem voltar com tokens no fragmento (#...).
  // A página de confirmação/redefinição envia os tokens uma única vez para
  // cá, eles viram cookies HttpOnly e o fragmento é limpo da URL.
  const data = await body(request);
  const accessToken = String(data.accessToken || '');
  const refreshToken = String(data.refreshToken || '');
  if (!accessToken || !refreshToken) throw new ApiError(422, 'Este link é inválido. Solicite um novo link.', 'link_invalid');
  const result = await authRequest('/user', { accessToken });
  if (!result.ok || !result.data?.id) {
    throw new ApiError(400, 'Este link expirou ou já foi usado. Solicite um novo link.', 'link_expired');
  }
  return authenticatedResponse(request, {
    access_token: accessToken,
    refresh_token: refreshToken,
    expires_in: Number(data.expiresIn) || 3600,
    user: result.data
  }, { purpose: data.purpose === 'recovery' ? 'recovery' : 'confirmation' });
}

async function resetPassword(request) {
  const data = await body(request);
  const password = cleanPassword(data.password);
  const { user, accessToken, cookies } = await currentIdentity(request);
  if (!user || !accessToken) {
    throw new ApiError(401, 'Este link expirou. Solicite um novo link para criar uma nova senha.', 'link_expired');
  }
  const result = await authRequest('/user', {
    method: 'PUT',
    accessToken,
    body: { password }
  });
  if (!result.ok) {
    throw new ApiError(400, authErrorMessage(result.data, 'Não foi possível salvar a nova senha.'));
  }
  return json(
    { authenticated: true, user, message: 'Senha atualizada. Você já está na sua conta.' },
    200,
    withCookies({}, cookies)
  );
}

const ACTIONS = {
  signup,
  login,
  logout,
  resend,
  recover,
  verify,
  session: sessionFromHash,
  'reset-password': resetPassword
};

export default async function handler(request, { params = {} } = {}) {
  try {
    if (request.method !== 'POST') throw new ApiError(405, 'Método não permitido.');
    requireSameOrigin(request);
    const action = params.action || new URL(request.url).pathname.split('/').pop();
    const fn = ACTIONS[action];
    if (!fn) throw new ApiError(404, 'Ação não encontrada.');
    if (!supabaseConfig().configured) {
      throw new ApiError(503, 'A autenticação ainda não foi configurada neste ambiente.', 'auth_not_configured');
    }
    return await fn(request);
  } catch (error) {
    return errorJson(error);
  }
}

export { parseCookies };

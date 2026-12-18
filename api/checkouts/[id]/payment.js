import { session, mutation, requireAccount, owned, errorJson, ApiError, routeParam } from '../../_utils.js';

export async function fetch(request, { params = {} } = {}) {
  try {
    mutation(request, session(request));
    const user = await requireAccount(request);
    await owned(routeParam(request, params, 'id', 'checkouts'), user.id);
    throw new ApiError(503, 'O provedor de pagamento ainda não foi configurado. Nenhuma cobrança foi criada.');
  } catch (error) {
    return errorJson(error);
  }
}

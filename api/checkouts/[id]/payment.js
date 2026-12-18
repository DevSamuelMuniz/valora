import { session, mutation, requireAccount, owned, errorJson, ApiError } from '../../_utils.js';

export default async function handler(request, { params = {} } = {}) {
  try {
    mutation(request, session(request));
    const user = await requireAccount(request);
    await owned(params.id, user.id);
    throw new ApiError(503, 'O provedor de pagamento ainda não foi configurado. Nenhuma cobrança foi criada.');
  } catch (error) {
    return errorJson(error);
  }
}

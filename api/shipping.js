/**
 * POST /api/shipping
 * Simulação de frete (ilustrativa).
 */

import { json, body, SECURITY, shippingOptions, ApiError } from './_utils.js';

export default async function handler(request) {
  try {
    const data = await body(request);
    if (typeof data.cep !== 'string' || !/^\d{8}$/.test(data.cep) || /^(\d)\1{7}$/.test(data.cep)) {
      throw new ApiError(422, 'Informe um CEP válido com 8 números.');
    }
    return json({ demo: true, message: 'Simulação de frete. Valores e prazos ilustrativos; integração com transportadora pendente.', options: shippingOptions });
  } catch (e) {
    return json({ error: e instanceof ApiError ? e.message : 'Não foi possível concluir agora. Tente novamente.' }, e.status || 500);
  }
}

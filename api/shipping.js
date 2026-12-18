import { json, body, shippingOptions, errorJson, ApiError } from './_utils.js';

export async function fetch(request) {
  try {
    const data = await body(request);
    if (typeof data.cep !== 'string' || !/^\d{8}$/.test(data.cep) || /^(\d)\1{7}$/.test(data.cep)) {
      throw new ApiError(422, 'Informe um CEP válido com 8 números.');
    }
    return json({ demo: true, message: 'Simulação de frete. Valores e prazos ilustrativos; integração com transportadora pendente.', options: shippingOptions });
  } catch (error) {
    return errorJson(error);
  }
}

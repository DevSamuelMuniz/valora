import { json, body, errorJson, ApiError } from './_utils.js';
import { shippingQuote, onlyDigits } from './_shipping.js';

export async function fetch(request) {
  try {
    const data = await body(request);
    const cep = onlyDigits(data.cep);
    if (!/^\d{8}$/.test(cep) || /^(\d)\1{7}$/.test(cep)) {
      throw new ApiError(422, 'Informe um CEP válido com 8 números.');
    }
    const quote = await shippingQuote({
      cep,
      city: typeof data.city === 'string' ? data.city.slice(0, 80) : '',
      state: typeof data.state === 'string' ? data.state.slice(0, 2) : '',
      subtotalCents: Number.isInteger(data.subtotalCents) ? data.subtotalCents : 0,
      itemCount: Number.isInteger(data.itemCount) ? data.itemCount : 1
    });
    return json({ demo: false, ...quote });
  } catch (error) {
    return errorJson(error);
  }
}

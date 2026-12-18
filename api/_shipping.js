/**
 * Frete híbrido da Valora — somente servidor.
 * 1) Motoboy hoje: preço fixo por cidade/zona, configurado no Admin
 *    (store_settings.settings.shipping). A loja chama o motoboy manualmente.
 * 2) Correios/transportadora: cotação real via API do Melhor Envio quando
 *    MELHOR_ENVIO_TOKEN e o CEP de origem estiverem configurados.
 *    Sem credenciais, a opção aparece como indisponível — nunca inventamos preço.
 */
import { dbRequest } from './_supabase.js';

export const DEFAULT_SHIPPING = {
  motoboyEnabled: true,
  cutoffTime: '15:00',
  freeShippingFromCents: 0,
  originCep: '',
  zones: [
    { city: 'Jaboatão dos Guararapes', state: 'PE', priceCents: 1500, eta: 'Hoje, em até 3h após a confirmação' },
    { city: 'Recife', state: 'PE', priceCents: 2000, eta: 'Hoje, em até 4h após a confirmação' },
    { city: 'Olinda', state: 'PE', priceCents: 2500, eta: 'Hoje, em até 4h após a confirmação' }
  ]
};

const norm = (v) => String(v || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase();
export const onlyDigits = (v) => String(v || '').replace(/\D/g, '');

export function normalizeShipping(raw) {
  const s = raw && typeof raw === 'object' ? raw : {};
  const zones = Array.isArray(s.zones) ? s.zones.slice(0, 50).map((z) => ({
    city: String(z?.city || '').trim().slice(0, 80),
    state: String(z?.state || '').trim().toUpperCase().slice(0, 2),
    priceCents: Number.isInteger(z?.priceCents) ? Math.min(Math.max(z.priceCents, 0), 100000) : 0,
    eta: String(z?.eta || '').trim().slice(0, 120)
  })).filter((z) => z.city) : DEFAULT_SHIPPING.zones;
  return {
    motoboyEnabled: s.motoboyEnabled !== false,
    cutoffTime: /^\d{2}:\d{2}$/.test(s.cutoffTime || '') ? s.cutoffTime : DEFAULT_SHIPPING.cutoffTime,
    freeShippingFromCents: Number.isInteger(s.freeShippingFromCents)
      ? Math.min(Math.max(s.freeShippingFromCents, 0), 10000000) : 0,
    originCep: onlyDigits(s.originCep).slice(0, 8),
    zones
  };
}

export async function loadShippingSettings() {
  try {
    const rows = await dbRequest('store_settings?id=eq.1&select=settings&limit=1');
    return normalizeShipping(rows?.[0]?.settings?.shipping);
  } catch {
    return normalizeShipping(null);
  }
}

export function motoboyOption(settings, { city, state, subtotalCents = 0 } = {}) {
  if (!settings.motoboyEnabled || !city) return null;
  const zone = settings.zones.find((z) =>
    norm(z.city) === norm(city) && (!state || !z.state || z.state === String(state).toUpperCase()));
  if (!zone) return null;
  const free = settings.freeShippingFromCents > 0 && subtotalCents >= settings.freeShippingFromCents;
  return {
    id: 'motoboy', method: 'motoboy', label: 'Motoboy hoje',
    price: free ? 0 : zone.priceCents,
    days: zone.eta || 'Hoje', eta: zone.eta || 'Hoje',
    city: zone.city, state: zone.state, cutoffTime: settings.cutoffTime,
    note: `Pedidos até ${settings.cutoffTime} para entrega hoje. A loja chama o motoboy após embalar.`
  };
}

export function melhorEnvioConfig(settings) {
  const token = process.env.MELHOR_ENVIO_TOKEN || '';
  const originCep = onlyDigits(process.env.MELHOR_ENVIO_ORIGIN_CEP || settings?.originCep || '');
  const sandbox = process.env.MELHOR_ENVIO_SANDBOX === '1';
  return { token, originCep, sandbox, configured: Boolean(token && originCep.length === 8) };
}

/** Cotação real Melhor Envio. Retorna [] sem credenciais; lança em erro da API. */
export async function quoteMelhorEnvio(settings, { cep, subtotalCents = 0, itemCount = 1 } = {}, fetchImpl = fetch) {
  const cfg = melhorEnvioConfig(settings);
  if (!cfg.configured) return { configured: false, options: [] };
  const base = cfg.sandbox ? 'https://sandbox.melhorenvio.com.br' : 'https://www.melhorenvio.com.br';
  const qty = Math.min(Math.max(Number(itemCount) || 1, 1), 50);
  const res = await fetchImpl(`${base}/api/v2/me/shipment/calculate`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${cfg.token}`,
      'Content-Type': 'application/json',
      Accept: 'application/json',
      'User-Agent': process.env.MELHOR_ENVIO_USER_AGENT || 'Valora Beauty (contato da loja)'
    },
    body: JSON.stringify({
      from: { postal_code: cfg.originCep },
      to: { postal_code: onlyDigits(cep) },
      products: [{
        id: 'valora-pacote', width: 15, height: 5, length: 20,
        weight: Math.max(0.3, 0.2 * qty),
        insurance_value: Math.max(1, (subtotalCents || 0) / 100),
        quantity: 1
      }],
      options: { receipt: false, own_hand: false }
    })
  });
  if (!res.ok) throw new Error(`Melhor Envio respondeu ${res.status}`);
  const data = await res.json();
  const options = (Array.isArray(data) ? data : [])
    .filter((s) => !s.error && s.price != null)
    .map((s) => {
      const days = s.custom_delivery_time ?? s.delivery_time;
      return {
        id: `melhor-envio:${s.id}`, method: 'carrier',
        label: `${s.company?.name || 'Transportadora'} ${s.name || ''}`.trim(),
        price: Math.round(Number(s.custom_price ?? s.price) * 100),
        days: days ? `${days} dia(s) úteis` : 'Prazo a confirmar',
        eta: days ? `${days} dia(s) úteis` : 'Prazo a confirmar',
        serviceId: s.id
      };
    })
    .sort((a, b) => a.price - b.price)
    .slice(0, 6);
  return { configured: true, options };
}

export async function shippingQuote({ cep, city, state, subtotalCents = 0, itemCount = 1 } = {}) {
  const settings = await loadShippingSettings();
  const options = [];
  const moto = motoboyOption(settings, { city, state, subtotalCents });
  if (moto) options.push(moto);
  let carrier = { configured: false, options: [] };
  let carrierError = '';
  try {
    carrier = await quoteMelhorEnvio(settings, { cep, subtotalCents, itemCount });
  } catch {
    carrierError = 'Não foi possível cotar Correios/transportadora agora.';
  }
  options.push(...carrier.options);
  return {
    options,
    motoboyAvailable: Boolean(moto),
    carrierConfigured: carrier.configured,
    message: carrier.configured
      ? (carrierError || 'Motoboy com preço fixo por cidade; Correios/transportadora cotados pelo CEP.')
      : 'Motoboy com preço fixo por cidade. Correios/transportadora: cotação pelo CEP aguardando a conta Melhor Envio da loja.'
  };
}

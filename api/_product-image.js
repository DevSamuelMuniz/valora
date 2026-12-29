import { keyHeaders, supabaseConfig } from './_supabase.js';
import { ApiError } from './_utils.js';

const bucket = 'valora-product-images';
const limit = 3 * 1024 * 1024;
const extensions = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };

function imageType(bytes) {
  if (bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return 'image/png';
  if (bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) return 'image/jpeg';
  if (bytes.subarray(0, 4).toString() === 'RIFF' && bytes.subarray(8, 12).toString() === 'WEBP') return 'image/webp';
  return null;
}

async function readImage(request) {
  if (Number(request.headers.get('content-length')) > limit) throw new ApiError(413, 'A foto deve ter até 3 MB.');
  const reader = request.body?.getReader();
  if (!reader) throw new ApiError(422, 'Selecione uma foto.');
  const chunks = [];
  let length = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    length += value.byteLength;
    if (length > limit) {
      await reader.cancel();
      throw new ApiError(413, 'A foto deve ter até 3 MB.');
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks, length);
}

// Called only after admin authorization and CSRF validation.
export async function uploadProductImage(request) {
  const bytes = await readImage(request);
  const mime = imageType(bytes);
  if (!mime || mime !== request.headers.get('content-type')) {
    throw new ApiError(415, 'Use uma imagem JPEG, PNG ou WebP válida.');
  }

  const { url, serviceKey, dbConfigured } = supabaseConfig();
  if (!dbConfigured) throw new ApiError(503, 'O armazenamento de fotos está indisponível.');
  const storage = url + '/storage/v1';
  const object = bucket + '/' + crypto.randomUUID() + '.' + extensions[mime];
  const headers = keyHeaders(serviceKey);
  const upload = () => {
    const body = new FormData();
    body.set('cacheControl', '31536000');
    body.set('', new Blob([bytes], { type: mime }));
    return fetch(storage + '/object/' + object, {
      method: 'POST', headers: { ...headers, 'x-upsert': 'false' }, body,
      signal: AbortSignal.timeout(10000)
    });
  };
  let response = await upload();
  if (!response.ok) {
    const error = await response.json().catch(() => null);
    if (response.status === 404 || error?.statusCode === '404' || error?.statusCode === 404) {
      // Storage creates the bucket once. A concurrent first upload can create it before this request.
      await fetch(storage + '/bucket', {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: bucket, name: bucket, public: true,
          file_size_limit: limit, allowed_mime_types: Object.keys(extensions)
        }),
        signal: AbortSignal.timeout(10000)
      });
      response = await upload();
    }
  }
  if (!response.ok) throw new ApiError(503, 'Não foi possível enviar a foto. Tente novamente.');
  return { url: storage + '/object/public/' + object };
}

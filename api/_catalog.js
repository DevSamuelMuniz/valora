/**
 * Catálogo dinâmico (Postgres) com fallback para o catálogo estático.
 * Se as tabelas ainda não existirem (migração não rodada) ou o banco
 * estiver fora, a loja continua vendendo com public/catalog.js.
 */
import { products as staticProducts, categories as staticCategories } from '../public/catalog.js';
import { dbRequest, supabaseConfig } from './_supabase.js';

export function productView(row, categoryName) {
  return {
    id: row.id,
    name: row.name,
    brand: row.brand || '',
    category: categoryName || row.category_id || '',
    categoryId: row.category_id || null,
    size: row.size || '',
    variant: row.variant || 'Única',
    price: row.price_cents,
    compareAt: row.compare_at_cents ?? null,
    stock: row.stock ?? 0,
    image: row.image_url || '',
    tag: row.tag || undefined,
    description: row.description || '',
    finish: row.finish || undefined,
    active: row.active !== false,
    featured: Boolean(row.featured),
    sortOrder: row.sort_order ?? 0
  };
}

export async function loadCatalog({ includeInactive = false } = {}) {
  if (!supabaseConfig().dbConfigured) return null;
  try {
    const [categories, products] = await Promise.all([
      dbRequest('categories?select=*&order=sort_order.asc,name.asc'),
      dbRequest(
        `products?select=*${includeInactive ? '' : '&active=eq.true'}&order=sort_order.asc,name.asc&limit=500`
      )
    ]);
    if (!Array.isArray(products) || !products.length) return null;
    const names = Object.fromEntries((categories || []).map((c) => [c.id, c.name]));
    return {
      source: 'database',
      categories: (categories || []).filter((c) => includeInactive || c.active !== false),
      products: products.map((row) => productView(row, names[row.category_id]))
    };
  } catch {
    return null; // tabelas ainda não criadas ou banco indisponível: fallback
  }
}

export function staticCatalog() {
  return {
    source: 'static',
    categories: staticCategories.map((name, index) => ({
      id: name, name, sort_order: index + 1, active: true
    })),
    products: staticProducts.map((p) => ({ ...p, image: `/assets/${p.image}.webp`, stock: 99, active: true }))
  };
}

export async function catalogOrFallback(options) {
  return (await loadCatalog(options)) || staticCatalog();
}

export async function findCatalogProduct(id) {
  const catalog = await catalogOrFallback();
  return catalog.products.find((p) => p.id === id && p.active !== false) || null;
}

/** Precifica a sacola com preços/estoque atuais do banco (ou fallback). */
export async function priceCartDynamic(cart) {
  if (!Array.isArray(cart) || cart.length < 1 || cart.length > 20) {
    throw new Error('Selecione entre 1 e 20 itens.');
  }
  const catalog = await catalogOrFallback();
  const seen = new Set();
  return cart.map((line) => {
    const p = catalog.products.find((item) => item.id === line.id && item.active !== false);
    if (!p || seen.has(p.id) || !Number.isInteger(line.quantity) || line.quantity < 1 || line.quantity > 10) {
      throw new Error('Produto ou quantidade inválidos.');
    }
    if (catalog.source === 'database' && Number.isInteger(p.stock) && p.stock < line.quantity) {
      throw new Error(`Estoque insuficiente para ${p.name}.`);
    }
    seen.add(p.id);
    return {
      id: p.id, name: p.name, image: p.image, size: p.size, variant: p.variant,
      quantity: line.quantity, unitPrice: p.price, total: p.price * line.quantity
    };
  });
}

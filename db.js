/**
 * valora-db.js
 * Banco em memória para demonstração no Vercel.
 *
 * ATENÇÃO: funções serverless do Vercel são stateless. Dados gravados aqui
 * persistem apenas enquanto a instância da função estiver "quente" (reusada).
 * Em reinício a frio (cold start) o estado é resetado. Para produção, substitua
 * esta camada por um banco persistente (Vercel Postgres, Neon, Supabase, etc.)
 * mantendo a mesma interface (prepare/bind/first/all/run/batch).
 */

const SESSION_SECONDS = 86400;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const hash = async (value) => {
  const msgBuffer = new TextEncoder().encode(value);
  const hashBuffer = await crypto.subtle.digest('SHA-256', msgBuffer);
  return Array.from(new Uint8Array(hashBuffer))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
};

class DB {
  constructor() {
    this.sessions = [];
    this.checkouts = [];
    this.accounts = [];
    this.accountCart = [];
    this.accountFavorites = [];
    this.accountImports = [];
    this.reviews = [];
  }

  async prepare(sql) {
    return new Stmt(this, sql);
  }

  batch(queries) {
    const results = [];
    for (const q of queries) {
      results.push(q.run());
    }
    return Promise.all(results);
  }
}

class Stmt {
  constructor(db, sql) {
    this.db = db;
    this.sql = sql.trim();
    this.bindValues = [];
  }

  bind(...values) {
    this.bindValues = values;
    return this;
  }

  async run() {
    const sql = this.sql.toLowerCase();
    const params = this.bindValues;

    // ---------- SELECT ----------

    if (sql.startsWith('select')) {
      return this.select();
    }

    // ---------- INSERT ----------

    if (sql.startsWith('insert')) {
      return this.insert();
    }

    // ---------- UPDATE ----------

    if (sql.startsWith('update')) {
      return this.update();
    }

    // ---------- DELETE ----------

    if (sql.startsWith('delete')) {
      return this.delete();
    }

    return { changes: 0 };
  }

  async first() {
    const result = await this.select();
    return result.results && result.results.length ? result.results[0] : null;
  }

  async all() {
    return await this.select();
  }

  /* ------------------------------------------------------------------ */
  /* helpers                                                            */
  /* ------------------------------------------------------------------ */

  async select() {
    const sql = this.sql;
    const lower = sql.toLowerCase();
    const params = this.bindValues;

    // SELECT * FROM sessions WHERE id_hash = ? AND expires_at > ?
    const mWhere = lower.match(/from\s+(\w+)(?:\s+where\s+(.+))?$/);
    if (!mWhere) return { results: [] };
    const table = mWhere[1];
    const whereRaw = mWhere[2] || '';
    const rows = this.db[table] || [];
    let filtered = rows.filter((row) => this.evalWhere(row, whereRaw, params));

    // ORDER BY
    const mOrder = lower.match(/order\s+by\s+(.+?)(?:\s+limit|\s*$)/);
    if (mOrder) {
      const keys = mOrder[1].split(',').map((k) => k.trim());
      const desc = keys.some((k) => k.toLowerCase().endsWith(' desc'));
      keys.forEach((k) => {
        const field = k.replace(/\s+(asc|desc)$/i, '').trim();
        filtered.sort((a, b) => {
          const av = a[field];
          const bv = b[field];
          if (av < bv) return desc ? 1 : -1;
          if (av > bv) return desc ? -1 : 1;
          return 0;
        });
      });
    }

    // LIMIT
    const mLimit = lower.match(/limit\s+(\d+)/);
    if (mLimit) filtered = filtered.slice(0, parseInt(mLimit[1], 10));

    return { results: filtered };
  }

  evalWhere(row, whereRaw, params) {
    // Normaliza: substitui "?" pelos parâmetros bindados (simplificado)
    let expr = whereRaw;
    let pi = 0;
    expr = expr.replace(/\?/g, () => {
      const v = params[pi++];
      return typeof v === 'string' ? `'${v.replace(/'/g, "''")}'` : String(v);
    });

    // Converte MAX(excluded.quantity) e outras funções específicas -> true (não usado em SELECT com WHERE complexo aqui)
    // Suporta: col = valor, col > valor, col IN (...), col IS NOT NULL, NOT EXISTS(...)
    try {
      return this.evalExpr(expr, row);
    } catch (e) {
      return false;
    }
  }

  evalExpr(expr, row) {
    // Suporte limitado para as WHERE usadas pela aplicação
    // Ex: id_hash = 'abc' AND expires_at > 123
    // Ex: account_id = 'x' AND expires_at > 123
    // Ex: status = 'draft'
    // Ex: owner_hash = 'x' AND request_key = 'y'
    // Ex: id = 'x' AND account_id = 'y' AND expires_at > 123
    // Ex: status = 'approved'
    // Ex: product_id = 'x' AND status = 'approved'
    // Ex: owner_hash = 'x' AND product_id = 'y'

    const parts = expr.split(/\s+AND\s+/i);
    return parts.every((part) => this.evalCondition(part.trim(), row));
  }

  evalCondition(cond, row) {
    cond = cond.trim();

    // NOT EXISTS (subquery)
    if (cond.toLowerCase().startsWith('not exists')) {
      return !this.evalExists(cond, row);
    }

    // col = 'valor' / col = 123 / col = "valor"
    const mEq = cond.match(/^(\w+)\s*=\s*['"](.*?)['"]\s*$/);
    if (mEq) return String(row[mEq[1]]) === mEq[2];

    const mEqNum = cond.match(/^(\w+)\s*=\s*(\d+)\s*$/);
    if (mEqNum) return row[mEqNum[1]] == mEqNum[2];

    // col > valor
    const mGt = cond.match(/^(\w+)\s*>\s*(\d+)\s*$/);
    if (mGt) return row[mGt[1]] > mGt[2];

    // col IS NOT NULL / IS NULL
    if (cond.match(/^(\w+)\s+is\s+not\s+null$/i)) return row[RegExp.$1] != null;
    if (cond.match(/^(\w+)\s+is\s+null$/i)) return row[RegExp.$1] == null;

    return true;
  }

  evalExists(cond, row) {
    // NOT EXISTS (SELECT 1 FROM account_imports WHERE account_id = ? AND import_id = ?)
    const m = cond.match(/select\s+1\s+from\s+(\w+)\s+where\s+(.+)/i);
    if (!m) return false;
    const table = m[1];
    const whereRaw = m[2];
    const rows = this.db[table] || [];
    return rows.some((r) => this.evalWhere(r, whereRaw, this.bindValues));
  }

  /* ------------------------------------------------------------------ */
  /* INSERT                                                             */
  /* ------------------------------------------------------------------ */

  async insert() {
    const m = this.sql.match(/insert\s+(?:or\s+ignore\s+)?into\s+(\w+)\s*\(([^)]*)\)\s*values\s*\(([^)]*)\)/i);
    if (!m) return { changes: 0 };
    const table = m[1];
    const columns = m[2].split(',').map((c) => c.trim());
    const valuesRaw = m[3].split(',');

    // Avalia valores simples (? ou literais)
    const values = [];
    let pi = 0;
    for (const raw of valuesRaw) {
      const trimmed = raw.trim();
      if (trimmed === '?') {
        values.push(this.bindValues[pi++]);
      } else if (trimmed.startsWith("'") && trimmed.endsWith("'")) {
        values.push(trimmed.slice(1, -1));
      } else if (trimmed.startsWith('"') && trimmed.endsWith('"')) {
        values.push(trimmed.slice(1, -1));
      } else if (!isNaN(trimmed)) {
        values.push(Number(trimmed));
      } else {
        values.push(trimmed);
      }
    }

    // INSERT OR IGNORE -> skip if unique conflict (account_id+product_id, account_id+import_id)
    const ignore = this.sql.toLowerCase().includes('or ignore');
    const row = {};
    columns.forEach((col, i) => { row[col] = values[i]; });

    if (ignore) {
      const existing = this.findExisting(table, row);
      if (existing) return { changes: 0 };
    }

    this.db[table].push(row);
    return { changes: 1 };
  }

  findExisting(table, row) {
    const rows = this.db[table] || [];
    return rows.find((r) => {
      let match = true;
      for (const [k, v] of Object.entries(row)) {
        if (r[k] !== v) { match = false; break; }
      }
      return match;
    });
  }

  /* ------------------------------------------------------------------ */
  /* UPDATE                                                             */
  /* ------------------------------------------------------------------ */

  async update() {
    const m = this.sql.match(/update\s+(\w+)\s+set\s+(.+?)\s+where\s+(.+)$/i);
    if (!m) return { changes: 0 };
    const table = m[1];
    const setRaw = m[2];
    const whereRaw = m[3];

    const rows = this.db[table] || [];
    let changes = 0;
    for (const row of rows) {
      if (!this.evalWhere(row, whereRaw, this.bindValues)) continue;
      const assignments = setRaw.split(',');
      for (const a of assignments) {
        const [col, val] = a.split('=').map((s) => s.trim());
        const parsed = val.startsWith("'") && val.endsWith("'")
          ? val.slice(1, -1)
          : !isNaN(val)
            ? Number(val)
            : val;
        row[col] = parsed;
      }
      changes += 1;
    }
    return { changes };
  }

  /* ------------------------------------------------------------------ */
  /* DELETE                                                             */
  /* ------------------------------------------------------------------ */

  async delete() {
    const m = this.sql.match(/delete\s+from\s+(\w+)(?:\s+where\s+(.+))?$/i);
    if (!m) return { changes: 0 };
    const table = m[1];
    const whereRaw = m[2];

    const rows = this.db[table];
    if (!whereRaw) {
      const n = rows.length;
      rows.length = 0;
      return { changes: n };
    }

    let changes = 0;
    for (let i = rows.length - 1; i >= 0; i--) {
      if (this.evalWhere(rows[i], whereRaw, this.bindValues)) {
        rows.splice(i, 1);
        changes += 1;
      }
    }
    return { changes };
  }
}

/* ------------------------------------------------------------------ */
/* Dados de exemplo (opcional — manter vazio para demo limpo)         */
/* ------------------------------------------------------------------ */

const db = new DB();

export { db, DB, hash, UUID, SESSION_SECONDS };

import { runMigrations } from './migrations.js';

function createExecutor(raw) {
  return {
    query(sql, params = []) {
      return raw.query(sql, params);
    },
    async one(sql, params = []) {
      const result = await raw.query(sql, params);
      return result.rows?.[0] ?? null;
    },
    async many(sql, params = []) {
      const result = await raw.query(sql, params);
      return result.rows ?? [];
    },
  };
}

export async function createLocalDatabase({ PGliteClass, dataDir } = {}) {
  if (typeof PGliteClass !== 'function') {
    throw new TypeError('PGliteClass ist erforderlich');
  }
  if (typeof dataDir !== 'string' || dataDir.trim().length === 0) {
    throw new TypeError('dataDir ist erforderlich');
  }

  const raw = new PGliteClass(dataDir);
  let activeTransactionExecutor = null;
  const baseExecutor = createExecutor(raw);
  const route = () => activeTransactionExecutor ?? baseExecutor;

  const adapter = {
    query(sql, params = []) {
      return route().query(sql, params);
    },
    one(sql, params = []) {
      return route().one(sql, params);
    },
    many(sql, params = []) {
      return route().many(sql, params);
    },
    async transaction(callback) {
      if (typeof callback !== 'function') {
        throw new TypeError('Transaktions-Callback ist erforderlich');
      }
      if (activeTransactionExecutor) {
        return callback(activeTransactionExecutor);
      }
      return raw.transaction(async (rawTx) => {
        const txExecutor = createExecutor(rawTx);
        activeTransactionExecutor = txExecutor;
        try {
          return await callback(txExecutor);
        } finally {
          activeTransactionExecutor = null;
        }
      });
    },
    async flush() {
      await raw.syncToFs();
    },
    async close() {
      await raw.close();
    },
  };

  await raw.waitReady;
  try {
    await runMigrations(adapter);
  } catch (error) {
    try {
      await raw.close();
    } catch {
      // Initialisierungsfehler bleibt der ursprüngliche Fehler.
    }
    throw error;
  }
  return adapter;
}

export default createLocalDatabase;

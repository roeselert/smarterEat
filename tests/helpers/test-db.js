import { PGlite } from '@electric-sql/pglite';
import { createLocalDatabase } from '../../src/smarter-eat/local-store/boundary/local-database.js';

export async function createTestDatabase(dataDir = 'memory://') {
  return createLocalDatabase({ PGliteClass: PGlite, dataDir });
}

export async function withTestDatabase(run) {
  const db = await createTestDatabase();
  try {
    return await run(db);
  } finally {
    await db.close();
  }
}

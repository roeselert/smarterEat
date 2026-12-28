import { describe, expect, it } from 'vitest';
import {
  LEGACY_INDEXEDDB_NAMES,
  removeLegacyLocalData,
} from '../../../src/smarter-eat/local-store/boundary/legacy-data.js';

function createIndexedDbMock({
  existing = [],
  throwOnDelete = [],
  withDatabases = true,
  deleteReturnsUndefined = false,
} = {}) {
  const deleted = [];
  let databasesCalls = 0;
  const mock = {
    deleted,
    get databasesCalls() {
      return databasesCalls;
    },
    deleteDatabase(name) {
      deleted.push(name);
      if (throwOnDelete.includes(name)) {
        throw new Error('delete blocked');
      }
      if (deleteReturnsUndefined) {
        return undefined;
      }
      return {
        set onsuccess(handler) {
          queueMicrotask(() => handler?.());
        },
        set onerror(handler) {
          mock.errorHandlers.push(handler);
        },
        set onblocked(handler) {
          mock.blockedHandlers.push(handler);
        },
      };
    },
    errorHandlers: [],
    blockedHandlers: [],
  };
  if (withDatabases) {
    mock.databases = async () => {
      databasesCalls += 1;
      return existing.map((name) => ({ name }));
    };
  }
  return mock;
}

describe('legacy IndexedDB cleanup (FR-3, NFR-1, NFR-4)', () => {
  it('exposes exactly the two legacy database names', () => {
    expect(LEGACY_INDEXEDDB_NAMES).toEqual(['/pglite/smarter-eat', 'smarter-eat']);
    expect(Object.isFrozen(LEGACY_INDEXEDDB_NAMES)).toBe(true);
  });

  it('deletes only exact legacy names and never per-user databases', async () => {
    const perUserA = `smarter-eat-user-${'a'.repeat(64)}`;
    const perUserB = `smarter-eat-user-${'b'.repeat(64)}`;
    const idb = createIndexedDbMock({
      existing: ['/pglite/smarter-eat', 'smarter-eat', perUserA, perUserB, 'other-db'],
    });
    const result = await removeLegacyLocalData({ indexedDBImpl: idb });
    expect(result).toEqual({ removed: ['/pglite/smarter-eat', 'smarter-eat'] });
    expect(idb.deleted).toEqual(['/pglite/smarter-eat', 'smarter-eat']);
    expect(idb.deleted).not.toContain(perUserA);
    expect(idb.deleted).not.toContain(perUserB);
    expect(idb.databasesCalls).toBe(1);
  });

  it('only attempts existing legacy databases when databases() is available', async () => {
    const idb = createIndexedDbMock({ existing: ['/pglite/smarter-eat', 'unrelated'] });
    const result = await removeLegacyLocalData({ indexedDBImpl: idb });
    expect(result).toEqual({ removed: ['/pglite/smarter-eat'] });
    expect(idb.deleted).toEqual(['/pglite/smarter-eat']);
  });

  it('falls back to both legacy names when databases() is unavailable or throws', async () => {
    const withoutDatabases = createIndexedDbMock({
      withDatabases: false,
      deleteReturnsUndefined: true,
    });
    expect(await removeLegacyLocalData({ indexedDBImpl: withoutDatabases })).toEqual({
      removed: ['/pglite/smarter-eat', 'smarter-eat'],
    });
    expect(withoutDatabases.deleted).toEqual(['/pglite/smarter-eat', 'smarter-eat']);

    const throwing = createIndexedDbMock({ existing: [] });
    throwing.databases = async () => {
      throw new Error('not supported');
    };
    expect(await removeLegacyLocalData({ indexedDBImpl: throwing })).toEqual({
      removed: ['/pglite/smarter-eat', 'smarter-eat'],
    });
    expect(throwing.deleted).toEqual(['/pglite/smarter-eat', 'smarter-eat']);
  });

  it('ignores delete errors and keeps deleting the remaining legacy database', async () => {
    const idb = createIndexedDbMock({
      existing: ['/pglite/smarter-eat', 'smarter-eat'],
      throwOnDelete: ['/pglite/smarter-eat'],
    });
    const result = await removeLegacyLocalData({ indexedDBImpl: idb });
    expect(result).toEqual({ removed: ['smarter-eat'] });
    expect(idb.deleted).toEqual(['/pglite/smarter-eat', 'smarter-eat']);
  });

  it('returns empty result when IndexedDB is unavailable or deleteDatabase is missing', async () => {
    expect(await removeLegacyLocalData({ indexedDBImpl: null })).toEqual({ removed: [] });
    expect(await removeLegacyLocalData({ indexedDBImpl: {} })).toEqual({ removed: [] });
  });

  it('supports promise-returning deleteDatabase implementations', async () => {
    const deleted = [];
    const idb = {
      databases: async () => [{ name: '/pglite/smarter-eat' }],
      deleteDatabase: (name) => {
        deleted.push(name);
        return Promise.resolve();
      },
    };
    expect(await removeLegacyLocalData({ indexedDBImpl: idb })).toEqual({
      removed: ['/pglite/smarter-eat'],
    });
    expect(deleted).toEqual(['/pglite/smarter-eat']);
  });

  it('ignores rejected deleteDatabase promises', async () => {
    const idb = {
      databases: async () => [{ name: 'smarter-eat' }],
      deleteDatabase: () => Promise.reject(new Error('blocked')),
    };
    expect(await removeLegacyLocalData({ indexedDBImpl: idb })).toEqual({ removed: [] });
  });
});

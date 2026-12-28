export const LEGACY_INDEXEDDB_NAMES = Object.freeze(['/pglite/smarter-eat', 'smarter-eat']);

function deleteDatabase(indexedDBImpl, name) {
  return new Promise((resolve) => {
    let request;
    try {
      request = indexedDBImpl.deleteDatabase(name);
    } catch {
      resolve(false);
      return;
    }
    if (!request) {
      resolve(true);
      return;
    }
    if (typeof request.then === 'function') {
      request.then(
        () => resolve(true),
        () => resolve(false),
      );
      return;
    }
    request.onsuccess = () => resolve(true);
    request.onerror = () => resolve(false);
    request.onblocked = () => resolve(false);
  });
}

async function findExistingLegacyNames(indexedDBImpl) {
  if (typeof indexedDBImpl.databases !== 'function') {
    return [...LEGACY_INDEXEDDB_NAMES];
  }
  try {
    const entries = await indexedDBImpl.databases();
    const existing = new Set(
      (Array.isArray(entries) ? entries : [])
        .map((entry) => (typeof entry === 'string' ? entry : entry?.name))
        .filter((name) => typeof name === 'string'),
    );
    return LEGACY_INDEXEDDB_NAMES.filter((name) => existing.has(name));
  } catch {
    return [...LEGACY_INDEXEDDB_NAMES];
  }
}

export async function removeLegacyLocalData({ indexedDBImpl } = {}) {
  const idb = indexedDBImpl ?? globalThis.indexedDB;
  if (!idb || typeof idb.deleteDatabase !== 'function') {
    return { removed: [] };
  }
  const candidates = await findExistingLegacyNames(idb);
  const removed = [];
  for (const name of candidates) {
    if (!LEGACY_INDEXEDDB_NAMES.includes(name)) {
      continue;
    }
    try {
      const deleted = await deleteDatabase(idb, name);
      if (deleted) {
        removed.push(name);
      }
    } catch {
      // Best-effort cleanup; failures must not affect authentication.
    }
  }
  return { removed };
}

export default removeLegacyLocalData;

const PGLITE_MODULE_URL = new URL('../../../../vendor/pglite/index.js', import.meta.url);

let pgliteClassPromise = null;

export async function loadPGliteClass() {
  if (!pgliteClassPromise) {
    pgliteClassPromise = import(PGLITE_MODULE_URL.href).then((module) => {
      if (typeof module.PGlite !== 'function') {
        throw new Error('PGlite module could not be loaded');
      }
      return module.PGlite;
    });
  }
  return pgliteClassPromise;
}

export async function createPGlite(dataDir) {
  if (typeof dataDir !== 'string' || dataDir.trim().length === 0) {
    throw new TypeError('dataDir ist erforderlich');
  }
  const PGliteClass = await loadPGliteClass();
  return new PGliteClass(dataDir);
}

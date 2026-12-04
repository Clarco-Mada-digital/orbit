// ---------------------------------------------------------------------------
// Démarrage commun des apps « Base de données » et « API ». Orbit ne leur
// prête que ses canaux (db:*, api:*, devfiles:*), selon leur permission.
// ---------------------------------------------------------------------------
import { createRoot } from 'react-dom/client';
import { installElectronAPI, invoke, onCommand, closeApp, openApp } from '../shared/bridge.js';
import { loadHostStorage } from '../shared/hostStorage.js';

export async function bootDevTool({ legacyKeys, load, fileKinds }) {
  installElectronAPI({
    database: {
      list: () => invoke('db:list'),
      save: (conn) => invoke('db:save', conn),
      remove: (id) => invoke('db:remove', { id }),
      test: (conn) => invoke('db:test', conn),
      connect: (id) => invoke('db:connect', { id }),
      disconnect: (id) => invoke('db:disconnect', { id }),
      tables: (id) => invoke('db:tables', { id }),
      columns: (id, schema, table) => invoke('db:columns', { id, schema, table }),
      schema: (id) => invoke('db:schema', { id }),
      query: (id, sql, params) => invoke('db:query', { id, sql, params }),
      browse: (id, opts) => invoke('db:browse', { id, ...opts }),
      update: (id, args) => invoke('db:update', { id, ...args }),
      insert: (id, args) => invoke('db:insert', { id, ...args }),
      deleteRow: (id, args) => invoke('db:delete', { id, ...args }),
      analyze: (id, schema, table) => invoke('db:analyze', { id, schema, table }),
      pickSqlite: (create) => invoke('db:pickSqlite', { create }),
      driverStatus: (driver) => invoke('db:driverStatus', { driver }),
    },
    apiClient: {
      send: (request) => invoke('api:send', request),
      cancel: (id) => invoke('api:cancel', { id }),
    },
    devFiles: {
      open: (opts) => invoke('devfiles:open', opts || {}),
      pick: (opts) => invoke('devfiles:pick', opts || {}),
      save: (opts) => invoke('devfiles:save', opts || {}),
    },
  });
  // Les données persistées doivent être là AVANT les stores.
  await loadHostStorage(legacyKeys);
  const [{ default: App }, { useDevToolsStore }] = await Promise.all([load(), import('./devToolsStore.js')]);
  // Fichier ouvert dans Orbit (.http, .sql, .sqlite…).
  onCommand('openFile', ({ kind, path, name, text }) => {
    if (!fileKinds.includes(kind)) return { ok: false, error: 'type de fichier non pris en charge' };
    useDevToolsStore.getState().openFile({ kind, path: path || null, name: String(name || ''), text: typeof text === 'string' ? text : undefined });
    openApp();
    return { ok: true };
  });
  onCommand('open', () => {
    openApp();
    return { ok: true };
  });
  // Échap ferme l'outil (sauf dans un champ ou une boîte de dialogue).
  window.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    const tag = document.activeElement?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
    if (document.querySelector('[data-devtools-modal]')) return;
    closeApp();
  });
  createRoot(document.getElementById('root')).render(
    <div className="flex h-full min-h-0 flex-col bg-bg-primary">
      <App onClose={closeApp} />
    </div>,
  );
}

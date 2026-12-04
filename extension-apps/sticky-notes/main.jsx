// ---------------------------------------------------------------------------
// Notes — app de l'extension Notes. Tout son code est dans le ZIP ; Orbit ne
// prête que la bibliothèque (canal `notes:call`, permission « notes ») et
// l'export (permission « documents »).
// ---------------------------------------------------------------------------
import { createRoot } from 'react-dom/client';
import '../shared/app.css';
import { installElectronAPI, invoke, onCommand, closeApp, openApp } from '../shared/bridge.js';
import NotesApp from './NotesApp.jsx';
import { notesCall, useNotesStore } from './notesStore.js';

installElectronAPI({
  notes: { call: (action, payload) => invoke('notes:call', { action, payload }) },
  documents: {
    saveAs: (payload) => invoke('documents:saveAs', payload),
    exportPdf: (payload) => invoke('documents:exportPdf', payload),
    print: (payload) => invoke('documents:print', payload),
  },
});

const fold = (v) => String(v || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');

// Palette d'Orbit (Alt+K) : chercher dans les notes, en ouvrir une, en créer une.
onCommand('search', async ({ query }) => {
  const needle = fold(query).trim();
  if (!needle) return { ok: true, items: [] };
  const res = await notesCall('list');
  const items = (res?.notes || [])
    .filter((n) => fold(`${n.title} ${n.folder} ${n.excerpt}`).includes(needle))
    .slice(0, 6)
    .map((n) => ({ id: n.id, title: n.title, subtitle: `Note${n.folder ? ` · ${n.folder}` : ''}${n.excerpt ? ` — ${n.excerpt.slice(0, 70)}` : ''}` }));
  return { ok: true, items };
});
onCommand('openItem', ({ id }) => {
  useNotesStore.getState().openNote(String(id || ''));
  openApp();
  return { ok: true };
});
onCommand('new', () => {
  useNotesStore.getState().newNote('markdown');
  openApp();
  return { ok: true };
});
// Assistant d'Orbit : « crée une note ».
onCommand('create_note', async ({ title, text }) => {
  const res = await notesCall('create', { title, text, kind: 'markdown' });
  return res?.ok ? { ok: true, result: 'note created' } : { ok: false, error: res?.reason || 'could not create the note' };
});

createRoot(document.getElementById('root')).render(<NotesApp onClose={closeApp} />);

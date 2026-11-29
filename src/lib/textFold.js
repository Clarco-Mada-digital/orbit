// Texte « replié » pour comparer sans tenir compte des majuscules ni des
// accents : « reunion » trouve « Réunion ». Même règle que la recherche de la
// bibliothèque de notes (electron/notes-library.js).
export function fold(text) {
  return String(text ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
}

// Économie de données : arrête les vidéos MUETTES qui démarrent toutes seules
// (fils d'actualité, bannières). Chromium bloque déjà celles qui ont du son,
// grâce à `autoplayPolicy` ; il laisse toujours passer les muettes.
const { ipcRenderer } = require('electron');

let active = null; // inconnu tant que le processus principal n'a pas répondu
const stop = (video) => {
  // Lancée par un clic ou une touche à l'instant : c'est voulu.
  if (video.muted && !navigator.userActivation?.isActive) video.pause();
};

document.addEventListener(
  'play',
  (event) => {
    if (active && event.target instanceof HTMLVideoElement) stop(event.target);
  },
  true,
);

ipcRenderer
  .invoke('dataSaver:active')
  .then((on) => {
    active = on === true;
    if (active) document.querySelectorAll('video').forEach((v) => !v.paused && stop(v));
  })
  .catch(() => {});

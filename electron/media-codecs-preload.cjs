// ---------------------------------------------------------------------------
// Sous Linux : annoncer aux pages qu'Orbit ne lit pas l'AV1.
//
// Le constat (mesuré sur Intel Tiger Lake, pilote VA-API iHD 24.1) : le pilote
// annonce un décodage AV1 matériel qui plante à chaque vidéo (« vaEndPicture
// failed, VA error: internal decoding error »). Chromium se rattrape en
// logiciel la plupart du temps, mais pas toujours au milieu d'un flux à
// qualité variable : sur Messenger ou Facebook, la vidéo s'arrête alors sur
// « Vidéo illisible ». H.264 et VP9, eux, passent sans faute.
//
// Les sites qui proposent l'AV1 demandent d'abord au navigateur s'il le lit
// (MediaSource.isTypeSupported, canPlayType, mediaCapabilities, WebCodecs).
// On répond non : ils envoient VP9 ou H.264, et l'accélération matérielle
// reste active pour tout le reste. Un fichier AV1 lu directement par
// <video src> reste lisible (Chromium le décode en logiciel si besoin).
//
// La réponse est posée dans le MONDE DE LA PAGE par webFrame.executeJavaScript,
// avant ses propres scripts ; la page garde son isolation.
// Logique recopiée de src/lib/av1Codec.js (la référence testée) : un preload
// sandboxé ne peut pas importer de module local.
// ---------------------------------------------------------------------------
const { webFrame } = require('electron');

webFrame.executeJavaScript(`(() => {
  try {
    if (window.__orbitNoAv1) return;
    window.__orbitNoAv1 = true;
    const isAv1 = (type) => {
      const value = String(type || '').toLowerCase();
      if (/^\\s*video\\/av1\\b/.test(value)) return true;
      const codecs = /codecs\\s*=\\s*"?([^";]*)/.exec(value);
      if (!codecs) return false;
      return codecs[1].split(',').some((c) => /^\\s*av01(\\.|\\s*$)/.test(c));
    };
    // Garde le nom et l'apparence « native » des fonctions remplacées : des
    // lecteurs vérifient toString() avant de faire confiance à l'API.
    const wrap = (owner, name, make) => {
      const original = owner && owner[name];
      if (typeof original !== 'function') return;
      const replaced = make(original);
      Object.defineProperty(replaced, 'name', { value: name });
      replaced.toString = () => original.toString();
      Object.defineProperty(owner, name, { value: replaced, writable: true, configurable: true });
    };
    const refuseType = (original) => function (type) {
      return isAv1(type) ? false : original.apply(this, arguments);
    };
    wrap(window.MediaSource, 'isTypeSupported', refuseType);
    wrap(window.ManagedMediaSource, 'isTypeSupported', refuseType);
    wrap(window.HTMLMediaElement && HTMLMediaElement.prototype, 'canPlayType', (original) => function (type) {
      return isAv1(type) ? '' : original.apply(this, arguments);
    });
    wrap(window.MediaCapabilities && MediaCapabilities.prototype, 'decodingInfo', (original) => function (config) {
      if (config && config.video && isAv1(config.video.contentType)) {
        return Promise.resolve({ supported: false, smooth: false, powerEfficient: false, configuration: config });
      }
      return original.apply(this, arguments);
    });
    wrap(window.VideoDecoder, 'isConfigSupported', (original) => function (config) {
      if (config && /^av01(\\.|$)/i.test(String(config.codec || ''))) return Promise.resolve({ supported: false, config });
      return original.apply(this, arguments);
    });
  } catch (e) {
    /* page fermée pendant la pose : rien à faire */
  }
})()`).catch(() => {});

// ---------------------------------------------------------------------------
// Direct YouTube ou Facebook : le lecteur officiel du site, dans un cadre.
// Il se pilote comme un <audio> (src, play, pause, volume, currentTime…) : le
// lecteur d'Onda traite ces directs comme une radio.
//
// Ces lecteurs exigent un site d'origine et refusent une page d'extension : le
// cadre affiche donc docs/onda/direct.html, publiée avec les extensions.
// ---------------------------------------------------------------------------
import { call } from './host.js';
import { liveTarget, liveInPage } from './lib.js';

const PAGE = 'https://clarco-mada-digital.github.io/orbit/onda/direct.html';

// L'adresse à afficher pour ce direct ; null : rien en direct pour l'instant.
// Une chaîne ou une page est relue à chaque fois : son direct change de vidéo.
export async function directUrl(url) {
  let target = liveTarget(url);
  if (target?.page) {
    const res = await call('net', 'fetch', { url: target.page, accept: 'text/html' });
    target = liveInPage(target.site, res.text);
  }
  if (!target) return null;
  return `${PAGE}?${target.site === 'youtube' ? `yt=${target.id}` : `fb=${encodeURIComponent(`https://www.facebook.com/watch/?v=${target.id}`)}`}`;
}

// Le propriétaire interdit la lecture ailleurs que sur YouTube (codes de l'API).
export const isForbidden = (code) => code === 101 || code === 150;

export class DirectPlayer extends EventTarget {
  constructor() {
    super();
    this.frame = document.createElement('iframe');
    this.frame.className = 'onda-video';
    this.frame.title = 'Direct';
    this.frame.allow = 'autoplay; encrypted-media; fullscreen';
    this.level = 1;
    this.reset();
    window.addEventListener('message', (e) => {
      if (this.url && e.source === this.frame.contentWindow && e.data?.onda === 'direct') this.receive(e.data);
    });
  }

  reset() {
    this.url = '';
    this.currentTime = 0;
    this.paused = true;
    this.held = false; // mis en pause dans le lecteur du site lui-même
    this.code = null;
  }

  receive(msg) {
    if (msg.type === 'ended') this.dispatchEvent(new Event('ended'));
    if (msg.type === 'error') {
      this.code = msg.code;
      this.dispatchEvent(new Event('error'));
    }
    if (msg.type !== 'state') return;
    this.currentTime = Number(msg.time) || 0;
    if (Boolean(msg.held) !== this.held) {
      this.held = Boolean(msg.held);
      this.dispatchEvent(new Event(this.held ? 'hold' : 'unhold'));
    }
    if (msg.playing === this.paused) {
      this.paused = !msg.playing;
      this.dispatchEvent(new Event(this.paused ? 'pause' : 'play'));
    }
  }

  send(cmd, value) {
    if (this.url) this.frame.contentWindow?.postMessage({ onda: 'direct', cmd, value }, new URL(PAGE).origin);
  }

  set src(url) {
    this.reset();
    this.url = `${url}&v=${this.level}`;
    // Même adresse qu'avant (reconnexion) : il faut quand même recharger.
    this.frame.src = 'about:blank';
    this.frame.src = this.url;
  }

  get src() { return this.url; }
  hasAttribute() { return Boolean(this.url); }

  removeAttribute() {
    if (!this.url) return;
    this.reset();
    this.frame.src = 'about:blank';
  }

  load() {}
  set volume(v) { this.level = v; this.send('volume', v); }
  get volume() { return this.level; }
  async play() { this.send('play'); }
  pause() { this.send('pause'); }
}

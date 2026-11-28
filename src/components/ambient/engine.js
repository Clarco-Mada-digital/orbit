// ---------------------------------------------------------------------------
// Moteur des décors animés décrits par les thèmes (format : src/lib/ambient.js).
//
// Il ne sait dessiner QUE les couches du format — c'est ce qui permet à un
// thème de la communauté d'apporter une animation nouvelle sans apporter de
// code. Chaque couche est un petit objet { resize, update, draw } ; le moteur
// les enchaîne dans l'ordre du fichier (la première est au fond).
//
// Coût maîtrisé, mêmes règles que le réseau de Tech (ThemeDecor.jsx) :
//   • formes dessinées UNE fois dans de petites images (« sprites »), puis
//     simplement copiées à l'échelle — jamais de tracé par particule ;
//   • nombre de particules borné (LIMITS de ambient.js), quoi que dise le thème ;
//   • le rythme (30 images/s au plus) et les pauses sont gérés par l'appelant.
// ---------------------------------------------------------------------------
import {
  LIMITS,
  colorChannels,
  particleCount,
  resolveColor,
  seededRandom,
} from '../../lib/ambient.js';

const TAU = Math.PI * 2;
const SPRITE = 96; // côté des sprites de formes, en pixels
const between = (random, [a, b]) => a + (b - a) * random();

// --- Sprites ----------------------------------------------------------------

function makeCanvas(w, h) {
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w));
  c.height = Math.max(1, Math.round(h));
  return c;
}

// Formes intégrées, dessinées dans un carré de côté SPRITE centré. `u` est
// l'unité (≈ demi-côté utile).
const SHAPE_DRAW = {
  circle(g, u, color) {
    // Un point doux, pas un disque net : c'est ce qui fait un flocon lointain,
    // un grain de pollen ou une luciole plutôt qu'une pastille.
    const grad = g.createRadialGradient(0, 0, 0, 0, 0, u);
    grad.addColorStop(0, color);
    grad.addColorStop(0.45, color);
    grad.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = grad;
    g.beginPath();
    g.arc(0, 0, u, 0, TAU);
    g.fill();
  },
  snowflake(g, u, color) {
    g.strokeStyle = color;
    g.lineCap = 'round';
    g.lineWidth = u * 0.11;
    for (let i = 0; i < 6; i += 1) {
      g.save();
      g.rotate((i * TAU) / 6);
      g.beginPath();
      g.moveTo(0, 0);
      g.lineTo(0, -u * 0.95);
      // Deux paires de branches par bras : la silhouette du cristal.
      for (const [at, len] of [[0.42, 0.3], [0.68, 0.22]]) {
        g.moveTo(0, -u * at);
        g.lineTo(-u * len, -u * (at + len * 0.75));
        g.moveTo(0, -u * at);
        g.lineTo(u * len, -u * (at + len * 0.75));
      }
      g.stroke();
      g.restore();
    }
    g.fillStyle = color;
    g.beginPath();
    g.arc(0, 0, u * 0.13, 0, TAU);
    g.fill();
  },
  leaf(g, u, color) {
    g.fillStyle = color;
    g.beginPath();
    g.moveTo(0, -u);
    g.quadraticCurveTo(u * 0.85, -u * 0.25, 0, u * 0.85);
    g.quadraticCurveTo(-u * 0.85, -u * 0.25, 0, -u);
    g.fill();
    // Nervure et pétiole : un ton plus sombre, sans changer de couleur.
    g.strokeStyle = 'rgba(0,0,0,0.22)';
    g.lineWidth = u * 0.06;
    g.beginPath();
    g.moveTo(0, -u * 0.8);
    g.lineTo(0, u);
    for (const y of [-0.4, -0.05, 0.3]) {
      g.moveTo(0, u * y);
      g.lineTo(u * 0.32, u * (y - 0.22));
      g.moveTo(0, u * y);
      g.lineTo(-u * 0.32, u * (y - 0.22));
    }
    g.stroke();
  },
  maple(g, u, color) {
    // Feuille d'érable stylisée : cinq lobes pointus.
    const pts = [
      [0, -1], [0.14, -0.62], [0.42, -0.78], [0.34, -0.36], [0.92, -0.42], [0.74, -0.12],
      [0.98, 0.12], [0.5, 0.18], [0.58, 0.52], [0.1, 0.34], [0.05, 0.62],
    ];
    g.fillStyle = color;
    g.beginPath();
    g.moveTo(pts[0][0] * u, pts[0][1] * u);
    for (const [x, y] of pts.slice(1)) g.lineTo(x * u, y * u);
    for (const [x, y] of pts.slice(1).reverse()) g.lineTo(-x * u, y * u);
    g.closePath();
    g.fill();
    g.strokeStyle = 'rgba(0,0,0,0.25)';
    g.lineWidth = u * 0.05;
    g.beginPath();
    g.moveTo(0, u);
    g.lineTo(0, -u * 0.7);
    g.moveTo(0, u * 0.15);
    g.lineTo(u * 0.7, -u * 0.3);
    g.moveTo(0, u * 0.15);
    g.lineTo(-u * 0.7, -u * 0.3);
    g.stroke();
  },
  petal(g, u, color) {
    // Pétale de cerisier : une goutte arrondie, échancrée au bout.
    g.fillStyle = color;
    g.beginPath();
    g.moveTo(0, u * 0.9);
    g.bezierCurveTo(u * 0.95, u * 0.3, u * 0.7, -u * 0.95, u * 0.12, -u * 0.78);
    g.lineTo(0, -u * 0.55);
    g.lineTo(-u * 0.12, -u * 0.78);
    g.bezierCurveTo(-u * 0.7, -u * 0.95, -u * 0.95, u * 0.3, 0, u * 0.9);
    g.fill();
    g.fillStyle = 'rgba(255,255,255,0.28)';
    g.beginPath();
    g.ellipse(-u * 0.2, -u * 0.1, u * 0.16, u * 0.42, -0.3, 0, TAU);
    g.fill();
  },
  drop(g, u, color) {
    g.fillStyle = color;
    g.beginPath();
    g.moveTo(0, -u);
    g.bezierCurveTo(u * 0.25, -u * 0.45, u * 0.7, 0, u * 0.7, u * 0.35);
    g.arc(0, u * 0.35, u * 0.7, 0, Math.PI);
    g.bezierCurveTo(-u * 0.7, 0, -u * 0.25, -u * 0.45, 0, -u);
    g.fill();
  },
  spark(g, u, color) {
    const grad = g.createRadialGradient(0, 0, 0, 0, 0, u * 0.5);
    grad.addColorStop(0, color);
    grad.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = grad;
    g.beginPath();
    g.arc(0, 0, u * 0.5, 0, TAU);
    g.fill();
    g.fillStyle = color;
    g.beginPath();
    for (let i = 0; i < 4; i += 1) {
      const a = (i * TAU) / 4;
      g.moveTo(0, 0);
      g.lineTo(Math.cos(a - 0.12) * u * 0.25, Math.sin(a - 0.12) * u * 0.25);
      g.lineTo(Math.cos(a) * u, Math.sin(a) * u);
      g.lineTo(Math.cos(a + 0.12) * u * 0.25, Math.sin(a + 0.12) * u * 0.25);
    }
    g.fill();
  },
  star(g, u, color) {
    g.fillStyle = color;
    g.beginPath();
    for (let i = 0; i < 10; i += 1) {
      const r = i % 2 ? u * 0.42 : u;
      const a = -Math.PI / 2 + (i * Math.PI) / 5;
      if (i === 0) g.moveTo(Math.cos(a) * r, Math.sin(a) * r);
      else g.lineTo(Math.cos(a) * r, Math.sin(a) * r);
    }
    g.closePath();
    g.fill();
  },
  heart(g, u, color) {
    g.fillStyle = color;
    g.beginPath();
    g.moveTo(0, u * 0.85);
    g.bezierCurveTo(-u * 1.1, 0, -u * 0.7, -u * 0.95, 0, -u * 0.4);
    g.bezierCurveTo(u * 0.7, -u * 0.95, u * 1.1, 0, 0, u * 0.85);
    g.fill();
  },
};

// Sprite d'une particule : forme intégrée, tracé SVG ou caractère, dans la
// couleur voulue. Les images fournies par le thème sont utilisées telles
// quelles (pas de teinte).
function particleSprite(layer, color) {
  const c = makeCanvas(SPRITE, SPRITE);
  const g = c.getContext('2d');
  g.translate(SPRITE / 2, SPRITE / 2);
  const u = SPRITE * 0.45;
  if (layer.path) {
    // Tracé dans une boîte carrée `pathSize` (comme un viewBox) : on le
    // recentre et on l'ajuste au sprite.
    const scale = (SPRITE * 0.9) / layer.pathSize;
    g.scale(scale, scale);
    g.translate(-layer.pathSize / 2, -layer.pathSize / 2);
    g.fillStyle = color;
    try {
      g.fill(new Path2D(layer.path));
    } catch {
      /* tracé que le navigateur refuse : rien à dessiner */
    }
  } else if (layer.glyph) {
    g.fillStyle = color;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.font = `${Math.round(SPRITE * 0.78)}px "Noto Color Emoji", "Segoe UI Emoji", sans-serif`;
    g.fillText(layer.glyph, 0, SPRITE * 0.04);
  } else {
    (SHAPE_DRAW[layer.shape] || SHAPE_DRAW.circle)(g, u, color);
  }
  return c;
}

// Nuage : des bosses pleines dessinées d'un seul tenant, puis floutées
// ENSEMBLE. Des disques dégradés superposés laissaient voir chaque bosse,
// comme une pile de cercles ; une silhouette unique floutée fait un nuage.
function cloudSprite(color, random) {
  const w = 512;
  const h = 260;
  const shape = makeCanvas(w, h);
  const s = shape.getContext('2d');
  s.fillStyle = color;
  const puffs = 7 + Math.floor(random() * 4);
  for (let i = 0; i < puffs; i += 1) {
    const x = w * (0.2 + 0.6 * (i / (puffs - 1))) + (random() - 0.5) * 36;
    const edge = Math.abs(i / (puffs - 1) - 0.5) * 2; // 0 au centre, 1 aux bords
    const r = h * (0.3 - edge * 0.13) * (0.85 + random() * 0.3);
    const y = h * 0.6 - r * 0.5 + (random() - 0.5) * 14;
    s.beginPath();
    s.arc(x, y, r, 0, TAU);
    s.fill();
  }
  // Base aplatie : un nuage repose sur une ligne, il n'est pas rond dessous.
  s.beginPath();
  s.ellipse(w / 2, h * 0.64, w * 0.34, h * 0.1, 0, 0, TAU);
  s.fill();
  const c = makeCanvas(w, h);
  const g = c.getContext('2d');
  g.filter = 'blur(14px)';
  g.drawImage(shape, 0, 0);
  return c;
}

// Goutte posée sur une vitre : ce n'est pas une tache de couleur, c'est une
// petite lentille — bord sombre en bas, reflet vif en haut, fond à peine teinté.
function dropletSprite([cr, cg, cb]) {
  const tint = (a) => `rgba(${cr}, ${cg}, ${cb}, ${a})`;
  const s = 64;
  const c = makeCanvas(s, s);
  const g = c.getContext('2d');
  const r = s * 0.46;
  const cx = s / 2;
  const cy = s / 2;
  const body = g.createRadialGradient(cx, cy - r * 0.3, r * 0.1, cx, cy, r);
  body.addColorStop(0, tint(0.05));
  body.addColorStop(0.75, tint(0.16));
  body.addColorStop(1, tint(0.42));
  g.fillStyle = body;
  g.beginPath();
  g.arc(cx, cy, r, 0, TAU);
  g.fill();
  // Ombre portée au bas de la lentille
  g.strokeStyle = 'rgba(0,0,0,0.28)';
  g.lineWidth = s * 0.05;
  g.beginPath();
  g.arc(cx, cy, r * 0.94, Math.PI * 0.15, Math.PI * 0.85);
  g.stroke();
  // Reflet
  g.fillStyle = 'rgba(255,255,255,0.75)';
  g.beginPath();
  g.ellipse(cx - r * 0.32, cy - r * 0.38, r * 0.2, r * 0.13, -0.6, 0, TAU);
  g.fill();
  g.strokeStyle = 'rgba(255,255,255,0.3)';
  g.lineWidth = s * 0.035;
  g.beginPath();
  g.arc(cx, cy, r * 0.8, Math.PI * 0.2, Math.PI * 0.55);
  g.stroke();
  return c;
}

// --- Couches ----------------------------------------------------------------

function particlesLayer(layer, env) {
  const random = seededRandom(env.seed);
  let sprites = [];
  let image = null;
  if (layer.image && env.images?.[layer.image]) {
    image = new Image();
    image.src = env.images[layer.image];
  }
  let list = [];
  let w = 1;
  let h = 1;
  const base = ((layer.angle || 0) * Math.PI) / 180;
  const isStreak = layer.shape === 'streak';

  const spawn = (p, anywhere) => {
    const z = layer.depth ? 0.35 + 0.65 * random() : 1;
    const dir = base + (((random() - 0.5) * layer.spread) * Math.PI) / 180;
    const speed = between(random, layer.speed) * z;
    p.z = z;
    p.size = between(random, layer.size) * (layer.depth ? 0.45 + 0.55 * z : 1);
    p.vx = Math.cos(dir) * speed;
    p.vy = Math.sin(dir) * speed;
    p.color = Math.floor(random() * layer.colors.length);
    p.alpha = between(random, layer.alpha) * (layer.depth ? 0.45 + 0.55 * z : 1);
    p.rot = random() * TAU;
    p.spin = ((between(random, layer.spin) * Math.PI) / 180) * (random() < 0.5 ? -1 : 1);
    p.phase = random() * TAU;
    p.period = between(random, layer.swayPeriod);
    p.tumble = 0.6 + random() * 1.4;
    p.twinkle = 1.5 + random() * 3;
    p.life = 0;
    p.lifespan = 4 + random() * 6;
    const m = p.size * 2 + layer.sway + 8;
    if (anywhere || speed < 1) {
      p.x = random() * w;
      p.y = random() * h;
      if (!anywhere) p.life = 0;
      else p.life = random() * p.lifespan;
      return;
    }
    // Entrée par le bord d'où vient le mouvement, à une position au hasard le
    // long de ce bord : sans ça, un flocon sorti en bas reviendrait en haut à
    // la même abscisse et la chute dessinerait des colonnes.
    if (Math.abs(p.vy) >= Math.abs(p.vx)) {
      p.x = random() * (w + 2 * m) - m;
      p.y = p.vy > 0 ? -m : h + m;
    } else {
      p.y = random() * (h + 2 * m) - m;
      p.x = p.vx > 0 ? -m : w + m;
    }
  };

  return {
    recolor() {
      sprites = isStreak ? [] : layer.colors.map((c) => particleSprite(layer, resolveColor(c, env.vars())));
    },
    resize(width, height, budget) {
      w = width;
      h = height;
      const count = particleCount(w, h, layer.density * (env.side ? 0.8 : 1), budget);
      list = Array.from({ length: count }, () => {
        const p = {};
        spawn(p, true);
        return p;
      });
      return count;
    },
    update(dt) {
      for (const p of list) {
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.rot += p.spin * dt;
        if (layer.fade) {
          p.life += dt;
          if (p.life > p.lifespan) spawn(p, false);
        }
        const m = p.size * 2 + layer.sway + 10;
        if (p.y > h + m || p.y < -m - 1 || p.x > w + m || p.x < -m - 1) spawn(p, false);
      }
    },
    draw(g, t) {
      if (isStreak) {
        // Pluie : des traits, regroupés par couleur en un seul tracé.
        const paths = layer.colors.map(() => new Path2D());
        const widths = layer.colors.map(() => 1);
        for (const p of list) {
          const speed = Math.hypot(p.vx, p.vy) || 1;
          const len = p.size;
          const dx = (p.vx / speed) * len;
          const dy = (p.vy / speed) * len;
          paths[p.color].moveTo(p.x, p.y);
          paths[p.color].lineTo(p.x - dx, p.y - dy);
          widths[p.color] = Math.max(widths[p.color], Math.min(2.2, len / 22));
        }
        g.lineCap = 'round';
        layer.colors.forEach((c, i) => {
          g.strokeStyle = resolveColor(c, env.vars(), layer.alpha[1]);
          g.lineWidth = widths[i];
          g.stroke(paths[i]);
        });
        return;
      }
      const base = g.globalAlpha;
      for (const p of list) {
        let alpha = p.alpha;
        if (layer.twinkle) alpha *= 0.5 + 0.5 * Math.sin(t * p.twinkle + p.phase);
        if (layer.fade) alpha *= Math.sin(Math.PI * Math.min(1, p.life / p.lifespan));
        if (alpha <= 0.01) continue;
        const sway = layer.sway ? Math.sin((t * TAU) / p.period + p.phase) * layer.sway * p.z : 0;
        const sx = layer.tumble ? Math.cos(t * p.tumble + p.phase) : 1;
        let rot = p.rot;
        if (layer.align) rot = Math.atan2(p.vy, p.vx) - Math.PI / 2;
        const size = p.size;
        const cos = Math.cos(rot);
        const sin = Math.sin(rot);
        g.globalAlpha = base * alpha;
        g.setTransform(
          env.dpr * cos * sx, env.dpr * sin * sx,
          -env.dpr * sin, env.dpr * cos,
          env.dpr * (p.x + sway), env.dpr * p.y,
        );
        const src = image && image.complete && image.naturalWidth ? image : sprites[p.color];
        if (src) g.drawImage(src, -size, -size, size * 2, size * 2);
      }
      g.setTransform(env.dpr, 0, 0, env.dpr, 0, 0);
      g.globalAlpha = base;
    },
  };
}

function glowLayer(layer, env) {
  let w = 1;
  let h = 1;
  return {
    resize(width, height) {
      w = width;
      h = height;
      return 0;
    },
    draw(g, t) {
      const cx = layer.x * w;
      const cy = layer.y * h;
      const r = layer.radius * Math.max(w, h);
      const pulse = layer.pulse ? 0.82 + 0.18 * Math.sin((t * TAU) / layer.pulse) : 1;
      const grad = g.createRadialGradient(cx, cy, 0, cx, cy, r);
      grad.addColorStop(0, resolveColor(layer.color, env.vars(), 0.9 * pulse));
      grad.addColorStop(0.35, resolveColor(layer.color, env.vars(), 0.35 * pulse));
      grad.addColorStop(1, resolveColor(layer.color, env.vars(), 0));
      g.fillStyle = grad;
      g.fillRect(cx - r, cy - r, r * 2, r * 2);
      if (layer.rays) {
        // Rayons : des pointes fines qui tournent lentement autour du centre.
        const spin = (t * layer.raySpin * Math.PI) / 180;
        const rays = new Path2D();
        for (let i = 0; i < layer.rays; i += 1) {
          const a = spin + (i * TAU) / layer.rays;
          const width = 0.05 + 0.03 * Math.sin(i * 2.3);
          rays.moveTo(cx, cy);
          rays.lineTo(cx + Math.cos(a - width) * r, cy + Math.sin(a - width) * r);
          rays.lineTo(cx + Math.cos(a + width) * r, cy + Math.sin(a + width) * r);
          rays.closePath();
        }
        const rayGrad = g.createRadialGradient(cx, cy, r * 0.05, cx, cy, r);
        rayGrad.addColorStop(0, resolveColor(layer.color, env.vars(), 0.32 * pulse));
        rayGrad.addColorStop(1, resolveColor(layer.color, env.vars(), 0));
        g.fillStyle = rayGrad;
        g.fill(rays);
      }
    },
  };
}

function discLayer(layer, env) {
  let w = 1;
  let h = 1;
  let sprite = null;
  const build = () => {
    const r = layer.radius;
    const pad = r * (1 + layer.halo);
    const c = makeCanvas(pad * 2, pad * 2);
    const g = c.getContext('2d');
    const color = resolveColor(layer.color, env.vars());
    if (layer.halo > 0) {
      const halo = g.createRadialGradient(pad, pad, r * 0.8, pad, pad, pad);
      halo.addColorStop(0, resolveColor(layer.color, env.vars(), 0.35));
      halo.addColorStop(1, resolveColor(layer.color, env.vars(), 0));
      g.fillStyle = halo;
      g.fillRect(0, 0, pad * 2, pad * 2);
    }
    // L'astre est dessiné à part pour que le croissant ne morde pas le halo.
    const body = makeCanvas(pad * 2, pad * 2);
    const b = body.getContext('2d');
    b.fillStyle = color;
    b.beginPath();
    b.arc(pad, pad, r, 0, TAU);
    b.fill();
    if (layer.crescent > 0) {
      b.globalCompositeOperation = 'destination-out';
      b.beginPath();
      b.arc(pad + r * (2 - 1.45 * layer.crescent), pad - r * 0.25 * layer.crescent, r, 0, TAU);
      b.fill();
    }
    g.drawImage(body, 0, 0);
    sprite = c;
  };
  return {
    recolor: build,
    resize(width, height) {
      w = width;
      h = height;
      return 0;
    },
    draw(g, t) {
      if (!sprite) return;
      const bob = layer.bob ? Math.sin(t * 0.35) * layer.bob : 0;
      const cx = layer.x * w;
      const cy = layer.y * h + bob;
      g.drawImage(sprite, cx - sprite.width / 2, cy - sprite.height / 2);
    },
  };
}

function gradientLayer(layer, env) {
  let w = 1;
  let h = 1;
  let fill = null;
  const build = (g) => {
    // Angle à la manière de CSS : 180° = de haut en bas.
    const a = (layer.angle * Math.PI) / 180;
    const dx = Math.sin(a);
    const dy = -Math.cos(a);
    const half = (Math.abs(w * dx) + Math.abs(h * dy)) / 2;
    const grad = g.createLinearGradient(w / 2 - dx * half, h / 2 - dy * half, w / 2 + dx * half, h / 2 + dy * half);
    layer.colors.forEach((c, i) => grad.addColorStop(i / (layer.colors.length - 1), resolveColor(c, env.vars())));
    fill = grad;
  };
  return {
    recolor() {
      fill = null;
    },
    resize(width, height) {
      w = width;
      h = height;
      fill = null;
      return 0;
    },
    draw(g) {
      if (!fill) build(g);
      g.fillStyle = fill;
      g.fillRect(0, 0, w, h);
    },
  };
}

function cloudsLayer(layer, env) {
  const random = seededRandom(env.seed);
  let sprites = [];
  let list = [];
  let w = 1;
  let h = 1;
  return {
    recolor() {
      const color = resolveColor(layer.color, env.vars());
      const r = seededRandom(env.seed + 7);
      sprites = Array.from({ length: 4 }, () => cloudSprite(color, r));
    },
    resize(width, height) {
      w = width;
      h = height;
      const count = env.side ? Math.max(1, Math.round(layer.count / 3)) : layer.count;
      list = Array.from({ length: count }, (_, i) => {
        const size = between(random, layer.size) * (env.side ? 0.6 : 1);
        return {
          x: ((i + random() * 0.8) / count) * (w + size) - size / 2,
          y: between(random, layer.y) * h,
          size,
          alpha: between(random, layer.alpha),
          speed: layer.speed * (0.6 + random() * 0.8),
          sprite: i % 4,
        };
      });
      return 0;
    },
    update(dt) {
      for (const c of list) {
        c.x += c.speed * dt;
        if (c.speed > 0 && c.x - c.size / 2 > w) c.x = -c.size / 2;
        if (c.speed < 0 && c.x + c.size / 2 < 0) c.x = w + c.size / 2;
      }
    },
    draw(g) {
      const base = g.globalAlpha;
      for (const c of list) {
        const sprite = sprites[c.sprite];
        if (!sprite) continue;
        const ch = c.size * (sprite.height / sprite.width);
        g.globalAlpha = base * c.alpha;
        g.drawImage(sprite, c.x - c.size / 2, c.y - ch / 2, c.size, ch);
      }
      g.globalAlpha = base;
    },
  };
}

function fogLayer(layer, env) {
  const random = seededRandom(env.seed);
  let bands = [];
  let w = 1;
  let h = 1;
  let sprite = null;
  return {
    recolor() {
      const c = makeCanvas(256, 64);
      const g = c.getContext('2d');
      // Un disque flou écrasé en hauteur : un banc de brume, sans bord.
      const grad = g.createRadialGradient(128, 128, 0, 128, 128, 128);
      grad.addColorStop(0, resolveColor(layer.color, env.vars(), 0.55));
      grad.addColorStop(1, resolveColor(layer.color, env.vars(), 0));
      g.setTransform(1, 0, 0, 0.25, 0, 0);
      g.fillStyle = grad;
      g.fillRect(0, 0, 256, 256);
      sprite = c;
    },
    resize(width, height) {
      w = width;
      h = height;
      bands = Array.from({ length: layer.bands }, () => ({
        x: random() * w,
        y: between(random, layer.y) * h,
        speed: layer.speed * (0.5 + random()),
        height: h * (0.18 + random() * 0.18),
      }));
      return 0;
    },
    update(dt) {
      const span = w * 1.6;
      for (const b of bands) {
        b.x += b.speed * dt;
        if (b.x > w) b.x -= span;
        if (b.x < -span) b.x += span;
      }
    },
    draw(g) {
      if (!sprite) return;
      const span = w * 1.6;
      for (const b of bands) {
        g.drawImage(sprite, b.x, b.y - b.height / 2, span, b.height);
        g.drawImage(sprite, b.x - span, b.y - b.height / 2, span, b.height);
      }
    },
  };
}

function starsLayer(layer, env) {
  const random = seededRandom(env.seed);
  let stars = [];
  let meteor = null;
  let w = 1;
  let h = 1;
  return {
    resize(width, height, budget) {
      w = width;
      h = height;
      const count = particleCount(w, h, layer.density, budget);
      stars = Array.from({ length: count }, () => ({
        x: random() * w,
        y: between(random, layer.y) * h,
        r: between(random, layer.size) / 2,
        phase: random() * TAU,
        rate: 0.8 + random() * 2.4,
        base: 0.4 + random() * 0.6,
      }));
      return count;
    },
    update(dt) {
      if (meteor) {
        meteor.life += dt;
        meteor.x += meteor.vx * dt;
        meteor.y += meteor.vy * dt;
        if (meteor.life > meteor.span) meteor = null;
      } else if (layer.shooting && random() < (layer.shooting / 60) * dt) {
        const dir = random() < 0.5 ? 1 : -1;
        meteor = {
          x: random() * w,
          y: random() * h * 0.4,
          vx: dir * (500 + random() * 300),
          vy: 220 + random() * 160,
          life: 0,
          span: 0.7 + random() * 0.5,
        };
      }
    },
    draw(g, t) {
      const base = g.globalAlpha;
      g.fillStyle = resolveColor(layer.color, env.vars());
      for (const s of stars) {
        const tw = layer.twinkle ? 0.55 + 0.45 * Math.sin(t * s.rate + s.phase) : 1;
        g.globalAlpha = base * s.base * tw;
        g.beginPath();
        g.arc(s.x, s.y, s.r, 0, TAU);
        g.fill();
      }
      g.globalAlpha = base;
      if (meteor) {
        const speed = Math.hypot(meteor.vx, meteor.vy);
        const tail = 140;
        const tx = meteor.x - (meteor.vx / speed) * tail;
        const ty = meteor.y - (meteor.vy / speed) * tail;
        const fade = Math.sin(Math.PI * (meteor.life / meteor.span));
        const grad = g.createLinearGradient(meteor.x, meteor.y, tx, ty);
        grad.addColorStop(0, resolveColor(layer.color, env.vars(), 0.95 * fade));
        grad.addColorStop(1, resolveColor(layer.color, env.vars(), 0));
        g.strokeStyle = grad;
        g.lineWidth = 1.6;
        g.lineCap = 'round';
        g.beginPath();
        g.moveTo(meteor.x, meteor.y);
        g.lineTo(tx, ty);
        g.stroke();
      }
    },
  };
}

// Gouttes sur une vitre. Trois comportements, ceux qu'on remarque derrière
// une fenêtre un jour de pluie :
//   • de petites gouttes se posent et, en se touchant, fusionnent ;
//   • les plus lourdes finissent par couler, en avalant celles qu'elles
//     croisent et en laissant derrière elles un chapelet de gouttelettes ;
//   • (pare-brise) un essuie-glace passe et nettoie ce qu'il balaie.
function dropletsLayer(layer, env) {
  const random = seededRandom(env.seed);
  let sprite = null;
  let drops = [];
  let sliders = [];
  let target = 0;
  let w = 1;
  let h = 1;
  let spawnDebt = 0;
  // Premier passage après un tour complet, pas dès l'affichage.
  let wiperClock = 1.6;
  const [minR, maxR] = layer.size.map((s) => s / 2);
  const WIPE_S = 1.5;

  const newDrop = (x, y, r) => ({ x, y, r, slideIn: random() < layer.slide ? 2 + random() * 14 : Infinity });

  const place = () => {
    const r = minR + (maxR - minR) * random() ** 2.2;
    const d = newDrop(random() * w, random() * h, r);
    // Fusion avec une goutte qu'elle touche : la plus grosse absorbe l'autre.
    for (let i = 0; i < drops.length; i += 1) {
      const o = drops[i];
      if (Math.abs(o.x - d.x) < o.r + d.r && Math.abs(o.y - d.y) < o.r + d.r) {
        o.r = Math.min(maxR * 1.25, Math.sqrt(o.r * o.r + d.r * d.r));
        return;
      }
    }
    drops.push(d);
    if (drops.length > target) drops.splice(Math.floor(random() * drops.length * 0.3), 1);
  };

  // Les deux balais d'un pare-brise : pivot en bas, ils montent et redescendent.
  const wipers = () => [
    { px: w * 0.2, py: h * 1.02, len: Math.hypot(w * 0.55, h) * 0.98 },
    { px: w * 0.64, py: h * 1.02, len: Math.hypot(w * 0.5, h) * 0.92 },
  ];
  const wiperAngle = (p) => {
    const rest = -0.08;
    const top = Math.PI * 0.86;
    return rest + (top - rest) * Math.sin(Math.PI * Math.min(1, Math.max(0, p)));
  };

  return {
    recolor() {
      sprite = dropletSprite(colorChannels(layer.color, env.vars()));
    },
    resize(width, height, budget) {
      w = width;
      h = height;
      target = particleCount(w, h, layer.density, budget);
      drops = [];
      sliders = [];
      // Vitre déjà mouillée au premier affichage, et en mode figé.
      for (let i = 0; i < target * 1.4; i += 1) place();
      return target;
    },
    update(dt) {
      spawnDebt += dt * (target / 14);
      while (spawnDebt >= 1) {
        spawnDebt -= 1;
        place();
      }
      // Les gouttes lourdes se décrochent.
      for (let i = drops.length - 1; i >= 0; i -= 1) {
        const d = drops[i];
        if (d.r < maxR * 0.7) continue;
        d.slideIn -= dt;
        if (d.slideIn <= 0 && sliders.length < 12) {
          drops.splice(i, 1);
          sliders.push({ ...d, vy: 0, trail: 0, wobble: random() * TAU });
        }
      }
      for (let i = sliders.length - 1; i >= 0; i -= 1) {
        const s = sliders[i];
        s.vy = Math.min(40 + s.r * 9, s.vy + 60 * dt);
        s.y += s.vy * dt;
        s.x += Math.sin(s.y * 0.05 + s.wobble) * 0.25;
        s.trail += s.vy * dt;
        if (s.trail > s.r * 2.2) {
          s.trail = 0;
          if (drops.length < target * 1.6) drops.push(newDrop(s.x + (random() - 0.5) * 2, s.y - s.r * 1.6, s.r * (0.22 + random() * 0.18)));
          s.r *= 0.985;
        }
        for (let j = drops.length - 1; j >= 0; j -= 1) {
          const d = drops[j];
          if (Math.abs(d.x - s.x) < s.r + d.r * 0.5 && Math.abs(d.y - s.y) < s.r + d.r * 0.5 && d.y > s.y - s.r) {
            s.r = Math.min(maxR * 1.6, Math.sqrt(s.r * s.r + d.r * d.r * 0.6));
            drops.splice(j, 1);
          }
        }
        if (s.y - s.r > h || s.r < minR * 0.6) sliders.splice(i, 1);
      }
      // Essuie-glace
      if (layer.wiper && !env.side) {
        const before = wiperClock;
        wiperClock += dt;
        const p0 = (before % layer.wiper) / WIPE_S;
        const p1 = (wiperClock % layer.wiper) / WIPE_S;
        if (p1 <= 1 && p1 >= p0) {
          const a0 = wiperAngle(p0);
          const a1 = wiperAngle(p1);
          const lo = Math.min(a0, a1) - 0.02;
          const hi = Math.max(a0, a1) + 0.02;
          for (const wp of wipers()) {
            const swept = (o) => {
              const a = Math.atan2(wp.py - o.y, o.x - wp.px);
              return a >= lo && a <= hi && Math.hypot(o.x - wp.px, o.y - wp.py) < wp.len;
            };
            drops = drops.filter((o) => !swept(o));
            sliders = sliders.filter((o) => !swept(o));
          }
        }
      }
    },
    draw(g) {
      if (!sprite) return;
      for (const d of drops) g.drawImage(sprite, d.x - d.r, d.y - d.r, d.r * 2, d.r * 2);
      for (const s of sliders) g.drawImage(sprite, s.x - s.r, s.y - s.r * 1.25, s.r * 2, s.r * 2.5);
      if (layer.wiper && !env.side) {
        // Au repos, les balais restent visibles le long du bas de la vitre.
        const p = (wiperClock % layer.wiper) / WIPE_S;
        {
          const a = wiperAngle(p <= 1 ? p : 0);
          g.lineCap = 'round';
          for (const wp of wipers()) {
            const ex = wp.px + Math.cos(a) * wp.len;
            const ey = wp.py - Math.sin(a) * wp.len;
            g.strokeStyle = resolveColor(layer.wiperColor, env.vars(), 0.9);
            g.lineWidth = 7;
            g.beginPath();
            g.moveTo(wp.px, wp.py);
            g.lineTo(ex, ey);
            g.stroke();
            // Le caoutchouc, plus fin, sur toute la longueur du balai.
            g.strokeStyle = 'rgba(0,0,0,0.55)';
            g.lineWidth = 3;
            g.beginPath();
            g.moveTo(wp.px + Math.cos(a) * wp.len * 0.18, wp.py - Math.sin(a) * wp.len * 0.18);
            g.lineTo(ex, ey);
            g.stroke();
          }
        }
      }
    },
  };
}

function lightningLayer(layer, env) {
  // Deux tirages séparés : le RYTHME des éclairs et la FORME du trait. La
  // barre latérale (qui ne dessine pas de trait) doit tomber sur les mêmes
  // instants que la page — si la forme puisait dans le même tirage, les deux
  // se désynchroniseraient dès le premier éclair.
  const random = seededRandom(env.seed);
  const shape = seededRandom(env.seed ^ 0x5bd1e995);
  let w = 1;
  let h = 1;
  let wait = between(random, layer.every) * 0.5;
  let strike = null;

  const bolt = () => {
    const path = new Path2D();
    let x = w * (0.15 + shape() * 0.7);
    let y = 0;
    path.moveTo(x, y);
    const end = h * (0.45 + shape() * 0.3);
    while (y < end) {
      x += (shape() - 0.5) * 60;
      y += 18 + shape() * 30;
      path.lineTo(x, y);
      if (shape() < 0.18) {
        // Branche
        let bx = x;
        let by = y;
        const dir = shape() < 0.5 ? -1 : 1;
        const sub = new Path2D();
        sub.moveTo(bx, by);
        for (let i = 0; i < 4; i += 1) {
          bx += dir * (10 + shape() * 26);
          by += 14 + shape() * 22;
          sub.lineTo(bx, by);
        }
        path.addPath(sub);
      }
    }
    return path;
  };

  return {
    resize(width, height) {
      w = width;
      h = height;
      return 0;
    },
    update(dt) {
      if (strike) {
        strike.t += dt;
        if (strike.t > 0.7) strike = null;
        return;
      }
      wait -= dt;
      if (wait <= 0) {
        wait = between(random, layer.every);
        strike = { t: 0, path: layer.bolt && !env.side ? bolt() : null };
      }
    },
    draw(g) {
      if (!strike) return;
      const t = strike.t;
      // Deux éclats rapprochés puis une décroissance : un éclair, pas un
      // stroboscope (deux pics en 0,25 s, puis plus rien pendant ≥ 7 s).
      const envelope = t < 0.07 ? 1 : t < 0.14 ? 0.25 : t < 0.22 ? 0.75 : Math.max(0, 0.75 * (1 - (t - 0.22) / 0.48));
      g.fillStyle = resolveColor(layer.color, env.vars(), layer.flash * envelope);
      g.fillRect(0, 0, w, h);
      if (strike.path && t < 0.32) {
        g.save();
        g.shadowColor = resolveColor(layer.color, env.vars(), 0.9);
        g.shadowBlur = 14;
        g.strokeStyle = resolveColor(layer.color, env.vars(), 0.95 * envelope);
        g.lineWidth = 2;
        g.lineJoin = 'round';
        g.stroke(strike.path);
        g.restore();
      }
    },
  };
}

const FACTORIES = {
  particles: particlesLayer,
  glow: glowLayer,
  disc: discLayer,
  gradient: gradientLayer,
  clouds: cloudsLayer,
  fog: fogLayer,
  stars: starsLayer,
  droplets: dropletsLayer,
  lightning: lightningLayer,
};

// Dans la barre latérale, la place manque : ni soleil ni lune (ils y
// seraient coupés en deux), le reste suit.
const SIDE_SKIP = new Set(['glow', 'disc']);

// --- Moteur -----------------------------------------------------------------
//
//   const scene = createAmbient(context, { layers, images, side, vars });
//   scene.resize(w, h, dpr); scene.update(dt); scene.draw(t);
//   scene.recolor() quand les couleurs du thème changent.
export function createAmbient(context, { layers, images, side = false, vars }) {
  const env = { side, images, vars, dpr: 1, seed: 0x9e3779b9 };
  const parts = (layers || [])
    .filter((l) => FACTORIES[l.type] && !(side && SIDE_SKIP.has(l.type)))
    .map((layer, i) => {
      const part = FACTORIES[layer.type](layer, { ...env, seed: env.seed + i * 977, get dpr() { return env.dpr; } });
      return { layer, part };
    });
  let w = 1;
  let h = 1;

  return {
    recolor() {
      for (const { part } of parts) part.recolor?.();
    },
    resize(width, height, dpr) {
      w = width;
      h = height;
      env.dpr = dpr;
      let budget = LIMITS.particlesTotal;
      for (const { part } of parts) budget -= part.resize(width, height, Math.max(0, budget)) || 0;
    },
    update(dt) {
      // Un onglet qui revient après une longue pause ne doit pas faire sauter
      // les particules : au-delà de 0,1 s, on considère qu'il ne s'est rien
      // passé.
      const step = Math.min(0.1, Math.max(0, dt));
      for (const { part } of parts) part.update?.(step);
    },
    draw(t) {
      context.setTransform(env.dpr, 0, 0, env.dpr, 0, 0);
      context.clearRect(0, 0, w, h);
      for (const { layer, part } of parts) {
        context.globalAlpha = layer.opacity;
        part.draw(context, t);
      }
      context.globalAlpha = 1;
    },
  };
}

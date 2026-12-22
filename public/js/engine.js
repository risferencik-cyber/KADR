// Kadr image engine — veškeré výpočty běží lokálně v prohlížeči / WKWebView.
// Žádná síť, žádné nahrávání fotek. Vstupy jsou normalized hodnoty 0..1.

const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

export function smoothstep(a, b, x) {
  if (b <= a) return x < b ? 0 : 1;
  let t = (x - a) / (b - a);
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  return t * t * (3 - 2 * t);
}

/* ---------- Křivky tónů ---------- */

/**
 * Proloží body křivky monotónním kubickým splajnem (Fritsch–Carlson) a vrátí
 * tabulku 256 hodnot 0..1 pro x = i/255.
 * @param {Array<[number, number]>} points - body v rozsahu 0..1, seřazené podle x
 */
export function sampleCurve(points) {
  const out = new Float32Array(256);
  const pts = Array.isArray(points) && points.length >= 2
    ? points.map((p) => [clamp01(p[0]), clamp01(p[1])]).sort((a, b) => a[0] - b[0])
    : [[0, 0], [1, 1]];
  const n = pts.length;
  const xs = pts.map((p) => p[0]);
  const ys = pts.map((p) => p[1]);

  // Rychlá cesta: rovná diagonála
  if (n === 2 && xs[0] <= 0.001 && xs[1] >= 0.999 && ys[0] <= 0.001 && ys[1] >= 0.999) {
    for (let i = 0; i < 256; i++) out[i] = i / 255;
    return out;
  }

  // Smyrnice a tečny
  const h = new Array(n - 1), d = new Array(n - 1);
  for (let i = 0; i < n - 1; i++) {
    h[i] = Math.max(1e-5, xs[i + 1] - xs[i]);
    d[i] = (ys[i + 1] - ys[i]) / h[i];
  }
  const m = new Array(n);
  m[0] = d[0];
  m[n - 1] = d[n - 2];
  for (let i = 1; i < n - 1; i++) {
    if (d[i - 1] * d[i] <= 0) m[i] = 0;
    else {
      const w1 = 2 * h[i] + h[i - 1];
      const w2 = h[i] + 2 * h[i - 1];
      m[i] = (w1 + w2) / (w1 / d[i - 1] + w2 / d[i]);
    }
  }
  // Omezení koncových tečen, aby křivka nepřestřelila
  const lim0 = 3 * d[0], limL = 3 * d[n - 2];
  if (m[0] * lim0 <= 0) m[0] = 0; else if (Math.abs(m[0]) > Math.abs(lim0)) m[0] = lim0;
  if (m[n - 1] * limL <= 0) m[n - 1] = 0; else if (Math.abs(m[n - 1]) > Math.abs(limL)) m[n - 1] = limL;

  let k = 0;
  for (let i = 0; i < 256; i++) {
    const x = i / 255;
    if (x <= xs[0]) { out[i] = ys[0]; continue; }
    if (x >= xs[n - 1]) { out[i] = ys[n - 1]; continue; }
    while (k < n - 2 && x > xs[k + 1]) k++;
    const hh = h[k];
    const t = (x - xs[k]) / hh;
    const t2 = t * t, t3 = t2 * t;
    const h00 = 2 * t3 - 3 * t2 + 1, h10 = t3 - 2 * t2 + t;
    const h01 = -2 * t3 + 3 * t2, h11 = t3 - t2;
    out[i] = clamp01(h00 * ys[k] + h10 * hh * m[k] + h01 * ys[k + 1] + h11 * hh * m[k + 1]);
  }
  return out;
}

const isIdentityCurve = (pts) => {
  if (!Array.isArray(pts) || pts.length !== 2) return false;
  const [a, b] = pts;
  return a[0] <= 0.001 && a[1] <= 0.001 && b[0] >= 0.999 && b[1] >= 0.999;
};

/**
 * Sestaví výsledné 1D LUT pro R, G, B (kompozitní křivka RGB + kanálová křivka).
 * Vrací null, pokud jsou všechny křivky rovné.
 */
export function buildCurveLut(curves) {
  if (!curves) return null;
  const rgbId = isIdentityCurve(curves.rgb), rId = isIdentityCurve(curves.r), gId = isIdentityCurve(curves.g), bId = isIdentityCurve(curves.b);
  if (rgbId && rId && gId && bId) return null;
  const rgb = sampleCurve(curves.rgb);
  const rc = sampleCurve(curves.r), gc = sampleCurve(curves.g), bc = sampleCurve(curves.b);
  const r = new Uint8Array(256), g = new Uint8Array(256), b = new Uint8Array(256);
  let identity = true;
  for (let i = 0; i < 256; i++) {
    const v = Math.round(clamp01(rgb[i]) * 255);
    r[i] = Math.round(clamp01(rc[v]) * 255);
    g[i] = Math.round(clamp01(gc[v]) * 255);
    b[i] = Math.round(clamp01(bc[v]) * 255);
    if (r[i] !== i || g[i] !== i || b[i] !== i) identity = false;
  }
  return identity ? null : { r, g, b };
}

/* ---------- Mix barev (HSL rozsahy) a tónování ---------- */

// Středy barevných rozsahů na barevném kruhu (stupně) — stejné rozsahy jako v Lightroomu.
export const COLOR_RANGES = [
  { id: 'red', name: 'Červená', hue: 0, css: '#ff5252' },
  { id: 'orange', name: 'Oranžová', hue: 30, css: '#ff9440' },
  { id: 'yellow', name: 'Žlutá', hue: 60, css: '#ffd84a' },
  { id: 'green', name: 'Zelená', hue: 120, css: '#5fd46a' },
  { id: 'aqua', name: 'Tyrkysová', hue: 180, css: '#45d8d0' },
  { id: 'blue', name: 'Modrá', hue: 240, css: '#5a8bff' },
  { id: 'purple', name: 'Fialová', hue: 275, css: '#a26bff' },
  { id: 'magenta', name: 'Purpurová', hue: 315, css: '#ff5fd0' },
];
const MIX_CENTERS = COLOR_RANGES.map((r) => r.hue);
const MIX_WIDTH = 52;

const _hsl = [0, 0, 0];
function rgbToHsl(r, g, b) {
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
  const l = (mx + mn) * 0.5;
  if (mx === mn) { _hsl[0] = 0; _hsl[1] = 0; _hsl[2] = l; return _hsl; }
  const d = mx - mn;
  const s = l > 0.5 ? d / (2 - mx - mn) : d / (mx + mn);
  let h;
  if (mx === r) h = (g - b) / d + (g < b ? 6 : 0);
  else if (mx === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;
  _hsl[0] = h * 60; _hsl[1] = s; _hsl[2] = l;
  return _hsl;
}
const _rgb = [0, 0, 0];
function hue2rgb(p, q, t) {
  if (t < 0) t += 1;
  if (t > 1) t -= 1;
  if (t < 1 / 6) return p + (q - p) * 6 * t;
  if (t < 1 / 2) return q;
  if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
  return p;
}
function hslToRgb(h, s, l) {
  h = (((h % 360) + 360) % 360) / 360;
  if (s <= 0) { _rgb[0] = l; _rgb[1] = l; _rgb[2] = l; return _rgb; }
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  _rgb[0] = hue2rgb(p, q, h + 1 / 3);
  _rgb[1] = hue2rgb(p, q, h);
  _rgb[2] = hue2rgb(p, q, h - 1 / 3);
  return _rgb;
}

/* ---------- Filmový LUT ---------- */

export const LUT_SIZE = 19;

function filmColor(r, g, b, p) {
  // Vyvážení bílé (černobílé profily žádné nemají)
  if (p.wb) { r *= p.wb[0]; g *= p.wb[1]; b *= p.wb[2]; }

  // Výchozí saturace před maticí
  if (p.sat !== 1) {
    const l = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    r = l + (r - l) * p.sat;
    g = l + (g - l) * p.sat;
    b = l + (b - l) * p.sat;
  }

  // Míchání kanálů
  if (p.matrix) {
    const m = p.matrix;
    const nr = m[0] * r + m[1] * g + m[2] * b;
    const ng = m[3] * r + m[4] * g + m[5] * b;
    const nb = m[6] * r + m[7] * g + m[8] * b;
    r = nr; g = ng; b = nb;
  }

  // Černobílá
  if (p.bw) {
    const mix = p.bwMix;
    const l = mix[0] * r + mix[1] * g + mix[2] * b;
    r = l; g = l; b = l;
  }

  // Tónování stínů a světel
  const l = clamp01(0.2126 * r + 0.7152 * g + 0.0722 * b);
  if (p.shadow) {
    const w = (1 - l) * (1 - l);
    r += p.shadow[0] * w; g += p.shadow[1] * w; b += p.shadow[2] * w;
  }
  if (p.highlight) {
    const w = l * l;
    r += p.highlight[0] * w; g += p.highlight[1] * w; b += p.highlight[2] * w;
  }

  // Kontrast kolem pivotu
  const c = p.contrast || 0;
  if (c !== 0) {
    const f = 1 + c;
    const pv = p.pivot ?? 0.5;
    r = pv + (r - pv) * f; g = pv + (g - pv) * f; b = pv + (b - pv) * f;
  }

  // Prosvětlení černé a gama
  const lift = p.lift || 0;
  r = lift + r * (1 - lift); g = lift + g * (1 - lift); b = lift + b * (1 - lift);
  const gm = p.gamma;
  if (gm) {
    r = Math.pow(clamp01(r), gm[0]);
    g = Math.pow(clamp01(g), gm[1]);
    b = Math.pow(clamp01(b), gm[2]);
  }
  return [clamp01(r), clamp01(g), clamp01(b)];
}

/**
 * Sestaví 3D LUT filmového profilu a promíchá ho s identitou podle síly (0..1).
 * @returns {Float32Array|null} null znamená beze změny.
 */
export function buildFilmLut(preset, strength = 1) {
  if (!preset || !preset.transform || strength <= 0.0001) return null;
  const n = LUT_SIZE, max = n - 1, s = clamp01(strength);
  const t = preset.transform;
  const lut = new Float32Array(n * n * n * 3);
  let o = 0;
  for (let ri = 0; ri < n; ri++) {
    const r = ri / max;
    for (let gi = 0; gi < n; gi++) {
      const g = gi / max;
      for (let bi = 0; bi < n; bi++) {
        const b = bi / max;
        const out = filmColor(r, g, b, t);
        lut[o++] = r + (out[0] - r) * s;
        lut[o++] = g + (out[1] - g) * s;
        lut[o++] = b + (out[2] - b) * s;
      }
    }
  }
  return lut;
}

/* ---------- Normalizované parametry ---------- */

// Uživatelské hodnoty jsou v −100..100 (viz UI), tady se překládají na fyzikální.
export function normalizeLook(params, preset, strength, extra = {}) {
  const s = clamp01((strength ?? 100) / 100);
  const film = preset && preset.transform && s > 0 ? preset : null;
  const look = {
    exposure: Math.pow(2, (params.exposure || 0) / 100 * 2.0),
    temperature: (params.temperature || 0) / 100,
    tint: (params.tint || 0) / 100,
    highlights: (params.highlights || 0) / 100,
    shadows: (params.shadows || 0) / 100,
    whites: (params.whites || 0) / 100,
    blacks: (params.blacks || 0) / 100,
    contrast: (params.contrast || 0) / 100 * 0.65,
    vibrance: (params.vibrance || 0) / 100,
    saturation: (params.saturation || 0) / 100 * 0.8,
    fade: (params.fade || 0) / 100 * 0.2,
    grain: clamp01(((params.grain || 0) / 100 + (film ? preset.grain * s : 0)) / 1.25),
    vignette: clamp01(((params.vignette || 0) / 100 + (film ? preset.vignette * s : 0)) / 1.25),
    halation: clamp01(((params.halation || 0) / 100 + (film ? preset.halation * s : 0)) / 1.25),
    hasExposure: (params.exposure || 0) !== 0,
    hasTemp: (params.temperature || 0) !== 0 || (params.tint || 0) !== 0,
    hasHighlights: (params.highlights || 0) !== 0,
    hasShadows: (params.shadows || 0) !== 0,
    hasWhites: (params.whites || 0) !== 0,
    hasBlacks: (params.blacks || 0) !== 0,
    hasContrast: (params.contrast || 0) !== 0,
    hasVibrance: (params.vibrance || 0) !== 0,
    hasSaturation: (params.saturation || 0) !== 0,
    hasFade: (params.fade || 0) !== 0,
  };

  /* ----- Pro úpravy: lokální kontrast, odhaz, odšumění, doostření ----- */
  look.texture = (params.texture || 0) / 100;
  look.clarity = (params.clarity || 0) / 100;
  look.dehaze = (params.dehaze || 0) / 100;
  look.sharpen = clamp01((params.sharpen || 0) / 100);
  look.denoise = clamp01((params.denoise || 0) / 100);
  look.hasTexture = look.texture !== 0;
  look.hasClarity = look.clarity !== 0;
  look.hasDehaze = look.dehaze !== 0;
  look.hasSharpen = look.sharpen > 0.001;
  look.hasDenoise = look.denoise > 0.001;

  /* ----- Mix barev (8 rozsahů: odstín, sytost, jas) ----- */
  const mix = extra.colorMix;
  const mixH = new Float32Array(8), mixS = new Float32Array(8), mixL = new Float32Array(8);
  let anyMix = false;
  if (mix) {
    for (let k = 0; k < COLOR_RANGES.length; k++) {
      const c = mix[COLOR_RANGES[k].id];
      if (!c) continue;
      mixH[k] = (c.h || 0) / 100; mixS[k] = (c.s || 0) / 100; mixL[k] = (c.l || 0) / 100;
      if (mixH[k] || mixS[k] || mixL[k]) anyMix = true;
    }
  }
  look.mixH = mixH; look.mixS = mixS; look.mixL = mixL;
  look.hasColorMix = anyMix;

  /* ----- Tónování (stíny / středy / světla) ----- */
  const gr = extra.grading;
  const zones = [];
  let anyGrade = false;
  if (gr) {
    for (const id of ['shadows', 'midtones', 'highlights']) {
      const z = gr[id] || {};
      const sat = clamp01((z.s || 0) / 100);
      const lum = (z.l || 0) / 100;
      if (sat <= 0.001 && lum === 0) continue;
      anyGrade = true;
      hslToRgb(z.h ?? 0, 1, 0.5);
      zones.push({ zone: id, tr: _rgb[0] - 0.5, tg: _rgb[1] - 0.5, tb: _rgb[2] - 0.5, k: sat * 0.42, lum: lum * 0.24 });
    }
    look.gradeBalance = clamp((gr.balance || 0) / 100, -1, 1) * 0.2;
    look.gradeBlend = clamp01((gr.blending ?? 50) / 100);
  }
  look.gradeZones = zones;
  look.hasGrading = anyGrade;

  // 1D LUT křivek (null = křivky jsou rovné)
  look.curveLut = extra.curveLut || null;
  return look;
}

/* ---------- Lokální filtry (pro úpravy) ---------- */

/** Separabilní box blur jednokanálové Float32 mapy. */
function boxBlurMap(map, w, h, radius) {
  const r = Math.max(1, Math.min(96, radius | 0));
  const tmp = new Float32Array(w * h);
  const out = new Float32Array(w * h);
  const inv = 1 / (2 * r + 1);
  for (let y = 0; y < h; y++) {
    const row = y * w;
    let sum = 0;
    for (let x = -r; x <= r; x++) sum += map[row + (x < 0 ? 0 : x >= w ? w - 1 : x)];
    for (let x = 0; x < w; x++) {
      tmp[row + x] = sum * inv;
      const xa = x + r + 1 < w ? row + x + r + 1 : row + w - 1;
      const xb = x - r > 0 ? row + x - r : row;
      sum += map[xa] - map[xb];
    }
  }
  for (let x = 0; x < w; x++) {
    let sum = 0;
    for (let y = -r; y <= r; y++) sum += tmp[(y < 0 ? 0 : y >= h ? h - 1 : y) * w + x];
    for (let y = 0; y < h; y++) {
      out[y * w + x] = sum * inv;
      const ya = y + r + 1 < h ? (y + r + 1) * w + x : (h - 1) * w + x;
      const yb = y - r > 0 ? (y - r) * w + x : x;
      sum += tmp[ya] - tmp[yb];
    }
  }
  return out;
}

/** Předfiltr nad zdrojovými daty: textura, jasnost (klarita) a odšumění. */
function applyPreFilters(srcData, w, h, look) {
  const out = new Uint8ClampedArray(srcData);
  const n = w * h;

  if (look.hasTexture || look.hasClarity) {
    const lum = new Float32Array(n);
    for (let i = 0, j = 0; j < n; i += 4, j++) lum[j] = (0.2126 * out[i] + 0.7152 * out[i + 1] + 0.0722 * out[i + 2]) / 255;
    const detail = new Float32Array(n);
    if (look.hasClarity) {
      const rad = clamp(Math.round(Math.min(w, h) * 0.022), 4, 48);
      const bl = boxBlurMap(lum, w, h, rad);
      const k = look.clarity * 1.0;
      for (let j = 0; j < n; j++) detail[j] += (lum[j] - bl[j]) * k;
    }
    if (look.hasTexture) {
      const rad = clamp(Math.round(Math.min(w, h) * 0.004), 1, 8);
      const bl = boxBlurMap(lum, w, h, rad);
      const k = look.texture * 1.15;
      for (let j = 0; j < n; j++) detail[j] += (lum[j] - bl[j]) * k;
    }
    for (let i = 0, j = 0; j < n; i += 4, j++) {
      const d = detail[j];
      if (d === 0) continue;
      out[i] = out[i] + d * 255; out[i + 1] = out[i + 1] + d * 255; out[i + 2] = out[i + 2] + d * 255;
    }
  }

  if (look.hasDenoise) {
    const amount = look.denoise;
    // 3×3 průměr přes každý kanál
    const tmp = new Float32Array(n * 3);
    const blur = new Float32Array(n * 3);
    for (let y = 0; y < h; y++) {
      const row = y * w;
      let sr = 0, sg = 0, sb = 0;
      for (let x = -1; x <= 1; x++) {
        const xx = x < 0 ? 0 : x >= w ? w - 1 : x;
        const i = (row + xx) * 4;
        sr += out[i]; sg += out[i + 1]; sb += out[i + 2];
      }
      for (let x = 0; x < w; x++) {
        const o = (row + x) * 3;
        tmp[o] = sr / 3; tmp[o + 1] = sg / 3; tmp[o + 2] = sb / 3;
        const xa = x + 2 < w ? row + x + 2 : row + w - 1;
        const xb = x - 1 > 0 ? row + x - 1 : row;
        sr += out[xa * 4] - out[xb * 4];
        sg += out[xa * 4 + 1] - out[xb * 4 + 1];
        sb += out[xa * 4 + 2] - out[xb * 4 + 2];
      }
    }
    for (let x = 0; x < w; x++) {
      let sr = 0, sg = 0, sb = 0;
      for (let y = -1; y <= 1; y++) {
        const yy = y < 0 ? 0 : y >= h ? h - 1 : y;
        const o = (yy * w + x) * 3;
        sr += tmp[o]; sg += tmp[o + 1]; sb += tmp[o + 2];
      }
      for (let y = 0; y < h; y++) {
        const o = (y * w + x) * 3;
        blur[o] = sr / 3; blur[o + 1] = sg / 3; blur[o + 2] = sb / 3;
        const ya = y + 2 < h ? (y + 2) * w + x : (h - 1) * w + x;
        const yb = y - 1 > 0 ? (y - 1) * w + x : x;
        sr += tmp[ya * 3] - tmp[yb * 3];
        sg += tmp[ya * 3 + 1] - tmp[yb * 3 + 1];
        sb += tmp[ya * 3 + 2] - tmp[yb * 3 + 2];
      }
    }
    // Blend podle velikosti rozdílu vůči okolí — hrany zůstávají ostré.
    for (let i = 0, j = 0; j < n; i += 4, j++) {
      const o = j * 3;
      const r = out[i], g = out[i + 1], b = out[i + 2];
      const l0 = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      const l1 = 0.2126 * blur[o] + 0.7152 * blur[o + 1] + 0.0722 * blur[o + 2];
      const diff = Math.abs(l0 - l1) / 255;
      const edge = 1 - smoothstep(0.035, 0.16, diff);
      const m = amount * edge * 0.92;
      out[i] = r + (blur[o] - r) * m;
      out[i + 1] = g + (blur[o + 1] - g) * m;
      out[i + 2] = b + (blur[o + 2] - b) * m;
    }
  }
  return out;
}

/** Doostření (unsharp mask) na hotovém výstupu. */
function applySharpen(dd, w, h, amount) {
  const n = w * h;
  const lum = new Float32Array(n);
  for (let i = 0, j = 0; j < n; i += 4, j++) lum[j] = (0.2126 * dd[i] + 0.7152 * dd[i + 1] + 0.0722 * dd[i + 2]) / 255;
  const bl = boxBlurMap(lum, w, h, 1);
  const k = amount * 1.6;
  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) {
      const j = row + x;
      let d = lum[j] - bl[j];
      if (d > -0.004 && d < 0.004) continue;
      // Přechody zrna tlumíme, aby se nezvýrazňovalo
      if (Math.abs(d) < 0.02) d *= (Math.abs(d) - 0.004) / 0.016;
      const add = d * k * 255;
      const i = j * 4;
      dd[i] = dd[i] + add; dd[i + 1] = dd[i + 1] + add; dd[i + 2] = dd[i + 2] + add;
    }
  }
}

/* ---------- Váhy masek ---------- */

/**
 * Vypočítá váhu masky pro bod v normalizovaných souřadnicích (0..1).
 * U štětce potřebuje mask.weights (Uint8ClampedArray alpha kanálů) a rozměry.
 */
export function maskWeight(mask, nx, ny, width, height) {
  let w = 0;
  if (mask.type === 'linear') {
    const g = mask.geom;
    const dx = g.bx - g.ax, dy = g.by - g.ay;
    const len2 = dx * dx + dy * dy;
    if (len2 < 1e-9) w = 0;
    else w = smoothstep(0, 1, ((nx - g.ax) * dx + (ny - g.ay) * dy) / len2);
  } else if (mask.type === 'radial') {
    const g = mask.geom;
    const dx = (nx - g.cx) / Math.max(g.rx, 1e-5);
    const dy = (ny - g.cy) / Math.max(g.ry, 1e-5);
    const d = Math.sqrt(dx * dx + dy * dy);
    const f = clamp01((g.feather ?? 60) / 100) * 0.95;
    const inner = 1 - f;
    if (inner >= 0.9999) w = d < 1 ? 1 : 0;
    else w = clamp01(1 - smoothstep(inner, 1, d));
  } else if (mask.type === 'brush') {
    const weights = mask.weights;
    if (weights && width && height) {
      let px = Math.min(width - 1, Math.max(0, Math.round(nx * (width - 1))));
      let py = Math.min(height - 1, Math.max(0, Math.round(ny * (height - 1))));
      w = weights[py * width + px] / 255;
    }
  }
  return mask.invert ? 1 - w : w;
}

function prepareMask(mask) {
  const a = mask.adjust || {};
  return {
    mask,
    type: mask.type,
    ax: mask.geom?.ax ?? 0, ay: mask.geom?.ay ?? 0, bx: mask.geom?.bx ?? 0, by: mask.geom?.by ?? 0,
    dx: (mask.geom?.bx ?? 0) - (mask.geom?.ax ?? 0), dy: (mask.geom?.by ?? 0) - (mask.geom?.ay ?? 0),
    len2: ((mask.geom?.bx ?? 0) - (mask.geom?.ax ?? 0)) ** 2 + ((mask.geom?.by ?? 0) - (mask.geom?.ay ?? 0)) ** 2,
    cx: mask.geom?.cx ?? 0.5, cy: mask.geom?.cy ?? 0.5, rx: Math.max(mask.geom?.rx ?? 0.2, 1e-5), ry: Math.max(mask.geom?.ry ?? 0.2, 1e-5),
    inner: 1 - clamp01((mask.geom?.feather ?? 60) / 100) * 0.95,
    weights: mask.weights || null,
    invert: !!mask.invert,
    expF: Math.pow(2, (a.exposure || 0) / 100 * 2.0),
    temp: (a.temperature || 0) / 100,
    con: 1 + (a.contrast || 0) / 100 * 0.65,
    sat: 1 + (a.saturation || 0) / 100 * 0.85,
    hasTemp: (a.temperature || 0) !== 0,
    hasCon: (a.contrast || 0) !== 0,
    hasSat: (a.saturation || 0) !== 0,
    hasExp: (a.exposure || 0) !== 0,
  };
}

/* ---------- Hlavní render ---------- */

/**
 * Vykreslí upravenou fotku.
 * @param {ImageData} src - zdrojová data (working nebo exportní rozlišení)
 * @param {ImageData} dst - cílová data (musí být samostatná kopie)
 * @param {object} options - { params, preset, strength, lut, masks, width, height, curves, colorMix, grading }
 */
export function renderImage(src, dst, options) {
  const { params, preset, strength = 100, lut = null, masks = [], width, height, curves = null, colorMix = null, grading = null } = options;
  const dd = dst.data;
  const curveLut = options.curveLut || buildCurveLut(curves);
  const look = normalizeLook(params, preset, strength, { colorMix, grading, curveLut });
  // Lokální filtry (textura, jasnost, odšumění) potřebují okolí pixelu → předvýpočet.
  const sd = (look.hasTexture || look.hasClarity || look.hasDenoise) ? applyPreFilters(src.data, width, height, look) : src.data;
  const prepared = masks.filter((m) => !m.hidden).map(prepareMask);
  const maskCount = prepared.length;
  // Pro úpravy
  const cLutR = curveLut?.r, cLutG = curveLut?.g, cLutB = curveLut?.b;
  const hasMix = look.hasColorMix;
  const mixH = look.mixH, mixS = look.mixS, mixL = look.mixL;
  const hasGrade = look.hasGrading;
  const gradeZones = look.gradeZones, gBal = look.gradeBalance || 0, gBlend = look.gradeBlend ?? 0.5;
  const dehazeK = look.dehaze;

  // Konstanty
  const expF = look.exposure;
  const tempK = look.temperature, tintK = look.tint;
  const hiK = look.highlights, shK = look.shadows, whK = look.whites, blK = look.blacks;
  const conK = look.contrast, vibK = look.vibrance, satK = look.saturation, fadeK = look.fade;
  const grainK = look.grain * 0.17, vigK = look.vignette * 0.72, halK = look.halation * 0.2;

  // Předpočítané vyvážení bílé
  const wbR = 1 + tempK * 0.26 + Math.abs(tintK) * 0.05;
  const wbG = 1 - tintK * 0.1 + Math.abs(tempK) * 0.015;
  const wbB = 1 - tempK * 0.26 + Math.abs(tintK) * 0.05;
  // Pro záporný tint (zelená) a kladný (purpur) se mění zelený kanál
  const wbG2 = 1 - tintK * 0.12;

  // Vzorkovací konstanty LUT
  const N = LUT_SIZE, NM = N - 1, NN = N * N;

  // Vzdálenost od středu pro vinětaci
  const invHalfDiag = 1 / Math.hypot(width / 2, height / 2);
  const invW = 1 / Math.max(1, width - 1), invH = 1 / Math.max(1, height - 1);

  let so = 0, dout = 0;

  for (let y = 0; y < height; y++) {
    const cy = y - height * 0.5;
    const ny = y * invH;
    for (let x = 0; x < width; x++, so += 4, dout += 4) {
      let r = sd[so] / 255, g = sd[so + 1] / 255, b = sd[so + 2] / 255;

      // 1) Filmový LUT (trilineární interpolace)
      if (lut) {
        const rf = r * NM, gf = g * NM, bf = b * NM;
        let r0 = rf | 0, g0 = gf | 0, b0 = bf | 0;
        if (r0 >= NM) r0 = NM - 1;
        if (g0 >= NM) g0 = NM - 1;
        if (b0 >= NM) b0 = NM - 1;
        const fr = rf - r0, fg = gf - g0, fb = bf - b0;
        const i000 = (r0 * NN + g0 * N + b0) * 3;
        const i001 = i000 + 3;
        const i010 = i000 + N * 3;
        const i011 = i010 + 3;
        const i100 = i000 + NN * 3;
        const i101 = i100 + 3;
        const i110 = i100 + N * 3;
        const i111 = i110 + 3;
        const w000 = (1 - fr) * (1 - fg) * (1 - fb), w100 = fr * (1 - fg) * (1 - fb);
        const w010 = (1 - fr) * fg * (1 - fb), w110 = fr * fg * (1 - fb);
        const w001 = (1 - fr) * (1 - fg) * fb, w101 = fr * (1 - fg) * fb;
        const w011 = (1 - fr) * fg * fb, w111 = fr * fg * fb;
        r = lut[i000] * w000 + lut[i100] * w100 + lut[i010] * w010 + lut[i110] * w110 + lut[i001] * w001 + lut[i101] * w101 + lut[i011] * w011 + lut[i111] * w111;
        g = lut[i000 + 1] * w000 + lut[i100 + 1] * w100 + lut[i010 + 1] * w010 + lut[i110 + 1] * w110 + lut[i001 + 1] * w001 + lut[i101 + 1] * w101 + lut[i011 + 1] * w011 + lut[i111 + 1] * w111;
        b = lut[i000 + 2] * w000 + lut[i100 + 2] * w100 + lut[i010 + 2] * w010 + lut[i110 + 2] * w110 + lut[i001 + 2] * w001 + lut[i101 + 2] * w101 + lut[i011 + 2] * w011 + lut[i111 + 2] * w111;
      }

      // 2) Expozice
      if (look.hasExposure) { r *= expF; g *= expF; b *= expF; }

      // 3) Vyvážení bílé
      if (look.hasTemp) { r *= wbR; g *= wbG2; b *= wbB; }

      // 4) Kontrast kolem středu
      if (look.hasContrast) {
        const f = 1 + conK;
        r = 0.5 + (r - 0.5) * f; g = 0.5 + (g - 0.5) * f; b = 0.5 + (b - 0.5) * f;
      }

      let l = 0.2126 * r + 0.7152 * g + 0.0722 * b;

      // 5) Světla a stíny
      if (look.hasHighlights) {
        const w = smoothstep(0.46, 1.0, l) * hiK;
        if (w > 0) { r += (1 - r) * w * 0.62; g += (1 - g) * w * 0.62; b += (1 - b) * w * 0.62; }
        else { r += r * w * 0.62; g += g * w * 0.62; b += b * w * 0.62; }
      }
      if (look.hasShadows) {
        const w = (1 - smoothstep(0.0, 0.52, l)) * shK;
        if (w > 0) { r += (1 - r) * w * 0.62; g += (1 - g) * w * 0.62; b += (1 - b) * w * 0.62; }
        else { r += r * w * 0.62; g += g * w * 0.62; b += b * w * 0.62; }
      }
      if (look.hasWhites) {
        const w = smoothstep(0.62, 1.05, l) * whK;
        if (w > 0) { r += (1 - r) * w * 0.5; g += (1 - g) * w * 0.5; b += (1 - b) * w * 0.5; }
        else { r += r * w * 0.5; g += g * w * 0.5; b += b * w * 0.5; }
      }
      if (look.hasBlacks) {
        const w = (1 - smoothstep(-0.05, 0.38, l)) * blK;
        if (w > 0) { r += (1 - r) * w * 0.5; g += (1 - g) * w * 0.5; b += (1 - b) * w * 0.5; }
        else { r += r * w * 0.5; g += g * w * 0.5; b += b * w * 0.5; }
      }

      // 6) Vibrance a saturace
      if (look.hasVibrance || look.hasSaturation) {
        l = 0.2126 * r + 0.7152 * g + 0.0722 * b;
        let f = 1;
        if (look.hasSaturation) f += satK;
        if (look.hasVibrance) {
          const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
          const curSat = mx - mn;
          f += vibK * (1 - clamp01(curSat) * 0.62) * 0.85;
        }
        r = l + (r - l) * f; g = l + (g - l) * f; b = l + (b - l) * f;
      }

      // 7) Vyblednutí
      if (look.hasFade) {
        r = fadeK + r * (1 - fadeK); g = fadeK + g * (1 - fadeK); b = fadeK + b * (1 - fadeK);
      }

      // 7b) Odhaz (dehaze): kladný hodnoty odstraňují šedý závoj, záporné ho přidávají
      if (look.hasDehaze) {
        if (dehazeK > 0) {
          const hz = dehazeK * 0.16, invHz = 1 / (1 - hz);
          r = (r - hz) * invHz; g = (g - hz) * invHz; b = (b - hz) * invHz;
        } else {
          const v = -dehazeK * 0.38, iv = 1 - v;
          r = r * iv + v * 0.46; g = g * iv + v * 0.46; b = b * iv + v * 0.46;
        }
      }

      // 7c) Křivky tónů (1D LUT)
      if (cLutR) {
        r = cLutR[r <= 0 ? 0 : r >= 1 ? 255 : (r * 255 + 0.5) | 0] / 255;
        g = cLutG[g <= 0 ? 0 : g >= 1 ? 255 : (g * 255 + 0.5) | 0] / 255;
        b = cLutB[b <= 0 ? 0 : b >= 1 ? 255 : (b * 255 + 0.5) | 0] / 255;
      }

      // 7d) Mix barev — odstín, sytost a jas jednotlivých barevných rozsahů
      if (hasMix) {
        rgbToHsl(r < 0 ? 0 : r > 1 ? 1 : r, g < 0 ? 0 : g > 1 ? 1 : g, b < 0 ? 0 : b > 1 ? 1 : b);
        const hue = _hsl[0], sPix = _hsl[1], lPix = _hsl[2];
        if (sPix > 0.035 && lPix > 0.02 && lPix < 0.98) {
          let dh = 0, ds = 0, dl = 0;
          for (let k = 0; k < 8; k++) {
            const ah = mixH[k], as = mixS[k], al = mixL[k];
            if (ah === 0 && as === 0 && al === 0) continue;
            let dist = Math.abs(hue - MIX_CENTERS[k]);
            if (dist > 180) dist = 360 - dist;
            if (dist >= MIX_WIDTH) continue;
            const wgt = 0.5 + 0.5 * Math.cos(Math.PI * dist / MIX_WIDTH);
            dh += wgt * ah; ds += wgt * as; dl += wgt * al;
          }
          if (dh !== 0 || ds !== 0 || dl !== 0) {
            const s2 = clamp01(sPix * (1 + ds * 1.05));
            const dlk = dl * 0.36;
            const l2 = dlk >= 0 ? lPix + (1 - lPix) * dlk : lPix * (1 + dlk);
            hslToRgb(hue + clamp(dh * 38, -48, 48), s2, clamp01(l2));
            r = _rgb[0]; g = _rgb[1]; b = _rgb[2];
          }
        }
      }

      // 7e) Tónování stínů, středů a světel
      if (hasGrade) {
        l = 0.2126 * r + 0.7152 * g + 0.0722 * b;
        const tt = clamp01(l - gBal);
        const wS = 1 - smoothstep(0.02, 0.5 + gBlend * 0.2, tt);
        const wH = smoothstep(0.5 - gBlend * 0.2, 0.98, tt);
        const wM = clamp01(1 - wS - wH);
        for (let zi = 0; zi < gradeZones.length; zi++) {
          const z = gradeZones[zi];
          const w = z.zone === 'shadows' ? wS : z.zone === 'highlights' ? wH : wM;
          if (w <= 0.002) continue;
          r += z.tr * z.k * w; g += z.tg * z.k * w; b += z.tb * z.k * w;
          const ld = z.lum * w;
          r += ld; g += ld; b += ld;
        }
      }

      // 8) Lokální masky (aplikují se s vahou, takže přechody jsou plynulé)
      if (maskCount > 0) {
        const nx = x * invW;
        for (let mi = 0; mi < maskCount; mi++) {
          const m = prepared[mi];
          let w = 0;
          if (m.type === 'linear') {
            w = m.len2 < 1e-9 ? 0 : smoothstep(0, 1, ((nx - m.ax) * m.dx + (ny - m.ay) * m.dy) / m.len2);
          } else if (m.type === 'radial') {
            const ddx = (nx - m.cx) / m.rx, ddy = (ny - m.cy) / m.ry;
            const d = Math.sqrt(ddx * ddx + ddy * ddy);
            if (m.inner >= 0.9999) w = d < 1 ? 1 : 0;
            else w = 1 - smoothstep(m.inner, 1, d);
          } else if (m.type === 'brush' && m.weights) {
            const px = (nx * (width - 1) + 0.5) | 0, py = (ny * (height - 1) + 0.5) | 0;
            w = m.weights[py * width + px] / 255;
          }
          if (m.invert) w = 1 - w;
          if (w <= 0.002) continue;

          let ar = r, ag = g, ab = b;
          if (m.hasExp) { ar *= m.expF; ag *= m.expF; ab *= m.expF; }
          if (m.hasTemp) { ar *= 1 + m.temp * 0.26; ag *= 1 - Math.abs(m.temp) * 0.01; ab *= 1 - m.temp * 0.26; }
          if (m.hasCon) { ar = 0.5 + (ar - 0.5) * m.con; ag = 0.5 + (ag - 0.5) * m.con; ab = 0.5 + (ab - 0.5) * m.con; }
          if (m.hasSat) {
            const al = 0.2126 * ar + 0.7152 * ag + 0.0722 * ab;
            ar = al + (ar - al) * m.sat; ag = al + (ag - al) * m.sat; ab = al + (ab - al) * m.sat;
          }
          r += (ar - r) * w; g += (ag - g) * w; b += (ab - b) * w;
        }
      }

      // 9) Teplá záře ve světlech (náznak filmové halace)
      if (halK > 0.0005) {
        l = 0.2126 * r + 0.7152 * g + 0.0722 * b;
        const hw = l > 0.52 ? (l - 0.52) * 2.1 : 0;
        const add = hw * halK;
        r += add * 1.0; g += add * 0.32; b -= add * 0.22;
      }

      // 10) Vinětace
      if (vigK > 0.0005) {
        const cx = x - width * 0.5;
        const dist = Math.sqrt(cx * cx + cy * cy) * invHalfDiag; // 0..1
        const v = dist > 0.28 ? Math.pow((dist - 0.28) / 0.72, 1.55) : 0;
        const mul = 1 - v * vigK;
        r *= mul; g *= mul; b *= mul;
      }

      // 11) Filmové zrno
      if (grainK > 0.0005) {
        let seed = (Math.imul(x + 1, 374761393) + Math.imul(y + 1, 668265263) + 1013904223) | 0;
        seed = Math.imul(seed ^ (seed >>> 13), 1274126177);
        const noise = ((seed ^ (seed >>> 16)) >>> 0) / 4294967295 - 0.5;
        const lum = clamp01(0.2126 * r + 0.7152 * g + 0.0722 * b);
        const mid = 0.55 + 0.45 * (1 - Math.abs(2 * lum - 1));
        const gv = noise * grainK * mid;
        r += gv; g += gv; b += gv;
      }

      dd[dout] = r <= 0 ? 0 : r >= 1 ? 255 : (r * 255 + 0.5) | 0;
      dd[dout + 1] = g <= 0 ? 0 : g >= 1 ? 255 : (g * 255 + 0.5) | 0;
      dd[dout + 2] = b <= 0 ? 0 : b >= 1 ? 255 : (b * 255 + 0.5) | 0;
      dd[dout + 3] = 255;
    }
  }

  // 12) Doostření (až na hotovém výstupu)
  if (look.hasSharpen) applySharpen(dd, width, height, look.sharpen);
}

/** Rychlý náhled jednoho filmu pro thumbnail v pásu (bez lokálních úprav). */
export function renderThumb(src, dst, preset, strength = 1) {
  const lut = buildFilmLut(preset, strength);
  const params = { exposure: 0, contrast: 0, highlights: 0, shadows: 0, whites: 0, blacks: 0, temperature: 0, tint: 0, vibrance: 0, saturation: 0, fade: 0, grain: 0, vignette: 0, halation: 0 };
  renderImage(src, dst, {
    params, preset, strength: strength * 100, lut, masks: [],
    width: src.width, height: src.height,
  });
}

/** Převede masku na exportní rozlišení (hlavně štětec). */
export function rasterizeBrushToSize(mask, width, height) {
  const canvas = document.createElement('canvas');
  canvas.width = width; canvas.height = height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(mask.canvas, 0, 0, width, height);
  const data = ctx.getImageData(0, 0, width, height).data;
  const weights = new Uint8ClampedArray(width * height);
  for (let i = 0, j = 3; i < weights.length; i++, j += 4) weights[i] = data[j];
  return { ...mask, weights, canvas: undefined };
}

export { clamp01, clamp };

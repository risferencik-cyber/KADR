import { FILM_PRESETS, FILM_BY_ID } from './js/presets.js';
import { buildFilmLut, renderImage, renderThumb, rasterizeBrushToSize, maskWeight, smoothstep, clamp, sampleCurve, COLOR_RANGES } from './js/engine.js';
import { createDemoCanvas } from './js/demo.js';

const $ = (id) => document.getElementById(id);
const tick = () => new Promise((r) => setTimeout(r, 24));
const nextFrame = () => new Promise((r) => requestAnimationFrame(() => r()));

const WORK_MAX = 1600;
const WORK_PIXELS = 2_100_000;
const EXPORT_PIXELS = 14_000_000;
// Záložní výstup, kdyby plná velikost na zařízení narazila na paměťové limity.
const EXPORT_FALLBACK_PIXELS = 4_500_000;
const HISTORY_LIMIT = 26;

const DEFAULT_PARAMS = Object.freeze({
  exposure: 0, contrast: 0, highlights: 0, shadows: 0, whites: 0, blacks: 0,
  temperature: 0, tint: 0, vibrance: 0, saturation: 0,
  grain: 0, vignette: 0, fade: 0, halation: 0,
  texture: 0, clarity: 0, dehaze: 0, sharpen: 0, denoise: 0,
});
const DEFAULT_MASK_ADJUST = Object.freeze({ exposure: 0, contrast: 0, temperature: 0, saturation: 0 });

/* ---------- Pro úpravy: výchozí hodnoty a kopie ---------- */

const CURVE_CHANNELS = ['rgb', 'r', 'g', 'b'];
const GRADE_ZONES = ['shadows', 'midtones', 'highlights'];
const GRADE_ZONE_LABELS = { shadows: 'Stíny', midtones: 'Středy', highlights: 'Světla' };
const PRO_TOOLS = new Set(['curves', 'colormix', 'grading', 'detail']);
const defaultCurves = () => ({ rgb: [[0, 0], [1, 1]], r: [[0, 0], [1, 1]], g: [[0, 0], [1, 1]], b: [[0, 0], [1, 1]] });
const defaultColorMix = () => Object.fromEntries(COLOR_RANGES.map((c) => [c.id, { h: 0, s: 0, l: 0 }]));
const defaultGrading = () => ({
  shadows: { h: 205, s: 0, l: 0 }, midtones: { h: 32, s: 0, l: 0 }, highlights: { h: 44, s: 0, l: 0 },
  blending: 50, balance: 0,
});
const cloneCurves = (c) => {
  const src = c || defaultCurves();
  return { rgb: src.rgb.map((p) => [...p]), r: src.r.map((p) => [...p]), g: src.g.map((p) => [...p]), b: src.b.map((p) => [...p]) };
};
const cloneColorMix = (m) => {
  const out = defaultColorMix();
  if (m) for (const c of COLOR_RANGES) if (m[c.id]) out[c.id] = { h: m[c.id].h || 0, s: m[c.id].s || 0, l: m[c.id].l || 0 };
  return out;
};
const cloneGrading = (g) => {
  const d = defaultGrading();
  if (!g) return d;
  return {
    shadows: { ...d.shadows, ...(g.shadows || {}) },
    midtones: { ...d.midtones, ...(g.midtones || {}) },
    highlights: { ...d.highlights, ...(g.highlights || {}) },
    blending: g.blending ?? 50, balance: g.balance ?? 0,
  };
};
const isIdentityPoints = (pts) => Array.isArray(pts) && pts.length === 2
  && Math.abs(pts[0][0]) < 1e-4 && Math.abs(pts[0][1]) < 1e-4 && Math.abs(pts[1][0] - 1) < 1e-4 && Math.abs(pts[1][1] - 1) < 1e-4;
const isCurvesEdited = (c) => CURVE_CHANNELS.some((ch) => !isIdentityPoints(c[ch]));
const isMixEdited = (m) => COLOR_RANGES.some((c) => m[c.id] && (m[c.id].h !== 0 || m[c.id].s !== 0 || m[c.id].l !== 0));
const isGradingEdited = (g) => GRADE_ZONES.some((z) => g[z] && (g[z].s !== 0 || g[z].l !== 0)) || g.balance !== 0 || g.blending !== 50;

const fmtSigned = (v) => `${v > 0 ? '+' : ''}${v}`;
const fmtEV = (v) => {
  if (v === 0) return '0 EV';
  return `${v > 0 ? '+' : '−'}${Math.abs(v / 50).toFixed(1).replace('.', ',')} EV`;
};

const SLIDER_DEFS = {
  film: [
    { key: 'look', label: 'Síla filmu', min: 0, max: 100, step: 1, bipolar: false, fmt: (v) => `${v} %`, set: (v) => setLook(v) },
  ],
  light: [
    { key: 'exposure', label: 'Expozice', min: -100, max: 100, step: 1, fmt: fmtEV, set: (v) => setParam('exposure', v) },
    { key: 'contrast', label: 'Kontrast', min: -100, max: 100, step: 1, fmt: fmtSigned, set: (v) => setParam('contrast', v) },
    { key: 'highlights', label: 'Světla', min: -100, max: 100, step: 1, fmt: fmtSigned, set: (v) => setParam('highlights', v) },
    { key: 'shadows', label: 'Stíny', min: -100, max: 100, step: 1, fmt: fmtSigned, set: (v) => setParam('shadows', v) },
    { key: 'whites', label: 'Bílá', min: -100, max: 100, step: 1, fmt: fmtSigned, set: (v) => setParam('whites', v) },
    { key: 'blacks', label: 'Černá', min: -100, max: 100, step: 1, fmt: fmtSigned, set: (v) => setParam('blacks', v) },
  ],
  color: [
    { key: 'temperature', label: 'Teplota', min: -100, max: 100, step: 1, fmt: fmtSigned, set: (v) => setParam('temperature', v) },
    { key: 'tint', label: 'Tint', min: -100, max: 100, step: 1, fmt: fmtSigned, set: (v) => setParam('tint', v) },
    { key: 'vibrance', label: 'Vibrance', min: -100, max: 100, step: 1, fmt: fmtSigned, set: (v) => setParam('vibrance', v) },
    { key: 'saturation', label: 'Sytost', min: -100, max: 100, step: 1, fmt: fmtSigned, set: (v) => setParam('saturation', v) },
  ],
  mood: [
    { key: 'grain', label: 'Zrno', min: 0, max: 100, step: 1, bipolar: false, fmt: (v) => `${v}`, set: (v) => setParam('grain', v) },
    { key: 'vignette', label: 'Vinětace', min: 0, max: 100, step: 1, bipolar: false, fmt: (v) => `${v}`, set: (v) => setParam('vignette', v) },
    { key: 'fade', label: 'Vyblednutí', min: 0, max: 100, step: 1, bipolar: false, fmt: (v) => `${v}`, set: (v) => setParam('fade', v) },
    { key: 'halation', label: 'Záře', min: 0, max: 100, step: 1, bipolar: false, fmt: (v) => `${v}`, set: (v) => setParam('halation', v) },
    { key: 'texture', label: 'Textura', min: -100, max: 100, step: 1, fmt: fmtSigned, pro: true, set: (v) => setParam('texture', v) },
    { key: 'clarity', label: 'Jasnost', min: -100, max: 100, step: 1, fmt: fmtSigned, pro: true, set: (v) => setParam('clarity', v) },
    { key: 'dehaze', label: 'Odhaz', min: -100, max: 100, step: 1, fmt: fmtSigned, pro: true, set: (v) => setParam('dehaze', v) },
  ],
  // Pro: mix barev (pro vybraný barevný rozsah)
  mix: [
    { key: 'h', label: 'Odstín', min: -100, max: 100, step: 1, fmt: fmtSigned, set: (v) => setMix('h', v) },
    { key: 's', label: 'Sytost', min: -100, max: 100, step: 1, fmt: fmtSigned, set: (v) => setMix('s', v) },
    { key: 'l', label: 'Jas', min: -100, max: 100, step: 1, fmt: fmtSigned, set: (v) => setMix('l', v) },
  ],
  // Pro: tónování (pro vybranou zónu)
  grade: [
    { key: 'h', label: 'Odstín', min: 0, max: 360, step: 1, bipolar: false, hue: true, fmt: (v) => `${v}°`, set: (v) => setGrade('h', v) },
    { key: 's', label: 'Sytost', min: 0, max: 100, step: 1, bipolar: false, fmt: (v) => `${v}`, set: (v) => setGrade('s', v) },
    { key: 'l', label: 'Jas', min: -100, max: 100, step: 1, fmt: fmtSigned, set: (v) => setGrade('l', v) },
  ],
  gradeMisc: [
    { key: 'blending', label: 'Prolnutí', min: 0, max: 100, step: 1, bipolar: false, fmt: (v) => `${v}`, set: (v) => setGradeMisc('blending', v) },
    { key: 'balance', label: 'Vyvážení', min: -100, max: 100, step: 1, fmt: fmtSigned, set: (v) => setGradeMisc('balance', v) },
  ],
  // Pro: detaily
  detail: [
    { key: 'sharpen', label: 'Doostření', min: 0, max: 100, step: 1, bipolar: false, fmt: (v) => `${v}`, set: (v) => setParam('sharpen', v) },
    { key: 'denoise', label: 'Odšumění', min: 0, max: 100, step: 1, bipolar: false, fmt: (v) => `${v}`, set: (v) => setParam('denoise', v) },
  ],
  mask: [
    { key: 'exposure', label: 'Expozice', min: -100, max: 100, step: 1, fmt: fmtSigned, set: (v) => setMaskAdjust('exposure', v) },
    { key: 'contrast', label: 'Kontrast', min: -100, max: 100, step: 1, fmt: fmtSigned, set: (v) => setMaskAdjust('contrast', v) },
    { key: 'temperature', label: 'Teplota', min: -100, max: 100, step: 1, fmt: fmtSigned, set: (v) => setMaskAdjust('temperature', v) },
    { key: 'saturation', label: 'Sytost', min: -100, max: 100, step: 1, fmt: fmtSigned, set: (v) => setMaskAdjust('saturation', v) },
  ],
};
const TOOL_NAMES = { film: 'Film', light: 'Světlo', color: 'Barva', curves: 'Křivky', colormix: 'Mix barev', grading: 'Tónování', mood: 'Atmosféra', detail: 'Detaily', masks: 'Masky' };
const MASK_LABELS = { linear: 'Přechod', radial: 'Kruh', brush: 'Štětec' };
const MASK_ICONS = { linear: 'i-linear', radial: 'i-radial', brush: 'i-brush' };

const els = {
  app: $('app'), deck: $('deck'), photoStage: document.querySelector('.photo-stage'), photoShell: $('photoShell'),
  filmStripWrap: document.querySelector('.film-strip-wrap'),
  preview: $('preview'), maskOverlay: $('maskOverlay'), maskGuides: $('maskGuides'),
  demoBadge: $('demoBadge'), lookChip: $('lookChip'), beforePill: $('beforePill'), emptyState: $('emptyState'),
  busy: $('busy'), busyText: $('busyText'), brushTools: $('brushTools'), brushSize: $('brushSize'), btnBrushErase: $('btnBrushErase'), btnBrushDone: $('btnBrushDone'),
  filmStrip: $('filmStrip'), filmStock: $('filmStock'), filmName: $('filmName'), filmDesc: $('filmDesc'),
  filmSliders: $('filmSliders'), lightSliders: $('lightSliders'), colorSliders: $('colorSliders'), moodSliders: $('moodSliders'), maskSliders: $('maskSliders'),
  maskList: $('maskList'), maskHint: $('maskHint'), maskEmpty: $('maskEmpty'), maskEditor: $('maskEditor'), btnInvertMask: $('btnInvertMask'), btnDeleteMask: $('btnDeleteMask'), maskCount: $('maskCount'),
  docTitle: $('docTitle'), docSub: $('docSub'), docTitleWrap: document.querySelector('.doc-title'), docDot: $('docDot'),
  btnImport: $('btnImport'), btnReset: $('btnReset'), btnExportTop: $('btnExportTop'), btnExport: $('btnExport'), btnBefore: $('btnBefore'), btnUndo: $('btnUndo'), btnRedo: $('btnRedo'),
  btnEmptyPick: $('btnEmptyPick'), btnUseDemo: $('btnUseDemo'), fileInput: $('fileInput'),
  sheetScrim: $('sheetScrim'), exportSheet: $('exportSheet'), btnSheetClose: $('btnSheetClose'), sheetArt: $('sheetArt'), exportMeta: $('exportMeta'), btnShareExport: $('btnShareExport'), btnDownloadExport: $('btnDownloadExport'), sheetNote: $('sheetNote'),
  toast: $('toast'), installHint: $('installHint'), btnInstall: $('btnInstall'), installPop: $('installPop'), btnInstallClose: $('btnInstallClose'),
  // Pro úpravy
  btnPro: $('btnPro'), proMenu: $('proMenu'), btnProToggle: $('btnProToggle'),
  curveCanvas: $('curveCanvas'), curveChannels: $('curveChannels'), btnCurveReset: $('btnCurveReset'),
  mixSwatches: $('mixSwatches'), mixSliders: $('mixSliders'),
  gradeZones: $('gradeZones'), gradeSliders: $('gradeSliders'), gradeMiscSliders: $('gradeMiscSliders'),
  detailSliders: $('detailSliders'),
};
const CURVE_STROKES = { rgb: '#ffb45c', r: '#ff7068', g: '#62d772', b: '#7096ff' };
const CURVE_HIST_KEY = { rgb: 'l', r: 'r', g: 'g', b: 'b' };

const state = {
  origin: null,
  work: null,
  output: null,
  previewCtx: null,
  overlayCtx: null,
  params: { ...DEFAULT_PARAMS },
  filmId: 'none',
  look: 100,
  masks: [],
  selectedMaskId: null,
  pendingMaskType: null,
  tool: 'film',
  before: false,
  exporting: false,
  painting: null,
  maskDrag: null,
  maskSeq: 0,
  history: [],
  historyIndex: -1,
  // Pro úpravy
  pro: false,
  curves: defaultCurves(),
  colorMix: defaultColorMix(),
  grading: defaultGrading(),
  selColor: 'red',
  selGradeZone: 'shadows',
  curveChannel: 'rgb',
  curveDrag: null,
  histogram: null,
  thumbSource: null,
  thumbCanvases: {},
  thumbToken: 0,
  exportBlob: null,
  exportUrl: null,
  exportName: 'Kadr.jpg',
  loadingToken: 0,
  toastTimer: null,
  dirtyUI: false,
};

const sliderCtrls = {};
let overlayQueued = false;

/* ============================================================
   Toast, busy, obecné UI
   ============================================================ */

function toast(message, duration = 2600) {
  els.toast.textContent = message;
  els.toast.classList.add('is-visible');
  clearTimeout(state.toastTimer);
  state.toastTimer = setTimeout(() => els.toast.classList.remove('is-visible'), duration);
}

function showBusy(text) { els.busyText.textContent = text; els.busy.hidden = false; }
function hideBusy() { els.busy.hidden = true; }

/* ============================================================
   Tvorba jezdců
   ============================================================ */

function paintRange(input, def, value) {
  const pct = ((value - def.min) / (def.max - def.min)) * 100;
  const zero = ((0 - def.min) / (def.max - def.min)) * 100;
  const from = def.bipolar === false ? 0 : Math.min(zero, pct);
  const to = def.bipolar === false ? pct : Math.max(zero, pct);
  input.style.setProperty('--from', `${from}%`);
  input.style.setProperty('--to', `${to}%`);
}

function makeSlider(def, parent, get) {
  const wrap = document.createElement('div');
  wrap.className = 'slider is-zero';
  if (def.pro) wrap.classList.add('pro-only');
  const inputId = `sl-${def.uid}`;
  wrap.innerHTML = `<div class="slider-head"><label class="slider-name" for="${inputId}">${def.label}</label><output for="${inputId}"></output></div><input type="range" id="${inputId}" min="${def.min}" max="${def.max}" step="${def.step || 1}" aria-label="${def.label}">`;
  const input = wrap.querySelector('input');
  if (def.hue) input.classList.add('hue-range');
  const output = wrap.querySelector('output');
  const ctrl = {
    def, input, output, wrap,
    refresh() {
      const v = get();
      input.value = v;
      output.textContent = def.fmt(v);
      wrap.classList.toggle('is-zero', v === 0);
      paintRange(input, def, v);
    },
  };
  input.addEventListener('input', () => {
    const v = Number(input.value);
    output.textContent = def.fmt(v);
    wrap.classList.toggle('is-zero', v === 0);
    paintRange(input, def, v);
    def.set(v);
  });
  input.addEventListener('change', () => {
    if (state.work) pushHistory();
  });
  sliderCtrls[def.uid] = ctrl;
  parent.appendChild(wrap);
  return ctrl;
}

function buildSliders() {
  for (const group of ['film', 'light', 'color', 'mood']) {
    const parent = els[`${group}Sliders`];
    for (const base of SLIDER_DEFS[group]) {
      const def = { ...base, uid: `${group}-${base.key}`, get: () => (group === 'film' ? state.look : state.params[base.key]) };
      makeSlider(def, parent, def.get);
    }
  }
  for (const base of SLIDER_DEFS.mask) {
    const def = {
      ...base, uid: `mask-${base.key}`,
      get: () => selectedMask()?.adjust[base.key] ?? 0,
      set: (v) => setMaskAdjust(base.key, v),
    };
    makeSlider(def, els.maskSliders, def.get);
  }
  // Pro: mix barev, tónování, detaily
  for (const base of SLIDER_DEFS.mix) {
    const def = { ...base, uid: `mix-${base.key}`, get: () => state.colorMix[state.selColor]?.[base.key] ?? 0 };
    makeSlider(def, els.mixSliders, def.get);
  }
  for (const base of SLIDER_DEFS.grade) {
    const def = { ...base, uid: `grade-${base.key}`, get: () => state.grading[state.selGradeZone]?.[base.key] ?? 0 };
    makeSlider(def, els.gradeSliders, def.get);
  }
  for (const base of SLIDER_DEFS.gradeMisc) {
    const def = { ...base, uid: `grademisc-${base.key}`, get: () => state.grading[base.key] ?? 0 };
    makeSlider(def, els.gradeMiscSliders, def.get);
  }
  for (const base of SLIDER_DEFS.detail) {
    const def = { ...base, uid: `detail-${base.key}`, get: () => state.params[base.key] ?? 0 };
    makeSlider(def, els.detailSliders, def.get);
  }
  syncAllSliders();
}

function syncAllSliders() {
  for (const key of Object.keys(sliderCtrls)) sliderCtrls[key].refresh();
  const lookCtrl = sliderCtrls['film-look'];
  if (lookCtrl) {
    const disabled = state.filmId === 'none';
    lookCtrl.input.disabled = disabled;
    lookCtrl.wrap.style.opacity = disabled ? '0.45' : '';
  }
}

function setLook(v) {
  state.look = v;
  updateFilmHeader();
  scheduleRender();
}

function setParam(key, v) {
  state.params[key] = v;
  scheduleRender();
}

function setMaskAdjust(key, v) {
  const m = selectedMask();
  if (!m) return;
  m.adjust[key] = v;
  scheduleRender();
}

function setMix(key, v) {
  const c = state.colorMix[state.selColor];
  if (!c) return;
  c[key] = v;
  updateMixSwatches();
  scheduleRender();
}

function setGrade(key, v) {
  const z = state.grading[state.selGradeZone];
  if (!z) return;
  z[key] = v;
  if (key === 'h') updateGradeZoneUI();
  scheduleRender();
}

function setGradeMisc(key, v) {
  state.grading[key] = v;
  scheduleRender();
}

/* ============================================================
   Pro režim — přepínač a menu
   ============================================================ */

function isProOn() { return state.pro === true; }

function toggleProMenu(force) {
  const open = typeof force === 'boolean' ? force : els.proMenu.hidden;
  els.proMenu.hidden = !open;
  els.btnPro.setAttribute('aria-expanded', open ? 'true' : 'false');
}

function setPro(on, { silent = false } = {}) {
  const v = !!on;
  if (state.pro === v) return;
  state.pro = v;
  els.app.dataset.pro = v ? 'true' : 'false';
  els.btnProToggle.setAttribute('aria-checked', v ? 'true' : 'false');
  try { localStorage.setItem('kadr-pro', v ? '1' : '0'); } catch { /* soukromý režim */ }
  if (!v && PRO_TOOLS.has(state.tool)) setTool('film');
  // Lišta záložek se změnila → srovnat aktivní záložku a přepočítat fotku
  requestAnimationFrame(() => {
    if (v) centerActiveTab();
    fitPhotoShell();
    if (state.tool === 'curves') drawCurveEditor();
  });
  if (!silent) {
    toast(v
      ? 'Pro režim zapnutý. Přibyly Křivky, Mix barev, Tónování a Detaily.'
      : 'Pro režim vypnutý. Základ zůstal, jak byl.', 3000);
  }
}

function centerActiveTab() {
  const tab = document.querySelector('.tool-tab.is-active');
  const bar = tab?.parentElement;
  if (!tab || !bar || bar.scrollWidth <= bar.clientWidth + 1) return;
  const target = tab.offsetLeft - (bar.clientWidth - tab.offsetWidth) / 2;
  bar.scrollTo({ left: Math.max(0, target), behavior: 'smooth' });
}

/* ============================================================
   Histogram pro editor křivek
   ============================================================ */

function computeHistogram(imageData) {
  const bins = 64;
  const h = { l: new Float32Array(bins), r: new Float32Array(bins), g: new Float32Array(bins), b: new Float32Array(bins) };
  const d = imageData.data;
  const stride = Math.max(1, Math.floor(d.length / 4 / 260000)) * 4;
  for (let i = 0; i < d.length; i += stride) {
    const r = d[i], g = d[i + 1], b = d[i + 2];
    h.r[(r * bins / 256) | 0]++;
    h.g[(g * bins / 256) | 0]++;
    h.b[(b * bins / 256) | 0]++;
    h.l[((0.2126 * r + 0.7152 * g + 0.0722 * b) * bins / 256) | 0]++;
  }
  for (const k of ['l', 'r', 'g', 'b']) {
    let max = 1;
    for (let i = 0; i < bins; i++) {
      // jemné vyhlazení sousedních košů, ať histogram nevypadá zubatě
      const s = h[k][i] * 0.6 + (h[k][i - 1] || 0) * 0.2 + (h[k][i + 1] || 0) * 0.2;
      h[k][i] = s;
      if (s > max) max = s;
    }
    for (let i = 0; i < bins; i++) h[k][i] /= max;
  }
  return h;
}

/* ============================================================
   Mix barev a tónování — přepínače
   ============================================================ */

function buildMixSwatches() {
  const frag = document.createDocumentFragment();
  for (const c of COLOR_RANGES) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'swatch';
    btn.dataset.color = c.id;
    btn.style.setProperty('--sw', c.css);
    btn.setAttribute('role', 'tab');
    btn.setAttribute('aria-selected', 'false');
    btn.setAttribute('aria-label', c.name);
    btn.title = c.name;
    btn.addEventListener('click', () => selectMixColor(c.id));
    frag.appendChild(btn);
  }
  els.mixSwatches.appendChild(frag);
  updateMixSwatches();
}

function selectMixColor(id) {
  if (!state.colorMix[id] || state.selColor === id) return;
  state.selColor = id;
  updateMixSwatches();
  syncAllSliders();
}

function updateMixSwatches() {
  for (const btn of els.mixSwatches.children) {
    const id = btn.dataset.color;
    const active = id === state.selColor;
    btn.classList.toggle('is-active', active);
    btn.setAttribute('aria-selected', active ? 'true' : 'false');
    const c = state.colorMix[id];
    btn.classList.toggle('has-adj', !!c && (c.h !== 0 || c.s !== 0 || c.l !== 0));
  }
}

function selectGradeZone(zone) {
  if (!state.grading[zone] || state.selGradeZone === zone) return;
  state.selGradeZone = zone;
  updateGradeZoneUI();
  syncAllSliders();
}

function updateGradeZoneUI() {
  for (const btn of els.gradeZones.querySelectorAll('.seg-btn')) {
    const zone = btn.dataset.zone;
    const active = zone === state.selGradeZone;
    btn.classList.toggle('is-active', active);
    btn.setAttribute('aria-selected', active ? 'true' : 'false');
    const dot = btn.querySelector('.zone-dot');
    const z = state.grading[zone];
    if (dot && z) dot.style.setProperty('--h', String(z.h ?? 0));
  }
}

/* ============================================================
   Editor křivek
   ============================================================ */

function curvePoints() { return state.curves[state.curveChannel]; }
function isCurveEndpoint(i) { return i === 0 || i === curvePoints().length - 1; }

function drawCurveEditor() {
  const canvas = els.curveCanvas;
  if (!canvas) return;
  const S = 360, pad = 9, size = S - pad * 2;
  if (canvas.width !== S || canvas.height !== S) { canvas.width = S; canvas.height = S; }
  const ctx = canvas.getContext('2d');
  const ch = state.curveChannel;
  const stroke = CURVE_STROKES[ch] || CURVE_STROKES.rgb;
  const X = (x) => pad + x * size;
  const Y = (y) => pad + (1 - y) * size;
  ctx.clearRect(0, 0, S, S);

  // Tmavé pozadí + mřížka
  ctx.fillStyle = 'rgba(8, 8, 12, 0.7)';
  ctx.fillRect(0, 0, S, S);
  ctx.lineWidth = 1;
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.065)';
  ctx.beginPath();
  for (let i = 1; i < 4; i++) {
    const p = Math.round(pad + (i / 4) * size) + 0.5;
    ctx.moveTo(p, pad); ctx.lineTo(p, pad + size);
    ctx.moveTo(pad, p); ctx.lineTo(pad + size, p);
  }
  ctx.stroke();

  // Histogram (jen orientačně, v barvě kanálu)
  const hist = state.histogram;
  if (hist) {
    const arr = hist[CURVE_HIST_KEY[ch]] || hist.l;
    const bw = size / arr.length;
    ctx.fillStyle = ch === 'rgb' ? 'rgba(255, 255, 255, 0.13)' : stroke + '38';
    ctx.beginPath();
    for (let i = 0; i < arr.length; i++) {
      const bh = Math.pow(arr[i], 0.72) * size * 0.72;
      if (bh > 0.5) ctx.rect(pad + i * bw + 0.5, pad + size - bh, Math.max(1, bw - 1), bh);
    }
    ctx.fill();
  }

  // Diagonála
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.17)';
  ctx.setLineDash([5, 6]);
  ctx.beginPath(); ctx.moveTo(X(0), Y(0)); ctx.lineTo(X(1), Y(1)); ctx.stroke();
  ctx.setLineDash([]);

  // Při úpravě jednoho kanálu ukázat i kompozitní RGB křivku slabě
  if (ch !== 'rgb') {
    const tblBg = sampleCurve(state.curves.rgb);
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.28)';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    for (let i = 0; i <= 64; i++) { const x = i / 64; const px = X(x), py = Y(tblBg[Math.round(x * 255)]); if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py); }
    ctx.stroke();
  }

  // Křivka
  const pts = curvePoints();
  const tbl = sampleCurve(pts);
  const grad = ctx.createLinearGradient(0, pad + size, 0, pad);
  grad.addColorStop(0, stroke + '05'); grad.addColorStop(1, stroke + '30');
  ctx.beginPath();
  for (let i = 0; i <= 96; i++) { const x = i / 96; const px = X(x), py = Y(tbl[Math.round(x * 255)]); if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py); }
  ctx.lineTo(X(1), Y(0)); ctx.lineTo(X(0), Y(0)); ctx.closePath();
  ctx.fillStyle = grad; ctx.fill();
  ctx.beginPath();
  for (let i = 0; i <= 96; i++) { const x = i / 96; const px = X(x), py = Y(tbl[Math.round(x * 255)]); if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py); }
  ctx.strokeStyle = stroke; ctx.lineWidth = 3; ctx.lineJoin = 'round'; ctx.lineCap = 'round';
  ctx.shadowColor = stroke; ctx.shadowBlur = 10;
  ctx.stroke();
  ctx.shadowBlur = 0;

  // Body
  const dragIdx = state.curveDrag && !state.curveDrag.removing ? state.curveDrag.idx : -1;
  for (let i = 0; i < pts.length; i++) {
    const [x, y] = pts[i];
    const px = X(x), py = Y(y);
    const active = i === dragIdx;
    ctx.beginPath(); ctx.arc(px, py, active ? 9.5 : 7.6, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(14, 14, 19, 0.92)'; ctx.fill();
    ctx.beginPath(); ctx.arc(px, py, active ? 6 : 5, 0, Math.PI * 2);
    ctx.fillStyle = active ? '#ffffff' : stroke; ctx.fill();
    if (active) {
      ctx.beginPath(); ctx.arc(px, py, 10.5, 0, Math.PI * 2);
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.75)'; ctx.lineWidth = 1.6; ctx.stroke();
    }
  }

  updateCurveChannelUI();
}

function updateCurveChannelUI() {
  for (const btn of els.curveChannels.querySelectorAll('.seg-btn')) {
    const active = btn.dataset.ch === state.curveChannel;
    btn.classList.toggle('is-active', active);
    btn.setAttribute('aria-selected', active ? 'true' : 'false');
  }
}

function curvePointFromEvent(e) {
  const rect = els.curveCanvas.getBoundingClientRect();
  const padN = 9 / 360;
  const nx = (e.clientX - rect.left) / rect.width;
  const ny = (e.clientY - rect.top) / rect.height;
  return { x: (nx - padN) / (1 - 2 * padN), y: 1 - (ny - padN) / (1 - 2 * padN), px: nx * 360, py: ny * 360 };
}

function curveHitTest(e) {
  const p = curvePointFromEvent(e);
  const pts = curvePoints();
  const padPx = 9 + p.x * 342, padPy = 9 + (1 - p.y) * 342;
  let best = -1, bestDist = 15; // v pixelech vnitřního rozlišení 360
  for (let i = 0; i < pts.length; i++) {
    const d = Math.hypot(padPx - (9 + pts[i][0] * 342), padPy - (9 + (1 - pts[i][1]) * 342));
    if (d < bestDist) { bestDist = d; best = i; }
  }
  return { p, idx: best };
}

function onCurvePointerDown(e) {
  if (e.button !== undefined && e.button !== 0) return;
  e.preventDefault();
  els.curveCanvas.setPointerCapture?.(e.pointerId);
  const hit = curveHitTest(e);
  const pts = curvePoints();
  let idx = hit.idx;
  let added = false;
  if (idx < 0) {
    if (pts.length >= 12) { toast('Křivka má dost bodů. Nějaký vytáhni z grafu a odeber.'); return; }
    const x = clamp(hit.p.x, 0.03, 0.97);
    const y = clamp(hit.p.y, 0, 1);
    let at = pts.findIndex((q) => q[0] > x);
    if (at < 0) at = pts.length;
    pts.splice(at, 0, [x, y]);
    idx = at;
    added = true;
    scheduleRender();
  }
  state.curveDrag = { idx, startY: pts[idx][1], moved: false, removing: false, added };
  drawCurveEditor();
}

function onCurvePointerMove(e) {
  const drag = state.curveDrag;
  if (!drag) return;
  e.preventDefault();
  const p = curvePointFromEvent(e);
  const pts = curvePoints();
  const i = drag.idx;
  if (!pts[i]) return;
  const n = pts.length;
  let y = clamp(p.y, 0, 1);
  let removing = false;
  // Vtažení bodu nad graf / pod graf = odebrání vnitřního bodu
  if (i > 0 && i < n - 1 && (p.y > 1.13 || p.y < -0.13)) {
    removing = true;
  } else if (i === 0 || i === n - 1) {
    // Koncové body se hýbou jen svisle (vždy na okraji grafu)
    y = clamp(p.y, 0, 1);
  } else {
    const lo = pts[i - 1][0] + 0.02;
    const hi = pts[i + 1][0] - 0.02;
    pts[i][0] = clamp(p.x, lo, hi);
  }
  pts[i][1] = y;
  drag.moved = true;
  drag.removing = removing;
  drawCurveEditor();
  scheduleRender();
}

function onCurvePointerUp(e) {
  const drag = state.curveDrag;
  if (!drag) return;
  state.curveDrag = null;
  const pts = curvePoints();
  if (drag.removing && drag.idx > 0 && drag.idx < pts.length - 1) {
    pts.splice(drag.idx, 1);
    toast('Bod křivky jsem odebral. Body na okrajích grafu zůstávají.', 1700);
  }
  els.curveCanvas.releasePointerCapture?.(e.pointerId);
  drawCurveEditor();
  scheduleRender();
  if (drag.moved || drag.removing || drag.added) pushHistory();
}

function resetCurrentCurve() {
  const ch = state.curveChannel;
  state.curves[ch] = [[0, 0], [1, 1]];
  drawCurveEditor();
  scheduleRender();
  pushHistory();
  toast(ch === 'rgb' ? 'Křivka RGB je srovnaná.' : `Křivka kanálu ${ch.toUpperCase()} je srovnaná.`, 1800);
}

/* ============================================================
   Filmový pás a hlavička filmu
   ============================================================ */

function buildFilmStrip() {
  const frag = document.createDocumentFragment();
  for (const p of FILM_PRESETS) {
    const card = document.createElement('button');
    card.type = 'button';
    card.className = 'film-card';
    card.dataset.film = p.id;
    card.setAttribute('role', 'option');
    card.setAttribute('aria-selected', 'false');
    card.setAttribute('aria-label', `${p.name} — ${p.stock}`);
    card.title = `${p.name} · ${p.stock}`;
    card.innerHTML = `<canvas width="116" height="100" aria-hidden="true"></canvas><span>${p.name}</span>`;
    card.addEventListener('click', () => selectFilm(p.id));
    state.thumbCanvases[p.id] = card.querySelector('canvas');
    frag.appendChild(card);
  }
  els.filmStrip.appendChild(frag);
}

function updateFilmStrip() {
  for (const card of els.filmStrip.children) {
    const active = card.dataset.film === state.filmId;
    card.classList.toggle('is-active', active);
    card.setAttribute('aria-selected', active ? 'true' : 'false');
    if (active) {
      const target = card.offsetLeft - (els.filmStrip.clientWidth - card.offsetWidth) / 2;
      els.filmStrip.scrollTo({ left: Math.max(0, target), behavior: 'smooth' });
    }
  }
}

function updateFilmHeader() {
  const p = FILM_BY_ID[state.filmId] || FILM_BY_ID.none;
  els.filmStock.textContent = p.stock;
  els.filmName.textContent = p.name;
  els.filmDesc.textContent = p.desc;
  const hasLook = p.id !== 'none';
  els.lookChip.textContent = hasLook ? `${p.short} · ${state.look} %` : 'Bez filmu';
  els.lookChip.classList.toggle('is-visible', hasLook);
}

function selectFilm(id) {
  if (!FILM_BY_ID[id] || id === state.filmId) {
    if (id === state.filmId) {
      // Druhé klepnutí vrátí sílu na 100 %.
      if (state.filmId !== 'none' && state.look !== 100) {
        state.look = 100;
        syncAllSliders(); updateFilmHeader(); scheduleRender(); pushHistory();
      }
    }
    return;
  }
  state.filmId = id;
  state.look = 100;
  updateFilmStrip();
  updateFilmHeader();
  syncAllSliders();
  scheduleRender();
  pushHistory();
}

/* ============================================================
   Načítání fotek
   ============================================================ */

function releaseOriginUrl() {
  if (state.origin?.objectUrl) {
    URL.revokeObjectURL(state.origin.objectUrl);
  }
}

function loadImageElement(url, useCrossOrigin = false) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    if (useCrossOrigin) img.crossOrigin = 'anonymous';
    img.decoding = 'async';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('decode'));
    img.src = url;
  });
}

async function loadFromFile(file) {
  if (!file) return;
  const okType = file.type ? file.type.startsWith('image/') : /\.(jpe?g|png|webp|heic|heif|avif|gif|bmp|tiff?)$/i.test(file.name);
  if (!okType) { toast('Tohle není obrázek. Vyber fotografii (JPEG, PNG, HEIC…).'); return; }
  const token = ++state.loadingToken;
  showBusy('Načítám fotku…');
  await tick();
  let url = null;
  try {
    url = URL.createObjectURL(file);
    let img;
    try {
      img = await loadImageElement(url);
      if (!img.naturalWidth) throw new Error('empty');
    } catch (err) {
      URL.revokeObjectURL(url); url = null;
      if ('createImageBitmap' in window) {
        const bmp = await createImageBitmap(file);
        await setOrigin(bmp, bmp.width, bmp.height, file.name || 'Fotka', { isDemo: false, objectUrl: null, token, cleanup: () => bmp.close?.() });
        return;
      }
      throw err;
    }
    if (token !== state.loadingToken) { URL.revokeObjectURL(url); return; }
    await setOrigin(img, img.naturalWidth, img.naturalHeight, file.name || 'Fotka', { isDemo: false, objectUrl: url, token });
  } catch (err) {
    if (url) URL.revokeObjectURL(url);
    if (token === state.loadingToken) {
      hideBusy();
      toast('Fotku se nepodařilo načíst. Na iPhonu funguje HEIC nativně, v Chromu zkus JPEG nebo PNG.', 4200);
    }
  }
}

async function openPicker() {
  const cap = window.Capacitor;
  const Camera = cap?.Plugins?.Camera;
  const isNative = typeof cap?.isNativePlatform === 'function' ? cap.isNativePlatform() : !!cap?.isNative;
  if (isNative && Camera && typeof Camera.chooseFromGallery === 'function') {
    try {
      const res = await Camera.chooseFromGallery({ editable: 'in-app', quality: 100, allowMultipleSelection: false });
      const photo = res?.results?.[0] || res?.photos?.[0];
      if (!photo) return;
      const url = photo.webPath || photo.uri || photo.path;
      if (!url) { toast('Fotku se nepodařilo předat do editoru.'); return; }
      const token = ++state.loadingToken;
      showBusy('Načítám fotku…');
      await tick();
      let img;
      try {
        img = await loadImageElement(url, url.startsWith('http') && !url.startsWith(location.origin));
      } catch (err) {
        // Některé Capacitor URI nejdou načíst jako obrázek přímo — zkusíme fetch → blob.
        const resp = await fetch(url);
        const blob = await resp.blob();
        if (token === state.loadingToken) { hideBusy(); await loadFromFile(new File([blob], `foto-${Date.now()}.jpg`, { type: blob.type || 'image/jpeg' })); }
        return;
      }
      if (token !== state.loadingToken) return;
      await setOrigin(img, img.naturalWidth, img.naturalHeight, `Fotka · ${new Date().toLocaleDateString('cs-CZ')}`, { isDemo: false, objectUrl: null, token });
      return;
    } catch (err) {
      const msg = String(err?.message || err || '').toLowerCase();
      if (msg.includes('cancel') || msg.includes('canceled') || msg.includes('cancelled')) return;
      // Když nativní výběr selže, otevře se běžný souborový dialog WebView.
      console.warn('Nativní výběr fotky selhal, používám souborový vstup.', err);
      els.fileInput.click();
      return;
    }
  }
  els.fileInput.click();
}

async function loadDemo() {
  const token = ++state.loadingToken;
  showBusy('Připravuji ukázkovou scénu…');
  await tick();
  try {
    const canvas = createDemoCanvas();
    if (token !== state.loadingToken) return;
    await setOrigin(canvas, canvas.width, canvas.height, 'Ukázková scéna', { isDemo: true, objectUrl: null, token });
  } catch (err) {
    console.error(err);
    if (token === state.loadingToken) { hideBusy(); toast('Ukázkovou scénu se nepodařilo připravit.'); }
  }
}

async function setOrigin(el, width, height, name, opts = {}) {
  const { isDemo = false, objectUrl = null, token = state.loadingToken } = opts;
  hideBusy();
  if (!width || !height) { toast('Fotka má neplatné rozměry.'); return; }

  // Úklid předchozí fotky
  disposeMasks();
  if (state.origin?.cleanup) state.origin.cleanup();
  releaseOriginUrl();

  state.origin = { el, width, height, name, isDemo, objectUrl, cleanup: opts.cleanup || null };

  // Pracovní rozlišení pro náhled
  const scale = Math.min(1, WORK_MAX / Math.max(width, height), Math.sqrt(WORK_PIXELS / (width * height)));
  const ww = Math.max(1, Math.round(width * scale));
  const wh = Math.max(1, Math.round(height * scale));
  const wc = document.createElement('canvas');
  wc.width = ww; wc.height = wh;
  const wctx = wc.getContext('2d', { willReadFrequently: true });
  wctx.imageSmoothingEnabled = true; wctx.imageSmoothingQuality = 'high';
  wctx.drawImage(el, 0, 0, ww, wh);
  let imageData;
  try { imageData = wctx.getImageData(0, 0, ww, wh); }
  catch (err) {
    // Tainted canvas (např. CORS obrázek) — zkusíme bez crossOrigin přes blob.
    hideBusy();
    toast('Tuto fotku nejde kvůli ochraně zdroje upravit. Zkus ji uložit do Fotek a vybrat znovu.');
    return;
  }

  state.work = { canvas: wc, ctx: wctx, width: ww, height: wh, imageData };
  state.output = new ImageData(ww, wh);
  state.previewCtx = els.preview.getContext('2d');
  els.preview.width = ww; els.preview.height = wh;
  state.overlayCtx = els.maskOverlay.getContext('2d');

  // Reset úprav
  state.params = { ...DEFAULT_PARAMS };
  state.curves = defaultCurves();
  state.colorMix = defaultColorMix();
  state.grading = defaultGrading();
  state.histogram = computeHistogram(imageData);
  state.curveDrag = null;
  state.filmId = 'none';
  state.look = 100;
  state.selectedMaskId = null;
  state.pendingMaskType = null;
  state.before = false;
  state.tool = 'film';
  applyToolUI();
  setBefore(false);
  updateMixSwatches(); updateGradeZoneUI(); updateCurveChannelUI(); drawCurveEditor();

  els.emptyState.hidden = true;
  els.photoShell.classList.remove('no-photo');
  els.demoBadge.classList.toggle('is-visible', !!isDemo);
  els.docSub.textContent = isDemo ? 'Ukázková scéna' : name;
  els.docTitleWrap.classList.remove('is-edited');

  updateFilmStrip();
  updateFilmHeader();
  syncAllSliders();
  updateMaskUI();
  fitPhotoShell();

  // Historie
  state.history = [makeSnapshot()];
  state.historyIndex = 0;
  updateHistoryButtons();

  prepareThumbSource();
  await nextFrame();
  renderNow();
  renderThumbs();
  markEdited();
}

/* ============================================================
   Rozměry náhledu
   ============================================================ */

function fitPhotoShell() {
  if (!state.work) {
    els.photoShell.style.width = '100%';
    els.photoShell.style.height = '100%';
    return;
  }
  const rect = els.photoStage.getBoundingClientRect();
  const availW = Math.max(60, rect.width - 4);
  const availH = Math.max(60, rect.height - 6);
  const ar = state.work.width / state.work.height;
  let w = availW, h = w / ar;
  if (h > availH) { h = availH; w = h * ar; }
  els.photoShell.style.width = `${Math.floor(w)}px`;
  els.photoShell.style.height = `${Math.floor(h)}px`;
  if (state.tool === 'masks') { drawGuides(); scheduleOverlay(); }
}

/* ============================================================
   Render náhledu
   ============================================================ */

let renderQueued = false;
function scheduleRender() {
  if (renderQueued) return;
  renderQueued = true;
  requestAnimationFrame(() => {
    renderQueued = false;
    renderNow();
  });
}

function renderNow() {
  if (!state.work || !state.previewCtx || state.before) return;
  const preset = FILM_BY_ID[state.filmId] || FILM_BY_ID.none;
  const lut = buildFilmLut(preset, state.look / 100);
  renderImage(state.work.imageData, state.output, {
    params: state.params, preset, strength: state.look, lut,
    curves: state.curves, colorMix: state.colorMix, grading: state.grading,
    masks: state.masks, width: state.work.width, height: state.work.height,
  });
  state.previewCtx.putImageData(state.output, 0, 0);
  markEdited();
  if (state.tool === 'masks') scheduleOverlay();
}

function markEdited() {
  if (!state.origin) { els.docTitleWrap.classList.remove('is-edited'); return; }
  const p = state.params;
  const anyParam = Object.keys(DEFAULT_PARAMS).some((k) => p[k] !== 0);
  const edited = state.filmId !== 'none' || anyParam || state.masks.length > 0
    || isCurvesEdited(state.curves) || isMixEdited(state.colorMix) || isGradingEdited(state.grading);
  els.docTitleWrap.classList.toggle('is-edited', edited);
}

/* ============================================================
   Před / po
   ============================================================ */

function setBefore(on) {
  if (!state.work) return;
  if (on === state.before) { updateBeforeUI(); return; }
  state.before = on;
  if (on) {
    state.previewCtx.putImageData(state.work.imageData, 0, 0);
  } else {
    renderNow();
  }
  updateBeforeUI();
}

function updateBeforeUI() {
  els.beforePill.classList.toggle('is-visible', state.before);
  els.btnBefore.classList.toggle('is-held', state.before);
  els.btnBefore.setAttribute('aria-pressed', state.before ? 'true' : 'false');
}

/* ============================================================
   Historie
   ============================================================ */

function snapshotMask(m) {
  return {
    id: m.id, type: m.type, name: m.name,
    geom: m.geom ? { ...m.geom } : null,
    adjust: { ...m.adjust },
    invert: !!m.invert,
    brushSize: m.brushSize ?? 14,
    // Pole vah štětce se nikdy nemění na místě — po každém tahu se vytvoří nové,
    // takže snapshoty můžou bezpečně sdílet referenci a šetřit paměť.
    weights: m.type === 'brush' && m.weights ? m.weights : null,
  };
}

function makeSnapshot() {
  return {
    params: { ...state.params },
    filmId: state.filmId,
    look: state.look,
    curves: cloneCurves(state.curves),
    colorMix: cloneColorMix(state.colorMix),
    grading: cloneGrading(state.grading),
    selectedMaskId: state.selectedMaskId,
    masks: state.masks.map(snapshotMask),
  };
}

function pushHistory() {
  if (!state.work) return;
  // Oříznout redo větev
  if (state.historyIndex < state.history.length - 1) state.history = state.history.slice(0, state.historyIndex + 1);
  state.history.push(makeSnapshot());
  if (state.history.length > HISTORY_LIMIT) state.history.shift();
  state.historyIndex = state.history.length - 1;
  updateHistoryButtons();
}

function restoreSnapshot(snap, keepTool = true) {
  disposeMasks();
  state.params = { ...snap.params };
  state.curves = cloneCurves(snap.curves);
  state.colorMix = cloneColorMix(snap.colorMix);
  state.grading = cloneGrading(snap.grading);
  state.curveDrag = null;
  state.filmId = snap.filmId;
  state.look = snap.look;
  state.selectedMaskId = snap.selectedMaskId;
  state.masks = snap.masks.map((sm) => {
    const m = {
      id: sm.id, type: sm.type, name: sm.name,
      geom: sm.geom ? { ...sm.geom } : null,
      adjust: { ...sm.adjust }, invert: sm.invert, brushSize: sm.brushSize ?? 14,
      brushErase: false, weights: null, canvas: null,
    };
    if (m.type === 'brush') {
      m.weights = sm.weights ? new Uint8ClampedArray(sm.weights) : new Uint8ClampedArray(state.work.width * state.work.height);
      m.canvas = brushCanvasFromWeights(m.weights, state.work.width, state.work.height);
    }
    return m;
  });
  state.pendingMaskType = null;
  state.painting = null;
  state.maskDrag = null;
  if (!keepTool) state.tool = 'film';
  applyToolUI();
  updateFilmStrip(); updateFilmHeader(); syncAllSliders(); updateMaskUI();
  updateMixSwatches(); updateGradeZoneUI(); drawCurveEditor();
  renderNow();
}

function undo() {
  if (state.historyIndex <= 0) return;
  endMaskInteraction();
  state.historyIndex--;
  restoreSnapshot(state.history[state.historyIndex]);
  updateHistoryButtons();
}

function redo() {
  if (state.historyIndex >= state.history.length - 1) return;
  endMaskInteraction();
  state.historyIndex++;
  restoreSnapshot(state.history[state.historyIndex]);
  updateHistoryButtons();
}

function updateHistoryButtons() {
  els.btnUndo.disabled = state.historyIndex <= 0;
  els.btnRedo.disabled = state.historyIndex >= state.history.length - 1;
}

/* ============================================================
   Thumbnaily filmů
   ============================================================ */

function prepareThumbSource() {
  if (!state.work) { state.thumbSource = null; return; }
  const { canvas, width: sw, height: sh } = state.work;
  const targetAR = 116 / 100;
  let cw = sw, ch = Math.round(sw / targetAR);
  if (ch > sh) { ch = sh; cw = Math.round(sh * targetAR); }
  const sx = Math.round((sw - cw) * 0.5);
  const sy = Math.round((sh - ch) * 0.34);
  const t = document.createElement('canvas');
  t.width = 116; t.height = 100;
  const tx = t.getContext('2d', { willReadFrequently: true });
  tx.imageSmoothingEnabled = true; tx.imageSmoothingQuality = 'high';
  tx.drawImage(canvas, sx, sy, cw, ch, 0, 0, 116, 100);
  state.thumbSource = tx.getImageData(0, 0, 116, 100);
}

async function renderThumbs() {
  const src = state.thumbSource;
  if (!src) return;
  const token = ++state.thumbToken;
  const dst = new ImageData(116, 100);
  for (const p of FILM_PRESETS) {
    if (token !== state.thumbToken) return;
    const canvas = state.thumbCanvases[p.id];
    if (!canvas) continue;
    const ctx = canvas.getContext('2d');
    if (p.id === 'none') ctx.putImageData(src, 0, 0);
    else { renderThumb(src, dst, p, 1); ctx.putImageData(dst, 0, 0); }
    await tick();
  }
}

/* ============================================================
   Nástroje / záložky
   ============================================================ */

function setTool(tool) {
  if (!TOOL_NAMES[tool] || tool === state.tool) return;
  // Profi nástroje jsou dostupné jen v Pro režimu
  if (PRO_TOOLS.has(tool) && !state.pro) {
    toggleProMenu(true);
    toast('Tenhle nástroj je v Pro režimu. Zapni ho v menu nahoře.', 2400);
    return;
  }
  if (state.tool === 'masks') endMaskInteraction();
  state.tool = tool;
  state.pendingMaskType = null;
  state.painting = null;
  applyToolUI();
  if (tool === 'masks') scheduleOverlay();
  if (tool === 'curves') { updateCurveChannelUI(); drawCurveEditor(); }
  if (state.pro) centerActiveTab();
  if (tool === 'film') {
    // Pás se právě znovu objevil — srovnej ho na vybraný film a přepočti fotku.
    requestAnimationFrame(() => { updateFilmStrip(); fitPhotoShell(); });
  } else {
    requestAnimationFrame(fitPhotoShell);
  }
  // Fotka se po změně výšky panelu přepočítá přes ResizeObserver.
}

function applyToolUI() {
  els.deck.dataset.tool = state.tool;
  els.app.dataset.tool = state.tool;
  for (const tab of document.querySelectorAll('.tool-tab')) {
    const active = tab.dataset.tool === state.tool;
    tab.classList.toggle('is-active', active);
    tab.setAttribute('aria-selected', active ? 'true' : 'false');
  }
  for (const panel of document.querySelectorAll('.panel')) {
    panel.classList.toggle('is-active', panel.dataset.panel === state.tool);
  }
  // Filmový pás patří jen k záložce Film. V ostatních záložkách se schová,
  // fotka tím získá víc místa a ResizeObserver ji přepočítá.
  const showStrip = state.tool === 'film';
  els.filmStripWrap.classList.toggle('is-hidden', !showStrip);
  els.filmStripWrap.setAttribute('aria-hidden', showStrip ? 'false' : 'true');
  if (!showStrip) els.filmStripWrap.inert = true;
  else els.filmStripWrap.inert = false;
  updateMaskVisibility();
}

function syncBrushSizeFill() {
  const input = els.brushSize;
  const pct = ((Number(input.value) - Number(input.min)) / (Number(input.max) - Number(input.min))) * 100;
  input.style.setProperty('--from', '0%');
  input.style.setProperty('--to', `${pct}%`);
}

function updateMaskVisibility() {
  const on = state.tool === 'masks';
  els.maskOverlay.classList.toggle('is-visible', on);
  els.maskGuides.classList.toggle('is-visible', on);
  const m = selectedMask();
  const brushVisible = on && !!m && m.type === 'brush';
  els.brushTools.hidden = !brushVisible;
  els.btnBrushErase.setAttribute('aria-pressed', m?.brushErase ? 'true' : 'false');
  if (m?.type === 'brush') els.brushSize.value = m.brushSize ?? 14;
  syncBrushSizeFill();
  drawGuides();
  if (!on) { els.maskOverlay.classList.remove('is-visible'); els.maskGuides.classList.remove('is-visible'); }
}

/* ============================================================
   Masky — správa
   ============================================================ */

function selectedMask() {
  return state.masks.find((m) => m.id === state.selectedMaskId) || null;
}

function disposeMasks() {
  for (const m of state.masks) {
    if (m.canvas) { m.canvas.width = 0; m.canvas.height = 0; }
    m.canvas = null; m.weights = null;
  }
  state.masks = [];
  state.painting = null;
  state.maskDrag = null;
}

function makeBrushCanvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  return c;
}

function brushCanvasFromWeights(weights, w, h) {
  const c = makeBrushCanvas(w, h);
  const ctx = c.getContext('2d', { willReadFrequently: true });
  const img = ctx.createImageData(w, h);
  const d = img.data;
  for (let i = 0, j = 0; i < weights.length; i++, j += 4) {
    d[j] = 255; d[j + 1] = 255; d[j + 2] = 255; d[j + 3] = weights[i];
  }
  ctx.putImageData(img, 0, 0);
  return c;
}

function syncBrushWeights(mask) {
  const { width: w, height: h } = state.work;
  const data = mask.canvas.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, w, h).data;
  const weights = new Uint8ClampedArray(w * h);
  for (let i = 0, j = 3; i < weights.length; i++, j += 4) weights[i] = data[j];
  mask.weights = weights;
}

function createMask(type) {
  if (!state.work) return;
  endMaskInteraction();
  if (state.masks.length >= 8) { toast('Maximálně 8 masek na jednu fotku. Některou nejdřív odeber.'); return; }
  const { width: w, height: h } = state.work;
  state.maskSeq++;
  const id = `m${Date.now().toString(36)}${state.maskSeq}`;
  const label = `${MASK_LABELS[type]} ${state.masks.filter((m) => m.type === type).length + 1}`;
  const mask = { id, type, name: label, geom: null, adjust: { ...DEFAULT_MASK_ADJUST }, invert: false, brushSize: 14, brushErase: false, weights: null, canvas: null };
  if (type === 'linear') {
    mask.geom = { ax: 0.5, ay: 0.72, bx: 0.5, by: 0.3 };
  } else if (type === 'radial') {
    const rpx = Math.min(w, h) * 0.25;
    mask.geom = { cx: 0.5, cy: 0.45, rx: rpx / w, ry: rpx / h, feather: 65 };
  } else {
    mask.canvas = makeBrushCanvas(w, h);
    mask.weights = new Uint8ClampedArray(w * h);
  }
  state.masks.push(mask);
  state.selectedMaskId = id;
  state.pendingMaskType = type === 'brush' ? null : type;
  updateMaskUI();
  updateMaskVisibility();
  syncAllSliders();
  scheduleOverlay();
  if (type === 'brush') {
    toast('Maluj po fotce jedním prstem. Guma maže, Hotovo tah ukončí.', 3200);
  } else {
    scheduleRender();
  }
  pushHistory();
}

function selectMask(id) {
  if (state.selectedMaskId === id) return;
  endMaskInteraction();
  state.selectedMaskId = id;
  state.pendingMaskType = null;
  updateMaskUI();
  updateMaskVisibility();
  syncAllSliders();
  scheduleOverlay();
}

function deleteMask(id) {
  const idx = state.masks.findIndex((m) => m.id === id);
  if (idx < 0) return;
  endMaskInteraction();
  const [removed] = state.masks.splice(idx, 1);
  if (removed.canvas) { removed.canvas.width = 0; removed.canvas.height = 0; }
  if (state.selectedMaskId === id) {
    state.selectedMaskId = state.masks[Math.min(idx, state.masks.length - 1)]?.id || null;
  }
  state.pendingMaskType = null;
  updateMaskUI();
  updateMaskVisibility();
  syncAllSliders();
  scheduleRender();
  pushHistory();
}

function invertMask() {
  const m = selectedMask();
  if (!m) return;
  m.invert = !m.invert;
  updateMaskVisibility();
  scheduleRender();
  pushHistory();
}

function updateMaskUI() {
  // Počítadlo na záložce
  els.maskCount.hidden = state.masks.length === 0;
  els.maskCount.textContent = String(state.masks.length);

  // Chips
  els.maskList.innerHTML = '';
  for (const m of state.masks) {
    const chip = document.createElement('div');
    chip.className = `mask-chip${m.id === state.selectedMaskId ? ' is-active' : ''}`;
    chip.setAttribute('role', 'option');
    chip.setAttribute('tabindex', '0');
    chip.setAttribute('aria-selected', m.id === state.selectedMaskId ? 'true' : 'false');
    chip.innerHTML = `<svg><use href="#${MASK_ICONS[m.type]}"/></svg><span>${m.name}${m.invert ? ' · inverzně' : ''}</span><span class="chip-close" role="button" aria-label="Odebrat ${m.name}"><svg><use href="#i-x"/></svg></span>`;
    chip.addEventListener('click', (e) => {
      if (e.target.closest('.chip-close')) { deleteMask(m.id); return; }
      selectMask(m.id);
    });
    chip.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); selectMask(m.id); }
      if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); deleteMask(m.id); }
    });
    els.maskList.appendChild(chip);
  }
  els.maskList.hidden = state.masks.length === 0;

  const m = selectedMask();
  els.maskEmpty.hidden = state.masks.length > 0;
  els.maskEditor.hidden = !m;
  if (m) {
    els.btnInvertMask.classList.toggle('is-on', !!m.invert);
    els.btnInvertMask.setAttribute('aria-pressed', m.invert ? 'true' : 'false');
  }

  // Hint
  if (state.masks.length === 0) {
    els.maskHint.innerHTML = 'Vyber tvar a uprav jen jeho část fotky.';
  } else if (!m) {
    els.maskHint.innerHTML = 'Klepni na vrstvu v seznamu, nebo přidej novou masku.';
  } else if (m.type === 'brush') {
    els.maskHint.innerHTML = state.pendingMaskType === 'brush'
      ? '<b>Maluj</b> jedním prstem po fotce. Guma maže, Hotovo tah ukončí.'
      : (m.brushErase ? '<b>Guma</b> maže masku. Přepni zpět na Štětec pro další malování.' : '<b>Maluj</b> po fotce. Velikost a gumu najdeš v liště pod fotkou.');
  } else if (state.pendingMaskType === m.type) {
    els.maskHint.innerHTML = m.type === 'linear'
      ? '<b>Přetáhni</b> po fotce směr přechodu. Úchyty můžeš doladit.'
      : '<b>Přetáhni</b> od středu kruhu. Úchyty přesunou střed nebo zvětší kruh.';
  } else {
    els.maskHint.innerHTML = m.type === 'linear'
      ? '<b>Úchyty</b> na fotce mění směr a šířku přechodu.'
      : '<b>Úchyty</b> na fotce přesunou kruh nebo změní jeho velikost.';
  }

  // Tlačítka přidání — zvýraznit, pokud je pro daný typ rozpracovaná maska
  for (const btn of document.querySelectorAll('.add-mask')) {
    btn.classList.toggle('is-pending', state.pendingMaskType === btn.dataset.addMask);
  }
}

/* ============================================================
   Kreslení a interakce masek na fotce
   ============================================================ */

function getPos(e) {
  const r = els.photoShell.getBoundingClientRect();
  const nx = clamp((e.clientX - r.left) / r.width, 0, 1);
  const ny = clamp((e.clientY - r.top) / r.height, 0, 1);
  return { nx, ny, px: (e.clientX - r.left), py: (e.clientY - r.top), w: r.width, h: r.height };
}

function scheduleOverlay() {
  if (overlayQueued) return;
  overlayQueued = true;
  requestAnimationFrame(() => { overlayQueued = false; renderOverlay(); });
}

function renderOverlay() {
  const cvs = els.maskOverlay;
  const m = state.tool === 'masks' ? selectedMask() : null;
  if (!m || !state.work) {
    if (state.overlayCtx) state.overlayCtx.clearRect(0, 0, cvs.width, cvs.height);
    return;
  }
  const r = els.photoShell.getBoundingClientRect();
  if (r.width < 2 || r.height < 2) return;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const ow = Math.max(2, Math.round(r.width * dpr));
  const oh = Math.max(2, Math.round(r.height * dpr));
  if (cvs.width !== ow || cvs.height !== oh) { cvs.width = ow; cvs.height = oh; }
  const ctx = state.overlayCtx;
  const img = ctx.createImageData(ow, oh);
  const d = img.data;
  const W = state.work.width, H = state.work.height;
  const weights = m.type === 'brush' ? m.weights : null;
  let o = 0;
  for (let y = 0; y < oh; y++) {
    const ny = (y + 0.5) / oh;
    for (let x = 0; x < ow; x++, o += 4) {
      const nx = (x + 0.5) / ow;
      let w = 0;
      if (m.type === 'linear') {
        const g = m.geom;
        const dx = g.bx - g.ax, dy = g.by - g.ay;
        const len2 = dx * dx + dy * dy;
        w = len2 < 1e-9 ? 0 : smoothstep(0, 1, ((nx - g.ax) * dx + (ny - g.ay) * dy) / len2);
      } else if (m.type === 'radial') {
        const g = m.geom;
        const ddx = (nx - g.cx) / Math.max(g.rx, 1e-5), ddy = (ny - g.cy) / Math.max(g.ry, 1e-5);
        const dist = Math.sqrt(ddx * ddx + ddy * ddy);
        const f = clamp((g.feather ?? 60) / 100, 0, 1) * 0.95;
        const inner = 1 - f;
        w = inner >= 0.9999 ? (dist < 1 ? 1 : 0) : 1 - smoothstep(inner, 1, dist);
      } else if (weights) {
        const px = Math.min(W - 1, (nx * W) | 0), py = Math.min(H - 1, (ny * H) | 0);
        w = weights[py * W + px] / 255;
      }
      if (m.invert) w = 1 - w;
      if (w > 0.012) {
        // Teplá oranžová se světlým jádrem — dobře vidět na světlém i tmavém místě.
        const a = Math.min(1, w * 0.95);
        d[o] = 255; d[o + 1] = 176; d[o + 2] = 92; d[o + 3] = Math.round(a * (58 + 54 * w));
      }
    }
  }
  ctx.putImageData(img, 0, 0);
}

/* ---------- SVG úchyty ---------- */

function drawGuides() {
  const svg = els.maskGuides;
  const m = state.tool === 'masks' ? selectedMask() : null;
  const r = els.photoShell.getBoundingClientRect();
  if (!m) { svg.innerHTML = ''; return; }
  const w = r.width || 300, h = r.height || 400;
  svg.setAttribute('viewBox', `0 0 ${w} ${h}`);
  let inner = '';
  if (m.type === 'linear') {
    const g = m.geom;
    const ax = g.ax * w, ay = g.ay * h, bx = g.bx * w, by = g.by * h;
    const dx = bx - ax, dy = by - ay;
    const len = Math.hypot(dx, dy) || 1;
    const px = -dy / len, py = dx / len;
    const lineLen = Math.min(w, h) * 0.2;
    // Pás přechodu: tři rovnoběžné linky (začátek, střed, konec)
    const band = (t, cls, op) => {
      const cxp = ax + dx * t, cyp = ay + dy * t;
      return `<line class="${cls}" x1="${cxp - px * lineLen}" y1="${cyp - py * lineLen}" x2="${cxp + px * lineLen}" y2="${cyp + py * lineLen}" opacity="${op}"/>`;
    };
    inner += band(0, 'guide-line', 0.5) + band(0.5, 'guide-line', 0.32) + band(1, 'guide-line', 0.92);
    inner += `<line class="guide-line" x1="${ax}" y1="${ay}" x2="${bx}" y2="${by}" opacity="0.8"/>`;
    inner += `<circle class="guide-handle" cx="${ax}" cy="${ay}" r="5.5"/><circle class="guide-hit" data-handle="a" cx="${ax}" cy="${ay}" r="22"/>`;
    inner += `<circle class="guide-handle amber" cx="${bx}" cy="${by}" r="7"/><circle class="guide-hit" data-handle="b" cx="${bx}" cy="${by}" r="22"/>`;
  } else if (m.type === 'radial') {
    const g = m.geom;
    const cx = g.cx * w, cy = g.cy * h, rx = g.rx * w, ry = g.ry * h;
    inner += `<ellipse class="guide-shape" cx="${cx}" cy="${cy}" rx="${rx}" ry="${ry}"/>`;
    inner += `<circle class="guide-handle amber" cx="${cx}" cy="${cy}" r="6"/><circle class="guide-hit" data-handle="center" cx="${cx}" cy="${cy}" r="24"/>`;
    inner += `<circle class="guide-handle" cx="${cx + rx}" cy="${cy}" r="6.5"/><circle class="guide-hit" data-handle="radius" cx="${cx + rx}" cy="${cy}" r="24"/>`;
  }
  svg.innerHTML = inner;
  for (const hit of svg.querySelectorAll('.guide-hit')) {
    hit.addEventListener('pointerdown', onGuideDown);
  }
}

function onGuideDown(e) {
  const m = selectedMask();
  if (!m || (m.type !== 'linear' && m.type !== 'radial')) return;
  e.preventDefault(); e.stopPropagation();
  endMaskInteraction();
  const handle = e.currentTarget.dataset.handle;
  const pos = getPos(e);
  state.maskDrag = { maskId: m.id, handle, pointerId: e.pointerId };
  state.pendingMaskType = null;
  try { e.currentTarget.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
  moveMaskDrag(pos);
  updateMaskUI();
}

els.maskGuides.addEventListener('pointermove', (e) => {
  if (!state.maskDrag || e.pointerId !== state.maskDrag.pointerId) return;
  e.preventDefault();
  moveMaskDrag(getPos(e));
});

function endMaskDrag(e) {
  if (!state.maskDrag) return;
  if (e && e.pointerId !== undefined && e.pointerId !== state.maskDrag.pointerId) return;
  state.maskDrag = null;
  pushHistory();
  updateMaskUI();
}

els.maskGuides.addEventListener('pointerup', endMaskDrag);
els.maskGuides.addEventListener('pointercancel', endMaskDrag);

function moveMaskDrag(pos) {
  const d = state.maskDrag;
  if (!d) return;
  const m = state.masks.find((x) => x.id === d.maskId);
  if (!m) return;
  if (m.type === 'linear') {
    const g = m.geom;
    if (d.handle === 'a') { g.ax = pos.nx; g.ay = pos.ny; }
    else { g.bx = pos.nx; g.by = pos.ny; }
    // Nenechat úchyt úplně splývat s druhým
    if (Math.hypot(g.bx - g.ax, g.by - g.ay) < 0.025) {
      if (d.handle === 'a') { g.ax = g.bx; g.ay = Math.min(1, g.by + 0.06); }
      else { g.bx = g.ax; g.by = Math.min(1, g.ay + 0.06); }
    }
  } else if (m.type === 'radial') {
    const g = m.geom;
    if (d.handle === 'center') {
      g.cx = clamp(pos.nx, 0.02, 0.98); g.cy = clamp(pos.ny, 0.02, 0.98);
    } else {
      const dx = (pos.nx - g.cx) * pos.w, dy = (pos.ny - g.cy) * pos.h;
      const rpx = clamp(Math.hypot(dx, dy), Math.min(pos.w, pos.h) * 0.04, Math.hypot(pos.w, pos.h));
      g.rx = rpx / state.work.width; g.ry = rpx / state.work.height;
    }
  }
  drawGuides();
  scheduleRender();
}

function endMaskInteraction() {
  if (state.maskDrag) { state.maskDrag = null; pushHistory(); }
  if (state.painting) { state.painting = null; }
}

/* ---------- Kreslení na fotce: nový tvar nebo štětec ---------- */

els.photoShell.addEventListener('pointerdown', (e) => {
  if (state.tool !== 'masks' || !state.work) return;
  if (state.maskDrag) return;
  const m = selectedMask();
  if (!m) return;
  const pos = getPos(e);

  if (m.type === 'brush') {
    if (e.target.closest('.brush-tools')) return;
    e.preventDefault();
    startBrushStroke(e, m, pos);
    return;
  }

  const pending = state.pendingMaskType === m.type;
  const hasGuide = e.target.closest?.('.guide-hit');
  if (hasGuide) return; // řeší onGuideDown
  if (!pending) {
    // Kliknutí mimo úchyty: jemné upozornění, jak masku upravit
    if (state.masks.length === 1 && !state._maskTipShown) {
      state._maskTipShown = true;
      toast(m.type === 'linear' ? 'Táhni za žlutý nebo bílý úchyt. Nový přechod přidáš tlačítkem Přechod.' : 'Táhni za úchyty kruhu. Nový kruh přidáš tlačítkem Kruh.', 3000);
    }
    return;
  }
  // Kreslení nového tvaru jedním tahem
  e.preventDefault();
  state.pendingMaskType = null;
  state.maskDrag = { maskId: m.id, handle: 'draw', pointerId: e.pointerId, start: pos };
  try { els.photoShell.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
  if (m.type === 'linear') {
    m.geom.ax = pos.nx; m.geom.ay = pos.ny;
    m.geom.bx = pos.nx; m.geom.by = Math.max(0.01, pos.ny - 0.08);
  } else {
    m.geom.cx = pos.nx; m.geom.cy = pos.ny;
    const rpx = Math.min(pos.w, pos.h) * 0.06;
    m.geom.rx = rpx / state.work.width; m.geom.ry = rpx / state.work.height;
  }
  updateMaskUI();
  drawGuides();
});

els.photoShell.addEventListener('pointermove', (e) => {
  if (state.tool !== 'masks') return;
  if (state.maskDrag && state.maskDrag.handle === 'draw' && e.pointerId === state.maskDrag.pointerId) {
    e.preventDefault();
    const m = state.masks.find((x) => x.id === state.maskDrag.maskId);
    if (!m) return;
    const pos = getPos(e), st = state.maskDrag.start;
    if (m.type === 'linear') {
      m.geom.bx = pos.nx; m.geom.by = pos.ny;
    } else {
      const dx = (pos.nx - st.nx) * pos.w, dy = (pos.ny - st.ny) * pos.h;
      const rpx = Math.max(Math.hypot(dx, dy), Math.min(pos.w, pos.h) * 0.045);
      m.geom.rx = rpx / state.work.width; m.geom.ry = rpx / state.work.height;
    }
    drawGuides();
    scheduleRender();
    return;
  }
  if (state.painting && e.pointerId === state.painting.pointerId) {
    e.preventDefault();
    const events = typeof e.getCoalescedEvents === 'function' ? e.getCoalescedEvents() : [];
    const list = events.length ? events : [e];
    for (const ev of list) paintBrushTo(getPos(ev));
    scheduleOverlay();
  }
});

function finishPointer(e) {
  if (state.maskDrag && e.pointerId === state.maskDrag.pointerId) {
    const wasDraw = state.maskDrag.handle === 'draw';
    state.maskDrag = null;
    // Nový tvar musí mít rozumnou velikost; pokud uživatel jen ťukl, necháme výchozí
    const m = selectedMask();
    if (m && wasDraw && m.type === 'linear') {
      const g = m.geom;
      if (Math.hypot(g.bx - g.ax, g.by - g.ay) < 0.04) { g.ax = 0.5; g.ay = 0.72; g.bx = 0.5; g.by = 0.3; }
    }
    if (m && wasDraw && m.type === 'radial') {
      const g = m.geom;
      if (g.rx * state.work.width < Math.min(...[state.work.width, state.work.height]) * 0.05) {
        const rpx = Math.min(state.work.width, state.work.height) * 0.25;
        g.rx = rpx / state.work.width; g.ry = rpx / state.work.height;
      }
    }
    updateMaskUI();
    drawGuides();
    scheduleRender();
    pushHistory();
  }
  if (state.painting && e.pointerId === state.painting.pointerId) {
    finishBrushStroke();
  }
}

els.photoShell.addEventListener('pointerup', finishPointer);
els.photoShell.addEventListener('pointercancel', finishPointer);

/* ---------- Štětec ---------- */

function startBrushStroke(e, m, pos) {
  if (!m.canvas) return;
  state.painting = { maskId: m.id, pointerId: e.pointerId, last: pos, moved: 0 };
  try { els.photoShell.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
  paintBrushTo(pos);
  scheduleOverlay();
}

function paintBrushTo(pos) {
  const p = state.painting;
  if (!p) return;
  const m = state.masks.find((x) => x.id === p.maskId);
  if (!m || !m.canvas) return;
  const ctx = m.canvas.getContext('2d');
  const W = state.work.width, H = state.work.height;
  const x = pos.nx * W, y = pos.ny * H;
  const radiusPx = ((m.brushSize ?? 14) / 100) * Math.min(W, H) * 0.95;
  const radius = Math.max(3, radiusPx);
  const last = p.last;
  const lx = last.nx * W, ly = last.ny * H;
  const dist = Math.hypot(x - lx, y - ly);
  const step = Math.max(2, radius * 0.22);
  const n = Math.max(1, Math.ceil(dist / step));

  ctx.globalCompositeOperation = m.brushErase ? 'destination-out' : 'source-over';
  for (let i = 1; i <= n; i++) {
    const t = i / n;
    const bx = lx + (x - lx) * t, by = ly + (y - ly) * t;
    if (m.brushErase) {
      ctx.fillStyle = '#000';
      ctx.beginPath(); ctx.arc(bx, by, radius, 0, Math.PI * 2); ctx.fill();
    } else {
      const g = ctx.createRadialGradient(bx, by, radius * 0.35, bx, by, radius);
      g.addColorStop(0, 'rgba(255,255,255,1)');
      g.addColorStop(0.62, 'rgba(255,255,255,0.86)');
      g.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = g;
      ctx.beginPath(); ctx.arc(bx, by, radius, 0, Math.PI * 2); ctx.fill();
    }
  }
  ctx.globalCompositeOperation = 'source-over';
  p.last = pos;
  p.moved += dist;
}

function finishBrushStroke() {
  const p = state.painting;
  if (!p) return;
  state.painting = null;
  const m = state.masks.find((x) => x.id === p.maskId);
  if (!m || !m.canvas) return;
  syncBrushWeights(m);
  renderNow();
  pushHistory();
}

/* ============================================================
   Export a sdílení
   ============================================================ */

function sanitizeName(name) {
  return String(name || 'foto')
    .replace(/\.[a-z0-9]{2,5}$/i, '')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 28) || 'foto';
}

function dataUrlFromBlob(blob) {
  return new Promise((resolve, reject) => {
    const fr = new FileReader();
    fr.onload = () => resolve(String(fr.result));
    fr.onerror = () => reject(new Error('read'));
    fr.readAsDataURL(blob);
  });
}

async function nativeShare(dataUrl, filename) {
  const plugins = window.Capacitor?.Plugins;
  const Filesystem = plugins?.Filesystem;
  const Share = plugins?.Share;
  if (!Filesystem?.writeFile || !Share?.share) return false;
  try {
    const base64 = dataUrl.split(',')[1];
    const written = await Filesystem.writeFile({ path: filename, data: base64, directory: 'CACHE', recursive: true });
    await Share.share({ title: 'Kadr', dialogTitle: 'Uložit nebo sdílet fotku', files: [written.uri] });
    return true;
  } catch (err) {
    console.warn('Nativní sdílení selhalo, zkouším webové.', err);
    return false;
  }
}

async function exportPhoto() {
  if (!state.origin || !state.work) { openPicker(); return; }
  if (state.exporting) return;
  state.exporting = true;
  setBefore(false);
  showBusy('Vyvolávám fotku v plném rozlišení…');
  await tick(); await nextFrame();
  try {
    const o = state.origin;
    // Vyrenderuje a zakóduje fotku do JPEG s maximální plochou maxPixels.
    // Drží se to pod limitem plátna na iOS (16,7 Mpx), i kdyby přišel 48Mpx snímek.
    const renderAt = async (maxPixels) => {
      const scale = Math.min(1, Math.sqrt(maxPixels / (o.width * o.height)));
      const ew = Math.max(1, Math.round(o.width * scale));
      const eh = Math.max(1, Math.round(o.height * scale));
      const canvas = document.createElement('canvas');
      canvas.width = ew; canvas.height = eh;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) throw new Error('canvas');
      ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
      // Velké fotky: drawImage zmenší najednou v jediném kroku (kvalitní downscale).
      ctx.drawImage(o.el, 0, 0, ew, eh);
      const srcData = ctx.getImageData(0, 0, ew, eh);
      const dstData = new ImageData(ew, eh);
      const preset = FILM_BY_ID[state.filmId] || FILM_BY_ID.none;
      const lut = buildFilmLut(preset, state.look / 100);
      const masks = state.masks.map((m) => (m.type === 'brush' ? rasterizeBrushToSize(m, ew, eh) : m));
      await tick(); await nextFrame();
      renderImage(srcData, dstData, {
        params: state.params, preset, strength: state.look, lut,
        curves: state.curves, colorMix: state.colorMix, grading: state.grading,
        masks, width: ew, height: eh,
      });
      ctx.putImageData(dstData, 0, 0);
      const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.93));
      // Uvolnit velké buffery co nejdřív
      srcData.data.fill(0); dstData.data.fill(0);
      canvas.width = 0; canvas.height = 0;
      if (!blob) throw new Error('encode');
      return { blob, ew, eh };
    };

    let out;
    try {
      out = await renderAt(EXPORT_PIXELS);
    } catch (err) {
      // Např. došla paměť na plátno → zkusit menší výstup, ať uživatel nepřijde o fotku.
      console.warn('Export v plném rozlišení selhal, zkouším menší:', err);
      showBusy('Plné rozlišení se na tomhle zařízení nevešlo. Zkouším menší výstup…');
      await nextFrame();
      out = await renderAt(EXPORT_FALLBACK_PIXELS);
      toast(`Fotka je moc velká na plné rozlišení, uložil jsem ji v ${out.ew} × ${out.eh} px.`, 4200);
    }
    const { blob, ew, eh } = out;
    if (state.exportUrl) URL.revokeObjectURL(state.exportUrl);
    state.exportBlob = blob;
    state.exportUrl = URL.createObjectURL(blob);
    const filmSlug = state.filmId === 'none' ? 'original' : state.filmId;
    state.exportName = `Kadr_${sanitizeName(o.isDemo ? 'ukazka' : o.name)}_${filmSlug}.jpg`;
    const mb = blob.size / (1024 * 1024);
    els.exportMeta.textContent = `${ew} × ${eh} px · JPEG · ${mb >= 1 ? mb.toFixed(1).replace('.', ',') + ' MB' : Math.round(blob.size / 1024) + ' kB'}`;
    els.sheetArt.style.backgroundImage = `url(${state.exportUrl})`;
    openExportSheet();
  } catch (err) {
    console.error(err);
    toast('Export se nepovedl. Zkus to prosím znovu.', 3200);
  } finally {
    state.exporting = false;
    hideBusy();
  }
}

function openExportSheet() {
  els.sheetScrim.hidden = false;
  els.exportSheet.hidden = false;
  els.btnShareExport.focus({ preventScroll: true });
}

function closeExportSheet() {
  els.sheetScrim.hidden = true;
  els.exportSheet.hidden = true;
}

function downloadExport() {
  if (!state.exportUrl) return;
  // V nativní aplikaci stahování přes <a download> nefunguje – otevře se systémové sdílení.
  if (window.Capacitor?.isNativePlatform?.()) {
    dataUrlFromBlob(state.exportBlob)
      .then((url) => nativeShare(url, state.exportName))
      .catch((err) => console.warn(err));
    return;
  }
  const a = document.createElement('a');
  a.href = state.exportUrl;
  a.download = state.exportName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  toast('Uložil jsem JPEG do Stažených souborů. Na iPhonu ho najdeš v aplikaci Soubory.', 3600);
  if (els.sheetNote) els.sheetNote.textContent = 'Na iPhonu najdeš stažený soubor v aplikaci Soubory. Pro uložení přímo do Fotek použij tlačítko výše.';
}

async function shareExport() {
  if (!state.exportBlob) return;
  const file = new File([state.exportBlob], state.exportName, { type: 'image/jpeg' });
  // 1) Nativní obal (Capacitor): Filesystem + Share → systémový share sheet.
  try {
    const dataUrl = await dataUrlFromBlob(state.exportBlob);
    if (await nativeShare(dataUrl, state.exportName)) return;
  } catch (err) { console.warn(err); }
  // 2) Web Share API s souborem (iOS Safari, Chrome Android).
  try {
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      await navigator.share({ files: [file], title: 'Kadr', text: 'Vyvoláno v Kadru' });
      return;
    }
  } catch (err) {
    if (err?.name === 'AbortError') return;
    console.warn(err);
  }
  // 3) Fallback: stáhnout JPEG.
  downloadExport();
}

/* ============================================================
   Reset
   ============================================================ */

function resetEdits() {
  if (!state.work) return;
  endMaskInteraction();
  disposeMasks();
  state.params = { ...DEFAULT_PARAMS };
  state.curves = defaultCurves();
  state.colorMix = defaultColorMix();
  state.grading = defaultGrading();
  state.curveDrag = null;
  state.filmId = 'none';
  state.look = 100;
  state.selectedMaskId = null;
  state.pendingMaskType = null;
  updateFilmStrip(); updateFilmHeader(); syncAllSliders(); updateMaskUI(); updateMaskVisibility();
  updateMixSwatches(); updateGradeZoneUI(); drawCurveEditor();
  scheduleRender();
  pushHistory();
  toast('Všechny úpravy jsou pryč. Originál zůstal nedotčený.');
}

/* ============================================================
   Instalace / PWA
   ============================================================ */

function initInstallUi() {
  const standalone = window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;
  const isIOS = /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  if (!standalone && isIOS) {
    const dismissed = localStorage.getItem('kadr-install-dismissed') === '1';
    if (!dismissed) {
      els.sheetNote.innerHTML = 'Na iPhonu přidej Kadr na plochu: <b>Sdílet → Přidat na plochu</b>. Pak se spustí na celou obrazovku a bude fungovat offline.';
    }
  }
  els.btnInstall.addEventListener('click', () => { els.installPop.hidden = !els.installPop.hidden; });
  els.btnInstallClose.addEventListener('click', () => { els.installPop.hidden = true; });
}

/* ============================================================
   Události
   ============================================================ */

function bindEvents() {
  // Záložky
  for (const tab of document.querySelectorAll('.tool-tab')) {
    tab.addEventListener('click', () => setTool(tab.dataset.tool));
  }

  // Import
  els.btnImport.addEventListener('click', openPicker);
  els.btnEmptyPick.addEventListener('click', openPicker);
  els.btnUseDemo.addEventListener('click', loadDemo);
  els.fileInput.addEventListener('change', () => {
    const file = els.fileInput.files?.[0];
    els.fileInput.value = '';
    if (file) loadFromFile(file);
  });

  // Export
  els.btnExportTop.addEventListener('click', exportPhoto);
  els.btnExport.addEventListener('click', exportPhoto);
  els.btnSheetClose.addEventListener('click', closeExportSheet);
  els.sheetScrim.addEventListener('click', closeExportSheet);
  els.btnShareExport.addEventListener('click', shareExport);
  els.btnDownloadExport.addEventListener('click', downloadExport);

  // Reset
  els.btnReset.addEventListener('click', resetEdits);

  // Pro režim: menu a přepínač
  els.btnPro.addEventListener('click', (e) => { e.stopPropagation(); toggleProMenu(); });
  els.btnProToggle.addEventListener('click', () => {
    setPro(!state.pro);
    toggleProMenu(false);
  });
  document.addEventListener('pointerdown', (e) => {
    if (els.proMenu.hidden) return;
    if (e.target.closest('#proMenu') || e.target.closest('#btnPro')) return;
    toggleProMenu(false);
  });

  // Křivky
  els.curveCanvas.addEventListener('pointerdown', onCurvePointerDown);
  els.curveCanvas.addEventListener('pointermove', onCurvePointerMove);
  els.curveCanvas.addEventListener('pointerup', onCurvePointerUp);
  els.curveCanvas.addEventListener('pointercancel', onCurvePointerUp);
  els.curveCanvas.addEventListener('dblclick', (e) => {
    e.preventDefault();
    const hit = curveHitTest(e);
    const pts = curvePoints();
    if (hit.idx > 0 && hit.idx < pts.length - 1) {
      pts.splice(hit.idx, 1);
      drawCurveEditor();
      scheduleRender();
      pushHistory();
      toast('Bod křivky jsem odebral.', 1500);
    }
  });
  els.curveChannels.addEventListener('click', (e) => {
    const btn = e.target.closest('.seg-btn');
    if (!btn || btn.dataset.ch === state.curveChannel) return;
    state.curveChannel = btn.dataset.ch;
    state.curveDrag = null;
    updateCurveChannelUI();
    drawCurveEditor();
  });
  els.btnCurveReset.addEventListener('click', resetCurrentCurve);

  // Mix barev – swatche řeší vlastní listener; tónování – zóny
  els.gradeZones.addEventListener('click', (e) => {
    const btn = e.target.closest('.seg-btn');
    if (btn) selectGradeZone(btn.dataset.zone);
  });

  // Historie
  els.btnUndo.addEventListener('click', undo);
  els.btnRedo.addEventListener('click', redo);

  // Před / po
  const beforeDown = (e) => { e.preventDefault(); els.btnBefore.setPointerCapture?.(e.pointerId); setBefore(true); };
  const beforeUp = () => setBefore(false);
  els.btnBefore.addEventListener('pointerdown', beforeDown);
  els.btnBefore.addEventListener('pointerup', beforeUp);
  els.btnBefore.addEventListener('pointercancel', beforeUp);
  els.btnBefore.addEventListener('lostpointercapture', beforeUp);
  els.btnBefore.addEventListener('keydown', (e) => {
    if ((e.key === ' ' || e.key === 'Enter') && !e.repeat) { e.preventDefault(); setBefore(true); }
  });
  els.btnBefore.addEventListener('keyup', (e) => {
    if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); setBefore(false); }
  });
  els.btnBefore.addEventListener('contextmenu', (e) => e.preventDefault());

  // Přidání masek
  for (const btn of document.querySelectorAll('.add-mask')) {
    btn.addEventListener('click', () => createMask(btn.dataset.addMask));
  }
  els.btnInvertMask.addEventListener('click', invertMask);
  els.btnDeleteMask.addEventListener('click', () => { if (state.selectedMaskId) deleteMask(state.selectedMaskId); });

  // Štětec
  els.brushSize.addEventListener('input', () => {
    syncBrushSizeFill();
    const m = selectedMask();
    if (!m || m.type !== 'brush') return;
    m.brushSize = Number(els.brushSize.value);
  });
  els.brushSize.addEventListener('change', () => {
    const m = selectedMask();
    if (m && m.type === 'brush') pushHistory();
  });
  els.btnBrushErase.addEventListener('click', () => {
    const m = selectedMask();
    if (!m || m.type !== 'brush') return;
    m.brushErase = !m.brushErase;
    updateMaskVisibility(); updateMaskUI();
    toast(m.brushErase ? 'Guma je zapnutá. Mazání se projeví po dokončení tahu.' : 'Maluješ štětcem.', 1800);
  });
  els.btnBrushDone.addEventListener('click', () => {
    const m = selectedMask();
    if (!m) return;
    m.brushSize = Number(els.brushSize.value) || m.brushSize;
    finishBrushStroke();
    toast('Tah štětce je hotový. Můžeš malovat dál nebo přidat jinou masku.', 2200);
  });

  // Drag & drop a vkládání
  window.addEventListener('dragover', (e) => { if (e.dataTransfer?.types?.includes('Files')) e.preventDefault(); });
  window.addEventListener('drop', (e) => {
    const files = e.dataTransfer?.files;
    if (files && files.length) { e.preventDefault(); loadFromFile(files[0]); }
  });
  window.addEventListener('paste', (e) => {
    const items = e.clipboardData?.items;
    if (!items) return;
    for (const item of items) {
      if (item.kind === 'file' && item.type.startsWith('image/')) {
        const file = item.getAsFile();
        if (file) { e.preventDefault(); loadFromFile(file); }
        break;
      }
    }
  });

  // Klávesnice
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (!els.exportSheet.hidden) { closeExportSheet(); return; }
      if (!els.proMenu.hidden) { toggleProMenu(false); els.btnPro.focus({ preventScroll: true }); return; }
      if (document.activeElement?.tagName === 'INPUT') document.activeElement.blur();
      return;
    }
    const mod = e.metaKey || e.ctrlKey;
    const typing = ['INPUT', 'TEXTAREA'].includes(document.activeElement?.tagName);
    if (mod && e.key.toLowerCase() === 'z' && !typing) {
      e.preventDefault();
      if (e.shiftKey) redo(); else undo();
    }
  });

  // Resize
  if ('ResizeObserver' in window) {
    const ro = new ResizeObserver(() => fitPhotoShell());
    ro.observe(els.photoStage);
  }
  window.addEventListener('resize', fitPhotoShell);
  window.addEventListener('orientationchange', () => setTimeout(fitPhotoShell, 180));

  // Viditelnost: po návratu do aplikace nic nenačítáme znovu, jen překreslíme overlay
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && state.tool === 'masks') scheduleOverlay();
  });

  // Ochrana proti nechtěnému zoomu dvojklikem na tlačítka
  document.addEventListener('dblclick', (e) => {
    if (e.target.closest('button')) e.preventDefault();
  }, { passive: false });
}

/* ============================================================
   Start
   ============================================================ */

function registerServiceWorker() {
  if (!('serviceWorker' in navigator)) return;
  if (!location.protocol.startsWith('http')) return;
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch((err) => console.warn('Service worker se nepodařilo zaregistrovat:', err));
  });
}

function boot() {
  window.Kadr = { state, engine: { buildFilmLut, renderImage, renderThumb } }; // ladicí okno
  els.app.dataset.pro = 'false';
  buildFilmStrip();
  buildSliders();
  buildMixSwatches();
  bindEvents();
  initInstallUi();
  registerServiceWorker();
  // Pro režim zůstává zapamatovaný z minula.
  let savedPro = false;
  try { savedPro = localStorage.getItem('kadr-pro') === '1'; } catch { /* soukromý režim */ }
  if (savedPro) setPro(true, { silent: true });
  // První spuštění: rovnou ukázková scéna, aby bylo co zkoušet.
  loadDemo();
}

boot();

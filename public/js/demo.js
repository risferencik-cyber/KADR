// Ukázková scéna, která se generuje přímo v zařízení.
// Žádná stažená fotka ani cizí data — jen procedurální krajina jako výchozí plátno.

export const DEMO_SIZE = { width: 1080, height: 1350 };

export function createDemoCanvas() {
  const W = DEMO_SIZE.width, H = DEMO_SIZE.height;
  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  const x = c.getContext('2d');

  // ---------- Nebe ----------
  let sky = x.createLinearGradient(0, 0, 0, H * 0.66);
  sky.addColorStop(0, '#162244');
  sky.addColorStop(0.26, '#31386a');
  sky.addColorStop(0.5, '#895b86');
  sky.addColorStop(0.72, '#e08c78');
  sky.addColorStop(0.88, '#ffb777');
  sky.addColorStop(1, '#ffd79b');
  x.fillStyle = sky;
  x.fillRect(0, 0, W, H * 0.7);

  // Horní ztmavení
  let top = x.createLinearGradient(0, 0, 0, H * 0.34);
  top.addColorStop(0, 'rgba(5,9,24,0.6)');
  top.addColorStop(1, 'rgba(5,9,24,0)');
  x.fillStyle = top;
  x.fillRect(0, 0, W, H * 0.34);

  // Slunce a jeho záře
  const sx = W * 0.655, sy = H * 0.515;
  let glow = x.createRadialGradient(sx, sy, 10, sx, sy, W * 0.62);
  glow.addColorStop(0, 'rgba(255,238,196,0.96)');
  glow.addColorStop(0.08, 'rgba(255,207,132,0.82)');
  glow.addColorStop(0.25, 'rgba(255,151,104,0.42)');
  glow.addColorStop(0.55, 'rgba(234,112,132,0.15)');
  glow.addColorStop(1, 'rgba(120,82,140,0)');
  x.fillStyle = glow;
  x.fillRect(0, H * 0.12, W, H * 0.62);

  x.beginPath();
  x.arc(sx, sy, W * 0.058, 0, Math.PI * 2);
  x.fillStyle = '#fff0c8';
  x.fill();

  // Měkké vrstvy mraků (elipsy s radiálním gradientem)
  function cloud(cx, cy, rx, ry, color, alpha) {
    x.save();
    x.translate(cx, cy);
    x.scale(1, ry / rx);
    const g = x.createRadialGradient(0, 0, rx * 0.1, 0, 0, rx);
    g.addColorStop(0, `rgba(${color},${alpha})`);
    g.addColorStop(0.55, `rgba(${color},${alpha * 0.55})`);
    g.addColorStop(1, `rgba(${color},0)`);
    x.fillStyle = g;
    x.beginPath();
    x.arc(0, 0, rx, 0, Math.PI * 2);
    x.fill();
    x.restore();
  }
  cloud(W * 0.18, H * 0.13, W * 0.48, H * 0.085, '18,25,54', 0.9);
  cloud(W * 0.74, H * 0.095, W * 0.42, H * 0.07, '29,32,68', 0.85);
  cloud(W * 0.36, H * 0.245, W * 0.44, H * 0.06, '112,78,126', 0.62);
  cloud(W * 0.82, H * 0.3, W * 0.34, H * 0.05, '197,107,117', 0.6);
  cloud(W * 0.1, H * 0.37, W * 0.36, H * 0.036, '235,137,124', 0.52);
  cloud(W * 0.55, H * 0.4, W * 0.42, H * 0.03, '255,177,124', 0.62);
  cloud(W * 0.92, H * 0.42, W * 0.25, H * 0.026, '255,198,139', 0.6);
  cloud(W * 0.3, H * 0.46, W * 0.3, H * 0.018, '255,214,162', 0.48);

  // Pár tenkých světlých pruhů
  cloud(W * 0.25, H * 0.18, W * 0.2, H * 0.014, '156,130,168', 0.35);
  cloud(W * 0.63, H * 0.2, W * 0.25, H * 0.012, '218,154,164', 0.3);

  // ---------- Vzdálené hory ----------
  const horizon = H * 0.612;

  function ridge(points, fill, rimColor) {
    x.beginPath();
    x.moveTo(0, H);
    x.lineTo(0, points[0][1]);
    for (let i = 1; i < points.length; i++) {
      const p = points[i - 1], q = points[i];
      const mx = (p[0] + q[0]) / 2;
      x.quadraticCurveTo(p[0], p[1], mx, (p[1] + q[1]) / 2);
    }
    const last = points[points.length - 1];
    x.lineTo(W, last[1]);
    x.lineTo(W, H);
    x.closePath();
    x.fillStyle = fill;
    x.fill();
    if (rimColor) {
      x.strokeStyle = rimColor;
      x.lineWidth = 2;
      x.beginPath();
      x.moveTo(0, points[0][1]);
      for (let i = 1; i < points.length; i++) {
        const p = points[i - 1], q = points[i];
        x.quadraticCurveTo(p[0], p[1], (p[0] + q[0]) / 2, (p[1] + q[1]) / 2);
      }
      x.lineTo(W, last[1]);
      x.stroke();
    }
  }

  let g1 = x.createLinearGradient(0, horizon - 170, 0, horizon + 40);
  g1.addColorStop(0, '#a06d8c');
  g1.addColorStop(1, '#5f4f7e');
  ridge([[0, H * 0.54], [W * 0.14, H * 0.525], [W * 0.3, H * 0.558], [W * 0.46, H * 0.575], [W * 0.62, H * 0.598], [W * 0.8, H * 0.57], [W, H * 0.592]], g1, 'rgba(255,192,148,0.4)');

  let g2 = x.createLinearGradient(0, horizon - 100, 0, horizon + 60);
  g2.addColorStop(0, '#5d4874');
  g2.addColorStop(1, '#33315a');
  ridge([[0, H * 0.575], [W * 0.1, H * 0.56], [W * 0.25, H * 0.588], [W * 0.4, H * 0.6], [W * 0.56, H * 0.606], [W * 0.75, H * 0.585], [W * 0.9, H * 0.572], [W, H * 0.588]], g2, 'rgba(255,166,126,0.34)');

  let g3 = x.createLinearGradient(0, horizon - 60, 0, horizon + 40);
  g3.addColorStop(0, '#2a2b4b');
  g3.addColorStop(1, '#171a30');
  ridge([[0, H * 0.605], [W * 0.2, H * 0.592], [W * 0.36, H * 0.612], [W * 0.5, H * 0.606], [W * 0.64, H * 0.62], [W * 0.82, H * 0.6], [W, H * 0.608]], g3, 'rgba(255,184,132,0.5)');

  // ---------- Jezero ----------
  let lake = x.createLinearGradient(0, horizon, 0, H);
  lake.addColorStop(0, '#eaa07f');
  lake.addColorStop(0.08, '#a36b85');
  lake.addColorStop(0.3, '#4e4778');
  lake.addColorStop(0.65, '#22284c');
  lake.addColorStop(1, '#0c1226');
  x.fillStyle = lake;
  x.fillRect(0, horizon, W, H - horizon);

  // Odlesk slunce
  const rg = x.createLinearGradient(0, horizon, 0, H * 0.9);
  rg.addColorStop(0, 'rgba(255,225,174,0.9)');
  rg.addColorStop(0.3, 'rgba(255,172,116,0.45)');
  rg.addColorStop(1, 'rgba(255,150,100,0)');
  x.save();
  x.translate(sx, horizon);
  x.scale(1, 2.6);
  const rr = x.createRadialGradient(0, 0, 2, 0, 0, W * 0.075);
  rr.addColorStop(0, 'rgba(255,232,190,0.9)');
  rr.addColorStop(0.4, 'rgba(255,177,115,0.45)');
  rr.addColorStop(1, 'rgba(255,150,100,0)');
  x.fillStyle = rr;
  x.beginPath();
  x.arc(0, 0, W * 0.075, 0, Math.PI * 2);
  x.fill();
  x.restore();

  // Vodorovné odlesky na hladině
  for (let i = 0; i < 46; i++) {
    const t = i / 45;
    const yy = horizon + 6 + t * (H * 0.3);
    const half = (10 + t * 92) * (0.65 + Math.random() * 0.7);
    const xx = sx + (Math.random() - 0.5) * (18 + t * 82);
    const alpha = (1 - t) * 0.5 + 0.08;
    x.strokeStyle = `rgba(255,${Math.round(224 - t * 42)},${Math.round(176 - t * 40)},${alpha.toFixed(3)})`;
    x.lineWidth = 2 + Math.random() * 5;
    x.lineCap = 'round';
    x.beginPath();
    x.moveTo(xx - half, yy);
    x.quadraticCurveTo(xx, yy + 2, xx + half, yy);
    x.stroke();
  }

  // Tmavé horizontální vlnky
  for (let i = 0; i < 26; i++) {
    const t = i / 25;
    const yy = horizon + 20 + t * (H * 0.34);
    const xx = Math.random() * W;
    const len = 50 + Math.random() * 200 * (0.5 + t);
    x.strokeStyle = `rgba(10,16,36,${(0.06 + Math.random() * 0.15).toFixed(3)})`;
    x.lineWidth = 2 + Math.random() * 3;
    x.beginPath();
    x.moveTo(xx - len / 2, yy);
    x.lineTo(xx + len / 2, yy);
    x.stroke();
  }

  // ---------- Přední břeh ----------
  x.beginPath();
  x.moveTo(0, H * 0.79);
  x.bezierCurveTo(W * 0.2, H * 0.775, W * 0.38, H * 0.83, W * 0.58, H * 0.842);
  x.bezierCurveTo(W * 0.74, H * 0.852, W * 0.88, H * 0.815, W, H * 0.83);
  x.lineTo(W, H);
  x.lineTo(0, H);
  x.closePath();
  let shore = x.createLinearGradient(0, H * 0.78, 0, H);
  shore.addColorStop(0, '#242037');
  shore.addColorStop(0.3, '#121428');
  shore.addColorStop(1, '#060812');
  x.fillStyle = shore;
  x.fill();

  // Zlatý lem břehu
  x.strokeStyle = 'rgba(255,183,131,0.38)';
  x.lineWidth = 3;
  x.beginPath();
  x.moveTo(0, H * 0.79);
  x.bezierCurveTo(W * 0.2, H * 0.775, W * 0.38, H * 0.83, W * 0.58, H * 0.842);
  x.bezierCurveTo(W * 0.74, H * 0.852, W * 0.88, H * 0.815, W, H * 0.83);
  x.stroke();

  // Trávy a stébla v popředí
  const seedRand = mulberry32(1977);
  for (let i = 0; i < 150; i++) {
    const gx = seedRand() * W;
    const baseY = H * (0.82 + seedRand() * 0.19);
    const len = 26 + seedRand() * 110;
    const lean = (seedRand() - 0.5) * 60;
    const shade = 1 - Math.abs(gx / W - 0.64) * 0.8;
    x.strokeStyle = `rgba(${Math.round(12 + 18 * shade)},${Math.round(20 + 20 * shade)},${Math.round(30 + 14 * shade)},${0.55 + seedRand() * 0.35})`;
    x.lineWidth = 1.5 + seedRand() * 2.4;
    x.beginPath();
    x.moveTo(gx, baseY);
    x.quadraticCurveTo(gx + lean * 0.3, baseY - len * 0.55, gx + lean, baseY - len);
    x.stroke();
  }

  // ---------- Osamělý strom na pravém břehu ----------
  const tx = W * 0.795, ty = H * 0.825;
  x.save();
  x.translate(tx, ty);
  // stín
  x.fillStyle = 'rgba(4,6,14,0.6)';
  x.beginPath();
  x.ellipse(10, 6, 76, 13, 0, 0, Math.PI * 2);
  x.fill();
  // kmen
  x.fillStyle = '#0d0e16';
  x.beginPath();
  x.moveTo(-12, 0);
  x.bezierCurveTo(-8, -46, -7, -88, -4, -132);
  x.lineTo(9, -134);
  x.bezierCurveTo(10, -86, 15, -40, 20, 0);
  x.closePath();
  x.fill();
  // větve
  x.strokeStyle = '#0d0e16';
  x.lineCap = 'round';
  const branches = [
    [-2, -96, -48, -142, -80, -158], [4, -110, 42, -150, 76, -168],
    [-3, -120, -20, -170, -36, -196], [2, -126, 24, -176, 40, -202],
  ];
  for (const [x0, y0, cx, cy, x1, y1] of branches) {
    x.lineWidth = 8;
    x.beginPath(); x.moveTo(x0, y0); x.quadraticCurveTo(cx, cy, x1, y1); x.stroke();
  }
  // koruna — vrstvy listí
  const blobs = [
    [-68, -172, 58, 'rgba(18,35,42,0.96)'], [58, -184, 62, 'rgba(19,37,42,0.96)'],
    [-22, -206, 68, 'rgba(23,45,45,0.97)'], [22, -154, 66, 'rgba(20,40,41,0.95)'],
    [88, -160, 40, 'rgba(28,52,47,0.9)'], [-92, -150, 36, 'rgba(25,46,45,0.9)'],
    [4, -228, 50, 'rgba(30,55,50,0.94)'], [-42, -194, 34, 'rgba(62,82,55,0.42)'],
    [42, -198, 32, 'rgba(78,92,58,0.38)'], [72, -178, 25, 'rgba(124,108,62,0.3)'],
  ];
  for (const [bx, by, br, col] of blobs) {
    x.fillStyle = col;
    x.beginPath();
    x.arc(bx, by, br, 0, Math.PI * 2);
    x.fill();
  }
  // teplý odlesk slunce na pravé straně koruny
  let rim = x.createRadialGradient(84, -184, 4, 84, -184, 72);
  rim.addColorStop(0, 'rgba(255,186,116,0.42)');
  rim.addColorStop(0.6, 'rgba(255,150,104,0.14)');
  rim.addColorStop(1, 'rgba(255,150,104,0)');
  x.fillStyle = rim;
  x.beginPath();
  x.arc(84, -184, 72, 0, Math.PI * 2);
  x.fill();
  x.restore();

  // Jemné teplé světlo zleva dole (louka)
  let fg = x.createRadialGradient(W * 0.18, H * 0.96, 10, W * 0.18, H * 0.96, W * 0.6);
  fg.addColorStop(0, 'rgba(255,158,96,0.18)');
  fg.addColorStop(0.5, 'rgba(180,102,94,0.08)');
  fg.addColorStop(1, 'rgba(10,12,24,0)');
  x.fillStyle = fg;
  x.fillRect(0, H * 0.74, W, H * 0.26);

  // Přirozená vinětace scény
  let vig = x.createRadialGradient(W * 0.5, H * 0.48, W * 0.25, W * 0.5, H * 0.5, H * 0.72);
  vig.addColorStop(0, 'rgba(4,6,16,0)');
  vig.addColorStop(0.72, 'rgba(4,6,16,0.12)');
  vig.addColorStop(1, 'rgba(4,6,16,0.52)');
  x.fillStyle = vig;
  x.fillRect(0, 0, W, H);

  return c;
}

function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

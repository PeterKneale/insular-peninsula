import * as THREE from 'three';

const ABBREV = { Street: 'St', Avenue: 'Ave', Road: 'Rd', Parade: 'Pde', Crescent: 'Cres', Place: 'Pl', Lane: 'La', Drive: 'Dr', Close: 'Cl' };
const short = name => name.replace(/\b(\w+)$/, w => ABBREV[w] || w).toUpperCase();

export function buildSigns(scene3, data, ground) {
  const group = new THREE.Group();
  const grey = new THREE.MeshLambertMaterial({ color: 0x9aa0a6 });
  const smoke = [];
  for (const s of data.signs || []) {
    const g = s.kind === 'cafe' ? cafe(s, smoke)
      : s.kind === 'street_name' ? streetSign(s, grey)
      : s.kind === 'school_sign' ? schoolSign(s)
      : s.kind === 'no_right_turn' ? noRightTurn(grey)
      : s.kind === 'place_sign' ? placeSign(s, grey)
      : s.kind === 'park_section' ? parkSection(s)
      : s.kind === 'fire_danger' ? fireDanger(s, grey)
      : s.kind === 'shopfront' ? shopfront(s)
      : s.kind === 'park_notice' || s.kind === 'entry_sign' ? parkNotice(s)
      : s.kind === 'speed_limit' ? speedLimit(s, grey)
      : s.kind === 'wildlife_warning' ? wildlifeWarning(grey) : null;
    if (!g) continue;
    g.position.set(s.x, ground.heightAt(s.x, s.z), s.z);
    if (s.facing !== undefined && s.facing !== null) g.rotation.y = -(s.facing + Math.PI);
    group.add(g);
  }
  for (const d of data.dam_walls || []) group.add(damWall(d, grey));
  const boxes = new Letterboxes(group, (data.props || []).filter(p => p.kind === 'letterbox'), ground);
  for (const p of data.props || []) {
    const g = p.kind === 'bbq' ? parkBbq(smoke) : p.kind === 'picnic_table' ? picnicTable() : p.kind === 'shelter' ? shelter() : null;
    if (!g) continue;
    g.position.set(p.x, ground.heightAt(p.x, p.z), p.z);
    g.rotation.y = p.yaw;
    group.add(g);
  }
  scene3.add(group);
  group.updateMatrixWorld(true);
  // Smoke sources come back in world coordinates.
  return { smoke: smoke.map(o => o.getWorldPosition(new THREE.Vector3())), letterboxes: boxes };
}

function canvasTex(w, h, draw) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

function lettered(text, w, h, bg, fg, font) {
  return canvasTex(w, h, (x) => {
    x.fillStyle = bg;
    x.fillRect(0, 0, w, h);
    x.fillStyle = fg;
    x.font = font;
    x.textAlign = 'center';
    x.textBaseline = 'middle';
    const lines = text.split('\n');
    lines.forEach((l, i) => x.fillText(l, w / 2, h * (i + 0.5) / lines.length + 2));
  });
}

// Box with a texture on its front and back faces only.
function faced(w, h, d, edge, tex, back) {
  const face = new THREE.MeshLambertMaterial({ map: tex });
  return new THREE.Mesh(new THREE.BoxGeometry(w, h, d), [edge, edge, edge, edge, face, back || face]);
}

function streetSign(s, grey) {
  const g = new THREE.Group();
  const post = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.07, 4.1, 8), grey);
  post.position.y = 2.05;
  g.add(post);
  const edge = new THREE.MeshLambertMaterial({ color: 0x1b3a7a });
  s.blades.forEach((b, i) => {
    const tex = canvasTex(512, 80, (x, w, h) => {
      x.fillStyle = '#1b3a7a';
      x.fillRect(0, 0, w, h);
      x.strokeStyle = '#fff';
      x.lineWidth = 4;
      x.strokeRect(6, 6, w - 12, h - 12);
      x.fillStyle = '#fff';
      x.font = 'bold 46px system-ui, sans-serif';
      x.textAlign = 'center';
      x.textBaseline = 'middle';
      x.fillText(short(b.name), w / 2, h / 2 + 2);
    });
    const blade = faced(2.6, 0.44, 0.05, edge, tex);
    blade.position.y = 3.85 - i * 0.5;
    blade.rotation.y = -(b.heading - Math.PI / 2);
    g.add(blade);
  });
  return g;
}

function noRightTurn(grey) {
  const g = new THREE.Group();
  const post = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, 2.6, 8), grey);
  post.position.y = 1.3;
  g.add(post);
  const tex = canvasTex(256, 256, (x) => {
    x.fillStyle = '#fff';
    x.beginPath(); x.arc(128, 128, 126, 0, Math.PI * 2); x.fill();
    x.strokeStyle = '#d0202a';
    x.lineWidth = 22;
    x.beginPath(); x.arc(128, 128, 112, 0, Math.PI * 2); x.stroke();
    x.strokeStyle = '#111';
    x.fillStyle = '#111';
    x.lineWidth = 20;
    x.lineJoin = 'round';
    x.beginPath(); x.moveTo(100, 205); x.lineTo(100, 120); x.quadraticCurveTo(100, 95, 125, 95); x.lineTo(160, 95); x.stroke();
    x.beginPath(); x.moveTo(190, 95); x.lineTo(150, 65); x.lineTo(150, 125); x.closePath(); x.fill();
    x.strokeStyle = '#d0202a';
    x.lineWidth = 20;
    x.beginPath(); x.moveTo(50, 50); x.lineTo(206, 206); x.stroke();
  });
  const front = new THREE.Mesh(new THREE.CircleGeometry(0.36, 32), new THREE.MeshLambertMaterial({ map: tex }));
  front.position.set(0, 2.3, 0.06);
  const back = new THREE.Mesh(new THREE.CircleGeometry(0.36, 32).rotateY(Math.PI), grey);
  back.position.set(0, 2.3, 0.05);
  g.add(front, back);
  return g;
}

function owlTexture() {
  return canvasTex(256, 256, x => drawOwl(x));
}

function drawOwl(x) {
  {
    x.fillStyle = '#f3e3a6';
    x.beginPath(); x.arc(128, 128, 126, 0, Math.PI * 2); x.fill();
    x.fillStyle = '#7a4a26';
    x.beginPath(); x.moveTo(70, 78); x.lineTo(84, 30); x.lineTo(110, 66); x.fill();
    x.beginPath(); x.moveTo(186, 78); x.lineTo(172, 30); x.lineTo(146, 66); x.fill();
    x.beginPath(); x.ellipse(128, 140, 70, 92, 0, 0, Math.PI * 2); x.fill();
    x.fillStyle = '#5c361a';
    x.beginPath(); x.ellipse(70, 160, 22, 50, 0.25, 0, Math.PI * 2); x.fill();
    x.beginPath(); x.ellipse(186, 160, 22, 50, -0.25, 0, Math.PI * 2); x.fill();
    x.fillStyle = '#e9cf9a';
    x.beginPath(); x.ellipse(128, 175, 42, 50, 0, 0, Math.PI * 2); x.fill();
    for (const ex of [98, 158]) {
      x.fillStyle = '#fff';
      x.beginPath(); x.arc(ex, 100, 27, 0, Math.PI * 2); x.fill();
      x.fillStyle = '#f2a516';
      x.beginPath(); x.arc(ex, 100, 16, 0, Math.PI * 2); x.fill();
      x.fillStyle = '#111';
      x.beginPath(); x.arc(ex, 100, 9, 0, Math.PI * 2); x.fill();
    }
    x.fillStyle = '#f2a516';
    x.beginPath(); x.moveTo(118, 122); x.lineTo(138, 122); x.lineTo(128, 142); x.fill();
    x.strokeStyle = '#b07a46';
    x.lineWidth = 3;
    for (let r = 0; r < 3; r++) for (let c = -1; c <= 1; c++) {
      x.beginPath(); x.arc(128 + c * 20, 160 + r * 18, 8, 0.2, Math.PI - 0.2); x.stroke();
    }
    x.fillStyle = '#f2a516';
    for (const fx of [110, 146]) { x.beginPath(); x.ellipse(fx, 230, 12, 6, 0, 0, Math.PI * 2); x.fill(); }
  }
}

function schoolSign(s) {
  const g = new THREE.Group();
  const green = new THREE.MeshLambertMaterial({ color: 0x1f4a32 });
  for (const px of [-1.25, 1.25]) {
    const post = new THREE.Mesh(new THREE.BoxGeometry(0.2, 4.3, 0.2), green);
    post.position.set(px, 2.15, 0);
    g.add(post);
  }
  const frame = new THREE.Mesh(new THREE.BoxGeometry(2.7, 2.5, 0.18), green);
  frame.position.y = 2.95;
  g.add(frame);
  const coral = new THREE.MeshLambertMaterial({ color: 0xe8604c });
  const name = (s.name || 'Public School').toUpperCase().replace(' PUBLIC', '\nPUBLIC');
  const header = faced(2.5, 0.8, 0.24, coral, lettered(name, 512, 164, '#e8604c', '#2a1a14', 'bold 58px system-ui, sans-serif'));
  header.position.y = 3.7;
  g.add(header);
  const dark = new THREE.MeshLambertMaterial({ color: 0x15181c });
  const screen = new THREE.Mesh(new THREE.BoxGeometry(2.5, 1.4, 0.24), [dark, dark, dark, dark,
    new THREE.MeshBasicMaterial({ map: lettered('WELCOME!', 512, 288, '#15181c', '#ffb020', 'bold 80px monospace') }), dark]);
  screen.position.y = 2.55;
  g.add(screen);
  const owlMat = new THREE.MeshLambertMaterial({ map: owlTexture() });
  for (const side of [1, -1]) {
    const owl = new THREE.Mesh(new THREE.CircleGeometry(0.6, 40), owlMat);
    owl.position.set(1.35, 1.35, 0.13 * side);
    if (side < 0) owl.rotation.y = Math.PI;
    g.add(owl);
  }
  const rim = new THREE.Mesh(new THREE.CylinderGeometry(0.62, 0.62, 0.24, 40).rotateX(Math.PI / 2),
    new THREE.MeshLambertMaterial({ color: 0xd9c98a }));
  rim.position.set(1.35, 1.35, 0);
  g.add(rim);
  const brick = new THREE.Mesh(new THREE.BoxGeometry(3.2, 0.55, 0.9), new THREE.MeshLambertMaterial({ color: 0x8c4f36 }));
  brick.position.y = 0.27;
  g.add(brick);
  const white = new THREE.MeshLambertMaterial({ color: 0xf2f2f2 });
  [0.6, 1.3, 2.0].forEach((px, i) => {
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.07, 7.5, 8), white);
    pole.position.set(px, 3.75, -2.2 - i * 0.2);
    g.add(pole);
  });
  return g;
}

function placeSign(s, grey) {
  const g = new THREE.Group();
  for (const px of [-1.1, 1.1]) {
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 3.2, 8), grey);
    post.position.set(px, 1.6, -0.08);
    g.add(post);
  }
  const brown = '#5b3a24';
  const tex = canvasTex(512, 180, (x, w, h) => {
    x.fillStyle = brown;
    x.fillRect(0, 0, w, h);
    x.strokeStyle = '#fff';
    x.lineWidth = 6;
    x.strokeRect(8, 8, w - 16, h - 16);
    x.fillStyle = '#fff';
    x.font = 'bold 64px system-ui, sans-serif';
    x.textBaseline = 'middle';
    x.fillText((s.name || '').toUpperCase(), 40, h / 2 + 3);
    x.save();
    x.translate(w - 80, h / 2);
    x.rotate(s.arrow || 0);
    x.beginPath();
    x.moveTo(0, -55); x.lineTo(34, -10); x.lineTo(12, -10); x.lineTo(12, 50);
    x.lineTo(-12, 50); x.lineTo(-12, -10); x.lineTo(-34, -10); x.closePath();
    x.fill();
    x.restore();
  });
  const plain = new THREE.MeshLambertMaterial({ color: brown });
  const board = faced(2.8, 0.98, 0.06, plain, tex, plain);
  board.position.y = 2.6;
  g.add(board);
  return g;
}

// Park board (brown and white unless the sign has colours), one line per \n.
function parkNotice(s) {
  const g = new THREE.Group(), [brown, ink] = s.colours || ['#5b3a24', '#fff'], lines = (s.name || '').split('\n');
  const w = s.big ? 3.2 : 1.6, h = (s.big ? 0.62 : 0.4) * lines.length + 0.3, post = new THREE.MeshLambertMaterial({ color: 0x6e5236 });
  for (const px of [-w / 2 + 0.25, w / 2 - 0.25]) g.add(box(0.14, 1.2 + h, 0.14, post, px, (1.2 + h) / 2, -0.1));
  const tex = canvasTex(512, Math.round(512 * h / w), (x, cw, ch) => {
    x.fillStyle = brown;
    x.fillRect(0, 0, cw, ch);
    x.strokeStyle = ink;
    x.lineWidth = 6;
    x.strokeRect(8, 8, cw - 16, ch - 16);
    x.fillStyle = ink;
    x.textAlign = 'center';
    x.textBaseline = 'middle';
    const size = Math.min((ch - 30) / lines.length * 0.75, 64);
    x.font = `bold ${size}px system-ui, sans-serif`;
    lines.forEach((l, i) => x.fillText(l.toUpperCase(), cw / 2, 15 + (ch - 30) * (i + 0.5) / lines.length));
  });
  const plain = new THREE.MeshLambertMaterial({ color: brown });
  const board = faced(w, h, 0.06, plain, tex, plain);
  board.position.y = 1.2 + h / 2;
  g.add(board);
  return g;
}

function speedLimit(s, grey) {
  const g = new THREE.Group();
  g.add(box(0.07, 2.4, 0.07, grey, 0, 1.2, -0.06));
  const tex = canvasTex(256, 320, (x, w, h) => {
    x.fillStyle = '#fff';
    x.fillRect(0, 0, w, h);
    x.strokeStyle = '#111';
    x.lineWidth = 4;
    x.strokeRect(4, 4, w - 8, h - 8);
    x.strokeStyle = '#d0202a';
    x.lineWidth = 26;
    x.beginPath();
    x.arc(w / 2, 150, 100, 0, Math.PI * 2);
    x.stroke();
    x.fillStyle = '#111';
    x.textAlign = 'center';
    x.textBaseline = 'middle';
    x.font = 'bold 110px system-ui, sans-serif';
    x.fillText(String(s.limit), w / 2, 156);
    x.font = 'bold 34px system-ui, sans-serif';
    x.fillText('km/h', w / 2, 290);
  });
  const white = new THREE.MeshLambertMaterial({ color: 0xffffff });
  const board = faced(0.6, 0.75, 0.03, white, tex, white);
  board.position.y = 2.05;
  g.add(board);
  return g;
}

// Yellow diamond with a wallaby on it.
function wildlifeWarning(grey) {
  const g = new THREE.Group();
  g.add(box(0.07, 2.5, 0.07, grey, 0, 1.25, -0.06));
  const tex = canvasTex(256, 256, (x, w) => {
    x.clearRect(0, 0, w, w);
    x.fillStyle = '#ffd21f';
    x.strokeStyle = '#111';
    x.lineWidth = 8;
    x.beginPath();
    x.moveTo(w / 2, 6); x.lineTo(w - 6, w / 2); x.lineTo(w / 2, w - 6); x.lineTo(6, w / 2);
    x.closePath();
    x.fill();
    x.stroke();
    x.fillStyle = '#111';
    x.beginPath();
    x.ellipse(132, 140, 30, 44, -0.5, 0, Math.PI * 2);
    x.fill();
    x.beginPath();
    x.ellipse(158, 92, 13, 18, -0.3, 0, Math.PI * 2);
    x.fill();
    x.beginPath();
    x.moveTo(160, 74); x.lineTo(166, 52); x.lineTo(170, 76);
    x.fill();
    x.lineWidth = 12;
    x.lineCap = 'round';
    x.beginPath();
    x.moveTo(110, 168); x.quadraticCurveTo(80, 200, 60, 196);
    x.moveTo(130, 180); x.lineTo(150, 196); x.lineTo(176, 196);
    x.stroke();
  });
  const board = new THREE.Mesh(new THREE.PlaneGeometry(0.9, 0.9), new THREE.MeshLambertMaterial({ map: tex, transparent: true, side: THREE.DoubleSide }));
  board.position.set(0, 2.1, 0.01);
  g.add(board);
  return g;
}

// A shop's name board on its front wall, with an awning over the footpath.
function shopfront(s) {
  const g = new THREE.Group(), [bg, fg] = s.colours, W = s.res || 1024, H = Math.max(96, Math.round(W * s.height / s.width));
  const tex = canvasTex(W, H, (x, w, h) => {
    x.fillStyle = bg;
    x.fillRect(0, 0, w, h);
    x.fillStyle = fg;
    x.textAlign = 'center';
    x.textBaseline = 'middle';
    const big = Math.min(h * (s.tagline ? 0.55 : 0.75), w / Math.max(4, s.name.length) * 1.6);
    x.font = `bold ${big}px system-ui, sans-serif`;
    x.fillText(s.name, w / 2, s.tagline ? h * 0.4 : h / 2);
    if (s.tagline) {
      x.font = `bold ${Math.round(big * 0.38)}px system-ui, sans-serif`;
      x.fillText(s.tagline, w / 2, h * 0.8);
    }
  });
  const plain = new THREE.MeshLambertMaterial({ color: bg });
  const board = faced(s.width, s.height, 0.15, plain, tex, plain);
  board.position.set(0, s.mount, 0.1);
  g.add(board);
  if (s.awning) g.add(box(s.width + 1, 0.12, 1.8, new THREE.MeshLambertMaterial({ color: 0x3a3a3a }), 0, s.mount - s.height / 2 - 0.25, 0.9));
  return g;
}

// Concrete dam wall from its outline, up to a crest with railings along the long sides.
function damWall(d, grey) {
  const g = new THREE.Group();
  const shape = new THREE.Shape(d.ring.map(([x, z]) => new THREE.Vector2(x, -z)));
  const geo = new THREE.ExtrudeGeometry(shape, { depth: d.crest - d.base, bevelEnabled: false });
  geo.rotateX(-Math.PI / 2);
  geo.translate(0, d.base, 0);
  const wall = new THREE.Mesh(geo, new THREE.MeshLambertMaterial({ color: 0xb9b5ab }));
  wall.castShadow = wall.receiveShadow = true;
  g.add(wall);
  const ring = d.ring, n = ring.length;
  for (let i = 0; i < n; i++) {
    const [x0, z0] = ring[i], [x1, z1] = ring[(i + 1) % n], L = Math.hypot(x1 - x0, z1 - z0);
    if (L < 6) continue;
    const ux = (x1 - x0) / L, uz = (z1 - z0) / L;
    for (let k = 0; k <= L; k += 2.5) g.add(box(0.06, 1.1, 0.06, grey, x0 + ux * k, d.crest + 0.55, z0 + uz * k));
    const rail = box(0.05, 0.05, L, grey, (x0 + x1) / 2, d.crest + 1.08, (z0 + z1) / 2);
    rail.rotation.y = Math.atan2(ux, uz);
    g.add(rail);
  }
  return g;
}

// Brown park sign on a timber post: the section number over a picnic table.
function parkSection(s) {
  const g = new THREE.Group(), brown = '#5b3a24';
  g.add(box(0.14, 2.4, 0.14, new THREE.MeshLambertMaterial({ color: 0x6e5236 }), 0, 1.2, -0.1));
  const tex = canvasTex(256, 320, (x, w, h) => {
    x.fillStyle = brown;
    x.fillRect(0, 0, w, h);
    x.strokeStyle = '#fff';
    x.lineWidth = 6;
    x.strokeRect(8, 8, w - 16, h - 16);
    x.fillStyle = '#fff';
    x.textAlign = 'center';
    x.textBaseline = 'middle';
    const [word, num] = (s.name || 'Section').toUpperCase().split(' ');
    x.font = 'bold 44px system-ui, sans-serif';
    x.fillText(word, w / 2, 52);
    x.font = 'bold 120px system-ui, sans-serif';
    x.fillText(num || '', w / 2, 140);
    // Picnic table pictogram.
    x.fillRect(58, 222, 140, 12);
    x.fillRect(40, 252, 176, 9);
    x.lineWidth = 9;
    x.beginPath();
    x.moveTo(84, 234); x.lineTo(62, 290);
    x.moveTo(172, 234); x.lineTo(194, 290);
    x.stroke();
  });
  const plain = new THREE.MeshLambertMaterial({ color: brown });
  const board = faced(0.8, 1.0, 0.05, plain, tex, plain);
  board.position.y = 1.85;
  g.add(board);
  return g;
}

const FIRE_LEVELS = [['MODERATE', '#3fa535'], ['HIGH', '#f6d000'], ['EXTREME', '#ef7d00'], ['CATASTROPHIC', '#c8102e']];

// Fire danger rating dial with the pointer on today's level.
function fireDanger(s, grey) {
  const g = new THREE.Group();
  for (const px of [-1, 1]) g.add(box(0.1, 3.3, 0.1, grey, px, 1.65, -0.08));
  const at = Math.max(0, FIRE_LEVELS.findIndex(([n]) => n === String(s.level || '').toUpperCase()));
  const tex = canvasTex(512, 400, (x, w, h) => {
    x.fillStyle = '#fff';
    x.fillRect(0, 0, w, h);
    x.fillStyle = '#222';
    x.fillRect(0, 0, w, 74);
    x.fillStyle = '#fff';
    x.textAlign = 'center';
    x.textBaseline = 'middle';
    x.font = 'bold 40px system-ui, sans-serif';
    x.fillText('FIRE DANGER RATING', w / 2, 39);
    const cx = w / 2, cy = 330, r = 220;
    FIRE_LEVELS.forEach(([name, colour], i) => {
      const a0 = Math.PI + i * Math.PI / 4, a1 = a0 + Math.PI / 4;
      x.fillStyle = colour;
      x.beginPath();
      x.moveTo(cx, cy);
      x.arc(cx, cy, r, a0, a1);
      x.closePath();
      x.fill();
      x.save();
      x.translate(cx, cy);
      x.rotate((a0 + a1) / 2 + Math.PI / 2);
      x.fillStyle = i === 3 ? '#fff' : '#111';
      x.font = `bold ${i === 3 ? 19 : 24}px system-ui, sans-serif`;
      x.fillText(name, 0, -r * 0.72);
      x.restore();
    });
    x.fillStyle = '#fff';
    x.beginPath();
    x.arc(cx, cy, 70, Math.PI, 0);
    x.fill();
    const a = Math.PI + (at + 0.5) * Math.PI / 4;
    x.strokeStyle = '#111';
    x.lineWidth = 12;
    x.beginPath();
    x.moveTo(cx, cy);
    x.lineTo(cx + Math.cos(a) * r * 0.95, cy + Math.sin(a) * r * 0.95);
    x.stroke();
    x.fillStyle = '#111';
    x.beginPath();
    x.arc(cx, cy, 20, 0, Math.PI * 2);
    x.fill();
    x.font = 'bold 30px system-ui, sans-serif';
    x.fillText('TODAY', cx, cy + 46);
  });
  const plain = new THREE.MeshLambertMaterial({ color: 0xf4f4f0 });
  const board = faced(2.4, 1.875, 0.06, plain, tex, plain);
  board.position.y = 2.45;
  g.add(board);
  return g;
}

function box(w, h, d, mat, x, y, z) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
  m.position.set(x, y, z);
  m.castShadow = m.receiveShadow = true;
  return m;
}

// A small cafe facing the road, with outdoor tables and a barbecue out front. Local +z faces the road.
function cafe(s, smoke) {
  const g = new THREE.Group(), W = s.width || 7, D = s.depth || 5, Hh = 3.6;
  const mat = c => new THREE.MeshLambertMaterial({ color: c });
  const cream = mat(0xefe3c8), trim = mat(0x3d5a40), dark = mat(0x2a2a2a), steel = mat(0x9aa0a6), wood = mat(0x8a6240);
  const front = canvasTex(512, 260, (x, w, h) => {
    x.fillStyle = '#efe3c8'; x.fillRect(0, 0, w, h);
    x.fillStyle = '#3d5a40'; x.fillRect(30, 70, 260, 170); x.fillRect(340, 60, 120, 200);
    x.fillStyle = '#9fc3d6'; x.fillRect(40, 80, 240, 150); x.fillStyle = '#6f8f9f'; x.fillRect(350, 70, 100, 190);
    x.fillStyle = '#ffd54a'; x.font = 'bold 26px system-ui'; x.fillText('OPEN', 170, 115);
    x.fillStyle = '#c9a25c'; x.beginPath(); x.arc(432, 170, 6, 0, Math.PI * 2); x.fill();
  });
  const walls = new THREE.Mesh(new THREE.BoxGeometry(W, Hh, D), [cream, cream, cream, cream, new THREE.MeshLambertMaterial({ map: front }), cream]);
  walls.position.y = Hh / 2;
  walls.castShadow = walls.receiveShadow = true;
  g.add(walls, box(W + 0.3, 0.3, D + 0.3, trim, 0, Hh + 0.15, 0));

  const stripes = canvasTex(256, 64, (x, w, h) => {
    for (let i = 0; i < 16; i++) { x.fillStyle = i % 2 ? '#f4f1e8' : '#2f6b45'; x.fillRect(i * w / 16, 0, w / 16, h); }
  });
  const awning = new THREE.Mesh(new THREE.PlaneGeometry(W, 1.9), new THREE.MeshLambertMaterial({ map: stripes, side: THREE.DoubleSide }));
  awning.position.set(0, 2.65, D / 2 + 0.85);
  awning.rotation.x = -Math.PI / 2 + 0.32;
  awning.castShadow = true;
  g.add(awning);

  const signTex = canvasTex(512, 96, (x, w, h) => {
    x.fillStyle = '#2f4a35'; x.fillRect(0, 0, w, h);
    x.save(); x.translate(8, 4); x.scale(0.34, 0.34); drawOwl(x); x.restore();
    x.fillStyle = '#f4ecd2'; x.font = 'bold 50px Georgia, serif'; x.textBaseline = 'middle';
    x.fillText((s.name || 'Cafe').toUpperCase(), 110, h / 2 + 3);
  });
  const board = new THREE.Mesh(new THREE.PlaneGeometry(4.6, 0.86), new THREE.MeshLambertMaterial({ map: signTex }));
  board.position.set(0, 3.18, D / 2 + 0.02);
  g.add(board);

  // Outdoor tables with umbrellas.
  for (const tx of [-2.4, 2.4]) {
    g.add(box(0.06, 0.72, 0.06, steel, tx, 0.36, D / 2 + 2.4));
    const top = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.45, 0.04, 16), mat(0xf4f4f4));
    top.position.set(tx, 0.74, D / 2 + 2.4);
    g.add(top);
    for (const cx of [-0.7, 0.7]) g.add(box(0.42, 0.45, 0.42, trim, tx + cx, 0.22, D / 2 + 2.4));
    g.add(box(0.04, 2.3, 0.04, steel, tx, 1.15, D / 2 + 2.4));
    const shade = new THREE.Mesh(new THREE.ConeGeometry(1.2, 0.5, 8, 1, true), new THREE.MeshLambertMaterial({ color: 0x2f6b45, side: THREE.DoubleSide }));
    shade.position.set(tx, 2.35, D / 2 + 2.4);
    shade.castShadow = true;
    g.add(shade);
  }

  // Barbecue on a trestle out front, a cook, and the sizzle.
  const bz = D / 2 + 4.3;
  g.add(box(2.0, 0.06, 0.8, wood, 0, 0.82, bz));
  for (const lx of [-0.9, 0.9]) for (const lz of [-0.3, 0.3]) g.add(box(0.05, 0.82, 0.05, steel, lx, 0.41, bz + lz));
  g.add(box(1.1, 0.22, 0.6, dark, -0.35, 0.96, bz));
  g.add(box(1.0, 0.02, 0.5, mat(0x4a4a4a), -0.35, 1.08, bz));
  for (let i = 0; i < 5; i++) {
    const roll = new THREE.Mesh(new THREE.SphereGeometry(0.07, 8, 6), mat(i % 2 ? 0xe9c27a : 0xf6e7b0));
    roll.scale.set(1.4, 0.7, 1);
    roll.position.set(0.45 + (i % 3) * 0.18, 0.9, bz - 0.15 + Math.floor(i / 3) * 0.25);
    g.add(roll);
  }
  g.add(box(0.3, 0.55, 0.3, mat(0xd8d8d8), 0.95, 0.28, bz - 0.7));
  const plate = new THREE.Object3D();
  plate.position.set(-0.35, 1.2, bz);
  g.add(plate);
  smoke.push(plate);

  const cook = new THREE.Group();
  cook.add(box(0.13, 0.8, 0.14, mat(0x2a3446), -0.1, 0.4, 0), box(0.13, 0.8, 0.14, mat(0x2a3446), 0.1, 0.4, 0));
  cook.add(box(0.44, 0.64, 0.26, mat(0xf2f2f2), 0, 1.12, 0), box(0.4, 0.5, 0.03, mat(0x2f6b45), 0, 1.0, 0.14));
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.13, 10, 8), mat(0xe8b98f));
  head.position.y = 1.58;
  const hat = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.13, 0.2, 10), mat(0xffffff));
  hat.position.y = 1.75;
  cook.add(head, hat);
  cook.position.set(-0.35, 0, bz - 0.75);
  g.add(cook);

  // A-frame board facing the road.
  const menu = canvasTex(256, 320, (x, w, h) => {
    x.fillStyle = '#1e2420'; x.fillRect(0, 0, w, h);
    x.strokeStyle = '#c9a25c'; x.lineWidth = 6; x.strokeRect(8, 8, w - 16, h - 16);
    x.fillStyle = '#f4ecd2'; x.textAlign = 'center';
    x.font = 'bold 40px system-ui';
    (s.special || 'Bacon & egg rolls').toUpperCase().split(' ').reduce((lines, word) => {
      const last = lines[lines.length - 1];
      if (last && (last + ' ' + word).length <= 8) lines[lines.length - 1] = last + ' ' + word; else lines.push(word);
      return lines;
    }, []).forEach((l, i) => x.fillText(l, w / 2, 80 + i * 52));
    x.font = '26px system-ui'; x.fillStyle = '#ffd54a'; x.fillText('HOT OFF THE BBQ', w / 2, h - 40);
  });
  const easel = new THREE.Mesh(new THREE.PlaneGeometry(0.7, 0.9), new THREE.MeshLambertMaterial({ map: menu, side: THREE.DoubleSide }));
  easel.position.set(1.9, 0.5, bz + 0.9);
  easel.rotation.x = -0.18;
  g.add(easel);
  return g;
}

const part = (w, h, d, mat, x, y, z) => {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
  m.position.set(x, y, z);
  m.castShadow = true;
  return m;
};
const TIMBER = new THREE.MeshLambertMaterial({ color: 0x8a6a48 });
const STEEL = new THREE.MeshLambertMaterial({ color: 0xb9bec4 });
const BRICK = new THREE.MeshLambertMaterial({ color: 0x9c5a3c });
const PLATE = new THREE.MeshLambertMaterial({ color: 0x2a2a2a });

// Coin-free electric park barbecue: brick base, stainless top and a dark hotplate.
function parkBbq(smoke) {
  const g = new THREE.Group();
  g.add(part(1.6, 0.85, 0.8, BRICK, 0, 0.425, 0), part(1.7, 0.08, 0.9, STEEL, 0, 0.89, 0), part(0.9, 0.03, 0.6, PLATE, -0.25, 0.945, 0),
    part(0.25, 0.12, 0.08, STEEL, 0.55, 0.95, 0.3));
  const puff = new THREE.Object3D();
  puff.position.set(-0.25, 1.1, 0);
  g.add(puff);
  smoke.push(puff);
  return g;
}

function picnicTable() {
  const g = new THREE.Group();
  g.add(part(1.8, 0.06, 0.8, TIMBER, 0, 0.75, 0));
  for (const s of [-1, 1]) {
    g.add(part(1.8, 0.05, 0.3, TIMBER, 0, 0.45, s * 0.65));
    g.add(part(0.08, 0.75, 1.5, TIMBER, s * 0.7, 0.37, 0));
  }
  return g;
}

function shelter() {
  const g = new THREE.Group(), roof = new THREE.MeshLambertMaterial({ color: 0x4d6b52 });
  for (const x of [-2.2, 2.2]) for (const z of [-1.6, 1.6]) g.add(part(0.15, 2.5, 0.15, TIMBER, x, 1.25, z));
  const r = part(5.2, 0.12, 4, roof, 0, 2.6, 0);
  r.rotation.x = 0.06;
  g.add(r);
  g.add(picnicTable());
  return g;
}

const LETTERBOX_COLOURS = [0xb3261e, 0x2b2b2b, 0xb9bec4, 0x2f6b3a];

// Every letterbox as two instanced meshes, the post and the box on top; a knocked one tumbles away as its own mesh.
class Letterboxes {
  constructor(group, list, ground) {
    this.list = list;
    this.ground = ground;
    this.group = group;
    this.flying = [];
    this.postGeo = new THREE.BoxGeometry(0.08, 1.0, 0.08).translate(0, 0.5, 0);
    this.boxGeo = new THREE.BoxGeometry(0.34, 0.3, 0.44).translate(0, 1.12, 0);
    this.postMat = new THREE.MeshLambertMaterial({ color: 0x6b5643 });
    this.post = new THREE.InstancedMesh(this.postGeo, this.postMat, Math.max(1, list.length));
    this.box = new THREE.InstancedMesh(this.boxGeo, new THREE.MeshLambertMaterial(), Math.max(1, list.length));
    this.post.count = this.box.count = list.length;
    const c = new THREE.Color();
    list.forEach((p, i) => this.box.setColorAt(i, c.setHex(LETTERBOX_COLOURS[p.colour % LETTERBOX_COLOURS.length])));
    this.reset();
    for (const mesh of [this.post, this.box]) {
      mesh.castShadow = true;
      mesh.computeBoundingSphere();
      group.add(mesh);
    }
  }

  stand(i, on) {
    const p = this.list[i], m = new THREE.Matrix4();
    m.compose(new THREE.Vector3(p.x, this.ground.heightAt(p.x, p.z), p.z), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), -p.yaw), new THREE.Vector3(1, 1, 1).multiplyScalar(on ? 1 : 0));
    this.post.setMatrixAt(i, m);
    this.box.setMatrixAt(i, m);
    this.post.instanceMatrix.needsUpdate = this.box.instanceMatrix.needsUpdate = true;
  }

  knock(i, dx, dz, speed) {
    const p = this.list[i];
    if (!p) return;
    this.stand(i, false);
    const colour = new THREE.Color();
    this.box.getColorAt(i, colour);
    const g = new THREE.Group();
    g.add(new THREE.Mesh(this.postGeo, this.postMat), new THREE.Mesh(this.boxGeo, new THREE.MeshLambertMaterial({ color: colour })));
    g.position.set(p.x, this.ground.heightAt(p.x, p.z) + 0.3, p.z);
    g.rotation.y = -p.yaw;
    this.group.add(g);
    const k = Math.min(speed, 20) * 0.7;
    this.flying.push({ g, v: [dx * k, 2 + speed * 0.15, dz * k], spin: [(Math.random() - 0.5) * 8, (Math.random() - 0.5) * 4, (Math.random() - 0.5) * 8], rest: false });
  }

  update(dt) {
    for (const f of this.flying) {
      if (f.rest) continue;
      const { g, v, spin } = f, floor = this.ground.heightAt(g.position.x, g.position.z) + 0.08;
      v[1] -= 9.8 * dt;
      g.position.x += v[0] * dt;
      g.position.y += v[1] * dt;
      g.position.z += v[2] * dt;
      g.rotation.x += spin[0] * dt;
      g.rotation.y += spin[1] * dt;
      g.rotation.z += spin[2] * dt;
      if (g.position.y < floor && v[1] < 0) {
        g.position.y = floor;
        v[1] = -v[1] * 0.3;
        v[0] *= 0.6;
        v[2] *= 0.6;
        spin.forEach((s, k) => { spin[k] = s * 0.5; });
        // Comes to rest lying on its side.
        if (Math.hypot(v[0], v[1], v[2]) < 0.8) {
          f.rest = true;
          g.rotation.set(Math.PI / 2, g.rotation.y, 0, 'YXZ');
        }
      }
    }
  }

  reset() {
    for (const f of this.flying) {
      this.group.remove(f.g);
      f.g.children[1].material.dispose();
    }
    this.flying = [];
    this.list.forEach((_, i) => this.stand(i, true));
  }
}

import * as THREE from 'three';

const ABBREV = { Street: 'St', Avenue: 'Ave', Road: 'Rd', Parade: 'Pde', Crescent: 'Cres', Place: 'Pl', Lane: 'La', Drive: 'Dr', Close: 'Cl' };
const short = name => name.replace(/\b(\w+)$/, w => ABBREV[w] || w).toUpperCase();

export function buildSigns(scene3, data, ground) {
  const group = new THREE.Group();
  const grey = new THREE.MeshLambertMaterial({ color: 0x9aa0a6 });
  for (const s of data.signs || []) {
    const g = s.kind === 'street_name' ? streetSign(s, grey)
      : s.kind === 'school_sign' ? schoolSign(s)
      : s.kind === 'no_right_turn' ? noRightTurn(grey)
      : s.kind === 'place_sign' ? placeSign(s, grey) : null;
    if (!g) continue;
    g.position.set(s.x, ground.heightAt(s.x, s.z), s.z);
    if (s.facing !== undefined && s.facing !== null) g.rotation.y = -(s.facing + Math.PI);
    group.add(g);
  }
  scene3.add(group);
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
  return canvasTex(256, 256, (x) => {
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
  });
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

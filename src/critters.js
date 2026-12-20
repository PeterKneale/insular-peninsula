import * as THREE from 'three';

const WALK = 0.7, RUN = 4.5, SCARE_DIST = 14, FLAP_DIST = 4;

function inside(ring, x, z) {
  let hit = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, zi] = ring[i], [xj, zj] = ring[j];
    if ((zi > z) !== (zj > z) && x < (xj - xi) * (z - zi) / (zj - zi) + xi) hit = !hit;
  }
  return hit;
}

function randomPoint(ring, ground) {
  const xs = ring.map(p => p[0]), zs = ring.map(p => p[1]);
  for (let k = 0; k < 200; k++) {
    const x = Math.min(...xs) + Math.random() * (Math.max(...xs) - Math.min(...xs));
    const z = Math.min(...zs) + Math.random() * (Math.max(...zs) - Math.min(...zs));
    if (inside(ring, x, z) && !ground.blocked(x, z)) return [x, z];
  }
  return ring[0];
}

function turkeyModel() {
  const black = new THREE.MeshLambertMaterial({ color: 0x18181a });
  const red = new THREE.MeshLambertMaterial({ color: 0xd8262a });
  const yellow = new THREE.MeshLambertMaterial({ color: 0xf2c21b });
  const leg = new THREE.MeshLambertMaterial({ color: 0x4a4038 });
  const g = new THREE.Group();
  const body = new THREE.Mesh(new THREE.SphereGeometry(1, 12, 8), black);
  body.scale.set(0.2, 0.2, 0.3);
  body.position.set(0, 0.42, 0.02);
  // Brush turkeys carry a tall, flat, upright tail.
  const tail = new THREE.Mesh(new THREE.CircleGeometry(0.28, 12, 0, Math.PI).rotateY(Math.PI / 2), black);
  tail.material = black.clone();
  tail.material.side = THREE.DoubleSide;
  tail.position.set(0, 0.42, 0.22);
  const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.05, 0.26, 6), red);
  neck.position.set(0, 0.62, -0.2);
  neck.rotation.x = -0.35;
  const head = new THREE.Group();
  head.position.set(0, 0.75, -0.25);
  const skull = new THREE.Mesh(new THREE.SphereGeometry(0.06, 8, 6), red);
  const beak = new THREE.Mesh(new THREE.ConeGeometry(0.02, 0.07, 5).rotateX(-Math.PI / 2), leg);
  beak.position.z = -0.08;
  const wattle = new THREE.Mesh(new THREE.SphereGeometry(0.05, 8, 6), yellow);
  wattle.position.set(0, -0.1, 0.02);
  wattle.scale.set(1, 1.3, 0.8);
  head.add(skull, beak, wattle);
  const legs = [-0.07, 0.07].map(x => {
    const l = new THREE.Mesh(new THREE.CylinderGeometry(0.015, 0.015, 0.3, 4).translate(0, -0.15, 0), leg);
    l.position.set(x, 0.3, 0.02);
    return l;
  });
  const wings = [-1, 1].map(s => {
    const w = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.02, 0.24).translate(s * 0.19, 0, 0), black);
    w.position.set(s * 0.12, 0.48, 0);
    w.visible = false;
    return w;
  });
  g.add(body, tail, neck, head, ...legs, ...wings);
  g.traverse(o => { if (o.isMesh) o.castShadow = false; });
  return { g, head, legs, wings };
}

const lambert = color => new THREE.MeshLambertMaterial({ color });
const part = (geo, mat, x, y, z) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); return m; };

// Pacific black ducks and wood ducks.
function duckModel(wood) {
  const body = lambert(wood ? 0x8e8b84 : 0x4e3f2e), head = lambert(wood ? 0x5b3b22 : 0x6b5a45), bill = lambert(wood ? 0x2b2b2b : 0x59606a);
  const g = new THREE.Group();
  const b = part(new THREE.SphereGeometry(1, 10, 8), body, 0, 0.08, 0);
  b.scale.set(0.15, 0.11, 0.26);
  const tail = part(new THREE.ConeGeometry(0.07, 0.14, 6).rotateX(-Math.PI / 2 - 0.5), body, 0, 0.14, 0.26);
  const h = new THREE.Group();
  h.position.set(0, 0.24, -0.2);
  const skull = part(new THREE.SphereGeometry(0.075, 8, 6), head, 0, 0, 0);
  const beak = part(new THREE.BoxGeometry(0.05, 0.025, 0.09), bill, 0, -0.01, -0.09);
  h.add(skull, beak);
  if (!wood) for (const sx of [-1, 1]) h.add(part(new THREE.BoxGeometry(0.005, 0.015, 0.09), lambert(0xe8dcc0), sx * 0.072, 0.01, -0.02));
  const neck = part(new THREE.CylinderGeometry(0.045, 0.06, 0.16, 6), head, 0, 0.16, -0.17);
  const wings = [-1, 1].map(sx => {
    const w = part(new THREE.BoxGeometry(0.3, 0.015, 0.18).translate(sx * 0.15, 0, 0), body, sx * 0.1, 0.12, 0);
    w.visible = false;
    return w;
  });
  g.add(b, tail, neck, h, ...wings);
  return { g, head: h, wings };
}

// Eastern water dragon: grey-brown with a banded tail and a spiky crest.
function dragonModel(male) {
  const skin = lambert(0x6d6a55), dark = lambert(0x2f2d26), chest = lambert(male ? 0xb5523a : 0xa49a7c);
  const g = new THREE.Group();
  const body = part(new THREE.SphereGeometry(1, 10, 8), skin, 0, 0.09, 0);
  body.scale.set(0.08, 0.065, 0.2);
  const belly = part(new THREE.SphereGeometry(1, 8, 6), chest, 0, 0.065, -0.07);
  belly.scale.set(0.065, 0.04, 0.1);
  const head = new THREE.Group();
  head.position.set(0, 0.13, -0.22);
  const skull = part(new THREE.ConeGeometry(0.05, 0.14, 6).rotateX(-Math.PI / 2), skin, 0, 0, -0.04);
  const eyeStripe = part(new THREE.BoxGeometry(0.102, 0.012, 0.05), dark, 0, 0.012, 0);
  head.add(skull, eyeStripe);
  const tail = new THREE.Group();
  tail.position.set(0, 0.08, 0.18);
  tail.add(part(new THREE.ConeGeometry(0.045, 0.6, 6).rotateX(Math.PI / 2), skin, 0, 0, 0.3));
  for (let k = 0; k < 4; k++) {
    const r = 0.045 * (1 - (0.1 + k * 0.14) / 0.6 * 0.95);
    tail.add(part(new THREE.CylinderGeometry(r + 0.003, r + 0.003, 0.04, 6).rotateX(Math.PI / 2), dark, 0, 0, 0.1 + k * 0.14));
  }
  for (let k = 0; k < 7; k++) g.add(part(new THREE.ConeGeometry(0.008, 0.035, 4), dark, 0, 0.16 - k * 0.003, -0.12 + k * 0.045));
  const legs = [[-1, -1], [1, -1], [-1, 1], [1, 1]].map(([sx, sz]) => {
    const l = part(new THREE.CylinderGeometry(0.014, 0.012, 0.11, 5).rotateZ(sx * 0.9), skin, sx * 0.08, 0.05, sz * 0.1);
    g.add(l);
    return l;
  });
  g.add(body, belly, head, tail);
  return { g, head, tail, legs };
}

// Swamp wallaby: dark grey-brown with a rusty belly, sitting up on big hind feet.
function wallabyModel() {
  const fur = lambert(0x4a4038), belly = lambert(0x9a6a40), dark = lambert(0x1e1a17);
  const g = new THREE.Group();
  const body = new THREE.Group();
  body.position.set(0, 0.42, 0);
  const torso = part(new THREE.SphereGeometry(1, 12, 8), fur, 0, 0, 0);
  torso.scale.set(0.17, 0.24, 0.22);
  const tummy = part(new THREE.SphereGeometry(1, 10, 8), belly, 0, -0.02, -0.08);
  tummy.scale.set(0.12, 0.18, 0.13);
  const head = new THREE.Group();
  head.position.set(0, 0.3, -0.1);
  const skull = part(new THREE.SphereGeometry(0.085, 10, 8), fur, 0, 0, 0);
  const snout = part(new THREE.ConeGeometry(0.05, 0.14, 8).rotateX(-Math.PI / 2), fur, 0, -0.02, -0.1);
  const nose = part(new THREE.SphereGeometry(0.022, 6, 5), dark, 0, -0.02, -0.17);
  head.add(skull, snout, nose);
  for (const sx of [-1, 1]) {
    const ear = part(new THREE.ConeGeometry(0.03, 0.12, 6), dark, sx * 0.045, 0.1, 0.01);
    ear.rotation.z = -sx * 0.25;
    head.add(ear, part(new THREE.SphereGeometry(0.012, 5, 4), dark, sx * 0.04, 0.02, -0.07));
  }
  const arms = [-1, 1].map(sx => part(new THREE.CylinderGeometry(0.018, 0.015, 0.16, 5), fur, sx * 0.07, 0.05, -0.15));
  body.add(torso, tummy, head, ...arms);
  const tail = part(new THREE.ConeGeometry(0.06, 0.75, 8).rotateX(Math.PI / 2 - 0.35), fur, 0, 0.18, 0.45);
  const legs = [-1, 1].map(sx => {
    const leg = new THREE.Group();
    leg.position.set(sx * 0.1, 0.3, 0.06);
    const thigh = part(new THREE.SphereGeometry(1, 8, 6), fur, 0, -0.06, 0);
    thigh.scale.set(0.06, 0.13, 0.1);
    leg.add(thigh, part(new THREE.BoxGeometry(0.05, 0.035, 0.26), dark, 0, -0.28, -0.06));
    return leg;
  });
  g.add(body, tail, ...legs);
  return { g, body, head, tail, legs };
}

// Snapping turtle: a ridged olive shell, a big hooked head and a jaw that snaps; faces -z.
function turtleModel() {
  const shellMat = lambert(0x4b4a2c), scute = lambert(0x3a3922), skin = lambert(0x5d5a43), under = lambert(0xb8a878), black = lambert(0x111111);
  const g = new THREE.Group();
  const shell = part(new THREE.SphereGeometry(1, 14, 8, 0, Math.PI * 2, 0, Math.PI / 2), shellMat, 0, 0, 0);
  shell.scale.set(0.24, 0.12, 0.3);
  const plastron = part(new THREE.CylinderGeometry(1, 1, 0.03, 14), under, 0, 0, 0);
  plastron.scale.set(0.22, 1, 0.28);
  const keels = [-0.09, 0, 0.09].map(x => {
    const k = part(new THREE.BoxGeometry(0.03, 0.03, 0.4), scute, x, x ? 0.09 : 0.115, 0);
    k.rotation.z = -x * 2;
    return k;
  });
  const head = new THREE.Group();
  head.position.set(0, 0.03, -0.3);
  const skull = part(new THREE.SphereGeometry(0.075, 10, 8), skin, 0, 0, -0.05);
  skull.scale.set(1, 0.85, 1.3);
  const beak = part(new THREE.ConeGeometry(0.03, 0.06, 6).rotateX(Math.PI * 0.75), scute, 0, -0.01, -0.15);
  const jaw = part(new THREE.BoxGeometry(0.09, 0.02, 0.1), skin, 0, -0.045, -0.09);
  for (const sx of [-1, 1]) head.add(part(new THREE.SphereGeometry(0.014, 6, 5), black, sx * 0.05, 0.03, -0.1));
  head.add(skull, beak, jaw);
  const legs = [[-1, -1], [1, -1], [-1, 1], [1, 1]].map(([sx, sz]) => {
    const l = part(new THREE.BoxGeometry(0.12, 0.03, 0.07), skin, sx * 0.21, -0.01, sz * 0.17);
    l.rotation.y = sx * sz * 0.5;
    return l;
  });
  const tail = part(new THREE.ConeGeometry(0.03, 0.2, 6).rotateX(Math.PI / 2), skin, 0, 0, 0.36);
  g.add(shell, plastron, ...keels, head, ...legs, tail);
  return { g, head, jaw, legs };
}

// Lily pads (with a notch) and some pink flowers, as two instanced meshes.
function lilyPads(root, pads, ground) {
  if (!pads?.length) return;
  const padGeo = new THREE.CircleGeometry(1, 16, 0.35, Math.PI * 2 - 0.35).rotateX(-Math.PI / 2);
  const padMesh = new THREE.InstancedMesh(padGeo, new THREE.MeshLambertMaterial({ color: 0x3f7a2e, side: THREE.DoubleSide }), pads.length);
  const flowers = pads.filter(p => p[4]);
  const petals = new THREE.ConeGeometry(0.12, 0.12, 7, 1, true).rotateX(Math.PI);
  const flowerMesh = new THREE.InstancedMesh(petals, new THREE.MeshLambertMaterial({ color: 0xf29bc0, side: THREE.DoubleSide }), Math.max(1, flowers.length));
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0);
  pads.forEach(([x, z, r, turn], i) => {
    q.setFromAxisAngle(up, turn);
    m.compose(new THREE.Vector3(x, ground.heightAt(x, z) + 0.02, z), q, new THREE.Vector3(r, 1, r));
    padMesh.setMatrixAt(i, m);
  });
  flowers.forEach(([x, z, , turn], i) => {
    q.setFromAxisAngle(up, turn);
    m.compose(new THREE.Vector3(x + 0.1, ground.heightAt(x, z) + 0.1, z), q, new THREE.Vector3(1, 1, 1));
    flowerMesh.setMatrixAt(i, m);
  });
  flowerMesh.count = flowers.length;
  root.add(padMesh, flowerMesh);
}

// A mermaid sitting on a rock with her tail over the water; faces -z (toward the pool).
function mermaidModel() {
  const skin = lambert(0xf1c7a3), hairMat = lambert(0xd9532b), scales = lambert(0x1fa39a), finMat = lambert(0x58d6c4);
  const shell = lambert(0xb36bd1), black = lambert(0x111111), stone = lambert(0x7d7a72);
  const g = new THREE.Group();
  const rock = part(new THREE.DodecahedronGeometry(0.8), stone, 0, 0.3, 0.1);
  rock.scale.set(1.2, 0.65, 1);
  const tail = new THREE.Group();
  tail.position.set(0, 0.82, 0);
  const t1 = part(new THREE.CylinderGeometry(0.16, 0.12, 0.7, 10).rotateX(Math.PI / 2 - 0.3), scales, 0, -0.1, -0.33);
  const tip = new THREE.Group();
  tip.position.set(0, -0.2, -0.66);
  const t2 = part(new THREE.CylinderGeometry(0.12, 0.05, 0.6, 10).rotateX(Math.PI / 2 - 0.9), scales, 0, -0.22, -0.18);
  const fin = new THREE.Group();
  fin.position.set(0, -0.45, -0.34);
  for (const sx of [-1, 1]) {
    const lobe = part(new THREE.ConeGeometry(0.13, 0.36, 4).rotateZ(sx * 2.2), finMat, sx * 0.14, -0.06, 0);
    lobe.scale.z = 0.25;
    fin.add(lobe);
  }
  tip.add(t2, fin);
  tail.add(t1, tip);
  const upper = new THREE.Group();
  upper.position.set(0, 0.85, 0);
  const torso = part(new THREE.CylinderGeometry(0.13, 0.16, 0.45, 10), skin, 0, 0.22, 0);
  const tops = [-1, 1].map(sx => {
    const c = part(new THREE.SphereGeometry(0.075, 8, 6), shell, sx * 0.07, 0.33, -0.1);
    c.scale.z = 0.6;
    return c;
  });
  const head = new THREE.Group();
  head.position.set(0, 0.6, 0);
  head.add(part(new THREE.SphereGeometry(0.13, 12, 10), skin, 0, 0, 0));
  for (const sx of [-1, 1]) head.add(part(new THREE.SphereGeometry(0.018, 6, 5), black, sx * 0.045, 0.02, -0.12));
  const smile = part(new THREE.TorusGeometry(0.045, 0.01, 4, 10, Math.PI), lambert(0xc0392b), 0, -0.04, -0.12);
  smile.rotation.z = Math.PI;
  const cap = part(new THREE.SphereGeometry(0.145, 12, 10), hairMat, 0, 0.03, 0.025);
  cap.scale.set(1, 1, 1.05);
  const hair = part(new THREE.BoxGeometry(0.3, 0.6, 0.08), hairMat, 0, -0.27, 0.1);
  hair.rotation.x = 0.12;
  head.add(smile, cap, hair);
  const arms = [-1, 1].map(sx => {
    const a = new THREE.Group();
    a.position.set(sx * 0.17, 0.4, 0);
    a.add(part(new THREE.CylinderGeometry(0.035, 0.03, 0.4, 6), skin, 0, -0.2, 0));
    a.rotation.z = sx * 0.2;
    return a;
  });
  upper.add(torso, ...tops, head, ...arms);
  g.add(rock, tail, upper);
  return { g, tail, tip, fin, upper, head, hair, arms };
}

// A friendly, long-necked lake monster with a big smile.
function monsterModel() {
  const skin = lambert(0x3e8f5c), belly = lambert(0x9ccf7a), spot = lambert(0x2f6e45), white = lambert(0xffffff), black = lambert(0x111111);
  const g = new THREE.Group();
  for (const [z, r] of [[1.6, 1.15], [3.3, 0.9], [4.7, 0.6]]) {
    const hump = part(new THREE.SphereGeometry(r, 16, 10, 0, Math.PI * 2, 0, Math.PI / 2), skin, 0, -0.1, z);
    hump.scale.set(1, 0.9, 1.2);
    g.add(hump, part(new THREE.SphereGeometry(r * 0.25, 8, 6), spot, r * 0.3, r * 0.7, z - r * 0.3));
  }
  const tip = part(new THREE.TorusGeometry(0.35, 0.12, 8, 16, Math.PI * 1.3), skin, 0, 0.2, 5.8);
  tip.rotation.y = Math.PI / 2;
  const neck = new THREE.Group();
  const curve = new THREE.CatmullRomCurve3([[0, -0.6, 0.3], [0, 0.8, 0.1], [0, 2.2, -0.3], [0, 3.3, -0.9]].map(p => new THREE.Vector3(...p)));
  neck.add(new THREE.Mesh(new THREE.TubeGeometry(curve, 24, 0.42, 12), skin));
  const front = new THREE.Mesh(new THREE.TubeGeometry(curve, 24, 0.3, 10), belly);
  front.position.z = -0.18;
  neck.add(front);
  const head = new THREE.Group();
  head.position.set(0, 3.45, -1.05);
  const skull = part(new THREE.SphereGeometry(0.55, 16, 12), skin, 0, 0, -0.1);
  skull.scale.set(0.95, 0.8, 1.25);
  const snout = part(new THREE.SphereGeometry(0.36, 12, 10), belly, 0, -0.12, -0.6);
  snout.scale.set(1, 0.7, 0.9);
  const smile = part(new THREE.TorusGeometry(0.22, 0.035, 6, 16, Math.PI), black, 0, -0.12, -0.9);
  smile.rotation.z = Math.PI;
  const eyes = [-1, 1].map(sx => {
    const e = new THREE.Group();
    e.position.set(sx * 0.3, 0.25, -0.38);
    e.add(part(new THREE.SphereGeometry(0.15, 10, 8), white, 0, 0, 0), part(new THREE.SphereGeometry(0.075, 8, 6), black, 0, 0.01, -0.11));
    head.add(e);
    return e;
  });
  for (const sx of [-1, 1]) head.add(part(new THREE.ConeGeometry(0.08, 0.3, 6), skin, sx * 0.25, 0.48, 0.1));
  head.add(skull, snout, smile);
  neck.add(head);
  const flipper = part(new THREE.SphereGeometry(1, 10, 6), skin, 0.9, 0.05, 0.6);
  flipper.scale.set(0.7, 0.08, 0.3);
  g.add(neck, tip, flipper);
  g.traverse(o => { if (o.isMesh) o.castShadow = true; });
  return { g, neck, head, eyes, flipper };
}

// Floating water-ski ramp: rises toward local +z.
function rampModel() {
  const g = new THREE.Group(), L = 6, H = 1.8, W = 4;
  const deck = part(new THREE.BoxGeometry(W, 0.12, Math.hypot(L, H)), lambert(0xf2f2ee), 0, H / 2, 0);
  deck.rotation.x = -Math.atan2(H, L);
  const stripe = part(new THREE.BoxGeometry(W * 0.15, 0.13, Math.hypot(L, H)), lambert(0x1f4fa8), 0, H / 2 + 0.01, 0);
  stripe.rotation.x = deck.rotation.x;
  const back = part(new THREE.BoxGeometry(W, H, 0.15), lambert(0x1f4fa8), 0, H / 2, L / 2);
  g.add(deck, stripe, back);
  for (const sx of [-1, 1]) {
    const side = new THREE.Shape([new THREE.Vector2(-L / 2, 0), new THREE.Vector2(L / 2, 0), new THREE.Vector2(L / 2, H)]);
    const tri = new THREE.Mesh(new THREE.ShapeGeometry(side), new THREE.MeshLambertMaterial({ color: 0x1f4fa8, side: THREE.DoubleSide }));
    tri.rotation.y = -Math.PI / 2;
    tri.position.x = sx * W / 2;
    g.add(tri);
    for (const z of [-L / 2 + 0.6, 0, L / 2 - 0.6]) g.add(part(new THREE.CylinderGeometry(0.35, 0.35, 0.9, 10).rotateZ(Math.PI / 2), lambert(0xf28a1a), sx * (W / 2 - 0.45), 0.05, z));
  }
  return g;
}

function boatModel() {
  const g = new THREE.Group();
  const white = lambert(0xf4f4f0), red = lambert(0xc8202a);
  g.add(part(new THREE.BoxGeometry(2.1, 0.7, 3.8), white, 0, 0.25, 0.5));
  const bow = part(new THREE.ConeGeometry(1.05, 1.8, 4).rotateX(-Math.PI / 2).rotateZ(Math.PI / 4), white, 0, 0.25, -2.25);
  bow.scale.set(1, 0.48, 1);
  g.add(bow, part(new THREE.BoxGeometry(2.12, 0.18, 3.82), red, 0, 0.12, 0.5));
  const screen = part(new THREE.BoxGeometry(1.8, 0.45, 0.06), new THREE.MeshLambertMaterial({ color: 0x223344, transparent: true, opacity: 0.6 }), 0, 0.82, -0.4);
  screen.rotation.x = -0.5;
  g.add(screen, part(new THREE.CylinderGeometry(0.2, 0.22, 0.6, 8), lambert(0x2a5fae), -0.4, 0.9, 0.3), part(new THREE.SphereGeometry(0.17, 8, 6), lambert(0xd9a57a), -0.4, 1.35, 0.3));
  g.add(part(new THREE.BoxGeometry(0.12, 0.9, 0.12), lambert(0x999999), 0, 0.9, 1.5));
  return g;
}

function skierModel() {
  const g = new THREE.Group(), skin = lambert(0xd9a57a);
  for (const sx of [-0.14, 0.14]) {
    g.add(part(new THREE.BoxGeometry(0.12, 0.03, 1.7), lambert(0xf2c21b), sx, 0.02, 0));
    g.add(part(new THREE.CylinderGeometry(0.07, 0.07, 0.8, 6), lambert(0x1c2a44), sx, 0.42, 0.05));
  }
  const body = new THREE.Group();
  body.position.y = 0.8;
  body.rotation.x = 0.35;
  body.add(part(new THREE.CylinderGeometry(0.17, 0.15, 0.6, 8), lambert(0xe8402a), 0, 0.3, 0));
  body.add(part(new THREE.SphereGeometry(0.13, 8, 6), skin, 0, 0.72, 0));
  for (const sx of [-0.15, 0.15]) body.add(part(new THREE.CylinderGeometry(0.04, 0.04, 0.55, 5).rotateX(Math.PI / 2 - 0.3), skin, sx, 0.45, -0.25));
  g.add(body);
  return g;
}

// A ski boat on a loop around the ramp, towing a skier who goes over it.
class SkiShow {
  constructor(root, ground, [x, z]) {
    this.ground = ground;
    this.t = 0;
    this.layout(x, z);
    this.ramp = rampModel();
    this.boat = boatModel();
    this.skier = skierModel();
    this.rope = new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3()]), new THREE.LineBasicMaterial({ color: 0xffffff }));
    this.rope.frustumCulled = false;
    root.add(this.ramp, this.boat, this.skier, this.rope);
    const [rx, rz] = this.local(0, this.rampV);
    this.ramp.position.set(rx, ground.heightAt(rx, rz) - 0.15, rz);
    this.ramp.rotation.y = -this.angle;
    this.boatGap = 7;
  }

  // Picks the biggest loop that fits on open water, turned whichever way works.
  layout(x, z) {
    for (const [R, Ls] of [[34, 170], [28, 130], [22, 100], [16, 70]]) {
      for (let k = 0; k < 16; k++) {
        Object.assign(this, { cx: x, cz: z, angle: k * Math.PI / 8, R, Ls, rampV: Ls * 0.1 });
        let ok = true;
        for (let s = 0; s < this.length && ok; s += 4) {
          for (const off of [-9, 0, 9 + 7]) {
            const [px, pz] = this.at(s, off);
            if (!this.ground.isWater(px, pz)) { ok = false; break; }
          }
        }
        if (ok) return;
      }
    }
  }

  get length() {
    return 2 * this.Ls + 2 * Math.PI * this.R;
  }

  // World point from loop coordinates: u across, v along the ramp's run.
  local(u, v) {
    const c = Math.cos(this.angle), s = Math.sin(this.angle);
    return [this.cx + u * c - v * s, this.cz + u * s + v * c];
  }

  // Point `out` metres outside the loop at distance s, plus the travel heading.
  at(s, out = 0) {
    const { R, Ls } = this, L = this.length;
    s = ((s % L) + L) % L;
    let u, v, du, dv;
    if (s < Ls) { u = -out; v = -Ls / 2 + s; du = 0; dv = 1; }
    else if (s < Ls + Math.PI * R) {
      const a = (s - Ls) / R;
      u = R - (R + out) * Math.cos(a); v = Ls / 2 + (R + out) * Math.sin(a); du = Math.sin(a); dv = Math.cos(a);
    } else if (s < 2 * Ls + Math.PI * R) { u = 2 * R + out; v = Ls / 2 - (s - Ls - Math.PI * R); du = 0; dv = -1; }
    else {
      const a = (s - 2 * Ls - Math.PI * R) / R;
      u = R + (R + out) * Math.cos(a); v = -Ls / 2 - (R + out) * Math.sin(a); du = -Math.sin(a); dv = -Math.cos(a);
    }
    const [x, z] = this.local(u, v), c = Math.cos(this.angle), sn = Math.sin(this.angle);
    const wx = du * c - dv * sn, wz = du * sn + dv * c;
    return [x, z, Math.atan2(wx, -wz)];
  }

  update(dt) {
    const SPEED = 14, ROPE = 18, RAMP = 6, LIFT = 1.8;
    this.t += dt;
    const sb = this.t * SPEED, ss = sb - ROPE;
    const [bx, bz, bh] = this.at(sb, this.boatGap), [kx, kz, kh] = this.at(ss);
    const water = this.ground.heightAt(this.cx, this.cz);
    this.boat.position.set(bx, water + Math.sin(this.t * 3) * 0.05, bz);
    this.boat.rotation.set(0.06, -bh, 0, 'YXZ');
    // Height over the water: up the ramp, then a short flight.
    const v = ((ss % this.length) + this.length) % this.length - this.Ls / 2 - this.rampV;
    let y = 0, pitch = 0;
    if (v > -RAMP && v <= 0 && ((ss % this.length) + this.length) % this.length < this.Ls) { y = (v + RAMP) / RAMP * LIFT; pitch = 0.29; }
    else if (v > 0 && v < 40 && ((ss % this.length) + this.length) % this.length < this.Ls) {
      const tt = v / SPEED;
      y = Math.max(0, LIFT + SPEED * Math.sin(0.3) * tt - 4.9 * tt * tt);
      pitch = y > 0 ? 0.3 - tt * 0.5 : 0;
    }
    this.skier.position.set(kx, water + y, kz);
    this.skier.rotation.set(pitch, -kh, 0, 'YXZ');
    const [hx, hz] = [Math.sin(bh), -Math.cos(bh)];
    const p = this.rope.geometry.attributes.position;
    p.setXYZ(0, bx - hx * 1.5, water + 1.3, bz - hz * 1.5);
    p.setXYZ(1, kx + Math.sin(kh) * 0.3, water + y + 1.2, kz - Math.cos(kh) * 0.3);
    p.needsUpdate = true;
  }
}

const waterAt = (ground, x, z) => ground.isWater(x, z);

// Nearest water within a few metres, as a unit direction, or null.
function toWater(ground, x, z) {
  for (const r of [1.5, 3, 5]) {
    for (let k = 0; k < 12; k++) {
      const a = k * Math.PI / 6, dx = Math.sin(a), dz = -Math.cos(a);
      if (waterAt(ground, x + dx * r, z + dz * r)) return [dx, dz];
    }
  }
  return null;
}

const pick = list => list[Math.floor(Math.random() * list.length)];

// Brush turkeys that wander a reserve and scatter from fast cars; ducks, water dragons and a lake monster at the dam.
export class Critters {
  constructor(root, data, ground) {
    this.ground = ground;
    this.birds = [];
    this.ducks = [];
    this.dragons = [];
    this.wallabies = [];
    this.monster = null;
    this.mermaids = [];
    this.turtles = [];
    lilyPads(root, data.lilies, ground);
    this.sightings = [];
    for (const group of data.critters || []) {
      if (group.spots?.length) this.addWater(root, group);
      if (group.kind !== 'bush_turkey' || !(group.ring?.length >= 3)) continue;
      for (let i = 0; i < group.count; i++) {
        const [x, z] = randomPoint(group.ring, ground);
        const m = turkeyModel();
        root.add(m.g);
        this.birds.push({ ...m, ring: group.ring, x, z, y: 0, heading: Math.random() * 6.28, mode: 'peck', timer: Math.random() * 3, target: null, t: Math.random() * 10, hop: 0 });
      }
    }
  }

  addWater(root, group) {
    for (let i = 0; i < group.count; i++) {
      const [x, z] = pick(group.spots);
      if (group.kind === 'duck') {
        const m = duckModel(i % 3 === 2);
        root.add(m.g);
        this.ducks.push({ ...m, spots: group.spots, x, z, heading: Math.random() * 6.28, t: Math.random() * 10, target: null, fly: 0, kind: 'duck' });
      } else if (group.kind === 'water_dragon') {
        const m = dragonModel(i % 2 === 0);
        root.add(m.g);
        this.dragons.push({ ...m, spots: group.spots, x, z, heading: Math.random() * 6.28, t: Math.random() * 10, mode: 'bask', timer: 0, kind: 'dragon' });
      } else if (group.kind === 'wallaby') {
        const m = wallabyModel();
        root.add(m.g);
        this.wallabies.push({ ...m, spots: group.spots, x, z, heading: Math.random() * 6.28, t: Math.random() * 10, mode: 'graze', timer: Math.random() * 4, hop: 0, kind: 'wallaby' });
      } else if (group.kind === 'ski_jump' && !this.ski) {
        this.ski = new SkiShow(root, this.ground, group.spots[0]);
      } else if (group.kind === 'turtle') {
        const m = turtleModel();
        root.add(m.g);
        this.turtles.push({ ...m, spots: group.spots, x, z, heading: Math.random() * 6.28, t: Math.random() * 10, mode: 'swim', timer: 5 + Math.random() * 15, depth: 0, snap: 0, target: null, kind: 'turtle' });
      } else if (group.kind === 'mermaid') {
        const m = mermaidModel();
        root.add(m.g);
        m.g.position.set(x, this.ground.heightAt(x, z), z);
        m.g.rotation.y = -(group.facing || 0);
        this.mermaids.push({ ...m, x, z, heading: group.facing || 0, t: Math.random() * 10, look: 0, wave: 0, near: new Set() });
      } else if (group.kind === 'lake_monster' && !this.monster) {
        const m = monsterModel();
        root.add(m.g);
        this.monster = { ...m, spots: group.spots, x, z, heading: 0, t: 0, mode: 'hidden', timer: 4 + Math.random() * 6 };
      }
    }
  }

  // Returns the animals that were startled this frame; lake monster sightings land in `sightings`.
  update(dt, cars) {
    const startled = [];
    const scare = (a, range) => {
      let near = null, nd = range;
      for (const c of cars) {
        const d = Math.hypot(c.x - a.x, c.z - a.z);
        if (d < nd && c.speed > 2.5) { nd = d; near = c; }
      }
      return near;
    };
    for (const d of this.ducks) this.duck(d, dt, scare(d, 16), startled);
    for (const d of this.dragons) this.dragon(d, dt, scare(d, 14), startled);
    for (const w of this.wallabies) this.wallaby(w, dt, scare(w, 24), startled);
    if (this.monster) this.lakeMonster(this.monster, dt, cars);
    for (const m of this.mermaids) this.mermaid(m, dt, cars);
    for (const t of this.turtles) this.turtle(t, dt, scare(t, 12));
    this.ski?.update(dt);
    for (const b of this.birds) {
      b.t += dt;
      let near = null, nd = Infinity;
      for (const c of cars) {
        const d = Math.hypot(c.x - b.x, c.z - b.z);
        if (d < nd && c.speed > 2.5) { nd = d; near = c; }
      }
      if (near && nd < SCARE_DIST && b.mode !== 'flap') {
        if (nd < FLAP_DIST) {
          b.mode = 'flap';
          b.hop = 0;
          startled.push(b);
        } else if (b.mode !== 'run') {
          b.mode = 'run';
          startled.push(b);
        }
        b.away = [b.x - near.x, b.z - near.z];
        b.timer = 2.5;
      }
      let speed = 0;
      if (b.mode === 'peck' || b.mode === 'look') {
        b.timer -= dt;
        if (b.timer <= 0) {
          b.mode = 'walk';
          b.target = randomPoint(b.ring, this.ground);
        }
      } else if (b.mode === 'walk') {
        const dx = b.target[0] - b.x, dz = b.target[1] - b.z;
        if (Math.hypot(dx, dz) < 0.4) {
          b.mode = Math.random() < 0.6 ? 'peck' : 'look';
          b.timer = 1 + Math.random() * 4;
        } else {
          turnTo(b, Math.atan2(dx, -dz), dt * 3);
          speed = WALK;
        }
      } else {
        const [ax, az] = b.away, al = Math.hypot(ax, az) || 1;
        turnTo(b, Math.atan2(ax / al, -az / al), dt * 8);
        speed = b.mode === 'flap' ? RUN * 1.3 : RUN;
        b.hop += dt;
        b.timer -= dt;
        if (b.timer <= 0) {
          b.mode = 'walk';
          b.target = randomPoint(b.ring, this.ground);
        }
      }
      const nx = b.x + Math.sin(b.heading) * speed * dt, nz = b.z - Math.cos(b.heading) * speed * dt;
      if (!this.ground.blocked(nx, nz)) { b.x = nx; b.z = nz; }
      this.pose(b, speed);
    }
    return startled;
  }

  duck(d, dt, near, startled) {
    d.t += dt;
    const level = this.ground.heightAt(d.x, d.z);
    if (near && d.fly <= 0) {
      d.fly = 2.2;
      d.away = [d.x - near.x, d.z - near.z];
      startled.push(d);
    }
    let speed = 0.35;
    if (d.fly > 0) {
      d.fly -= dt;
      const [ax, az] = d.away;
      turnTo(d, Math.atan2(ax, -az), dt * 6);
      speed = 7;
    } else if (!d.target || Math.hypot(d.target[0] - d.x, d.target[1] - d.z) < 1) {
      d.target = [d.x + (Math.random() - 0.5) * 30, d.z + (Math.random() - 0.5) * 30];
      if (!waterAt(this.ground, ...d.target)) d.target = pick(d.spots);
    } else {
      turnTo(d, Math.atan2(d.target[0] - d.x, -(d.target[1] - d.z)), dt * 1.5);
    }
    const nx = d.x + Math.sin(d.heading) * speed * dt, nz = d.z - Math.cos(d.heading) * speed * dt;
    if (waterAt(this.ground, nx, nz) || d.fly > 0.3) { d.x = nx; d.z = nz; } else d.target = pick(d.spots);
    const flying = d.fly > 0, lift = flying ? Math.sin(Math.PI * Math.min(1, (2.2 - d.fly) / 2.2)) * 2.5 : 0;
    d.g.position.set(d.x, level + lift + Math.sin(d.t * 2.1) * 0.015 - (flying ? 0 : 0.04), d.z);
    d.g.rotation.y = -d.heading;
    d.head.rotation.x = flying ? 0 : Math.max(0, Math.sin(d.t * 0.7)) * 0.4;
    for (const [i, w] of d.wings.entries()) {
      w.visible = flying;
      w.rotation.z = (i ? -1 : 1) * Math.sin(d.t * 30) * 0.9;
    }
  }

  dragon(d, dt, near, startled) {
    d.t += dt;
    let speed = 0;
    if (near && d.mode === 'bask') {
      d.mode = 'dash';
      d.dir = toWater(this.ground, d.x, d.z) || [d.x - near.x, d.z - near.z];
      d.timer = 2;
      startled.push(d);
    }
    if (d.mode === 'dash') {
      const [ax, az] = d.dir, al = Math.hypot(ax, az) || 1;
      turnTo(d, Math.atan2(ax / al, -az / al), dt * 10);
      speed = 3.5;
      d.timer -= dt;
      if (waterAt(this.ground, d.x, d.z) || d.timer <= 0) { d.mode = 'under'; d.timer = 8 + Math.random() * 10; }
    } else if (d.mode === 'under') {
      d.timer -= dt;
      if (d.timer <= 0) { [d.x, d.z] = pick(d.spots); d.mode = 'bask'; d.heading = Math.random() * 6.28; }
    }
    const nx = d.x + Math.sin(d.heading) * speed * dt, nz = d.z - Math.cos(d.heading) * speed * dt;
    if (!this.ground.blocked(nx, nz)) { d.x = nx; d.z = nz; }
    d.g.visible = d.mode !== 'under';
    d.g.position.set(d.x, this.ground.heightAt(d.x, d.z), d.z);
    d.g.rotation.y = -d.heading;
    // Head bobs while basking; legs and tail swing as it runs.
    d.head.position.y = 0.13 + (d.mode === 'bask' && Math.sin(d.t * 0.9) > 0.85 ? Math.abs(Math.sin(d.t * 14)) * 0.03 : 0);
    const stride = speed > 0 ? Math.sin(d.t * 22) : 0;
    d.legs.forEach((l, i) => { l.rotation.x = (i === 0 || i === 3 ? 1 : -1) * stride * 0.7; });
    d.tail.rotation.y = speed > 0 ? stride * 0.35 : Math.sin(d.t * 0.5) * 0.08;
  }

  // Grazes, hops a few metres now and then, and bounds off into the bush from cars.
  wallaby(w, dt, near, startled) {
    w.t += dt;
    w.timer -= dt;
    if (near && w.mode !== 'flee') {
      w.mode = 'flee';
      w.timer = 3 + Math.random();
      w.away = [w.x - near.x, w.z - near.z];
      startled.push(w);
    }
    let speed = 0;
    if (w.mode === 'graze' && w.timer <= 0) {
      w.mode = 'hop';
      w.timer = 0.6 + Math.random() * 1.6;
      w.heading += (Math.random() - 0.5) * 2.5;
      const [hx, hz] = [w.x + Math.sin(w.heading) * 6, w.z - Math.cos(w.heading) * 6];
      if (this.ground.blocked(hx, hz) || waterAt(this.ground, hx, hz)) {
        const [sx, sz] = pick(w.spots);
        w.heading = Math.atan2(sx - w.x, -(sz - w.z));
      }
    } else if (w.mode === 'hop') {
      speed = 2.5;
      if (w.timer <= 0) { w.mode = 'graze'; w.timer = 2 + Math.random() * 6; }
    } else if (w.mode === 'flee') {
      const [ax, az] = w.away;
      turnTo(w, Math.atan2(ax, -az), dt * 5);
      speed = 8;
      if (w.timer <= 0) { w.mode = 'graze'; w.timer = 3 + Math.random() * 5; }
    }
    if (speed > 0) w.hop += dt * (speed > 4 ? 3.2 : 2.2);
    const nx = w.x + Math.sin(w.heading) * speed * dt, nz = w.z - Math.cos(w.heading) * speed * dt;
    if (!this.ground.blocked(nx, nz) && !waterAt(this.ground, nx, nz)) { w.x = nx; w.z = nz; } else if (speed > 0) w.heading += Math.PI * 0.6;
    const phase = w.hop % 1, air = speed > 0 ? Math.sin(Math.PI * phase) : 0;
    w.g.position.set(w.x, this.ground.heightAt(w.x, w.z) + air * (speed > 4 ? 0.7 : 0.35), w.z);
    w.g.rotation.y = -w.heading;
    // Leans forward to bound; sits up and nibbles while grazing.
    const lean = speed > 0 ? 0.7 : w.mode === 'graze' && Math.sin(w.t * 0.5) > 0.3 ? 0.9 : 0.1;
    w.body.rotation.x += (lean * -1 - w.body.rotation.x) * Math.min(1, dt * 6);
    w.head.rotation.x = w.mode === 'graze' ? Math.sin(w.t * 6) * 0.08 : 0;
    w.tail.rotation.x = speed > 0 ? -air * 0.4 : 0;
    for (const l of w.legs) l.rotation.x = speed > 0 ? (air > 0.1 ? 0.8 * air : -0.3) : 0;
  }

  // Surfaces now and then somewhere out in the dam, looks around at the cars, then slips back under.
  lakeMonster(m, dt, cars) {
    m.t += dt;
    m.timer -= dt;
    const RISE = 3, UP = 16;
    if (m.mode === 'hidden' && m.timer <= 0) {
      const ski = this.ski, clear = m.spots.filter(([x, z]) => !ski || Math.hypot(x - ski.cx, z - ski.cz) > ski.Ls);
      [m.x, m.z] = pick(clear.length ? clear : m.spots);
      m.mode = 'rise';
      m.timer = RISE;
      const seen = cars.map((c, i) => Math.hypot(c.x - m.x, c.z - m.z) < 260 ? i : -1).filter(i => i >= 0);
      if (seen.length) this.sightings.push({ x: m.x, z: m.z, cars: seen });
    } else if (m.mode === 'rise' && m.timer <= 0) {
      m.mode = 'up';
      m.timer = UP;
    } else if (m.mode === 'up' && m.timer <= 0) {
      m.mode = 'sink';
      m.timer = RISE;
    } else if (m.mode === 'sink' && m.timer <= 0) {
      m.mode = 'hidden';
      m.timer = 18 + Math.random() * 20;
    }
    let near = null, nd = Infinity;
    for (const c of cars) { const d = Math.hypot(c.x - m.x, c.z - m.z); if (d < nd) { nd = d; near = c; } }
    if (near && m.mode !== 'hidden') turnTo(m, Math.atan2(near.x - m.x, -(near.z - m.z)), dt * 0.6);
    const out = m.mode === 'rise' ? 1 - m.timer / RISE : m.mode === 'sink' ? m.timer / RISE : m.mode === 'up' ? 1 : 0;
    const ease = out * out * (3 - 2 * out);
    m.g.visible = m.mode !== 'hidden';
    m.g.position.set(m.x, this.ground.heightAt(m.x, m.z) - 5 + ease * 5 + Math.sin(m.t * 0.8) * 0.08, m.z);
    m.g.rotation.y = -m.heading;
    m.neck.rotation.z = Math.sin(m.t * 0.6) * 0.06;
    m.head.rotation.y = Math.sin(m.t * 0.4) * 0.35;
    m.head.rotation.x = Math.sin(m.t * 0.9) * 0.08;
    m.flipper.rotation.z = m.mode === 'up' ? Math.sin(m.t * 3) * 0.6 : 0;
    const blink = (m.t % 4) < 0.15 ? 0.15 : 1;
    for (const e of m.eyes) e.scale.y = blink;
  }

  // Paddles about with its shell just out of the water, snaps now and then, and dives from cars or to pop up elsewhere.
  turtle(u, dt, near) {
    u.t += dt;
    u.timer -= dt;
    if (near && u.mode === 'swim') { u.mode = 'dive'; u.timer = 6 + Math.random() * 6; }
    if (u.mode === 'swim' && u.timer <= 0) { u.mode = 'dive'; u.timer = 4 + Math.random() * 8; }
    if (u.mode === 'dive' && u.timer <= 0) {
      const [sx, sz] = pick(u.spots);
      if (Math.hypot(sx - u.x, sz - u.z) < 120) { u.x = sx; u.z = sz; }
      u.mode = 'swim';
      u.timer = 15 + Math.random() * 25;
    }
    u.depth += ((u.mode === 'dive' ? 1 : 0) - u.depth) * Math.min(1, dt * 1.5);
    if (!u.target || Math.hypot(u.target[0] - u.x, u.target[1] - u.z) < 1) {
      u.target = [u.x + (Math.random() - 0.5) * 20, u.z + (Math.random() - 0.5) * 20];
      if (!waterAt(this.ground, ...u.target)) u.target = pick(u.spots);
    }
    turnTo(u, Math.atan2(u.target[0] - u.x, -(u.target[1] - u.z)), dt * 0.8);
    const speed = u.mode === 'dive' ? 0.6 : 0.25;
    const nx = u.x + Math.sin(u.heading) * speed * dt, nz = u.z - Math.cos(u.heading) * speed * dt;
    if (waterAt(this.ground, nx, nz)) { u.x = nx; u.z = nz; } else u.target = pick(u.spots);
    u.g.visible = u.depth < 0.95;
    u.g.position.set(u.x, this.ground.heightAt(u.x, u.z) - 0.07 - u.depth * 0.9 + Math.sin(u.t * 1.7) * 0.01, u.z);
    u.g.rotation.y = -u.heading;
    if (u.snap <= 0 && Math.random() < dt / 7) u.snap = 0.5;
    u.snap = Math.max(0, u.snap - dt);
    const open = u.snap > 0 ? Math.max(0, Math.sin(u.snap / 0.5 * Math.PI * 2)) : 0;
    u.jaw.rotation.x = open * 0.6;
    u.head.position.z = -0.3 - open * 0.05;
    u.head.position.y = 0.03 + open * 0.03;
    u.legs.forEach((l, i) => { l.rotation.y = (i % 2 ? -1 : 1) * (0.5 + Math.sin(u.t * 3 + i * 1.6) * 0.35); });
  }

  // Flicks her tail; turns to wave at players who come close, and says hello once per visit.
  mermaid(m, dt, cars) {
    m.t += dt;
    let near = null, nd = 40;
    cars.forEach((c, i) => {
      const d = Math.hypot(c.x - m.x, c.z - m.z);
      if (d < nd) { nd = d; near = c; }
      if (d < 40 && !m.near.has(i)) {
        m.near.add(i);
        this.sightings.push({ x: m.x, z: m.z, cars: [i], text: 'A real mermaid! She waved at me!' });
      } else if (d > 80) m.near.delete(i);
    });
    let look = 0;
    if (near) {
      const d = Math.atan2(near.x - m.x, -(near.z - m.z)) - m.heading;
      look = Math.max(-1.3, Math.min(1.3, Math.atan2(Math.sin(d), Math.cos(d))));
    }
    const k = Math.min(1, dt * 3);
    m.look += (look - m.look) * k;
    m.wave += ((near ? 1 : 0) - m.wave) * k;
    m.upper.rotation.y = -m.look * 0.6;
    m.head.rotation.y = -m.look * 0.4;
    m.head.rotation.z = Math.sin(m.t * 0.7) * 0.06;
    m.hair.rotation.x = 0.12 + Math.sin(m.t * 1.1) * 0.05;
    m.arms[1].rotation.z = 0.2 + m.wave * (2.4 + Math.sin(m.t * 9) * 0.35);
    m.tail.rotation.x = Math.sin(m.t * 1.3) * 0.08;
    m.tip.rotation.x = Math.sin(m.t * 1.3 - 0.6) * 0.25;
    m.fin.rotation.x = Math.sin(m.t * 1.3 - 1.2) * 0.5;
  }

  pose(b, speed) {
    const flapping = b.mode === 'flap' && b.hop < 1.1;
    const lift = flapping ? Math.sin(Math.PI * b.hop / 1.1) * 1.4 : 0;
    b.g.position.set(b.x, this.ground.heightAt(b.x, b.z) + lift, b.z);
    b.g.rotation.y = -b.heading;
    const stride = speed > 0 ? Math.sin(b.t * (speed > 2 ? 18 : 8)) : 0;
    b.legs[0].rotation.x = stride * 0.6;
    b.legs[1].rotation.x = -stride * 0.6;
    const peck = b.mode === 'peck' ? Math.max(0, Math.sin(b.t * 5)) * 0.35 : 0;
    b.head.position.set(0, 0.75 - peck + (speed > 0 ? Math.abs(stride) * 0.02 : 0), -0.25 - peck * 0.4 - (speed > 2 ? 0.08 : 0));
    for (const [i, w] of b.wings.entries()) {
      w.visible = flapping;
      w.rotation.z = (i ? -1 : 1) * Math.sin(b.t * 28) * 0.8;
    }
  }
}

function turnTo(b, want, rate) {
  let d = want - b.heading;
  d = Math.atan2(Math.sin(d), Math.cos(d));
  b.heading += Math.max(-rate, Math.min(rate, d));
}

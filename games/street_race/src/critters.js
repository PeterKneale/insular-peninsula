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
    this.monster = null;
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
    if (this.monster) this.lakeMonster(this.monster, dt, cars);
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

  // Surfaces now and then somewhere out in the dam, looks around at the cars, then slips back under.
  lakeMonster(m, dt, cars) {
    m.t += dt;
    m.timer -= dt;
    const RISE = 3, UP = 16;
    if (m.mode === 'hidden' && m.timer <= 0) {
      [m.x, m.z] = pick(m.spots);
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

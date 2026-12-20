import * as THREE from 'three';

// Waves roll in to every ocean beach (data.surf: waterline points with the way out to sea); surfers ride them and gulls sit on the sand.
const PERIOD = 8, FAR = 50, SETS = 4, SCARE = 16;

const lambert = c => new THREE.MeshLambertMaterial({ color: c });
const part = (geo, mat, x, y, z) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); return m; };

// How far out (metres) a wave crest is at this moment; f runs 0 (forming far out) to 1 (washed up).
const waveAt = (time, set, along) => {
  const f = ((time / PERIOD + set / SETS + Math.sin(along * 0.031) * 0.06) % 1 + 1) % 1;
  return { f, d: FAR - (FAR + 1) * (0.7 * f + 0.3 * f * f) };
};

function waveMesh(chain, seaY, set, uniforms) {
  const pos = [], nrm = [], side = [], along = [], idx = [];
  let run = 0;
  chain.forEach(([x, z, nx, nz], i) => {
    if (i) run += Math.hypot(x - chain[i - 1][0], z - chain[i - 1][1]);
    for (const s of [0, 1]) { pos.push(x, seaY, z); nrm.push(nx, nz); side.push(s); along.push(run); }
    if (i) idx.push(2 * i - 2, 2 * i - 1, 2 * i, 2 * i - 1, 2 * i + 1, 2 * i);
  });
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('aSea', new THREE.Float32BufferAttribute(nrm, 2));
  geo.setAttribute('aSide', new THREE.Float32BufferAttribute(side, 1));
  geo.setAttribute('aAlong', new THREE.Float32BufferAttribute(along, 1));
  geo.setIndex(idx);
  const mat = new THREE.MeshBasicMaterial({ color: 0xf4fbff, transparent: true, depthWrite: false, side: THREE.DoubleSide });
  mat.onBeforeCompile = sh => {
    sh.uniforms.uTime = uniforms.uTime;
    sh.uniforms.uSet = { value: set / SETS };
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>
        attribute vec2 aSea; attribute float aSide; attribute float aAlong;
        uniform float uTime; uniform float uSet; varying float vAlpha;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        float f = fract(uTime / ${PERIOD.toFixed(1)} + uSet + sin(aAlong * 0.031) * 0.06);
        float d = ${FAR.toFixed(1)} - ${(FAR + 1).toFixed(1)} * (0.7 * f + 0.3 * f * f);
        transformed.xz += aSea * (d + aSide * mix(2.5, 9.0, f));
        vAlpha = smoothstep(0.0, 0.25, f) * (1.0 - smoothstep(0.82, 1.0, f)) * mix(1.0, 0.25, aSide) * (0.8 + 0.2 * sin(aAlong * 0.4 + f * 9.0));`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vAlpha;')
      .replace('#include <alphamap_fragment>', '#include <alphamap_fragment>\ndiffuseColor.a *= vAlpha;');
  };
  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  mesh.renderOrder = 2;
  return mesh;
}

function swashMesh(chain, seaY, uniforms) {
  const mesh = waveMesh(chain, seaY, 0, uniforms);
  mesh.material.onBeforeCompile = sh => {
    sh.uniforms.uTime = uniforms.uTime;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>
        attribute vec2 aSea; attribute float aSide; attribute float aAlong; uniform float uTime; varying float vAlpha;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        float surge = 0.5 + 0.5 * sin(uTime * 6.2832 / ${(PERIOD / SETS).toFixed(2)} + aAlong * 0.02);
        transformed.xz += aSea * (mix(3.0, -1.5, surge) + aSide * 4.0);
        transformed.y += 0.02;
        vAlpha = mix(0.85, 0.2, aSide);`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vAlpha;')
      .replace('#include <alphamap_fragment>', '#include <alphamap_fragment>\ndiffuseColor.a *= vAlpha;');
  };
  return mesh;
}

function surferModel(suit, boardColour) {
  const g = new THREE.Group(), rubber = lambert(suit), skin = lambert(0xd9a77c);
  const board = part(new THREE.BoxGeometry(0.5, 0.07, 2.1), lambert(boardColour), 0, 0.04, 0);
  const rider = new THREE.Group();
  rider.add(part(new THREE.BoxGeometry(0.34, 0.55, 0.2), rubber, 0, 1.05, 0));
  rider.add(part(new THREE.SphereGeometry(0.12, 8, 6), skin, 0, 1.45, 0));
  for (const s of [-1, 1]) {
    rider.add(part(new THREE.BoxGeometry(0.13, 0.75, 0.14), rubber, s * 0.1, 0.42, 0));
    const arm = part(new THREE.BoxGeometry(0.6, 0.09, 0.09).translate(s * 0.3, 0, 0), rubber, s * 0.17, 1.25, 0);
    rider.add(arm);
  }
  g.add(board, rider);
  return { g, rider };
}

function gullModel() {
  const white = lambert(0xf3f3ef), grey = lambert(0xa9adb3), tip = lambert(0x222222), beak = lambert(0xf0b52e), leg = lambert(0xd8763a);
  const g = new THREE.Group();
  const body = part(new THREE.SphereGeometry(1, 10, 8), white, 0, 0.2, 0);
  body.scale.set(0.11, 0.1, 0.24);
  const back = part(new THREE.SphereGeometry(1, 8, 6), grey, 0, 0.25, 0.04);
  back.scale.set(0.1, 0.06, 0.2);
  const head = part(new THREE.SphereGeometry(0.075, 8, 6), white, 0, 0.32, -0.2);
  head.add(part(new THREE.ConeGeometry(0.02, 0.09, 5).rotateX(-Math.PI / 2), beak, 0, -0.01, -0.09));
  const tail = part(new THREE.BoxGeometry(0.1, 0.02, 0.12), tip, 0, 0.23, 0.26);
  const legs = [-1, 1].map(s => part(new THREE.CylinderGeometry(0.01, 0.01, 0.12, 4), leg, s * 0.04, 0.06, 0));
  const wings = [-1, 1].map(s => {
    const w = new THREE.Group();
    w.position.set(s * 0.08, 0.26, 0);
    w.add(part(new THREE.BoxGeometry(0.42, 0.015, 0.2), grey, s * 0.21, 0, 0), part(new THREE.BoxGeometry(0.14, 0.016, 0.16), tip, s * 0.48, 0, 0.01));
    return w;
  });
  g.add(body, back, head, tail, ...legs, ...wings);
  return { g, head, wings, legs };
}

export class Beach {
  constructor(root, data, ground) {
    this.ground = ground;
    this.uniforms = { uTime: { value: 0 } };
    this.surfers = [];
    this.gulls = [];
    this.spots = [];
    const sand = (x, z) => ground.inside(x, z) && ground.materials[ground.surface[Math.floor(z) * ground.W + Math.floor(x)]] === 'sand';
    const rng = mulberry(5);
    for (const raw of data.surf || []) {
      const chain = smooth(raw, 4);
      const ys = chain.map(([x, z, nx, nz]) => ground.heightAt(x + nx * 25, z + nz * 25)).sort((a, b) => a - b);
      const seaY = ys[ys.length >> 1] + 0.06;
      for (let s = 0; s < SETS; s++) root.add(waveMesh(chain, seaY, s, this.uniforms));
      root.add(swashMesh(chain, seaY, this.uniforms));
      let run = 0;
      const along = chain.map((p, i) => (run += i ? Math.hypot(p[0] - chain[i - 1][0], p[1] - chain[i - 1][1]) : 0));
      for (let k = 0; k < Math.min(5, Math.floor(chain.length / 30)); k++) {
        const m = surferModel([0x15171a, 0x1d2b4a, 0x222222][k % 3], [0xf5f2e8, 0xf2c94c, 0x3fa7d6, 0xe8604c][k % 4]);
        root.add(m.g);
        this.surfers.push({ ...m, chain, along, seaY, i: Math.floor(rng() * chain.length), d: 47 + rng() * 5, mode: 'wait', timer: rng() * 8, set: k % SETS, t: rng() * 10 });
      }
      for (let i = 0; i < chain.length; i += 3) {
        const [x, z, nx, nz] = chain[i];
        for (const back of [10, 18, 28]) if (sand(x - nx * back, z - nz * back)) this.spots.push([x - nx * back, z - nz * back]);
      }
    }
    // Flocks of gulls on the sand, and a few always wheeling overhead.
    const flocks = Math.min(14, Math.floor(this.spots.length / 8));
    for (let f = 0; f < flocks; f++) {
      const [fx, fz] = this.spots[Math.floor(rng() * this.spots.length)];
      for (let k = 0; k < 5 + Math.floor(rng() * 4); k++) {
        const m = gullModel(), soaring = k === 0 && f % 2 === 0;
        m.g.scale.setScalar(1.8);
        root.add(m.g);
        this.gulls.push({ ...m, x: fx + rng() * 6 - 3, z: fz + rng() * 6 - 3, y: 0, heading: rng() * 6.28, t: rng() * 10,
          mode: soaring ? 'fly' : 'stand', timer: soaring ? 1e9 : rng() * 5, centre: [fx, fz], r: 15 + rng() * 25, alt: soaring ? 18 + rng() * 10 : 0, spin: rng() < 0.5 ? 1 : -1 });
      }
    }
  }

  // Returns the gulls that took off, for their cries.
  update(dt, cars) {
    const time = (this.uniforms.uTime.value += dt);
    const g = this.ground, startled = [];
    for (const s of this.surfers) this.surfer(s, dt, time);
    for (const b of this.gulls) {
      b.t += dt;
      const ground = g.heightAt(b.x, b.z);
      if (b.mode === 'stand') {
        const near = cars.find(c => Math.hypot(c.x - b.x, c.z - b.z) < SCARE + c.speed * 0.4);
        if (near) {
          b.mode = 'fly';
          b.timer = 8 + Math.random() * 8;
          b.centre = [b.x + (b.x - near.x) * 0.8, b.z + (b.z - near.z) * 0.8];
          b.r = 10 + Math.random() * 15;
          b.alt = 6 + Math.random() * 8;
          b.heading = Math.atan2(b.x - near.x, -(b.z - near.z));
          startled.push(b);
        } else if ((b.timer -= dt) < 0) {
          b.timer = 2 + Math.random() * 5;
          b.heading += (Math.random() - 0.5) * 2;
        }
        b.y = ground;
      } else if (b.mode === 'fly') {
        // Circle round the centre, climbing to the cruising height, then come down on the sand.
        const [cx, cz] = b.centre, a = Math.atan2(b.x - cx, b.z - cz) + b.spin * dt * 9 / b.r;
        const tx = cx + Math.sin(a) * b.r, tz = cz + Math.cos(a) * b.r;
        b.heading = Math.atan2(tx - b.x, -(tz - b.z));
        const step = Math.min(1, dt * 3);
        b.x += (tx - b.x) * step;
        b.z += (tz - b.z) * step;
        b.y += (ground + b.alt - b.y) * Math.min(1, dt * 1.2);
        if ((b.timer -= dt) < 0) {
          b.mode = 'land';
          b.target = this.spots[Math.floor(Math.random() * this.spots.length)];
        }
      } else {
        const [tx, tz] = b.target, dist = Math.hypot(tx - b.x, tz - b.z);
        b.heading = Math.atan2(tx - b.x, -(tz - b.z));
        const v = Math.min(dist, 8 * dt);
        b.x += (tx - b.x) / (dist || 1) * v;
        b.z += (tz - b.z) / (dist || 1) * v;
        b.y += (ground + Math.min(b.alt, dist * 0.4) - b.y) * Math.min(1, dt * 2);
        if (dist < 0.3 && b.y - ground < 0.3) { b.mode = 'stand'; b.timer = 3; }
      }
      const flying = b.mode !== 'stand', flap = flying && (b.mode === 'land' || Math.sin(b.t * 0.7) > -0.3);
      b.g.position.set(b.x, b.y, b.z);
      b.g.rotation.y = -b.heading;
      b.g.rotation.z = flying ? -b.spin * 0.35 : 0;
      for (const [i, w] of b.wings.entries()) {
        w.visible = flying;
        w.rotation.z = (i ? -1 : 1) * (flap ? Math.sin(b.t * 14) * 0.7 : 0.1);
      }
      for (const l of b.legs) l.visible = !flying;
      b.head.rotation.x = flying ? 0 : Math.max(0, Math.sin(b.t * 0.9)) * 0.6;
    }
    return startled;
  }

  surfer(s, dt, time) {
    s.t += dt;
    const wave = waveAt(time, s.set, s.along[Math.floor(s.i)]);
    let bob = Math.sin(s.t * 1.7) * 0.08, pose = 'sit';
    if (s.mode === 'wait') {
      if ((s.timer -= dt) < 0 && wave.f < 0.15) s.mode = 'ride';
    } else if (s.mode === 'ride') {
      s.d = wave.d - 1.5;
      s.i = Math.max(0, Math.min(s.chain.length - 1, s.i + (s.set ? 1 : -1) * dt * 0.5));
      pose = 'stand';
      bob = 0.05;
      if (wave.f > 0.72) { s.mode = 'paddle'; s.timer = 0; }
    } else {
      s.d += dt * 1.3;
      pose = 'lie';
      if (s.d > 47 + Math.random() * 5) { s.mode = 'wait'; s.timer = 3 + Math.random() * 10; }
    }
    const [x, z, nx, nz] = s.chain[Math.floor(s.i)];
    s.g.position.set(x + nx * s.d, s.seaY + bob, z + nz * s.d);
    const toShore = Math.atan2(nx, nz);
    s.g.rotation.y = pose === 'stand' ? toShore + (s.set ? 0.5 : -0.5) : pose === 'lie' ? toShore + Math.PI : toShore;
    s.rider.rotation.x = pose === 'lie' ? -Math.PI / 2 : 0;
    s.rider.rotation.y = pose === 'stand' ? Math.PI / 2 : 0;
    s.rider.position.y = pose === 'lie' ? 0.2 : pose === 'sit' ? -0.7 : 0;
    s.rider.position.z = pose === 'lie' ? 0.5 : 0;
  }
}

// Moving average along the line, so wave crests don't zig-zag with the map's cells.
function smooth(chain, r) {
  return chain.map((_, i) => {
    const near = chain.slice(Math.max(0, i - r), i + r + 1), n = near.length;
    const p = [0, 1, 2, 3].map(k => near.reduce((a, q) => a + q[k], 0) / n), len = Math.hypot(p[2], p[3]) || 1;
    return [p[0], p[1], p[2] / len, p[3] / len];
  });
}

function mulberry(a) {
  return () => {
    a |= 0; a = a + 0x6d2b79f5 | 0;
    let t = Math.imul(a ^ a >>> 15, 1 | a);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}

import * as THREE from 'three';
import { CFG } from './config.js';
import { fwd, right } from './sim.js';

export const PLAYER_COLOURS = [0x2f7bff, 0xff3b30];
export const PLAYER_LAYERS = [1, 2];
const TERRAIN_STEP = 2;

export function buildWorld(scene3, data, ground, groundTex) {
  scene3.background = new THREE.Color(0x9cc6ec);
  scene3.fog = new THREE.Fog(0xb4d2ec, 160, 700);
  scene3.add(new THREE.HemisphereLight(0xdcecff, 0x55603f, 1.6));
  const sun = new THREE.DirectionalLight(0xfff2dd, 2.2);
  sun.position.set(-0.5, 1, -0.3);
  scene3.add(sun);

  scene3.add(terrain(data, ground, groundTex));
  scene3.add(buildings(data));
  scene3.add(...trees(data, ground));
}

function terrain(data, ground, tex) {
  const nx = Math.floor(data.width / TERRAIN_STEP) + 1, nz = Math.floor(data.depth / TERRAIN_STEP) + 1;
  const pos = new Float32Array(nx * nz * 3), uv = new Float32Array(nx * nz * 2), idx = [];
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
    const x = Math.min(i * TERRAIN_STEP, data.width), z = Math.min(j * TERRAIN_STEP, data.depth), k = j * nx + i;
    pos.set([x, ground.heightAt(x, z), z], k * 3);
    uv.set([x / data.width, 1 - z / data.depth], k * 2);
    if (i < nx - 1 && j < nz - 1) idx.push(k, k + nx, k + 1, k + 1, k + nx, k + nx + 1);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return new THREE.Mesh(g, new THREE.MeshLambertMaterial({ map: tex }));
}

function buildings(data) {
  const pos = [], col = [];
  const c = new THREE.Color();
  const push = (p, colour) => { pos.push(...p); col.push(colour.r, colour.g, colour.b); };
  for (const b of data.buildings) {
    let ring = b.ring.map(([x, z]) => new THREE.Vector2(x, z));
    if (ring.length > 1 && ring[0].equals(ring[ring.length - 1])) ring = ring.slice(0, -1);
    if (ring.length < 3) continue;
    if (THREE.ShapeUtils.isClockWise(ring)) ring.reverse();
    const wall = new THREE.Color(b.wall), roof = new THREE.Color(b.roofColour);
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i], d = ring[(i + 1) % ring.length];
      // Slightly darker lower storey and a pale band under the eaves read as a building at a distance.
      const low = c.copy(wall).multiplyScalar(0.9).clone();
      for (const [y0, y1, colour] of [[b.base, b.roof - 0.4, low], [b.roof - 0.4, b.roof, wall.clone().lerp(new THREE.Color(1, 1, 1), 0.35)]]) {
        push([a.x, y0, a.y], colour); push([a.x, y1, a.y], colour); push([d.x, y1, d.y], colour);
        push([a.x, y0, a.y], colour); push([d.x, y1, d.y], colour); push([d.x, y0, d.y], colour);
      }
    }
    for (const [i, j, k] of THREE.ShapeUtils.triangulateShape(ring, [])) {
      for (const v of [ring[i], ring[k], ring[j]]) push([v.x, b.roof, v.y], roof);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.computeVertexNormals();
  return new THREE.Mesh(g, new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide }));
}

function trees(data, ground) {
  const n = data.trees.length;
  const trunk = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.22, 0.35, 1, 6).translate(0, 0.5, 0),
    new THREE.MeshLambertMaterial({ color: 0x6b5643 }), n);
  const crown = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, 1),
    new THREE.MeshLambertMaterial({ flatShading: true }), n);
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), c = new THREE.Color();
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  data.trees.forEach(([x, z, r, h], i) => {
    const y = ground.heightAt(x, z);
    q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), rnd() * 6.28);
    m.compose(new THREE.Vector3(x, y, z), q, new THREE.Vector3(1, h * 0.55, 1));
    trunk.setMatrixAt(i, m);
    m.compose(new THREE.Vector3(x, y + h * 0.62, z), q, new THREE.Vector3(r, h * 0.33, r));
    crown.setMatrixAt(i, m);
    crown.setColorAt(i, c.setHSL(0.24 + rnd() * 0.08, 0.3 + rnd() * 0.25, 0.22 + rnd() * 0.12));
  });
  return [trunk, crown];
}

export function buildCourse3d(scene3, race, ground) {
  const group = new THREE.Group();
  const post = new THREE.MeshLambertMaterial({ color: 0xeeeeee });
  const cps = race.course.checkpoints;
  cps.forEach((cp, i) => {
    const [rx, rz] = right(cp.heading), half = CFG.gateWidth / 2;
    const y = ground.heightAt(cp.x, cp.z);
    for (const s of [-1, 1]) {
      const p = new THREE.Mesh(new THREE.BoxGeometry(0.35, 5, 0.35), post);
      p.position.set(cp.x + rx * half * s, ground.heightAt(cp.x + rx * half * s, cp.z + rz * half * s) + 2.5, cp.z + rz * half * s);
      group.add(p);
    }
    const banner = new THREE.Mesh(new THREE.BoxGeometry(CFG.gateWidth, 1, 0.15),
      cp.finish ? new THREE.MeshBasicMaterial({ map: checkerTexture('START / FINISH') }) : new THREE.MeshLambertMaterial({ map: numberTexture(i + 1) }));
    banner.position.set(cp.x, y + 5.2, cp.z);
    banner.rotation.y = -cp.heading;
    group.add(banner);
  });
  group.add(startLine(race.course.start, ground));
  scene3.add(group);

  // One beacon per player at their next checkpoint, seen only by that player's camera.
  const beacons = PLAYER_COLOURS.map((colour, i) => {
    const m = new THREE.Mesh(new THREE.CylinderGeometry(3, 3, 60, 24, 1, true),
      new THREE.MeshBasicMaterial({ color: colour, transparent: true, opacity: 0.28, depthWrite: false, side: THREE.DoubleSide, fog: false }));
    m.layers.set(PLAYER_LAYERS[i]);
    scene3.add(m);
    return m;
  });
  return {
    update(cars) {
      cars.forEach((car, i) => {
        const cp = cps[Math.min(car.next, cps.length - 1)];
        beacons[i].visible = car.finishTime === null;
        beacons[i].position.set(cp.x, ground.heightAt(cp.x, cp.z) + 30, cp.z);
      });
    },
  };
}

function startLine(start, ground) {
  const w = CFG.gateWidth - 2, d = 1.6, g = new THREE.PlaneGeometry(w, d, 8, 2).rotateX(-Math.PI / 2);
  const p = g.attributes.position, [rx, rz] = right(start.heading), [fx, fz] = fwd(start.heading);
  for (let i = 0; i < p.count; i++) {
    const lx = p.getX(i), lz = p.getZ(i);
    const x = start.x + rx * lx - fx * lz, z = start.z + rz * lx - fz * lz;
    p.setXYZ(i, x, ground.heightAt(x, z) + 0.06, z);
  }
  g.computeVertexNormals();
  const tex = checkerTexture(null);
  tex.repeat.set(1, 1);
  return new THREE.Mesh(g, new THREE.MeshLambertMaterial({ map: tex, polygonOffset: true, polygonOffsetFactor: -2 }));
}

function checkerTexture(label) {
  const c = document.createElement('canvas');
  c.width = 512; c.height = 64;
  const x = c.getContext('2d');
  for (let i = 0; i < 32; i++) for (let j = 0; j < 4; j++) {
    x.fillStyle = (i + j) % 2 ? '#111' : '#f4f4f4';
    x.fillRect(i * 16, j * 16, 16, 16);
  }
  if (label) {
    x.fillStyle = 'rgba(0,0,0,.65)';
    x.fillRect(150, 10, 212, 44);
    x.fillStyle = '#fff';
    x.font = 'bold 28px system-ui';
    x.textAlign = 'center';
    x.fillText(label, 256, 42);
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function numberTexture(n) {
  const c = document.createElement('canvas');
  c.width = 256; c.height = 32;
  const x = c.getContext('2d');
  x.fillStyle = '#f2c230';
  x.fillRect(0, 0, 256, 32);
  x.fillStyle = '#222';
  x.font = 'bold 24px system-ui';
  x.textAlign = 'center';
  x.fillText(`CHECKPOINT ${n}`, 128, 25);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export class CarModel {
  constructor(scene3, colour) {
    this.colour = new THREE.Color(colour);
    this.body = new THREE.MeshLambertMaterial({ color: this.colour.clone() });
    const dark = new THREE.MeshLambertMaterial({ color: 0x1c1c1f });
    const glass = new THREE.MeshLambertMaterial({ color: 0x223344 });
    const g = new THREE.Group();
    const add = (geo, mat, x, y, z) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); g.add(m); return m; };
    add(new THREE.BoxGeometry(1.9, 0.55, 4.2), this.body, 0, 0.62, 0);
    add(new THREE.BoxGeometry(1.62, 0.5, 2.0), this.body, 0, 1.12, 0.25);
    add(new THREE.BoxGeometry(1.66, 0.38, 1.7), glass, 0, 1.12, 0.25);
    add(new THREE.BoxGeometry(1.94, 0.12, 0.5), dark, 0, 0.45, -2.0);
    add(new THREE.BoxGeometry(0.4, 0.15, 0.06), new THREE.MeshBasicMaterial({ color: 0xfff6d0 }), -0.6, 0.72, -2.11);
    add(new THREE.BoxGeometry(0.4, 0.15, 0.06), new THREE.MeshBasicMaterial({ color: 0xfff6d0 }), 0.6, 0.72, -2.11);
    add(new THREE.BoxGeometry(0.4, 0.15, 0.06), new THREE.MeshBasicMaterial({ color: 0xc01010 }), -0.6, 0.72, 2.11);
    add(new THREE.BoxGeometry(0.4, 0.15, 0.06), new THREE.MeshBasicMaterial({ color: 0xc01010 }), 0.6, 0.72, 2.11);
    add(new THREE.BoxGeometry(1.9, 0.06, 0.6), new THREE.MeshLambertMaterial({ color: 0xffffff }), 0, 1.38, 0.25);
    const wheel = new THREE.CylinderGeometry(0.36, 0.36, 0.3, 12).rotateZ(Math.PI / 2);
    for (const [x, z] of [[-0.9, -1.35], [0.9, -1.35], [-0.9, 1.35], [0.9, 1.35]]) add(wheel, dark, x, 0.36, z);
    const shadow = new THREE.Mesh(new THREE.PlaneGeometry(2.4, 4.8).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.32, depthWrite: false }));
    shadow.position.y = 0.04;
    g.add(shadow);
    this.group = g;
    scene3.add(g);
  }

  update(car) {
    const g = this.group;
    g.position.set(car.x, car.y, car.z);
    g.rotation.set(0, 0, 0);
    g.rotateY(-car.heading);
    g.rotateX(car.pitch);
    g.rotateZ(car.roll);
    const wear = car.wrecked > 0 ? 1 : 1 - car.health / 100;
    this.body.color.copy(this.colour).lerp(new THREE.Color(0x2a2522), wear * 0.75);
  }
}

/** Soft sprites for smoke, fire and sparks. */
export class Particles {
  constructor(scene3, max = 400) {
    const c = document.createElement('canvas');
    c.width = c.height = 64;
    const x = c.getContext('2d'), grd = x.createRadialGradient(32, 32, 0, 32, 32, 32);
    grd.addColorStop(0, 'rgba(255,255,255,1)');
    grd.addColorStop(1, 'rgba(255,255,255,0)');
    x.fillStyle = grd;
    x.fillRect(0, 0, 64, 64);
    const tex = new THREE.CanvasTexture(c);
    this.pool = [];
    for (let i = 0; i < max; i++) {
      const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false }));
      s.visible = false;
      scene3.add(s);
      this.pool.push({ s, life: 0 });
    }
    this.cursor = 0;
  }

  emit(x, y, z, kind) {
    const p = this.pool[this.cursor = (this.cursor + 1) % this.pool.length];
    const look = {
      smoke: [0x555555, 2.2, 0.7, 1.4], fire: [0xff7a1a, 0.9, 1.0, 2.6], spark: [0xffe066, 0.8, 0.45, 4],
      dust: [0xb8a88a, 1.6, 0.5, 0.8],
    }[kind];
    p.s.material.color.setHex(look[0]);
    p.s.material.blending = kind === 'fire' || kind === 'spark' ? THREE.AdditiveBlending : THREE.NormalBlending;
    p.s.position.set(x, y, z);
    p.life = p.max = look[1];
    p.grow = look[3];
    p.alpha = look[2];
    p.v = [(Math.random() - 0.5) * 2, kind === 'spark' ? 3 + Math.random() * 3 : 1.5 + Math.random(), (Math.random() - 0.5) * 2];
    p.s.visible = true;
  }

  update(dt) {
    for (const p of this.pool) {
      if (p.life <= 0) continue;
      p.life -= dt;
      const t = 1 - p.life / p.max;
      p.s.position.x += p.v[0] * dt;
      p.s.position.y += p.v[1] * dt;
      p.s.position.z += p.v[2] * dt;
      p.s.scale.setScalar(0.4 + p.grow * t);
      p.s.material.opacity = p.alpha * (1 - t);
      if (p.life <= 0) p.s.visible = false;
    }
  }
}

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

// Brush turkeys that wander a reserve and scatter from fast cars.
export class Critters {
  constructor(root, data, ground) {
    this.ground = ground;
    this.birds = [];
    for (const group of data.critters || []) {
      if (group.kind !== 'bush_turkey' || group.ring.length < 3) continue;
      for (let i = 0; i < group.count; i++) {
        const [x, z] = randomPoint(group.ring, ground);
        const m = turkeyModel();
        root.add(m.g);
        this.birds.push({ ...m, ring: group.ring, x, z, y: 0, heading: Math.random() * 6.28, mode: 'peck', timer: Math.random() * 3, target: null, t: Math.random() * 10, hop: 0 });
      }
    }
  }

  // Returns the birds that were startled this frame.
  update(dt, cars) {
    const startled = [];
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

import * as THREE from 'three';

const COUNT = 26, WALK = [1.0, 1.5], RUN = 4.2, LOOK = 32, DODGE = 6, WARN = 2.5, CLEAR = 4.5;
const SHIRTS = [0x2b5fa8, 0xc23b3b, 0xf2f2f2, 0x2e7d4f, 0xf0b429, 0x6b4c9a, 0x222222, 0xe07b39, 0x77a6c9];
const PANTS = [0x2a3446, 0x1b1b1b, 0x6b5a45, 0x3e5f8a, 0x8a8a8a];
const SKIN = [0xf1c9a5, 0xd9a47a, 0xa86b45, 0x6e4529, 0xe8b98f];
const HAIR = [0x2b1d14, 0x5a3a22, 0xc9a25c, 0x111111, 0x9c9c9c];

let seed = 99;
const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
const pick = a => a[Math.floor(rnd() * a.length)];

// A footpath as evenly spaced points with running distance.
function track(line) {
  const pts = [], d = [0];
  for (let i = 1; i < line.length; i++) {
    const [x0, z0] = line[i - 1], [x1, z1] = line[i], L = Math.hypot(x1 - x0, z1 - z0), n = Math.max(1, Math.round(L));
    for (let k = 0; k < n; k++) pts.push([x0 + (x1 - x0) * k / n, z0 + (z1 - z0) * k / n]);
  }
  pts.push(line[line.length - 1]);
  for (let i = 1; i < pts.length; i++) d.push(d[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
  return { pts, d, len: d[d.length - 1] };
}

function at(t, s) {
  s = Math.max(0, Math.min(t.len, s));
  let i = 1;
  while (i < t.d.length - 1 && t.d[i] < s) i++;
  const k = (s - t.d[i - 1]) / ((t.d[i] - t.d[i - 1]) || 1), [x0, z0] = t.pts[i - 1], [x1, z1] = t.pts[i];
  return [x0 + (x1 - x0) * k, z0 + (z1 - z0) * k];
}

// Spots where a footpath faces another across a road, for crossing.
function crossings(tracks, ground) {
  const out = tracks.map(() => []);
  tracks.forEach((a, ai) => {
    for (let s = 5; s < a.len - 5; s += 12) {
      const [x, z] = at(a, s);
      let best = null;
      tracks.forEach((b, bi) => {
        if (bi === ai) return;
        for (let i = 0; i < b.pts.length; i += 2) {
          const [bx, bz] = b.pts[i], d = Math.hypot(bx - x, bz - z);
          if (d > 8 && d < 17 && (!best || d < best.d) && ground.isRoad((x + bx) / 2, (z + bz) / 2)) best = { d, bi, bs: b.d[i] };
        }
      });
      if (best) out[ai].push({ s, to: best.bi, toS: best.bs });
    }
  });
  return out;
}

function personModel(look = {}) {
  const mat = c => new THREE.MeshLambertMaterial({ color: c });
  const shirt = mat(look.shirt ?? pick(SHIRTS)), pants = mat(look.pants ?? pick(PANTS)), skin = mat(look.skin ?? pick(SKIN)), hair = mat(look.hair ?? pick(HAIR));
  const g = new THREE.Group(), h = look.h ?? 0.9 + rnd() * 0.2;
  const legs = [-0.1, 0.1].map(x => {
    const l = new THREE.Mesh(new THREE.BoxGeometry(0.13, 0.8, 0.14).translate(0, -0.4, 0), pants);
    l.position.set(x, 0.82 * h, 0);
    return l;
  });
  const body = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.62, 0.24), shirt);
  body.position.y = 1.12 * h;
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.13, 10, 8), skin);
  head.position.y = 1.58 * h;
  const top = new THREE.Mesh(new THREE.SphereGeometry(0.135, 10, 6, 0, Math.PI * 2, 0, Math.PI / 2), hair);
  top.position.y = 1.6 * h;
  const arms = [-1, 1].map(s => {
    const a = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.6, 0.11).translate(0, -0.3, 0), shirt);
    a.position.set(s * 0.27, 1.4 * h, 0);
    return a;
  });
  g.add(...legs, body, head, top, ...arms);
  return { g, legs, arms };
}

// People who stroll the footpaths, now and then cross the road, and get out of the way of cars.
export class People {
  constructor(root, data, ground) {
    this.ground = ground;
    this.people = [];
    const lines = (data.footpaths || []).filter(l => l.length > 1);
    if (!lines.length) return;
    this.tracks = lines.map(track).filter(t => t.len > 15);
    this.cross = crossings(this.tracks, ground);
    const total = this.tracks.reduce((a, t) => a + t.len, 0);
    for (let i = 0; i < COUNT; i++) {
      let r = rnd() * total, ti = 0;
      while (r > this.tracks[ti].len) r -= this.tracks[ti++].len;
      const m = personModel();
      root.add(m.g);
      const p = { ...m, ti, s: r, dir: rnd() < 0.5 ? 1 : -1, pace: WALK[0] + rnd() * (WALK[1] - WALK[0]),
        mode: 'walk', x: 0, z: 0, heading: 0, t: rnd() * 10, hop: 0, wait: 0, lastCross: -1 };
      [p.x, p.z] = at(this.tracks[ti], r);
      this.people.push(p);
    }
  }

  carNear(cars, x, z, radius, moving = 3) {
    for (const c of cars) if (c.speed > moving && Math.hypot(c.x - x, c.z - z) < radius) return c;
    return null;
  }

  // A car that will pass within CLEAR metres in the next WARN seconds, with its miss distance and side.
  incoming(p, cars) {
    let best = null;
    for (const c of cars) {
      if (c.speed < 5) continue;
      const rx = p.x - c.x, rz = p.z - c.z, t = (rx * c.vx + rz * c.vz) / (c.speed * c.speed);
      if (t <= 0 || t > WARN) continue;
      const cross = (rx * c.vz - rz * c.vx) / c.speed, miss = Math.abs(cross);
      if (miss < CLEAR - 1 && (!best || t < best.t)) best = { c, t, miss, side: cross >= 0 ? -1 : 1 };
    }
    return best;
  }

  // Returns people who had a close call this frame.
  update(dt, cars) {
    const jumped = [];
    for (const p of this.people) {
      p.t += dt;
      const seen = p.mode === 'dodge' || p.mode === 'flee' ? null : this.incoming(p, cars);
      if (seen) {
        const { c, miss } = seen, sx = -c.vz / c.speed, sz = c.vx / c.speed;
        let side = seen.side;
        const far = CLEAR + 1 - miss, free = s => !this.ground.blocked(p.x + sx * s * far, p.z + sz * s * far);
        if (!free(side) && free(-side) && miss < 1) side = -side;
        p.mode = 'flee';
        p.hop = 0;
        p.fleeTo = [p.x + sx * side * far, p.z + sz * side * far];
        if (miss < 1.2) { p.scaredBy = c; jumped.push(p); }
      }
      const threat = cars.find(c => {
        const rx = p.x - c.x, rz = p.z - c.z, d = Math.hypot(rx, rz);
        return c.speed > 3 && d < DODGE && (rx * c.vx + rz * c.vz) / (d * c.speed || 1) > 0.3;
      });
      if (threat && p.mode !== 'dodge') {
        const s = Math.hypot(threat.vx, threat.vz) || 1, sx = -threat.vz / s, sz = threat.vx / s;
        const side = (p.x - threat.x) * sx + (p.z - threat.z) * sz >= 0 ? 1 : -1;
        p.mode = 'dodge';
        p.scaredBy = threat;
        p.hop = 0;
        p.from = [p.x, p.z];
        p.dodgeTo = [p.x + sx * side * 3.2, p.z + sz * side * 3.2];
        jumped.push(p);
      }
      let speed = 0;
      if (p.mode === 'flee') {
        p.hop += dt;
        const dx = p.fleeTo[0] - p.x, dz = p.fleeTo[1] - p.z, d = Math.hypot(dx, dz);
        speed = RUN * 1.25;
        if (d > 0.2) {
          const step = Math.min(d, speed * dt), nx = p.x + dx / d * step, nz = p.z + dz / d * step;
          p.heading = Math.atan2(dx, -dz);
          if (!this.ground.blocked(nx, nz)) { p.x = nx; p.z = nz; }
        }
        if (d <= 0.2 || p.hop > 2.5) this.rejoin(p);
      } else if (p.mode === 'dodge') {
        p.hop += dt;
        const k = Math.min(1, p.hop / 0.45);
        p.x = p.from[0] + (p.dodgeTo[0] - p.from[0]) * k;
        p.z = p.from[1] + (p.dodgeTo[1] - p.from[1]) * k;
        speed = RUN;
        if (p.hop > 1.2) this.rejoin(p);
      } else if (p.mode === 'wait') {
        p.wait -= dt;
        if (!this.carNear(cars, p.x, p.z, LOOK) && p.wait <= 0) p.mode = 'cross';
      } else if (p.mode === 'cross') {
        const [tx, tz] = at(this.tracks[p.crossTo.to], p.crossTo.toS);
        const dx = tx - p.x, dz = tz - p.z, d = Math.hypot(dx, dz);
        speed = this.carNear(cars, p.x, p.z, 25) ? RUN : p.pace * 1.3;
        if (d < 0.3) {
          p.ti = p.crossTo.to;
          p.s = p.crossTo.toS;
          p.lastCross = p.t;
          p.mode = 'walk';
        } else {
          p.heading = Math.atan2(dx, -dz);
          p.x += dx / d * speed * dt;
          p.z += dz / d * speed * dt;
        }
      } else {
        const t = this.tracks[p.ti];
        speed = p.pace;
        p.s += p.dir * speed * dt;
        if (p.s <= 0 || p.s >= t.len) { p.dir = -p.dir; p.s = Math.max(0, Math.min(t.len, p.s)); }
        const [x, z] = at(t, p.s), [ax, az] = at(t, p.s + p.dir * 0.5);
        p.x = x; p.z = z;
        p.heading = Math.atan2(ax - x, -(az - z));
        const spot = this.cross[p.ti].find(c => Math.abs(c.s - p.s) < 0.6);
        // One roll per crossing spot passed, then a cooldown after each crossing.
        if (spot && spot !== p.lastSpot && p.t - p.lastCross > 45 && rnd() < 0.25) {
          p.mode = 'wait';
          p.wait = 0.8 + rnd();
          p.crossTo = spot;
          p.lastCross = p.t;
        }
        p.lastSpot = spot || p.lastSpot;
      }
      this.pose(p, speed);
    }
    return jumped;
  }

  rejoin(p) {
    let best = null;
    this.tracks.forEach((t, ti) => {
      for (let i = 0; i < t.pts.length; i += 2) {
        const d = Math.hypot(t.pts[i][0] - p.x, t.pts[i][1] - p.z);
        if (!best || d < best.d) best = { d, ti, s: t.d[i] };
      }
    });
    p.mode = 'cross';
    p.crossTo = { to: best.ti, toS: best.s };
  }

  pose(p, speed) {
    const jump = p.mode === 'dodge' && p.hop < 0.45 ? Math.sin(Math.PI * p.hop / 0.45) * 0.5 : 0;
    p.g.position.set(p.x, this.ground.heightAt(p.x, p.z) + jump, p.z);
    p.g.rotation.y = -p.heading;
    const swing = speed > 0 ? Math.sin(p.t * (speed > 2 ? 11 : 6.5)) * (speed > 2 ? 0.8 : 0.45) : 0;
    p.legs[0].rotation.x = swing;
    p.legs[1].rotation.x = -swing;
    p.arms[0].rotation.x = -swing * 0.8;
    p.arms[1].rotation.x = swing * 0.8;
  }
}

// A player out of their car, in a T-shirt of their colour: walks, runs, and swims with arm strokes.
export class Walker {
  constructor(scene, colour) {
    const m = personModel({ shirt: colour, pants: 0x2a3446, skin: 0xe8b98f, hair: 0x5a3a22, h: 0.95 });
    Object.assign(this, m);
    m.g.traverse(o => { if (o.isMesh) o.castShadow = true; });
    m.g.visible = false;
    m.g.rotation.order = 'YXZ';
    scene.add(m.g);
  }

  update(f) {
    this.g.visible = !!f;
    if (!f) return;
    const t = f.t || 0, speed = Math.abs(f.speed);
    this.g.position.set(f.x, f.y - (f.swim ? 0.6 : 0), f.z);
    this.g.rotation.y = -f.heading;
    this.g.rotation.x = f.swim ? -1 : f.pitch || 0;
    this.arms[0].rotation.z = this.arms[1].rotation.z = 0;
    if (f.play && f.pose !== 'stand') {
      const step = speed ? Math.sin(t * 7) : 0;
      if (f.pose === 'balance' || f.pose === 'jump') {
        const out = f.pose === 'balance' ? 1.4 : 2.6;
        this.arms[0].rotation.set(0, 0, -out + Math.sin(t * 3) * 0.15);
        this.arms[1].rotation.set(0, 0, out + Math.sin(t * 3 + 1) * 0.15);
        this.legs[0].rotation.x = f.pose === 'balance' ? step * 0.35 : 0.2;
        this.legs[1].rotation.x = f.pose === 'balance' ? -step * 0.35 : 0.2;
        return;
      }
      if (f.pose === 'sit') {
        this.legs.forEach(l => (l.rotation.x = 1.45));
        this.arms.forEach(a => (a.rotation.x = 2.7));
      } else if (f.pose === 'climb') {
        this.arms[0].rotation.x = Math.PI - 0.3 + step * 0.4;
        this.arms[1].rotation.x = Math.PI - 0.3 - step * 0.4;
        this.legs[0].rotation.x = 0.5 + step * 0.4;
        this.legs[1].rotation.x = 0.5 - step * 0.4;
      } else if (f.pose === 'crawl') {
        this.g.rotation.x = -1.35;
        this.arms[0].rotation.x = 1.35 + step * 0.4;
        this.arms[1].rotation.x = 1.35 - step * 0.4;
        this.legs[0].rotation.x = 1.6 - step * 0.3;
        this.legs[1].rotation.x = 1.6 + step * 0.3;
      }
      return;
    }
    if (f.swim) {
      const a = t * (f.running ? 7 : 4.5);
      this.arms[0].rotation.x = a;
      this.arms[1].rotation.x = a + Math.PI;
      this.legs[0].rotation.x = Math.sin(t * 9) * 0.3;
      this.legs[1].rotation.x = -Math.sin(t * 9) * 0.3;
      return;
    }
    const run = speed > 3, swing = speed > 0.2 ? Math.sin(t * (run ? 11 : 7)) * (run ? 0.8 : 0.45) : 0;
    this.legs[0].rotation.x = swing;
    this.legs[1].rotation.x = -swing;
    this.arms[0].rotation.x = -swing * 0.8;
    this.arms[1].rotation.x = swing * 0.8;
  }
}

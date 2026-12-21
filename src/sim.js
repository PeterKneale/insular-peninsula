// Race rules and car physics; no rendering, so it runs in Node for tests.
import { CFG, carSpec, SURFACES, SURFACE_OF } from './config.js';
import { NPC_WRECK_TIME, RoadGraph, TRAFFIC, driveNpc, spawnTraffic } from './traffic.js';
import { Playground, RIDES } from './play.js';

// Heading h: 0 faces north (-z), increasing clockwise. Forward is (sin h, -cos h).
export const fwd = h => [Math.sin(h), -Math.cos(h)];
export const right = h => [Math.cos(h), Math.sin(h)];
export const FENCE = 5;

// Fence runs cut into panels about 2.4 m long; the renderer cuts them the same way.
export function fencePanels(fences) {
  const out = [];
  fences.forEach((f, fence) => {
    for (const [[x0, z0], [x1, z1]] of f.runs) {
      const n = Math.max(1, Math.round(Math.hypot(x1 - x0, z1 - z0) / 2.4));
      for (let k = 0; k < n; k++) {
        out.push({ fence, a: [x0 + (x1 - x0) * k / n, z0 + (z1 - z0) * k / n], b: [x0 + (x1 - x0) * (k + 1) / n, z0 + (z1 - z0) * (k + 1) / n] });
      }
    }
  });
  return out;
}
const wrap = a => Math.atan2(Math.sin(a), Math.cos(a));

export class Ground {
  constructor(scene, height, surface, solid) {
    this.W = scene.width;
    this.D = scene.depth;
    this.height = height;
    // Heights are sampled every `step` metres at cell centres.
    this.step = scene.height_step || 1;
    [this.HW, this.HD] = scene.height_size || [this.W, this.D];
    this.surface = surface;
    this.solid = solid;
    this.materials = scene.materials;
  }

  heightAt(x, z) {
    const fx = Math.min(Math.max((x - 0.5) / this.step, 0), this.HW - 1.001);
    const fz = Math.min(Math.max((z - 0.5) / this.step, 0), this.HD - 1.001);
    const i = Math.floor(fx), j = Math.floor(fz), u = fx - i, v = fz - j;
    const W = this.HW, h = this.height;
    const a = h[j * W + i], b = h[j * W + i + 1], c = h[(j + 1) * W + i], d = h[(j + 1) * W + i + 1];
    return (1 - v) * ((1 - u) * a + u * b) + v * ((1 - u) * c + u * d);
  }

  inside(x, z) {
    return x >= 0 && z >= 0 && x < this.W && z < this.D;
  }

  surfaceAt(x, z) {
    if (!this.inside(x, z)) return SURFACES.rough;
    const name = this.materials[this.surface[Math.floor(z) * this.W + Math.floor(x)]];
    return SURFACES[SURFACE_OF[name] ?? 'soft'];
  }

  isWater(x, z) {
    return this.inside(x, z) && this.materials[this.surface[Math.floor(z) * this.W + Math.floor(x)]] === 'water';
  }

  isRoad(x, z) {
    return this.inside(x, z) && this.materials[this.surface[Math.floor(z) * this.W + Math.floor(x)]] === 'asphalt';
  }

  // Road medians (solid value 4) are low kerbs you can drive over.
  blocked(x, z) {
    if (!this.inside(x, z)) return true;
    const s = this.solid[Math.floor(z) * this.W + Math.floor(x)];
    return s !== 0 && s !== 4;
  }

  kerbAt(x, z) {
    return this.inside(x, z) && this.solid[Math.floor(z) * this.W + Math.floor(x)] === 4;
  }
}

/** Moves a point to the middle of the nearest road, measured across the direction of travel. */
export function snapToRoad(ground, x, z, heading, reach = 16) {
  let best = null;
  for (let r = 0; r <= reach && !best; r += 0.5) {
    for (let a = 0; a < 16; a++) {
      const px = x + r * Math.cos(a * Math.PI / 8), pz = z + r * Math.sin(a * Math.PI / 8);
      if (ground.isRoad(px, pz)) { best = [px, pz]; break; }
    }
    if (r === 0 && ground.isRoad(x, z)) best = [x, z];
  }
  if (!best) return [x, z];
  const [rx, rz] = right(heading);
  let lo = 0, hi = 0;
  while (lo > -12 && ground.isRoad(best[0] + rx * (lo - 0.5), best[1] + rz * (lo - 0.5))) lo -= 0.5;
  while (hi < 12 && ground.isRoad(best[0] + rx * (hi + 0.5), best[1] + rz * (hi + 0.5))) hi += 0.5;
  const mid = (lo + hi) / 2;
  return [best[0] + rx * mid, best[1] + rz * mid];
}

/** Start line and ordered checkpoints along a track; the last checkpoint is the finish at the start line. */
export function buildCourse(scene, ground, track = 0) {
  const raw = scene.tracks?.[track]?.path || scene.drive_path;
  const path = raw.map((p, i) => {
    const q = raw[Math.min(i + 1, raw.length - 1)], o = raw[Math.max(i - 1, 0)];
    return snapToRoad(ground, p[0], p[1], Math.atan2(q[0] - o[0], -(q[1] - o[1])));
  });
  const along = [0];
  for (let i = 1; i < path.length; i++) {
    along.push(along[i - 1] + Math.hypot(path[i][0] - path[i - 1][0], path[i][1] - path[i - 1][1]));
  }
  const pointAt = d => {
    let i = along.findIndex(a => a >= d);
    if (i <= 0) i = Math.max(1, i === -1 ? path.length - 1 : 1);
    const t = Math.min(Math.max((d - along[i - 1]) / Math.max(along[i] - along[i - 1], 1e-6), 0), 1);
    const [x0, z0] = path[i - 1], [x1, z1] = path[i];
    return { x: x0 + (x1 - x0) * t, z: z0 + (z1 - z0) * t, heading: Math.atan2(x1 - x0, -(z1 - z0)) };
  };
  const total = along[along.length - 1];
  const start = pointAt(CFG.startAlong);
  const checkpoints = [];
  for (let d = CFG.startAlong + CFG.checkpointSpacing; d < total - CFG.checkpointSpacing / 2; d += CFG.checkpointSpacing) {
    checkpoints.push(pointAt(d));
  }
  checkpoints.push({ ...start, finish: true });
  return { start, checkpoints, length: total - CFG.startAlong, path };
}

export class Car {
  constructor(id, x, z, heading, type = 'sedan') {
    this.id = id;
    this.spec = carSpec(type);
    this.place(x, z, heading);
    this.health = 100;
    this.next = 0;
    this.wrecked = 0;
    this.frozen = 0;
    this.finishTime = null;
    this.y = 0;
    this.pitch = 0;
    this.roll = 0;
    this.speed = 0;
    this.boostCharge = 1;
    this.boosting = 0;
    this.vy = 0;
    this.air = 0;
    this.groundY = undefined;
    this.rollAngle = 0;
    this.rollV = 0;
    this.upsideTime = 0;
    this.wanted = 0;
    this.busted = 0;
    this.foot = null;
  }

  place(x, z, heading) {
    this.x = x;
    this.z = z;
    this.heading = heading;
    this.vx = 0;
    this.vz = 0;
    this.vy = 0;
    this.air = 0;
    this.groundY = undefined;
    this.rollAngle = 0;
    this.rollV = 0;
    this.upsideTime = 0;
  }
}

export class Race {
  constructor(scene, ground, { traffic = 8 } = {}) {
    this.ground = ground;
    this.scene = scene;
    this.trafficCount = traffic;
    this.police = true;
    this.explore = false;
    this.graph = new RoadGraph(scene.roads || [], ground);
    this.graph.stops = this.graph.servedStops(scene.bus_stops || []);
    this.graph.lineStops = Object.fromEntries(TRAFFIC.lines.map(l => [l.type, this.graph.servedStops(scene.bus_lines?.find(b => b.ref === l.ref)?.stops || [])]));
    this.setTrees(scene.trees || []);
    this.setFences(scene.fences || []);
    this.setLetterboxes(scene.props || []);
    this.setPlayground(scene);
    this.setTrack(0);
  }

  setPlayground(scene) {
    for (const c of this.cars || []) if (c.foot?.play) this.getIn(c);
    this.playground = new Playground(scene, this.ground);
  }

  get tracks() {
    return this.scene.tracks?.length ? this.scene.tracks : [{ name: 'Race', path: this.scene.drive_path }];
  }

  setTrack(i) {
    this.track = (i + this.tracks.length) % this.tracks.length;
    this.course = buildCourse(this.scene, this.ground, this.track);
    this.graph.home = this.course.path.filter((_, k) => k % 4 === 0);
    this.reset();
  }

  // Trees are solid cells (value 2) until knocked down.
  setTrees(list) {
    const g = this.ground;
    this.trees = list.map(([x, z, , h]) => {
      const cell = Math.floor(z) * g.W + Math.floor(x);
      const max = CFG.treeHealthBase + CFG.treeHealthPerM * h;
      return { x, z, cell, max, health: max, fallen: false };
    });
    this.treeAt = new Map();
    this.trees.forEach((t, i) => { if (g.solid[t.cell] === 2) this.treeAt.set(t.cell, i); });
  }

  setFences(list) {
    const g = this.ground;
    this.fences = fencePanels(list).map(p => ({ ...p, cells: [], broken: false }));
    this.fenceAt = new Map();
    this.fences.forEach((p, i) => {
      const n = Math.ceil(Math.hypot(p.b[0] - p.a[0], p.b[1] - p.a[1]) / 0.25);
      for (let k = 0; k <= n; k++) {
        const x = p.a[0] + (p.b[0] - p.a[0]) * k / n, z = p.a[1] + (p.b[1] - p.a[1]) * k / n;
        if (!g.inside(x, z)) continue;
        const cell = Math.floor(z) * g.W + Math.floor(x);
        if (g.solid[cell] === FENCE && !this.fenceAt.has(cell)) {
          this.fenceAt.set(cell, i);
          p.cells.push(cell);
        }
      }
    });
  }

  // Letterboxes aren't solid: a car that touches one at speed sends it flying.
  setLetterboxes(props) {
    this.letterboxes = props.filter(p => p.kind === 'letterbox').map(p => ({ x: p.x, z: p.z, down: false }));
    this.boxAt = new Map();
    this.letterboxes.forEach((b, i) => {
      const k = `${Math.floor(b.x / 8)},${Math.floor(b.z / 8)}`;
      if (!this.boxAt.has(k)) this.boxAt.set(k, []);
      this.boxAt.get(k).push(i);
    });
  }

  knockLetterboxes(car) {
    if (car.speed < 1.5 || car.wrecked > 0) return;
    const kx = Math.floor(car.x / 8), kz = Math.floor(car.z / 8), [fx, fz] = fwd(car.heading), [rx, rz] = right(car.heading);
    for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
      for (const i of this.boxAt.get(`${kx + dx},${kz + dz}`) || []) {
        const b = this.letterboxes[i], ox = b.x - car.x, oz = b.z - car.z;
        if (b.down || Math.abs(ox * fx + oz * fz) > CFG.carLength / 2 + 0.2 || Math.abs(ox * rx + oz * rz) > CFG.carWidth / 2 + 0.2) continue;
        b.down = true;
        const s = Math.hypot(car.vx, car.vz) || 1;
        this.events.push({ type: 'letterbox', box: i, car: car.id, dx: car.vx / s, dz: car.vz / s, impact: car.speed });
      }
    }
  }

  restoreFences() {
    for (const p of this.fences) {
      p.broken = false;
      for (const c of p.cells) this.ground.solid[c] = FENCE;
    }
  }

  restoreTrees() {
    for (const [cell, i] of this.treeAt) {
      const t = this.trees[i];
      t.health = t.max;
      t.fallen = false;
      this.ground.solid[cell] = 2;
    }
  }

  reset(choices) {
    const { start } = this.course;
    const [fx, fz] = fwd(start.heading), [rx, rz] = right(start.heading);
    // Two abreast in rows behind the line; player 1 front left.
    if (choices) this.choices = choices;
    const n = this.choices?.length ?? 2;
    this.cars = Array.from({ length: n }, (_, id) => {
      const side = n === 1 ? 0 : id % 2 ? 1 : -1, back = 8 + Math.floor(id / 2) * 7;
      return new Car(id, start.x - fx * back + rx * side * 2.2, start.z - fz * back + rz * side * 2.2, start.heading, this.choices?.[id]);
    });
    // Explore mode is free driving: no countdown, checkpoints or finish.
    this.state = this.explore ? 'racing' : 'countdown';
    this.clock = this.explore ? 0 : -CFG.countdown;
    this.winner = null;
    this.overAt = null;
    this.events = [];
    if (this.trees) this.restoreTrees();
    if (this.fences) this.restoreFences();
    for (const b of this.letterboxes || []) b.down = false;
    this.playground?.clear();
    let seed = 12345;
    this.rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    const special = ['bus', 'firetruck', 'bintruck', ...(this.police ? ['police', 'police'] : [])];
    const types = [...special, ...Array.from({ length: this.trafficCount }, (_, i) => TRAFFIC.types[i % TRAFFIC.types.length])];
    this.npcs = spawnTraffic(this.graph, this.trafficCount ? types.length : 0, this.keepClear(), this.rnd, types);
    if (this.trafficCount) {
      for (const [street, count] of Object.entries(TRAFFIC.busy)) {
        this.npcs.push(...spawnTraffic(this.graph, count, this.keepClear(), this.rnd, TRAFFIC.types, street, 100 + this.npcs.length));
      }
      for (const l of TRAFFIC.lines) {
        if (this.graph.lineStops[l.type]?.length) this.npcs.push(...spawnTraffic(this.graph, 1, this.keepClear(), this.rnd, [l.type], l.street, 100 + this.npcs.length));
      }
    }
    for (const n of this.npcs) this.settle(n);
    for (const car of this.cars) this.settle(car);
  }

  get countdown() {
    return Math.max(0, -this.clock);
  }

  keepClear() {
    const s = this.course.start;
    return [[s.x, s.z, 60], ...this.cars.map(c => [c.x, c.z, 60]), ...(this.npcs || []).map(n => [n.x, n.z, 30])];
  }

  stepTraffic(dt) {
    const blocked = (x, z) => this.ground.blocked(x, z);
    const all = [...this.cars, ...this.npcs, ...this.walkers().map(f => ({ x: f.x, z: f.z, vx: 0, vz: 0, spec: { length: 0.6 } }))];
    for (const n of this.npcs) {
      if (n.wrecked > 0) {
        n.wrecked -= dt;
        if (n.wrecked <= 0) this.replaceNpc(n);
        continue;
      }
      if (n.chase !== null) {
        this.pursue(n, dt);
        this.settle(n);
        continue;
      }
      const hit = driveNpc(n, this.graph, all.filter(o => o !== n), dt, this.rnd, blocked);
      if (n.binStart || n.binDone) {
        const [rx, rz] = right(n.heading), [fx, fz] = fwd(n.heading);
        this.events.push({ type: n.binStart ? 'binlift' : 'bin', car: n.id, x: n.x - rx * n.binReach + fx * 1.3, z: n.z - rz * n.binReach + fz * 1.3, heading: n.heading, colour: n.binColour });
        n.binStart = n.binDone = false;
      }
      if (n.honk) {
        this.events.push({ type: 'honk', car: n.id, kind: n.spec.id, seconds: n.honk });
        n.honk = 0;
      }
      if (n.gone) {
        this.replaceNpc(n);
        continue;
      }
      if (hit > CFG.wallThreshold) {
        this.damage(n, (hit - CFG.wallThreshold) * CFG.wallDamage, 'wall');
        this.events.push({ type: 'crash', car: n.id, npc: true, impact: hit });
      }
      this.settle(n);
    }
    for (const car of this.cars) for (const n of this.npcs) this.bump(car, n);
    // Traffic never touches someone on foot: anyone a vehicle ends up over steps out of its way.
    for (const f of this.walkers()) for (const n of this.npcs) this.stepAside(f, n);
  }

  walkers() {
    return this.cars.flatMap(c => (c.foot ? [c.foot] : []));
  }

  // Where someone on foot sits in a vehicle's frame: [along, across, half length, half width].
  frame(f, v, pad) {
    const [fx, fz] = fwd(v.heading), [rx, rz] = right(v.heading), ox = f.x - v.x, oz = f.z - v.z;
    return [ox * fx + oz * fz, ox * rx + oz * rz, (v.spec.length || CFG.carLength) / 2 + pad, (v.spec.width || CFG.carWidth) / 2 + pad];
  }

  under(f, v, pad = 0.3) {
    const [a, s, hl, hw] = this.frame(f, v, pad);
    return Math.abs(a) < hl && Math.abs(s) < hw;
  }

  stepAside(f, v) {
    if (!this.under(f, v)) return;
    const [, s, , hw] = this.frame(f, v, 0.35), [rx, rz] = right(v.heading), side = s >= 0 ? 1 : -1;
    for (const k of [side, -side]) {
      const x = f.x + rx * (k * hw - s), z = f.z + rz * (k * hw - s);
      if (!this.ground.blocked(x, z)) { f.x = x; f.z = z; return; }
    }
  }

  // A player crashed into traffic or made someone jump clear: nearby police give chase.
  offence(car, why) {
    if (!this.police || car.npc || car.busted > 0 || car.wrecked > 0 || this.state !== 'racing') return;
    const fresh = car.wanted <= 0;
    car.wanted = CFG.wantedTime;
    for (const n of this.npcs) {
      if (!n.spec.police || n.wrecked > 0 || n.chase !== null) continue;
      const d = Math.hypot(n.x - car.x, n.z - car.z);
      if (d >= CFG.chaseRange) continue;
      n.chase = car.id;
      n.route = null;
      // Far away: the nearest patrol is sent in, appearing on a street out of sight behind you.
      if (d > 450) {
        const spot = this.graph.spotNear(car.x, car.z, car.heading, 200, 380);
        if (spot) Object.assign(n, { x: spot.x, z: spot.z, heading: Math.atan2(car.x - spot.x, -(car.z - spot.z)), vx: 0, vz: 0, speed: 0 });
      }
    }
    if (fresh) this.events.push({ type: 'wanted', car: car.id, why });
  }

  bust(car) {
    this.getIn(car);
    car.busted = CFG.bustedTime;
    car.wanted = 0;
    car.boosting = 0;
    this.events.push({ type: 'busted', car: car.id });
  }

  release(cop, caught = false) {
    cop.chase = null;
    cop.route = null;
    if (caught) {
      cop.vx = cop.vz = cop.speed = 0;
      cop.hold = CFG.bustedTime;
    }
    if (!this.graph.attach(cop, this.rnd)) cop.wrecked = 0.01;
  }

  // Police drive with the same physics as players, along the roads until they can see their target.
  pursue(cop, dt) {
    const t = this.cars[cop.chase];
    if (!t || t.wanted <= 0 || t.busted > 0 || t.wrecked > 0 || Math.hypot(t.x - cop.x, t.z - cop.z) > CFG.chaseRange * 1.4) {
      this.release(cop);
      return;
    }
    const d = Math.hypot(t.x - cop.x, t.z - cop.z);
    if (d < CFG.catchDist) {
      this.bust(t);
      this.release(cop, true);
      return;
    }
    cop.replan = (cop.replan || 0) - dt;
    if (!cop.route || cop.replan <= 0) {
      cop.route = this.graph.pathBetween(cop.x, cop.z, t.x, t.z);
      cop.replan = 1.2;
    }
    // Pure pursuit along the road line: aim a speed-dependent distance ahead, and slow for the bend beyond.
    const r = cop.route, look = Math.min(28, Math.max(8, 6 + cop.speed * 0.6));
    let near = 0, nd = Infinity;
    r.forEach(([x, z], k) => { const dd = Math.hypot(x - cop.x, z - cop.z); if (dd < nd) { nd = dd; near = k; } });
    const ahead = dist => {
      let k = near, acc = 0;
      while (k + 1 < r.length && acc < dist) { acc += Math.hypot(r[k + 1][0] - r[k][0], r[k + 1][1] - r[k][1]); k++; }
      return r[k];
    };
    const direct = this.clearLine(cop.x, cop.z, t.x, t.z) || r.length < 2;
    const lead = Math.min(d / 25, 0.8);
    const [ax, az] = direct ? [t.x + t.vx * lead, t.z + t.vz * lead] : ahead(look);
    const diff = wrap(Math.atan2(ax - cop.x, -(az - cop.z)) - cop.heading);
    let bend = Math.abs(diff);
    if (!direct) {
      const [fx2, fz2] = ahead(look * 2.5);
      bend = Math.max(bend, Math.abs(wrap(Math.atan2(fx2 - cop.x, -(fz2 - cop.z)) - cop.heading)));
    }
    const input = { steer: Math.max(-1, Math.min(1, diff * 2.5)), throttle: 1, brake: 0 };
    const want = bend > 1 ? 8 : bend > 0.5 ? 13 : bend > 0.25 ? 20 : 40;
    if (cop.speed > want + 2) { input.throttle = 0; input.brake = 1; }
    cop.stuck = cop.speed < 1.5 && !(cop.reversing > 0) ? (cop.stuck || 0) + dt : 0;
    if (cop.stuck > 1) { cop.reversing = 1.2; cop.stuck = 0; cop.stuckCount = (cop.stuckCount || 0) + 1; }
    if (cop.speed > 5) cop.stuckCount = 0;
    // Wedged off the road again and again: put it back on the street.
    if (cop.stuckCount >= 3) {
      const seg = this.graph.nearestSegment(cop.x, cop.z), [nx, nz] = r[Math.min(near + 2, r.length - 1)] || [t.x, t.z];
      cop.x = seg.px; cop.z = seg.pz;
      cop.heading = Math.atan2(nx - cop.x, -(nz - cop.z));
      cop.vx = cop.vz = cop.speed = 0;
      cop.stuckCount = 0;
      cop.reversing = 0;
      return;
    }
    if (cop.reversing > 0) {
      cop.reversing -= dt;
      Object.assign(input, { throttle: 0, brake: 1, steer: -input.steer });
    }
    if (cop.knocked > 0) cop.knocked -= dt;
    this.traction(cop, input, dt);
    this.move(cop, dt);
  }

  clearLine(x0, z0, x1, z1) {
    const d = Math.hypot(x1 - x0, z1 - z0);
    if (d > 60) return false;
    for (let s = 2; s < d; s += 2) if (this.ground.blocked(x0 + (x1 - x0) * s / d, z0 + (z1 - z0) * s / d)) return false;
    return true;
  }

  replaceNpc(old) {
    const [fresh] = spawnTraffic(this.graph, 1, this.keepClear(), this.rnd, [old.spec.id], old.beat);
    if (!fresh) { old.wrecked = 1; return; }
    Object.assign(fresh, { id: old.id });
    this.settle(fresh);
    this.npcs[this.npcs.indexOf(old)] = fresh;
    this.events.push({ type: 'npcspawn', car: fresh.id });
  }

  step(inputs, dt) {
    this.events = [];
    this.clock += dt;
    if (this.state === 'countdown' && this.clock >= 0) {
      this.state = 'racing';
      this.events.push({ type: 'go' });
    }
    const live = this.state !== 'countdown';
    for (const car of this.cars) if (car.wanted > 0 && (car.wanted -= dt) <= 0) this.events.push({ type: 'escaped', car: car.id });
    this.cars.forEach((car, i) => this.drive(car, inputs[i] || {}, live ? dt : 0, dt));
    if (live) for (let a = 0; a < this.cars.length; a++) for (let b = a + 1; b < this.cars.length; b++) this.bump(this.cars[a], this.cars[b]);
    if (this.npcs.length) this.stepTraffic(dt);
    if (live) this.playground.step(dt, this.cars.flatMap((c, i) => (c.foot ? [[c.foot, inputs[i] || {}]] : [])), (x, z) => this.footBlocked(x, z));
    for (const car of this.cars) {
      if (live && car.wrecked <= 0) this.vertical(car, dt);
      else if (!live) this.settle(car);
      if (live) {
        this.progress(car);
        this.knockLetterboxes(car);
      }
    }
    if (this.winner !== null && this.state === 'racing') {
      const allDone = this.cars.every(c => c.finishTime !== null);
      if (allDone || this.clock - this.overAt >= CFG.afterFinish) this.state = 'over';
    }
  }

  drive(car, input, dt, realDt) {
    if (car.finishTime !== null && this.state !== 'racing') return;
    if (input.exit && dt > 0) this.toggleFoot(car);
    if (car.foot) {
      if (input.reset && dt > 0) this.getIn(car);
      else {
        if (dt > 0) this.walk(car, input, dt);
        // Parked: it stays put, even on a hill.
        car.vx = car.vz = car.speed = 0;
        if (car.wrecked > 0 && (car.wrecked -= realDt) <= 0) this.respawn(car, true);
        return;
      }
    }
    if (car.wrecked > 0) {
      car.wrecked -= realDt;
      if (car.wrecked <= 0) this.respawn(car, true);
      return;
    }
    if (car.frozen > 0) {
      car.frozen -= realDt;
      return;
    }
    if (car.busted > 0) {
      car.busted -= realDt;
      if (car.busted <= 0) {
        this.respawn(car, false);
        car.frozen = CFG.resetFreeze;
        return;
      }
      input = { brake: car.speed > 0.5 ? 1 : 0, steer: car.speed > 2 ? -0.3 : 0 };
    }
    if (input.reset && dt > 0) {
      this.respawn(car, false);
      car.frozen = CFG.resetFreeze;
      return;
    }
    if (dt === 0) return;

    const airborne = car.air > 0.05, flipped = Math.abs(car.rollAngle) > 1.0;
    if (airborne || flipped) {
      const k = Math.exp(-(airborne ? CFG.airDrag : 1.8) * dt);
      car.vx *= k;
      car.vz *= k;
    } else {
      this.traction(car, input, dt);
    }

    this.move(car, dt);
    if (this.ground.isWater(car.x, car.z)) this.damage(car, CFG.waterDamage * dt, 'water');
  }

  move(car, dt) {
    const nx = car.x + car.vx * dt, nz = car.z + car.vz * dt;
    // Last resort if the self-braking fell short: stop dead rather than touch someone.
    const v = { x: nx, z: nz, heading: car.heading, spec: car.spec };
    if (this.walkers().some(f => f !== car.foot && this.under(f, v, 0.2))) {
      car.vx = car.vz = car.speed = 0;
      return;
    }
    const hits = this.footprintHits(nx, nz, car.heading);
    if (hits.length) {
      this.hitWall(car, hits, nx, nz);
    } else {
      car.x = nx;
      car.z = nz;
    }
    car.speed = Math.hypot(car.vx, car.vz);
  }

  traction(car, input, dt) {
    const g = this.ground;
    const surf = g.surfaceAt(car.x, car.z);
    let [fx, fz] = fwd(car.heading), [rx, rz] = right(car.heading);
    let vf = car.vx * fx + car.vz * fz;
    let vs = car.vx * rx + car.vz * rz;
    const throttle = input.throttle || 0, brake = input.brake || 0, steer = input.steer || 0;
    if (car.boosting > 0) {
      car.boosting = Math.max(0, car.boosting - dt);
    } else if (car.boostCharge < 1) {
      car.boostCharge = Math.min(1, car.boostCharge + dt / CFG.boostRecharge);
    } else if (input.boost) {
      car.boosting = CFG.boostTime;
      car.boostCharge = 0;
      this.events.push({ type: 'boost', car: car.id });
    }
    const boost = car.boosting > 0 ? CFG.boostTop : 1, spec = car.spec;
    const surfMax = surf.max + (1 - surf.max) * spec.offroad;
    const top = boost * spec.top * surfMax * (CFG.damageSpeedFloor + (1 - CFG.damageSpeedFloor) * car.health / 100);

    if (throttle > 0 && vf < top) vf += spec.accel * throttle * dt * (1 - 0.5 * Math.max(vf, 0) / top);
    if (car.boosting > 0 && vf < top && !brake) vf += CFG.boostAccel * dt;
    if (brake > 0) {
      if (vf > 0.5) vf -= CFG.brake * brake * dt;
      else vf = Math.max(vf - CFG.reverseAccel * brake * dt, -CFG.reverseMax);
    }
    vf -= vf * (CFG.rolling + surf.drag * 0.5) * dt;
    if (vf > top) vf -= (vf - top) * 2 * dt;
    const slope = (g.heightAt(car.x + fx, car.z + fz) - g.heightAt(car.x - fx, car.z - fz)) / 2;
    vf -= 9.8 * slope * CFG.slopeEffect * dt;
    vs *= Math.exp(-(input.handbrake ? CFG.driftGrip : CFG.grip * spec.grip) * surf.grip * dt);
    if (input.handbrake) vf -= vf * 0.6 * dt;
    const cap = this.personCap(car, vf);
    if (Math.abs(vf) > cap) {
      vf = Math.sign(vf) * Math.max(cap, Math.abs(vf) - CFG.brake * 1.5 * dt);
      car.slowing = 0.6;
    } else if (car.slowing > 0) car.slowing -= dt;

    const grip = Math.min(Math.abs(vf) / 5, 1);
    let turn = steer * CFG.steerRate * spec.steer * grip / (1 + Math.abs(vf) / CFG.steerFalloff) * Math.sign(vf);
    if (input.handbrake) turn *= 1.4;
    car.heading = wrap(car.heading + turn * dt);
    [fx, fz] = fwd(car.heading);
    [rx, rz] = right(car.heading);
    car.vx = fx * vf + rx * vs;
    car.vz = fz * vf + rz * vs;
    const limit = g.isRoad(car.x, car.z) ? CFG.rollTripRoad : CFG.rollTripSoft;
    if (Math.abs(car.rollAngle) < 0.05 && Math.abs(vs) > limit) {
      car.rollV -= Math.sign(vs) * (Math.abs(vs) - limit) * CFG.rollKick / car.spec.mass;
    }
  }

  // Gravity, crests and landings for a player car.
  vertical(car, dt) {
    const gy = this.groundPose(car);
    // Climb rate from the car's own motion; nudges out of walls must not launch it.
    const cap = Math.hypot(car.vx, car.vz) * 0.7 + 0.3;
    const terrainVy = car.groundY === undefined ? 0 : Math.max(-cap, Math.min(cap, (gy - car.groundY) / dt));
    if (car.groundY === undefined) car.y = gy;
    car.groundY = gy;
    car.kerbT = Math.max(0, (car.kerbT || 0) - dt);
    if (car.kerbT <= 0 && car.y <= gy + 0.05 && Math.hypot(car.vx, car.vz) > 3 && this.ground.kerbAt(car.x, car.z)) {
      car.vy += CFG.kerbHop;
      car.vx *= 0.96;
      car.vz *= 0.96;
      car.kerbT = 0.35;
      this.events.push({ type: 'kerb', car: car.id });
    }
    car.vy -= CFG.gravity * dt;
    car.y += car.vy * dt;
    if (car.y <= gy) {
      const impact = terrainVy - car.vy;
      if (car.air > 0.25) {
        this.events.push({ type: 'land', car: car.id, impact });
        if (impact > CFG.landThreshold) this.damage(car, (impact - CFG.landThreshold) * CFG.landDamage, 'landing');
      }
      car.y = gy;
      car.vy = terrainVy * CFG.launch;
      car.air = 0;
      car.pitch = car.tPitch;
    } else if (car.y > gy + 0.08) {
      car.air += dt;
      car.pitch += (Math.atan2(car.vy, Math.max(car.speed, 1)) * 0.6 - car.pitch) * Math.min(1, dt * 2);
    } else {
      car.pitch = car.tPitch;
    }
    car.roll = car.tRoll;
    this.rollStep(car, dt);
  }

  rollStep(car, dt) {
    if (Math.abs(car.rollAngle) < 1e-3 && Math.abs(car.rollV) < 1e-3) return;
    const TAU = 2 * Math.PI, m = ((car.rollAngle % TAU) + TAU) % TAU;
    const rest = m < 1.0 ? 0 : m < 2.2 ? Math.PI / 2 : m < 4.08 ? Math.PI : m < 5.28 ? 1.5 * Math.PI : TAU;
    const basin = Math.round(rest / (Math.PI / 2)) % 4;
    if (car.air <= 0.05) {
      if (car.basin !== undefined && basin !== car.basin && basin !== 0) {
        this.damage(car, Math.abs(car.rollV) * CFG.rollDamage, 'roll');
        this.events.push({ type: 'roll', car: car.id, impact: Math.abs(car.rollV) });
        car.rollV *= 0.6;
      }
      car.rollV += CFG.rollSpring * (rest - m) * dt;
      car.rollV *= Math.exp(-CFG.rollDamp * dt);
    }
    car.basin = basin;
    car.rollAngle += car.rollV * dt;
    if (basin === 0 && Math.abs(rest - m) < 0.01 && Math.abs(car.rollV) < 0.05) {
      car.rollAngle = car.rollV = 0;
    }
    if (basin !== 0 && Math.abs(car.rollV) < 0.3) {
      car.upsideTime += dt;
      if (car.upsideTime > CFG.rightAfter) {
        car.rollAngle = car.rollV = car.upsideTime = 0;
        car.basin = 0;
        this.events.push({ type: 'righted', car: car.id });
      }
    } else {
      car.upsideTime = 0;
    }
  }

  footprintHits(x, z, heading) {
    const [fx, fz] = fwd(heading), [rx, rz] = right(heading);
    const hl = CFG.carLength / 2, hw = CFG.carWidth / 2, hits = [];
    for (const [a, s] of [[hl, -hw], [hl, 0], [hl, hw], [0, -hw], [0, hw], [-hl, -hw], [-hl, 0], [-hl, hw]]) {
      const px = x + fx * a + rx * s, pz = z + fz * a + rz * s;
      if (this.ground.blocked(px, pz)) hits.push([px, pz]);
    }
    return hits;
  }

  hitWall(car, hits, nx, nz) {
    let ox = 0, oz = 0;
    for (const [px, pz] of hits) {
      ox += nx - px;
      oz += nz - pz;
    }
    let len = Math.hypot(ox, oz);
    if (len < 1e-6) {
      ox = -car.vx;
      oz = -car.vz;
      len = Math.hypot(ox, oz) || 1;
    }
    const n = [ox / len, oz / len];
    const vn = car.vx * n[0] + car.vz * n[1];
    if (vn >= 0) {
      // Already moving away from it (it was under the car's body): carry on.
      car.x = nx;
      car.z = nz;
      return;
    }
    const gave = this.hitBreakables(car, hits, -vn);
    if (gave) {
      // Everything in the way gave way: plough on through.
      const impact = -vn, tree = gave === 'tree';
      car.vx *= tree ? CFG.treeCarryOn : CFG.fenceCarryOn;
      car.vz *= tree ? CFG.treeCarryOn : CFG.fenceCarryOn;
      car.x = nx;
      car.z = nz;
      if (impact > CFG.wallThreshold) this.damage(car, (impact - CFG.wallThreshold) * CFG.wallDamage * (tree ? CFG.treeCarDamage : CFG.fenceCarDamage), gave);
      this.events.push({ type: 'crash', car: car.id, impact: impact * 0.6, npc: !!car.npc });
      return;
    }
    const impact = -vn;
    car.vx -= (1 + CFG.wallRestitution) * vn * n[0];
    car.vz -= (1 + CFG.wallRestitution) * vn * n[1];
    car.vx *= 0.85;
    car.vz *= 0.85;
    if (impact > CFG.wallThreshold) {
      this.damage(car, (impact - CFG.wallThreshold) * CFG.wallDamage, 'wall');
      this.events.push({ type: 'crash', car: car.id, impact, npc: !!car.npc });
    }
    // Stay put, or ease out if already overlapping (spawned or pushed into a wall).
    if (this.footprintHits(car.x, car.z, car.heading).length) {
      car.x += n[0] * 0.15;
      car.z += n[1] * 0.15;
    }
  }

  // Damages the trees and fence panels among the hit cells; 'tree' or 'fence' when all of them gave way, else false.
  hitBreakables(car, hits, impact) {
    const W = this.ground.W, hitTrees = new Set(), hitFences = new Set();
    let other = false;
    for (const [px, pz] of hits) {
      const cell = Math.floor(pz) * W + Math.floor(px), i = this.treeAt.get(cell), f = this.fenceAt?.get(cell);
      if (i !== undefined && !this.trees[i].fallen) hitTrees.add(i);
      else if (f !== undefined && !this.fences[f].broken) hitFences.add(f);
      else other = true;
    }
    if (!hitTrees.size && !hitFences.size) return false;
    const s = Math.hypot(car.vx, car.vz) || 1;
    let allFell = !other;
    for (const f of hitFences) {
      if (impact <= CFG.fenceThreshold) {
        allFell = false;
        continue;
      }
      const p = this.fences[f];
      p.broken = true;
      for (const c of p.cells) this.ground.solid[c] = 0;
      this.events.push({ type: 'fencebreak', panel: f, car: car.id, impact, dx: car.vx / s, dz: car.vz / s });
    }
    if (hitTrees.size && impact <= CFG.treeThreshold) return false;
    for (const i of hitTrees) {
      const t = this.trees[i];
      t.health = Math.max(0, t.health - impact * CFG.treeDamage);
      if (t.health > 0) {
        allFell = false;
        this.events.push({ type: 'treehit', tree: i, car: car.id, impact, health: t.health / t.max });
        continue;
      }
      t.fallen = true;
      this.ground.solid[t.cell] = 0;
      this.events.push({ type: 'treefall', tree: i, car: car.id, impact, dx: car.vx / s, dz: car.vz / s });
    }
    return allFell && (hitTrees.size ? 'tree' : 'fence');
  }

  // Fastest this car may go and still stop short of anyone on foot in its path.
  personCap(car, vf) {
    let cap = Infinity;
    const dir = Math.sign(vf) || 1;
    for (const f of this.walkers()) {
      if (f === car.foot) continue;
      const [a, s, hl, hw] = this.frame(f, car, 0);
      const ahead = a * dir - hl;
      if (ahead < -0.5 || ahead > CFG.personSlowRange || Math.abs(s) > hw + 1.2) continue;
      cap = Math.min(cap, Math.sqrt(2 * CFG.brake * 0.5 * Math.max(0, ahead - CFG.personGap)));
    }
    return cap;
  }

  getIn(car) {
    if (car.foot) this.playground.leave(car.foot);
    car.foot = null;
  }

  toggleFoot(car) {
    const f = car.foot;
    if (f?.play) {
      // The slide and tunnel finish by themselves.
      if (!RIDES.has(this.playground.items[f.play.i].kind)) {
        this.playground.hopOff(f, (x, z) => this.footBlocked(x, z));
        this.events.push({ type: 'hopoff', car: car.id });
      }
      return;
    }
    if (f) {
      const d = Math.hypot(f.x - car.x, f.z - car.z), toy = this.playground.nearest(f);
      if (d <= CFG.getInReach) {
        this.getIn(car);
        this.events.push({ type: 'getin', car: car.id });
      } else if (toy !== null && this.playground.hopOn(f, toy)) {
        this.events.push({ type: 'hopon', car: car.id, name: this.playground.items[toy].name });
      } else {
        this.events.push({ type: 'toofar', car: car.id, dist: d });
      }
      return;
    }
    if (car.wrecked > 0 || car.busted > 0 || car.frozen > 0) return;
    const speed = Math.hypot(car.vx, car.vz);
    // Stopping during a police chase is getting caught, not a way out.
    if (car.wanted > 0 && this.police && speed < CFG.parkedSpeed) {
      this.bust(car);
      for (const n of this.npcs) if (n.chase === car.id) this.release(n, true);
      return;
    }
    if (speed >= CFG.parkedSpeed || car.air > 0.05 || Math.abs(car.rollAngle) > 0.3) {
      this.events.push({ type: 'moving', car: car.id });
      return;
    }
    // Out the driver's door (on the right in Australia), else wherever there is room.
    const [fx, fz] = fwd(car.heading), [rx, rz] = right(car.heading), side = CFG.carWidth / 2 + 0.6, end = CFG.carLength / 2 + 0.7;
    for (const [ox, oz] of [[rx * side, rz * side], [-rx * side, -rz * side], [-fx * end, -fz * end], [fx * end, fz * end]]) {
      const x = car.x + ox, z = car.z + oz;
      if (!this.footBlocked(x, z)) {
        car.foot = { x, z, y: this.ground.heightAt(x, z), heading: car.heading, vx: 0, vz: 0, speed: 0, swim: this.ground.isWater(x, z), running: false };
        this.events.push({ type: 'getout', car: car.id });
        return;
      }
    }
    this.events.push({ type: 'noroom', car: car.id });
  }

  footBlocked(x, z) {
    const g = this.ground;
    for (const [dx, dz] of [[0, 0], [0.25, 0], [-0.25, 0], [0, 0.25], [0, -0.25]]) if (g.blocked(x + dx, z + dz)) return true;
    return false;
  }

  // Walking, running and swimming: forward and back move, left and right turn.
  walk(car, input, dt) {
    const f = car.foot, g = this.ground;
    if (f.play) return;
    const go = Math.max(-1, Math.min(1, (input.throttle || 0) - (input.brake || 0) - (input.stickY || 0)));
    f.swim = g.isWater(f.x, f.z);
    f.running = !!input.handbrake && go > 0;
    const top = f.swim ? (f.running ? CFG.swimRun : CFG.swimSpeed) : f.running ? CFG.runSpeed : CFG.walkSpeed;
    f.heading = wrap(f.heading + (input.steer || 0) * CFG.walkTurn * dt);
    const want = go > 0 ? go * top : go * top * 0.6;
    f.speed += Math.max(-12 * dt, Math.min(12 * dt, want - f.speed));
    const [hx, hz] = fwd(f.heading), sx = hx * f.speed * dt, sz = hz * f.speed * dt;
    const vehicles = [...this.cars, ...this.npcs];
    const free = (x, z) => !this.footBlocked(x, z) && vehicles.every(v => v.wrecked > 0 && v.npc || !this.under({ x, z }, v) || this.under(f, v));
    const ox = f.x, oz = f.z;
    if (free(f.x + sx, f.z + sz)) { f.x += sx; f.z += sz; } else if (free(f.x + sx, f.z)) f.x += sx; else if (free(f.x, f.z + sz)) f.z += sz;
    f.vx = (f.x - ox) / dt;
    f.vz = (f.z - oz) / dt;
    if (f.x === ox && f.z === oz) f.speed = 0;
    f.y = g.heightAt(f.x, f.z);
    f.t = (f.t || 0) + dt;
  }

  bump(a, b) {
    if ((a.wrecked > 0 && !a.npc) || (b.wrecked > 0 && !b.npc)) return;
    // Each vehicle is a row of circles along its length.
    const circles = c => {
      const [fx, fz] = fwd(c.heading), L = c.spec.length || CFG.carLength;
      const r = (c.spec.width || CFG.carWidth) / 2 * 1.1, off = L / 2 - r, n = Math.max(2, Math.ceil(L / (2 * r)));
      return Array.from({ length: n }, (_, i) => {
        const t = -off + 2 * off * i / (n - 1);
        return [c.x + fx * t, c.z + fz * t, r];
      });
    };
    let best = null;
    for (const p of circles(a)) for (const q of circles(b)) {
      const d = Math.hypot(p[0] - q[0], p[1] - q[1]) - p[2] - q[2];
      if (!best || d < best.gap) best = { gap: d, d: d + p[2] + q[2], p, q };
    }
    const minD = best.p[2] + best.q[2];
    if (best.d >= minD) return;
    const d = Math.max(best.d, 1e-4);
    const n = [(best.p[0] - best.q[0]) / d, (best.p[1] - best.q[1]) / d]; // from b to a
    const push = (minD - d) / 2;
    for (const [car, s] of [[a, 1], [b, -1]]) {
      const tx = car.x + n[0] * push * s, tz = car.z + n[1] * push * s;
      if (!this.footprintHits(tx, tz, car.heading).length) {
        car.x = tx;
        car.z = tz;
      }
    }
    const vrel = (a.vx - b.vx) * n[0] + (a.vz - b.vz) * n[1];
    if (vrel >= 0) return;
    const ma = a.spec.mass, mb = b.spec.mass;
    const j = -(1 + CFG.bumpRestitution) * vrel / (1 / ma + 1 / mb);
    for (const c of [a, b]) if (c.npc) c.knocked = TRAFFIC.knockTime;
    for (const [c, sgn, m] of [[a, 1, ma], [b, -1, mb]]) {
      if (c.npc) continue;
      const [rx, rz] = right(c.heading), side = sgn * j / m * (n[0] * rx + n[1] * rz);
      if (Math.abs(side) > CFG.rollBumpThreshold) c.rollV -= Math.sign(side) * (Math.abs(side) - CFG.rollBumpThreshold) * CFG.rollKick;
    }
    const closing = [-(a.vx * n[0] + a.vz * n[1]), b.vx * n[0] + b.vz * n[1]];
    a.vx += j / ma * n[0]; a.vz += j / ma * n[1];
    b.vx -= j / mb * n[0]; b.vz -= j / mb * n[1];
    const impact = -vrel;
    if (impact <= CFG.bumpThreshold) return;
    for (const [p, o, k] of [[a, b, 0], [b, a, 1]]) {
      if (p.npc || !o.npc) continue;
      const atFault = closing[k] > 3;
      if (o.chase === p.id) { this.bust(p); this.release(o, true); } else if (atFault) this.offence(p, 'crash');
    }
    const base = (impact - CFG.bumpThreshold) * CFG.bumpDamage;
    const nose = (car, towardOther) => {
      const [fx, fz] = fwd(car.heading);
      return Math.max(0, fx * towardOther[0] + fz * towardOther[1]);
    };
    this.damage(a, base * (2 * mb / (ma + mb)) * (1 - CFG.ramShare * nose(a, [-n[0], -n[1]])), 'bump');
    this.damage(b, base * (2 * ma / (ma + mb)) * (1 - CFG.ramShare * nose(b, n)), 'bump');
    this.events.push({ type: 'bump', impact, cars: [a.id, b.id], npc: !!(a.npc || b.npc) });
  }

  damage(car, amount, cause) {
    if (car.wrecked > 0 || amount <= 0) return;
    car.health = Math.max(0, car.health - amount / car.spec.tough);
    if (car.health === 0) {
      car.wrecked = car.npc ? NPC_WRECK_TIME : CFG.wreckTime;
      car.vx = car.vz = 0;
      car.speed = 0;
      this.events.push({ type: 'wreck', car: car.id, cause, npc: !!car.npc });
    }
  }

  // Clear of walls, water and every other car.
  safeSpot(car, x, z, heading) {
    if (!this.ground.inside(x, z) || this.ground.isWater(x, z) || this.footprintHits(x, z, heading).length) return false;
    return [...this.cars, ...this.npcs].every(o => o === car || Math.hypot(o.x - x, o.z - z) > 6);
  }

  // Where a wreck comes back: where it stopped if safe, else the nearest safe bit of street, facing its way.
  wreckSpot(car, here = true) {
    if (here && this.safeSpot(car, car.x, car.z, car.heading)) return [car.x, car.z, car.heading];
    const seg = this.graph.nearestSegment(car.x, car.z);
    if (seg && seg.d < 60) {
      const [ax, az] = this.graph.nodes[seg.a], [bx, bz] = this.graph.nodes[seg.b], L = Math.hypot(bx - ax, bz - az) || 1;
      let h = Math.atan2(bx - ax, -(bz - az));
      if (Math.cos(h - car.heading) < 0) h += Math.PI;
      for (const k of [0, 5, -5, 10, -10, 15, -15, 20, -20]) {
        const x = seg.px + (bx - ax) / L * k, z = seg.pz + (bz - az) / L * k;
        if (this.safeSpot(car, x, z, h)) return [x, z, h];
      }
    }
    // Off the street network: the closest clear road surface, else the closest clear dry ground.
    let dry = null;
    for (let r = 4; r <= 80; r += 4) {
      for (let k = 0; k < 24; k++) {
        const a = k * Math.PI / 12, x = car.x + Math.sin(a) * r, z = car.z - Math.cos(a) * r;
        if (!this.safeSpot(car, x, z, car.heading)) continue;
        if (this.ground.isRoad(x, z)) return [x, z, car.heading];
        dry ??= [x, z, car.heading];
      }
    }
    return dry;
  }

  respawn(car, repaired) {
    const spot = (repaired || this.explore) && this.wreckSpot(car, repaired);
    if (spot) {
      car.place(...spot);
      if (repaired) car.health = 100;
      car.wrecked = 0;
      this.events.push({ type: 'respawn', car: car.id });
      return;
    }
    const cps = this.course.checkpoints;
    const from = car.next === 0 ? this.course.start : cps[car.next - 1];
    const to = cps[Math.min(car.next, cps.length - 1)];
    const heading = Math.atan2(to.x - from.x, -(to.z - from.z));
    const [rx, rz] = right(heading);
    const side = this.cars.length === 1 ? 0 : car.id % 2 ? 2.2 : -2.2, back = Math.floor(car.id / 2) * 6;
    const [fx, fz] = fwd(heading);
    car.place(from.x + rx * side - fx * back, from.z + rz * side - fz * back, heading);
    if (repaired) car.health = 100;
    car.wrecked = 0;
    this.events.push({ type: 'respawn', car: car.id });
  }

  groundPose(car) {
    const g = this.ground, [fx, fz] = fwd(car.heading), [rx, rz] = right(car.heading);
    const hl = CFG.carLength / 2, hw = CFG.carWidth / 2;
    const front = g.heightAt(car.x + fx * hl, car.z + fz * hl), back = g.heightAt(car.x - fx * hl, car.z - fz * hl);
    const r = g.heightAt(car.x + rx * hw, car.z + rz * hw), l = g.heightAt(car.x - rx * hw, car.z - rz * hw);
    car.tPitch = Math.atan2(front - back, CFG.carLength);
    car.tRoll = Math.atan2(r - l, CFG.carWidth);
    return (front + back + r + l) / 4;
  }

  settle(car) {
    car.y = this.groundPose(car);
    car.pitch = car.tPitch;
    car.roll = car.tRoll;
  }

  progress(car) {
    if (this.explore || car.finishTime !== null || car.wrecked > 0) return;
    const cp = this.course.checkpoints[car.next];
    if (Math.hypot(car.x - cp.x, car.z - cp.z) > CFG.checkpointRadius) return;
    car.next++;
    this.events.push({ type: 'checkpoint', car: car.id, index: car.next });
    if (car.next === this.course.checkpoints.length) {
      car.finishTime = this.clock;
      if (this.winner === null) {
        this.winner = car.id;
        this.overAt = this.clock;
      }
      this.events.push({ type: 'finish', car: car.id, time: this.clock });
    }
  }

  /** Higher is further ahead. */
  progressScore(car) {
    if (car.finishTime !== null) return 1e9 - car.finishTime;
    const cp = this.course.checkpoints[car.next];
    return car.next * 1e5 - Math.hypot(car.x - cp.x, car.z - cp.z);
  }

  placeOf(car) {
    const mine = this.progressScore(car);
    return 1 + this.cars.filter(o => o !== car && (this.progressScore(o) > mine || (this.progressScore(o) === mine && o.id < car.id))).length;
  }
}

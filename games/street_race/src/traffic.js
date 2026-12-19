// Background traffic that keeps left, follows the named streets and leaves room to the car ahead.
import { CFG, carSpec } from './config.js';

export const NPC_WRECK_TIME = 8;

// The bus heads for the nearest stop it did not just serve.
function goalOf(npc, graph) {
  if (npc.spec.id !== 'bus' || !graph.stops?.length) return null;
  if (npc.goalStop === undefined) {
    let best = null;
    graph.stops.forEach(([x, z], i) => {
      const d = Math.hypot(x - npc.x, z - npc.z);
      if (i !== npc.lastStop && (!best || d < best.d)) best = { d, i };
    });
    npc.goalStop = best?.i;
  }
  return graph.stops[npc.goalStop];
}

const fwd = h => [Math.sin(h), -Math.cos(h)];
const wrap = a => Math.atan2(Math.sin(a), Math.cos(a));
const key = (x, z) => `${Math.round(x)},${Math.round(z)}`;

export const TRAFFIC = {
  cruise: 12.5, // m/s, about 45 km/h
  accel: 2.5,
  brake: 7,
  turnRate: 1.4, // rad/s at walking pace, less at speed
  gap: 7, // metres kept to the car ahead
  lookAhead: 28,
  knockTime: 1.6,
  types: ['sedan', 'hatch', 'ute', 'van', 'sedan'],
  colours: [0xd9d9d4, 0x6c7178, 0x23272e, 0x8a2b2b, 0x2f5d8a, 0xc9b98f, 0x41604a, 0xf0f0ee],
};

const DRIVABLE = new Set(['residential', 'tertiary', 'secondary', 'primary', 'unclassified', 'trunk']);

export class RoadGraph {
  constructor(roads, ground) {
    roads = roads.filter(r => DRIVABLE.has(r.type) && !/\bLane$/.test(r.name));
    this.roads = roads;
    this.ground = ground;
    this.at = new Map();
    roads.forEach((r, ri) => r.points.forEach(([x, z], i) => {
      const k = key(x, z);
      if (!this.at.has(k)) this.at.set(k, []);
      if (i + 1 < r.points.length) this.at.get(k).push({ ri, i, dir: 1 });
      if (i > 0) this.at.get(k).push({ ri, i, dir: -1 });
    }));
  }

  // Roads in the largest connected network, so traffic never spawns on an island.
  mainNetwork() {
    if (this.main) return this.main;
    const comp = new Array(this.roads.length).fill(-1);
    let best = null;
    for (let start = 0; start < this.roads.length; start++) {
      if (comp[start] >= 0) continue;
      const stack = [start], members = [];
      comp[start] = start;
      while (stack.length) {
        const ri = stack.pop();
        members.push(ri);
        for (const [x, z] of this.roads[ri].points) {
          if (!this.usable(x, z)) continue;
          for (const o of this.at.get(key(x, z)) || []) if (comp[o.ri] < 0) { comp[o.ri] = start; stack.push(o.ri); }
        }
      }
      const len = members.reduce((a, ri) => a + this.roads[ri].points.length, 0);
      if (!best || len > best.len) best = { len, members: new Set(members) };
    }
    return (this.main = best?.members || new Set());
  }

  usable(x, z) {
    return this.ground.inside(x - 6, z - 6) && this.ground.inside(x + 6, z + 6);
  }

  // Next edge from the end of `e`, avoiding an immediate U-turn unless it is a dead end.
  next(e, rnd, goal = null) {
    const r = this.roads[e.ri], j = e.i + e.dir;
    const [x, z] = r.points[j];
    const options = (this.at.get(key(x, z)) || []).filter(o => {
      if (o.ri === e.ri && o.i === j && o.dir === -e.dir) return false;
      const [nx, nz] = this.roads[o.ri].points[o.i + o.dir];
      return this.usable(nx, nz);
    });
    if (!options.length) return { ri: e.ri, i: j, dir: -e.dir };
    if (goal && options.length > 1 && rnd() < 0.85) {
      const far = o => { const [nx, nz] = this.roads[o.ri].points[o.i + o.dir]; return Math.hypot(nx - goal[0], nz - goal[1]); };
      return options.reduce((a, b) => (far(b) < far(a) ? b : a));
    }
    return options[Math.floor(rnd() * options.length)];
  }

  dir(e) {
    const r = this.roads[e.ri], [x0, z0] = r.points[e.i], [x1, z1] = r.points[e.i + e.dir];
    const len = Math.hypot(x1 - x0, z1 - z0) || 1;
    return [(x1 - x0) / len, (z1 - z0) / len, len];
  }

  heading(e) {
    const [dx, dz] = this.dir(e);
    return Math.atan2(dx, -dz);
  }

  offset(e) {
    return Math.min(this.roads[e.ri].width / 4, 2);
  }

  // Lane point where edge `a` hands over to edge `b`, mitred so the lane is continuous.
  joint(a, b) {
    const r = this.roads[a.ri], [vx, vz] = r.points[a.i + a.dir];
    const [ax, az] = this.dir(a), [bx, bz] = this.dir(b), off = this.offset(a);
    let mx = az + bz, mz = -ax - bx;
    const ml = Math.hypot(mx, mz);
    if (ml < 0.2) return [vx + az * off, vz - ax * off];
    mx /= ml; mz /= ml;
    const k = off / Math.max(mx * az + mz * -ax, 0.5);
    return [vx + mx * k, vz + mz * k];
  }

  start(e) {
    const r = this.roads[e.ri], [x, z] = r.points[e.i], [dx, dz] = this.dir(e), off = this.offset(e);
    return [x + dz * off, z - dx * off];
  }
}

const SPECIAL_COLOURS = { bus: 0xf2c21b, firetruck: 0xc8102e };

export function spawnTraffic(graph, count, avoid, rnd, types = TRAFFIC.types) {
  const edges = [];
  const main = graph.mainNetwork();
  graph.roads.forEach((r, ri) => {
    if (!main.has(ri)) return;
    for (let i = 0; i + 1 < r.points.length; i++) {
      const [x0, z0] = r.points[i], [x1, z1] = r.points[i + 1];
      if (Math.hypot(x1 - x0, z1 - z0) > 12 && graph.usable(x0, z0) && graph.usable(x1, z1)) edges.push({ ri, i, dir: 1 });
    }
  });
  const npcs = [];
  for (let tries = 0; npcs.length < count && tries < 400 && edges.length; tries++) {
    const e0 = edges[Math.floor(rnd() * edges.length)];
    const e = rnd() < 0.5 ? e0 : { ri: e0.ri, i: e0.i + 1, dir: -1 };
    const r = graph.roads[e.ri], [x0, z0] = r.points[e.i], [x1, z1] = r.points[e.i + e.dir];
    const t = 0.3 + rnd() * 0.4, h = Math.atan2(x1 - x0, -(z1 - z0)), off = Math.min(r.width / 4, 2);
    const len = Math.hypot(x1 - x0, z1 - z0);
    const x = x0 + (x1 - x0) * t + (z1 - z0) / len * off, z = z0 + (z1 - z0) * t - (x1 - x0) / len * off;
    if (avoid.some(([ax, az, d]) => Math.hypot(ax - x, az - z) < d)) continue;
    if (npcs.some(n => Math.hypot(n.x - x, n.z - z) < 30)) continue;
    const type = types[npcs.length % types.length];
    npcs.push({
      id: 100 + npcs.length, npc: true, spec: carSpec(type), type,
      colour: SPECIAL_COLOURS[type] ?? TRAFFIC.colours[npcs.length % TRAFFIC.colours.length],
      x, z, y: 0, heading: h, vx: 0, vz: 0, speed: TRAFFIC.cruise * 0.6, pitch: 0, roll: 0,
      health: 100, wrecked: 0, finishTime: null, edge: e, knocked: 0,
    });
    const n = npcs[npcs.length - 1];
    n.next = graph.next(e, rnd, goalOf(n, graph));
    n.from = graph.start(e);
    n.s = len * t;
  }
  for (const n of npcs) [n.vx, n.vz] = fwd(n.heading).map(v => v * n.speed);
  return npcs;
}

// Advances one NPC; `others` are every other car it should not drive into.
export function driveNpc(npc, graph, others, dt, rnd, blocked) {
  if (npc.wrecked > 0) {
    npc.vx = npc.vz = npc.speed = 0;
    return;
  }
  if (npc.knocked > 0) {
    npc.knocked -= dt;
    const decay = Math.exp(-2.5 * dt);
    npc.vx *= decay;
    npc.vz *= decay;
    const nx = npc.x + npc.vx * dt, nz = npc.z + npc.vz * dt;
    if (blocked(nx, nz)) {
      const impact = Math.hypot(npc.vx, npc.vz);
      npc.vx = npc.vz = 0;
      npc.speed = 0;
      return impact;
    }
    npc.x = nx;
    npc.z = nz;
    npc.speed = Math.hypot(npc.vx, npc.vz);
    return 0;
  }
  const [x0, z0] = npc.from, [x1, z1] = graph.joint(npc.edge, npc.next);
  const len = Math.hypot(x1 - x0, z1 - z0) || 0.01;

  // Knocked off the lane: steer back towards it before following it again.
  const lx = x0 + (x1 - x0) * Math.min(npc.s / len, 1), lz = z0 + (z1 - z0) * Math.min(npc.s / len, 1);
  const offLane = Math.hypot(npc.x - lx, npc.z - lz);

  // Slow for the bend at the end of this edge.
  const bend = Math.abs(wrap(graph.heading(npc.next) - graph.heading(npc.edge)));
  const bendSpeed = bend > 2.6 ? 2.5 : Math.max(4, TRAFFIC.cruise * (1 - bend / 2));
  const cruise = npc.spec.cruise ?? TRAFFIC.cruise;
  let want = Math.min(cruise, Math.sqrt(bendSpeed ** 2 + 2 * TRAFFIC.brake * 0.6 * Math.max(0, len - npc.s)));
  if (offLane > 1) want = Math.min(want, 4);

  // Keep a gap to anything ahead in the lane.
  const [fx, fz] = fwd(npc.heading);
  for (const o of others) {
    const rx = o.x - npc.x, rz = o.z - npc.z;
    const ahead = rx * fx + rz * fz, side = Math.abs(rx * fz - rz * fx);
    if (ahead > 0 && ahead < TRAFFIC.lookAhead && side < 2.6) {
      const free = ahead - ((npc.spec.length || CFG.carLength) + (o.spec?.length || CFG.carLength)) / 2 - TRAFFIC.gap * 0.5;
      want = Math.min(want, free > 0.5 ? Math.sqrt(2 * TRAFFIC.brake * 0.5 * free) : 0);
    }
  }
  // Buses pull up at stops they reach along their lane.
  if (npc.spec.id === 'bus') {
    if (npc.dwell > 0) {
      npc.dwell -= dt;
      want = 0;
    } else {
      graph.stops?.forEach(([sx, sz], si) => {
        const rx = sx - npc.x, rz = sz - npc.z, ahead = rx * fx + rz * fz, side = Math.abs(rx * fz - rz * fx);
        if (si === npc.lastStop || side > 7 || ahead < -1 || ahead > 30) return;
        want = Math.min(want, Math.sqrt(2 * TRAFFIC.brake * 0.4 * Math.max(0, ahead)));
        if (ahead < 1.5 && npc.speed < 0.6) { npc.dwell = 6; npc.lastStop = si; npc.goalStop = undefined; }
      });
    }
  }
  npc.speed += Math.max(-TRAFFIC.brake * dt, Math.min(TRAFFIC.accel * dt, want - npc.speed));
  npc.speed = Math.max(0, npc.speed);

  if (offLane > 1) {
    const ahead = Math.min(npc.s + 8, len);
    const tx = x0 + (x1 - x0) * ahead / len, tz = z0 + (z1 - z0) * ahead / len;
    const rate = TRAFFIC.turnRate * 2;
    npc.heading = wrap(npc.heading + Math.max(-rate * dt, Math.min(rate * dt, wrap(Math.atan2(tx - npc.x, -(tz - npc.z)) - npc.heading))));
    const [hx, hz] = fwd(npc.heading);
    const nx = npc.x + hx * npc.speed * dt, nz = npc.z + hz * npc.speed * dt;
    if (blocked(nx, nz)) npc.speed = 0; else { npc.x = nx; npc.z = nz; }
    // Re-attach at the closest point of the lane.
    npc.s = Math.max(0, Math.min(len, ((npc.x - x0) * (x1 - x0) + (npc.z - z0) * (z1 - z0)) / len));
  } else {
    npc.s += npc.speed * dt;
    if (npc.s >= len) {
      npc.s -= len;
      npc.from = [x1, z1];
      npc.edge = npc.next;
      npc.next = graph.next(npc.edge, rnd, goalOf(npc, graph));
    }
    const [ax, az] = npc.from, [bx, bz] = graph.joint(npc.edge, npc.next);
    const l2 = Math.hypot(bx - ax, bz - az) || 0.01, t = Math.min(npc.s / l2, 1);
    npc.x = ax + (bx - ax) * t;
    npc.z = az + (bz - az) * t;
    const want = Math.atan2(bx - ax, -(bz - az));
    npc.heading = wrap(npc.heading + wrap(want - npc.heading) * Math.min(1, dt * 6));
  }

  // Stuck with a clear wish to move: turn around.
  npc.stuck = npc.speed < 0.5 && want > 3 && !(npc.dwell > 0) ? (npc.stuck || 0) + dt : 0;
  if (npc.stuck > 3) {
    npc.edge = { ri: npc.edge.ri, i: npc.edge.i + npc.edge.dir, dir: -npc.edge.dir };
    npc.next = graph.next(npc.edge, rnd);
    npc.from = graph.start(npc.edge);
    npc.s = 0;
    npc.heading = wrap(npc.heading + Math.PI);
    npc.stuck = 0;
  }
  const [hx, hz] = fwd(npc.heading);
  npc.vx = hx * npc.speed;
  npc.vz = hz * npc.speed;
  return 0;
}

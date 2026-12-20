// Background traffic that keeps left, follows the named streets and leaves room to the car ahead.
import { CFG, carSpec } from './config.js';

export const NPC_WRECK_TIME = 8;

// The bus heads for the nearest stop it did not just serve; other traffic drifts back toward the race when far from it.
function goalOf(npc, graph) {
  if (npc.beat) return null;
  if (npc.spec.id !== 'bus' || !graph.stops?.length) {
    if (!graph.home?.length) return null;
    let best = null, bd = Infinity;
    for (const p of graph.home) { const d = Math.hypot(p[0] - npc.x, p[1] - npc.z); if (d < bd) { bd = d; best = p; } }
    return bd > TRAFFIC.roam ? best : null;
  }
  if (npc.goalStop === undefined && npc.edge) {
    // Of the nearest few stops, the one with the shortest drive from the end of this street section.
    const [ex, ez] = graph.roads[npc.edge.ri].points[npc.edge.i + npc.edge.dir];
    const near = graph.stops.map(([x, z], i) => ({ i, d: Math.hypot(x - npc.x, z - npc.z) }))
      .filter(s => s.i !== npc.lastStop).sort((a, b) => a.d - b.d).slice(0, 6);
    let best = null;
    for (const s of near) {
      const [x, z] = graph.stops[s.i], path = graph.route(ex, ez, x, z);
      let d = Math.hypot(ex - npc.x, ez - npc.z);
      for (let k = 1; k < path.length; k++) d += Math.hypot(path[k][0] - path[k - 1][0], path[k][1] - path[k - 1][1]);
      if (path.length && (!best || d < best.d)) best = { d, i: s.i };
    }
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
  honkAfter: 1.2, // seconds held up by a player before tooting
  binDwell: 6, // seconds the bin truck stops to empty a bin
  lookAhead: 28,
  knockTime: 1.6,
  roam: 450, // metres from the race route before traffic heads back toward it
  busy: { 'Condamine Street': 16 }, // extra traffic that stays on these streets
  lines: [{ type: 'bline', street: 'Condamine Street', ref: 'B1' }], // route buses that run up and down a street
  fastRoads: { trunk: 1.35, primary: 1.25 },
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
      if (i > 0 && !r.oneway) this.at.get(k).push({ ri, i, dir: -1 });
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

  // Bus stops a bus can pull up at: beside a drivable road.
  servedStops(stops) {
    return stops.filter(([x, z]) => this.roads.some(r => r.points.some(([px, pz], i) => {
      const [qx, qz] = r.points[i + 1] || [px, pz], dx = qx - px, dz = qz - pz, L = dx * dx + dz * dz || 1;
      const t = Math.max(0, Math.min(1, ((x - px) * dx + (z - pz) * dz) / L));
      return Math.hypot(x - px - dx * t, z - pz - dz * t) < r.width / 2 + 5;
    })));
  }

  nearHome(x, z) {
    return !this.home?.length || this.home.some(p => Math.hypot(p[0] - x, p[1] - z) < TRAFFIC.roam * 0.8);
  }

  usable(x, z) {
    return this.ground.inside(x - 6, z - 6) && this.ground.inside(x + 6, z + 6);
  }

  // Next edge from the end of `e`, avoiding an immediate U-turn unless it is a dead end.
  // With `strict`, never leaves the `stay` street: at its end the vehicle is `gone` (replaced elsewhere).
  next(e, rnd, goal = null, stay = null, strict = false) {
    const r = this.roads[e.ri], j = e.i + e.dir;
    const [x, z] = r.points[j];
    const options = (this.at.get(key(x, z)) || []).filter(o => {
      if (o.ri === e.ri && o.i === j && o.dir === -e.dir) return false;
      const [nx, nz] = this.roads[o.ri].points[o.i + o.dir];
      return this.usable(nx, nz);
    });
    if (!options.length) return { ri: e.ri, i: j, dir: -e.dir, gone: !!r.oneway };
    if (stay && (options.length > 1 || strict)) {
      const same = options.filter(o => this.roads[o.ri].name === stay);
      if (same.length && (strict || rnd() < 0.92)) return same[Math.floor(rnd() * same.length)];
      if (strict) return { ri: e.ri, i: j, dir: -e.dir, gone: true };
    }
    if (goal && options.length > 1) {
      const path = this.route(x, z, goal[0], goal[1]);
      if (path.length > 1) {
        const want = key(...path[1]), o = options.find(o => key(...this.roads[o.ri].points[o.i + o.dir]) === want);
        if (o) return o;
      }
    }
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

  // Sideways from the centreline to the lane: keep left on two-way streets, `lane` 0 is the kerb lane on one-way ones.
  offset(e, lane = 0) {
    const r = this.roads[e.ri];
    if (!r.oneway) return Math.min(r.width / 4, 2);
    const n = r.lanes || Math.max(1, Math.floor(r.width / 3.2));
    return ((n - 1) / 2 - (lane % n)) * (r.width / n);
  }

  // Lane point where edge `a` hands over to edge `b`, mitred so the lane is continuous.
  joint(a, b, lane = 0) {
    const r = this.roads[a.ri], [vx, vz] = r.points[a.i + a.dir];
    const [ax, az] = this.dir(a), [bx, bz] = this.dir(b), off = this.offset(a, lane);
    let mx = az + bz, mz = -ax - bx;
    const ml = Math.hypot(mx, mz);
    if (ml < 0.2) return [vx + az * off, vz - ax * off];
    mx /= ml; mz /= ml;
    const k = off / Math.max(mx * az + mz * -ax, 0.5);
    return [vx + mx * k, vz + mz * k];
  }

  // Shortest way along road centrelines from one spot to another, as [x, z] points.
  route(ax, az, bx, bz) {
    if (!this.nodes) {
      this.nodes = [...this.at.keys()].map(k => k.split(',').map(Number));
      this.index = new Map(this.nodes.map(([x, z], i) => [key(x, z), i]));
      this.adj = this.nodes.map(([x, z]) => (this.at.get(key(x, z)) || []).map(o => {
        const [nx, nz] = this.roads[o.ri].points[o.i + o.dir];
        return [this.index.get(key(nx, nz)), Math.hypot(nx - x, nz - z)];
      }));
    }
    const near = (x, z) => {
      let best = 0, bd = Infinity;
      this.nodes.forEach(([nx, nz], i) => { const d = (nx - x) ** 2 + (nz - z) ** 2; if (d < bd) { bd = d; best = i; } });
      return best;
    };
    const s = near(ax, az), t = near(bx, bz), n = this.nodes.length;
    const dist = new Float64Array(n).fill(Infinity), prev = new Int32Array(n).fill(-1), heap = [[0, s]];
    dist[s] = 0;
    while (heap.length) {
      const [d, u] = heapPop(heap);
      if (d > dist[u]) continue;
      if (u === t) break;
      for (const [v, w] of this.adj[u]) if (d + w < dist[v]) { dist[v] = d + w; prev[v] = u; heapPush(heap, [d + w, v]); }
    }
    if (dist[t] === Infinity) return [];
    const path = [];
    for (let u = t; u >= 0; u = prev[u]) path.push(this.nodes[u]);
    return path.reverse();
  }

  // A street junction or bend some way from a spot, preferably behind the given heading.
  spotNear(x, z, heading, min, max) {
    this.route(0, 0, 0, 0);
    const main = this.mainNetwork(), [hx, hz] = fwd(heading);
    let best = null;
    this.nodes.forEach(([nx, nz]) => {
      const d = Math.hypot(nx - x, nz - z);
      if (d < min || d > max || !this.usable(nx, nz)) return;
      if (!(this.at.get(key(nx, nz)) || []).some(o => main.has(o.ri))) return;
      const score = (nx - x) * hx + (nz - z) * hz + Math.abs(d - (min + max) / 2);
      if (!best || score < best.score) best = { score, x: nx, z: nz };
    });
    return best;
  }

  // Closest point on any street section: { a, b } node indices, the point and its distance.
  nearestSegment(x, z) {
    this.route(0, 0, 0, 0);
    if (!this.segments) {
      this.segments = [];
      const seen = new Set();
      this.adj.forEach((list, a) => list.forEach(([b]) => {
        const k = a < b ? `${a},${b}` : `${b},${a}`;
        if (!seen.has(k)) { seen.add(k); this.segments.push([a, b]); }
      }));
    }
    let best = null;
    for (const [a, b] of this.segments) {
      const [ax, az] = this.nodes[a], [bx, bz] = this.nodes[b], dx = bx - ax, dz = bz - az, L = dx * dx + dz * dz || 1;
      const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / L)), px = ax + dx * t, pz = az + dz * t;
      const d = Math.hypot(x - px, z - pz);
      if (!best || d < best.d) best = { a, b, px, pz, d };
    }
    return best;
  }

  // Road-following line from one spot to another, sampled every few metres, joining each end at its nearest street.
  pathBetween(ax, az, bx, bz, every = 6) {
    const s = this.nearestSegment(ax, az), e = this.nearestSegment(bx, bz);
    if (!s || !e) return [];
    let pts;
    if ((s.a === e.a && s.b === e.b) || (s.a === e.b && s.b === e.a)) {
      pts = [[s.px, s.pz], [e.px, e.pz]];
    } else {
      const n = this.nodes.length, dist = new Float64Array(n).fill(Infinity), prev = new Int32Array(n).fill(-1), heap = [];
      for (const k of [s.a, s.b]) {
        dist[k] = Math.hypot(this.nodes[k][0] - s.px, this.nodes[k][1] - s.pz);
        heapPush(heap, [dist[k], k]);
      }
      while (heap.length) {
        const [d, u] = heapPop(heap);
        if (d > dist[u]) continue;
        for (const [v, w] of this.adj[u]) if (d + w < dist[v]) { dist[v] = d + w; prev[v] = u; heapPush(heap, [d + w, v]); }
      }
      const endCost = k => dist[k] + Math.hypot(this.nodes[k][0] - e.px, this.nodes[k][1] - e.pz);
      const end = endCost(e.a) <= endCost(e.b) ? e.a : e.b;
      if (dist[end] === Infinity) return [];
      const nodes = [];
      for (let u = end; u >= 0; u = prev[u]) nodes.push(this.nodes[u]);
      pts = [[s.px, s.pz], ...nodes.reverse(), [e.px, e.pz]];
    }
    const out = [pts[0]];
    for (let i = 1; i < pts.length; i++) {
      const [x0, z0] = pts[i - 1], [x1, z1] = pts[i], k = Math.max(1, Math.round(Math.hypot(x1 - x0, z1 - z0) / every));
      for (let j = 1; j <= k; j++) out.push([x0 + (x1 - x0) * j / k, z0 + (z1 - z0) * j / k]);
    }
    return out;
  }

  // Nearest lane on the main network for an NPC that left it, facing the way it points.
  attach(npc, rnd) {
    const main = this.mainNetwork(), [hx, hz] = fwd(npc.heading);
    let best = null;
    this.roads.forEach((r, ri) => {
      if (!main.has(ri)) return;
      for (let i = 0; i + 1 < r.points.length; i++) {
        const [x0, z0] = r.points[i], [x1, z1] = r.points[i + 1];
        if (!this.usable(x0, z0) || !this.usable(x1, z1)) continue;
        const dx = x1 - x0, dz = z1 - z0, l2 = dx * dx + dz * dz || 1;
        const t = Math.max(0, Math.min(1, ((npc.x - x0) * dx + (npc.z - z0) * dz) / l2));
        const d = Math.hypot(npc.x - x0 - dx * t, npc.z - z0 - dz * t);
        if (!best || d < best.d) best = { d, ri, i, t, along: dx * hx + dz * hz };
      }
    });
    if (!best) return false;
    const e = best.along >= 0 || this.roads[best.ri].oneway ? { ri: best.ri, i: best.i, dir: 1 } : { ri: best.ri, i: best.i + 1, dir: -1 };
    const [, , len] = this.dir(e);
    npc.edge = e;
    npc.next = this.next(e, rnd, goalOf(npc, this), npc.beat, !!this.lineStops?.[npc.spec.id]);
    npc.from = this.start(e, npc.lane);
    npc.s = len * (e.dir === 1 ? best.t : 1 - best.t);
    npc.knocked = 0;
    return true;
  }

  start(e, lane = 0) {
    const r = this.roads[e.ri], [x, z] = r.points[e.i], [dx, dz] = this.dir(e), off = this.offset(e, lane);
    return [x + dz * off, z - dx * off];
  }
}

function heapPush(h, item) {
  h.push(item);
  for (let i = h.length - 1; i > 0;) {
    const p = (i - 1) >> 1;
    if (h[p][0] <= h[i][0]) break;
    [h[p], h[i]] = [h[i], h[p]];
    i = p;
  }
}

function heapPop(h) {
  const top = h[0], last = h.pop();
  if (h.length) {
    h[0] = last;
    for (let i = 0; ;) {
      const l = 2 * i + 1, r = l + 1;
      let m = i;
      if (l < h.length && h[l][0] < h[m][0]) m = l;
      if (r < h.length && h[r][0] < h[m][0]) m = r;
      if (m === i) break;
      [h[m], h[i]] = [h[i], h[m]];
      i = m;
    }
  }
  return top;
}

const SPECIAL_COLOURS = { bus: 0xf4f6f8, firetruck: 0xc8102e, police: 0xf4f6f8, bline: 0xf7c21b, bintruck: 0xf2f2f0 };
// Distance left to the first footpath cell a bin can stand on, or 0 if the kerb is out of the arm's reach.
function kerbReach(ground, npc) {
  const rx = Math.cos(npc.heading), rz = Math.sin(npc.heading);
  for (let d = 1.5; d <= 4.5; d += 0.25) {
    const x = npc.x - rx * d, z = npc.z - rz * d;
    if (!ground.isRoad(x, z)) return ground.blocked(x, z) ? 0 : ground.blocked(x - rx * 0.5, z - rz * 0.5) ? d : d + 0.5;
  }
  return 0;
}
const KERB_LANE = new Set(['bus', 'bline', 'bintruck']);
const BIN_ROADS = new Set(['residential', 'living_street', 'unclassified']);

// With `beat`, cars start on that street and mostly stay on it.
export function spawnTraffic(graph, count, avoid, rnd, types = TRAFFIC.types, beat = null, firstId = 100) {
  const edges = [];
  const main = graph.mainNetwork();
  graph.roads.forEach((r, ri) => {
    if (!main.has(ri)) return;
    for (let i = 0; i + 1 < r.points.length; i++) {
      const [x0, z0] = r.points[i], [x1, z1] = r.points[i + 1];
      if (Math.hypot(x1 - x0, z1 - z0) > 12 && graph.usable(x0, z0) && graph.usable(x1, z1) &&
        (beat ? r.name === beat : graph.nearHome(x0, z0))) edges.push({ ri, i, dir: 1 });
    }
  });
  const npcs = [];
  for (let tries = 0; npcs.length < count && tries < 400 && edges.length; tries++) {
    const e0 = edges[Math.floor(rnd() * edges.length)], back = { ri: e0.ri, i: e0.i + 1, dir: -1 };
    const type = types[npcs.length % types.length], stops = graph.lineStops?.[type];
    let e = rnd() < 0.5 || graph.roads[e0.ri].oneway ? e0 : back;
    if (stops?.length) {
      // Route buses start a little before one of their stops, heading towards it.
      e = [e0, ...(graph.roads[e0.ri].oneway ? [] : [back])].find(c => {
        const pts = graph.roads[c.ri].points, [ax, az] = pts[c.i], [bx, bz] = pts[c.i + c.dir], L = Math.hypot(bx - ax, bz - az);
        return stops.some(([sx, sz]) => {
          const ahead = ((sx - ax) * (bx - ax) + (sz - az) * (bz - az)) / L, side = Math.abs((sx - ax) * (bz - az) - (sz - az) * (bx - ax)) / L;
          return ahead > 40 && ahead < 300 && side < 12;
        });
      });
      if (!e) continue;
    }
    const r = graph.roads[e.ri], [x0, z0] = r.points[e.i], [x1, z1] = r.points[e.i + e.dir];
    const lane = KERB_LANE.has(type) ? 0 : Math.floor(rnd() * 3);
    const t = 0.3 + rnd() * 0.4, h = Math.atan2(x1 - x0, -(z1 - z0)), off = graph.offset(e, lane);
    const len = Math.hypot(x1 - x0, z1 - z0);
    const x = x0 + (x1 - x0) * t + (z1 - z0) / len * off, z = z0 + (z1 - z0) * t - (x1 - x0) / len * off;
    if (avoid.some(([ax, az, d]) => Math.hypot(ax - x, az - z) < d)) continue;
    if (npcs.some(n => Math.hypot(n.x - x, n.z - z) < (beat ? 18 : 30))) continue;
    npcs.push({
      id: firstId + npcs.length, npc: true, spec: carSpec(type), type, lane, beat,
      colour: SPECIAL_COLOURS[type] ?? TRAFFIC.colours[npcs.length % TRAFFIC.colours.length],
      x, z, y: 0, heading: h, vx: 0, vz: 0, speed: TRAFFIC.cruise * 0.6, pitch: 0, roll: 0,
      health: 100, wrecked: 0, finishTime: null, edge: e, knocked: 0, chase: null,
      boostCharge: 0, boosting: 0, air: 0, vy: 0, rollAngle: 0, rollV: 0,
    });
    const n = npcs[npcs.length - 1];
    n.next = graph.next(e, rnd, goalOf(n, graph), beat, !!graph.lineStops?.[type]);
    n.from = graph.start(e, lane);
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
  const [x0, z0] = npc.from, [x1, z1] = graph.joint(npc.edge, npc.next, npc.lane);
  const len = Math.hypot(x1 - x0, z1 - z0) || 0.01;

  // Knocked off the lane: steer back towards it before following it again.
  const lx = x0 + (x1 - x0) * Math.min(npc.s / len, 1), lz = z0 + (z1 - z0) * Math.min(npc.s / len, 1);
  const offLane = Math.hypot(npc.x - lx, npc.z - lz);

  // Slow for the bend at the end of this edge.
  const bend = Math.abs(wrap(graph.heading(npc.next) - graph.heading(npc.edge)));
  const bendSpeed = bend > 2.6 ? 2.5 : Math.max(4, TRAFFIC.cruise * (1 - bend / 2));
  const cruise = (npc.spec.cruise ?? TRAFFIC.cruise) * (TRAFFIC.fastRoads[graph.roads[npc.edge.ri].type] || 1);
  let want = Math.min(cruise, Math.sqrt(bendSpeed ** 2 + 2 * TRAFFIC.brake * 0.6 * Math.max(0, len - npc.s)));
  if (offLane > 1) want = Math.min(want, 4);

  // Keep a gap to anything ahead in the lane; toot at a player holding us up or coming straight at us.
  const [fx, fz] = fwd(npc.heading);
  let heldUp = false, headOn = false;
  for (const o of others) {
    const rx = o.x - npc.x, rz = o.z - npc.z;
    const ahead = rx * fx + rz * fz, side = Math.abs(rx * fz - rz * fx);
    if (ahead > 0 && ahead < TRAFFIC.lookAhead && side < 2.6) {
      const free = ahead - ((npc.spec.length || CFG.carLength) + (o.spec?.length || CFG.carLength)) / 2 - TRAFFIC.gap * 0.5;
      want = Math.min(want, free > 0.5 ? Math.sqrt(2 * TRAFFIC.brake * 0.5 * free) : 0);
      if (!o.npc && free < 3) heldUp = true;
      if (!o.npc && ahead < 35 && -(o.vx * fx + o.vz * fz) > 6) headOn = true;
    }
  }
  npc.waited = heldUp && npc.speed < 1 ? (npc.waited || 0) + dt : 0;
  npc.hornCool = Math.max(0, (npc.hornCool || 0) - dt);
  if (!npc.hornCool && (npc.waited > TRAFFIC.honkAfter || headOn)) {
    npc.honk = headOn ? 0.9 : 0.35 + rnd() * 0.4;
    npc.hornCool = 4 + rnd() * 4;
  }
  if (npc.hold > 0) {
    npc.hold -= dt;
    want = 0;
  }
  // Bin trucks stop along residential streets while the arm empties a bin.
  if (npc.spec.id === 'bintruck') {
    if (npc.binTime > 0) {
      npc.binTime -= dt;
      npc.dwell = npc.binTime;
      want = 0;
      if (npc.binTime <= 0) npc.binDone = true;
    } else if (BIN_ROADS.has(graph.roads[npc.edge.ri].type) && offLane < 1) {
      npc.toBin = (npc.toBin ?? 15 + rnd() * 30) - npc.speed * dt;
      if (npc.toBin <= 0) {
        want = 0;
        const reach = npc.speed < 0.3 && kerbReach(graph.ground, npc);
        if (npc.speed < 0.3 && !reach) npc.toBin = 10;
        else if (reach) {
          npc.binReach = reach;
          npc.binTime = TRAFFIC.binDwell;
          npc.binColour = Math.floor(rnd() * 3);
          npc.binStart = true;
          npc.toBin = 25 + rnd() * 45;
        }
      }
    }
  }
  // Buses pull up at stops they reach along their lane; route buses only at their own line's stops.
  const stops = npc.spec.id === 'bus' ? graph.stops : graph.lineStops?.[npc.spec.id];
  if (stops) {
    if (npc.dwell > 0) {
      npc.dwell -= dt;
      want = 0;
    } else {
      stops.forEach(([sx, sz], si) => {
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
      npc.next = graph.next(npc.edge, rnd, goalOf(npc, graph), npc.beat, !!graph.lineStops?.[npc.spec.id]);
      if (npc.edge.gone) npc.gone = true;
    }
    const [ax, az] = npc.from, [bx, bz] = graph.joint(npc.edge, npc.next, npc.lane);
    const l2 = Math.hypot(bx - ax, bz - az) || 0.01, t = Math.min(npc.s / l2, 1);
    npc.x = ax + (bx - ax) * t;
    npc.z = az + (bz - az) * t;
    const want = Math.atan2(bx - ax, -(bz - az));
    npc.heading = wrap(npc.heading + wrap(want - npc.heading) * Math.min(1, dt * 6));
  }

  // Stuck with a clear wish to move: turn around.
  npc.stuck = npc.speed < 0.5 && want > 3 && !(npc.dwell > 0) && !(npc.hold > 0) ? (npc.stuck || 0) + dt : 0;
  if (npc.stuck > 3 && graph.roads[npc.edge.ri].oneway) {
    npc.gone = true;
  } else if (npc.stuck > 3) {
    npc.edge = { ri: npc.edge.ri, i: npc.edge.i + npc.edge.dir, dir: -npc.edge.dir };
    npc.next = graph.next(npc.edge, rnd, null, npc.beat);
    npc.from = graph.start(npc.edge, npc.lane);
    npc.s = 0;
    npc.heading = wrap(npc.heading + Math.PI);
    npc.stuck = 0;
  }
  const [hx, hz] = fwd(npc.heading);
  npc.vx = hx * npc.speed;
  npc.vz = hz * npc.speed;
  return 0;
}

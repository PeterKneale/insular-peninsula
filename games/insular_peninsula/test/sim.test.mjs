// Headless checks of the race rules on the real map data: node test/sim.test.mjs
import { readFileSync } from 'node:fs';
import { CFG } from '../src/config.js';
import { FENCE, Ground, Race, fwd } from '../src/sim.js';
import { TRAFFIC } from '../src/traffic.js';

const dir = new URL('../../../data/gamedata/manly_vale/', import.meta.url);
const scene = JSON.parse(readFileSync(new URL('scene.json', dir)));
const bin = (name, T) => { const b = readFileSync(new URL(name, dir)); return new T(b.buffer, b.byteOffset, b.byteLength / T.BYTES_PER_ELEMENT); };
const ground = new Ground(scene, bin('height.bin', Float32Array), bin('surface.bin', Uint8Array), bin('solid.bin', Uint8Array));

let failed = false;
const check = (label, ok, extra = '') => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${label}${extra ? '  ' + extra : ''}`);
  failed ||= !ok;
};
const run = (race, inputs, seconds) => {
  const dt = 1 / CFG.physicsHz, events = [];
  for (let t = 0; t < seconds; t += dt) {
    race.step(typeof inputs === 'function' ? inputs(race) : inputs, dt);
    events.push(...race.events);
  }
  return events;
};
const fresh = () => { const r = new Race(scene, ground, { traffic: 0 }); r.clock = 0; r.state = 'racing'; return r; };

{
  const race = new Race(scene, ground, { traffic: 0 });
  const n = race.course.checkpoints.length;
  check('course has checkpoints along the drive', n >= 15, `${n} checkpoints over ${Math.round(race.course.length)} m`);
  check('start grid is clear of buildings', race.cars.every(c => !race.footprintHits(c.x, c.z, c.heading).length));
  const before = race.cars.map(c => [c.x, c.z]);
  run(race, [{ throttle: 1 }, { throttle: 1 }], 2);
  check('cars hold still during the countdown', race.cars.every((c, i) => c.x === before[i][0] && c.z === before[i][1]));
  run(race, [{ throttle: 1 }, { throttle: 1 }], 1.5);
  check('race starts after the countdown', race.state === 'racing');
}

{
  const race = fresh();
  run(race, [{ throttle: 1 }, {}], 3);
  const car = race.cars[0];
  check('full throttle reaches a good speed', car.speed > 12, `${car.speed.toFixed(1)} m/s`);
  const h0 = car.heading;
  run(race, [{ throttle: 0.5, steer: 1 }, {}], 0.6);
  check('steering turns the car', Math.abs(car.heading - h0) > 0.3);
}

{
  const race = fresh(), car = race.cars[0];
  car.place(race.course.start.x, race.course.start.z, race.course.start.heading);
  car.vx = fwd(car.heading)[0] * 15; car.vz = fwd(car.heading)[1] * 15;
  const v0 = Math.hypot(car.vx, car.vz);
  const ev = run(race, [{ throttle: 1, boost: true }, {}], 0.8);
  check('boost fires and adds speed', ev.some(e => e.type === 'boost') && car.boosting > 0, `${v0.toFixed(1)} -> ${car.speed.toFixed(1)} m/s`);
  run(race, [{ throttle: 1 }, {}], CFG.boostTime);
  const again = run(race, [{ throttle: 1, boost: true }, {}], 3);
  check('boost needs to recharge', !again.some(e => e.type === 'boost') && car.boostCharge < 1, `charge ${(car.boostCharge * 100).toFixed(0)}%`);
  run(race, [{ throttle: 0.3 }, {}], CFG.boostRecharge);
  check('boost recharges', car.boostCharge === 1);
}

{
  const topOf = type => {
    const race = fresh();
    race.reset([type, 'sedan']);
    race.clock = 0; race.state = 'racing';
    const car = race.cars[0];
    car.place(race.course.start.x, race.course.start.z, race.course.start.heading);
    car.vx = fwd(car.heading)[0] * 40; car.vz = fwd(car.heading)[1] * 40;
    run(race, [{ throttle: 1 }, {}], 0.01);
    return car;
  };
  const sports = topOf('sports'), van = topOf('van');
  check('car types are applied', sports.spec.id === 'sports' && van.spec.id === 'van');
  const race = fresh();
  race.reset(['van', 'hatch']);
  race.clock = 0; race.state = 'racing';
  const [a, b] = race.cars;
  a.place(race.course.start.x, race.course.start.z, race.course.start.heading);
  const [fx, fz] = fwd(a.heading);
  b.place(a.x + fx * 6, a.z + fz * 6, a.heading + Math.PI);
  a.vx = fx * 12; a.vz = fz * 12; b.vx = -fx * 12; b.vz = -fz * 12;
  run(race, [{}, {}], 0.5);
  check('the heavy van takes less bump damage than the hatchback', a.health > b.health, `van ${a.health.toFixed(0)}, hatch ${b.health.toFixed(0)}`);
  check('the van shoves the hatchback backwards', (b.vx * fx + b.vz * fz) > 0, '');
}

// A flat test field with a ramp that crests at x = 220, and grass everywhere when `grass` is set.
const field = (grass = false) => {
  const g = new Ground(scene, new Float32Array(ground.W * ground.D), ground.surface, new Uint8Array(ground.W * ground.D));
  g.heightAt = x => (x < 200 ? 0 : x < 220 ? (x - 200) * 0.15 : 3);
  g.blocked = (x, z) => !g.inside(x, z);
  g.isRoad = () => !grass;
  g.surfaceAt = () => ({ max: 1, drag: 0, grip: 1 });
  g.isWater = () => false;
  return g;
};
const onField = (g, x, speed, heading = Math.PI / 2) => {
  const race = new Race(scene, g, { traffic: 0 });
  race.clock = 0; race.state = 'racing';
  const car = race.cars[0];
  race.cars[1].place(50, 600, 0);
  car.place(x, 300, heading);
  const [fx, fz] = fwd(heading);
  car.vx = fx * speed; car.vz = fz * speed;
  return { race, car };
};

{
  const { race, car } = onField(field(), 150, 30);
  let peak = 0, air = 0;
  const ev = run(race, () => (peak = Math.max(peak, car.y - (car.groundY ?? car.y)), air = Math.max(air, car.air), [{ throttle: 1 }, {}]), 4);
  check('a crest at speed launches the car', peak > 0.25 && air > 0.3 && ev.some(e => e.type === 'land'), `${peak.toFixed(2)} m high, ${air.toFixed(2)} s in the air`);
  check('a small jump lands without damage', car.health === 100);
}

{
  const { race, car } = onField(field(), 170, 8);
  let peak = 0;
  run(race, () => (peak = Math.max(peak, car.y - (car.groundY ?? car.y)), [{ throttle: 0.3 }, {}]), 5);
  check('a slow crest keeps the car on the ground', peak < 0.08, `${peak.toFixed(3)} m`);
}

{
  const { race, car } = onField(field(true), 300, 0);
  const [rx, rz] = [Math.cos(car.heading), Math.sin(car.heading)];
  car.vx = rx * 16; car.vz = rz * 16;
  let maxRoll = 0;
  const ev = run(race, () => (maxRoll = Math.max(maxRoll, Math.abs(car.rollAngle)), [{}, {}]), 6);
  check('sliding sideways on grass rolls the car', maxRoll > 1.2 && ev.some(e => e.type === 'roll'), `rolled ${(maxRoll * 180 / Math.PI).toFixed(0)}°, health ${car.health.toFixed(0)}`);
  check('a rolled car is put back on its wheels', ev.some(e => e.type === 'righted') && car.rollAngle === 0);
}

{
  const { race, car } = onField(field(false), 300, 0);
  const [rx, rz] = [Math.cos(car.heading), Math.sin(car.heading)];
  car.vx = rx * 9; car.vz = rz * 9;
  let maxRoll = 0;
  run(race, () => (maxRoll = Math.max(maxRoll, Math.abs(car.rollAngle)), [{}, {}]), 3);
  check('a gentle slide on asphalt does not roll', maxRoll < 0.05);
}

const nearestTree = (race, car) => {
  let best = null, bd = Infinity;
  for (const t of race.trees) {
    const d = Math.hypot(t.x - car.x, t.z - car.z);
    if (race.treeAt.get(t.cell) !== undefined && d > 15 && d < bd) {
      // Needs a clear run-up.
      const h = Math.atan2(t.x - car.x, -(t.z - car.z)), [fx, fz] = fwd(h);
      const sx = t.x - fx * 12, sz = t.z - fz * 12;
      let clear = true;
      for (let k = 12; k >= 3 && clear; k -= 0.5) {
        const px = t.x - fx * k, pz = t.z - fz * k;
        clear = !race.footprintHits(px, pz, h).length && race.cars.every(c => c === car || Math.hypot(c.x - px, c.z - pz) > 5);
      }
      if (clear) { best = t; bd = d; }
    }
  }
  return best;
};
const aimAt = (car, t, back) => {
  const h = Math.atan2(t.x - car.x, -(t.z - car.z)), [fx, fz] = fwd(h);
  car.place(t.x - fx * back, t.z - fz * back, h);
};

{
  const race = fresh(), car = race.cars[0];
  const t = nearestTree(race, car);
  aimAt(car, t, 12);
  const before = t.health;
  const ev = run(race, [{ throttle: 0.25 }, {}], 4);
  check('a slow hit damages a tree without felling it', t.health < before && !t.fallen && ev.some(e => e.type === 'treehit'),
    `tree ${Math.round(before)} -> ${Math.round(t.health)}, car ${car.speed.toFixed(1)} m/s, air ${car.air.toFixed(2)}, roll ${car.rollAngle.toFixed(2)}, dist ${Math.hypot(car.x - t.x, car.z - t.z).toFixed(1)}`);
}

{
  const race = fresh(), car = race.cars[0];
  const t = nearestTree(race, car);
  aimAt(car, t, 12);
  car.vx = fwd(car.heading)[0] * 22; car.vz = fwd(car.heading)[1] * 22;
  const ev = run(race, [{ throttle: 1 }, {}], 1.2);
  check('a fast hit fells the tree', t.fallen && ev.some(e => e.type === 'treefall'), `car health ${car.health.toFixed(0)}`);
  check('a fallen tree no longer blocks', ground.solid[t.cell] === 0);
  race.reset();
  check('a new race stands the trees back up', !t.fallen && ground.solid[t.cell] === 2);
}

{
  // The bin truck stops on a residential street and empties a bin.
  const race = new Race(scene, ground, { traffic: 8 });
  race.clock = 0; race.state = 'racing';
  for (const c of race.cars) c.frozen = 999;
  const truck = () => race.npcs.find(n => n.spec.id === 'bintruck');
  let lift = null, done = null;
  for (let t = 0; t < 180 && !done; t += 1 / CFG.physicsHz) {
    race.step([{}, {}], 1 / CFG.physicsHz);
    for (const e of race.events) {
      if (e.type === 'binlift' && !lift) lift = { e, road: race.graph.roads[truck().edge.ri].type };
      if (e.type === 'bin' && lift) done = e;
    }
  }
  check('a bin truck drives in the traffic', !!truck());
  check('the bin truck stops on a residential street to empty a bin', !!done && ['residential', 'living_street', 'unclassified'].includes(lift.road),
    lift ? `on a ${lift.road} road` : 'never stopped');
  check('it puts the bin back at the kerb', !!done && !ground.blocked(done.x, done.z) && !ground.isRoad(done.x, done.z));
}

{
  // Explore mode: one car, straight off, no checkpoints or finish, and reset finds a road.
  const race = new Race(scene, ground, { traffic: 0 });
  race.explore = true;
  race.reset(['sedan']);
  check('explore mode starts at once with one car', race.state === 'racing' && race.cars.length === 1);
  const car = race.cars[0], cps = race.course.checkpoints;
  const events = [];
  for (const cp of [...cps.slice(0, 3), cps.at(-1)]) {
    car.place(cp.x, cp.z, cp.heading);
    events.push(...run(race, [{}], 0.2));
  }
  check('explore mode has no checkpoints or finish', !events.some(e => e.type === 'checkpoint' || e.type === 'finish') && race.state === 'racing');
  car.place(cps[2].x + 25, cps[2].z + 25, 0);
  run(race, [{ reset: true }], 1 / CFG.physicsHz);
  check('reset in explore mode puts you on the nearest road', ground.isRoad(car.x, car.z) && Math.hypot(car.x - cps[2].x - 25, car.z - cps[2].z - 25) < 80);
}

{
  // Park in front of traffic and wait: it toots once.
  const race = new Race(scene, ground, { traffic: 8 });
  race.clock = 0; race.state = 'racing';
  run(race, [{}, {}], 5);
  const car = race.cars[0];
  const left = c => { const [tx, tz] = race.graph.joint(c.edge, c.next); return Math.hypot(tx - c.x, tz - c.z); };
  const n = race.npcs.filter(c => c.wrecked <= 0 && !c.spec.length).sort((a, b) => left(b) - left(a))[0];
  const [fx, fz] = fwd(n.heading), ahead = Math.min(25, left(n) - 4);
  car.place(n.x + fx * ahead, n.z + fz * ahead, n.heading);
  car.frozen = 99;
  const honks = run(race, [{}, {}], 7).filter(e => e.type === 'honk' && e.car === n.id);
  check('traffic held up by a player toots its horn, once', honks.length === 1, `${honks.length} honks`);
}

// A fence panel of each kind with open ground in front of it, driven into square-on.
for (const kind of [null, 'picket_fence', 'brick_wall']) {
  const race = fresh(), car = race.cars[0], name = kind ? kind.replace('_', ' ') : 'fence';
  let target = null;
  for (const [i, p] of race.fences.entries()) {
    const L = Math.hypot(p.b[0] - p.a[0], p.b[1] - p.a[1]), mx = (p.a[0] + p.b[0]) / 2, mz = (p.a[1] + p.b[1]) / 2;
    if (p.cells.length < 2 || L < 2 || (kind && scene.fences[p.fence].kind !== kind)) continue;
    for (const side of [1, -1]) {
      const nx = -(p.b[1] - p.a[1]) / L * side, nz = (p.b[0] - p.a[0]) / L * side;
      let clear = true;
      for (let d = 1.5; d <= 14 && clear; d += 0.5) for (const o of [-1.2, 0, 1.2]) clear &&= !ground.blocked(mx + nx * d + nz * o, mz + nz * d - nx * o);
      for (let d = 1.5; d <= 6 && clear; d += 0.5) for (const o of [-1.2, 0, 1.2]) clear &&= !ground.blocked(mx - nx * d + nz * o, mz - nz * d - nx * o);
      if (clear) { target = { i, p, mx, mz, nx, nz }; break; }
    }
    if (target) break;
  }
  check(`there is a ${name} to smash`, !!target, `${race.fences.length} panels`);
  if (target) {
    const { i, p, mx, mz, nx, nz } = target, h = Math.atan2(-nx, nz);
    car.place(mx + nx * 10, mz + nz * 10, h);
    car.vx = fwd(h)[0] * 12; car.vz = fwd(h)[1] * 12;
    const ev = [];
    let past = 99;
    for (let t = 0; t < 1.5 && past > -2; t += 0.05) {
      ev.push(...run(race, [{ throttle: 1 }, {}], 0.05));
      past = (car.x - mx) * nx + (car.z - mz) * nz;
    }
    check(`driving into a ${name} knocks the panel down`, p.broken && ev.some(e => e.type === 'fencebreak' && e.panel === i) && p.cells.every(c => ground.solid[c] === 0));
    check(`the car carries on through the ${name}`, past < -2 && car.speed > 4, `${past.toFixed(1)} m past, ${car.speed.toFixed(1)} m/s, health ${car.health.toFixed(0)}`);
    race.reset();
    check(`a new race puts the ${name} back`, !p.broken && p.cells.every(c => ground.solid[c] === FENCE));
  }
}

{
  // Drive through a letterbox: it gets knocked over, and a new race stands it back up.
  const race = fresh(), car = race.cars[0];
  const b = race.letterboxes.find(l => [3, 6, 9].every(d => !ground.blocked(l.x - d, l.z) && !ground.blocked(l.x - d, l.z + 1) && !ground.blocked(l.x - d, l.z - 1)));
  car.place(b.x - 10, b.z, Math.PI / 2);
  car.vx = 10;
  const ev = run(race, [{ throttle: 0.5 }, {}], 1.5);
  check('driving into a letterbox knocks it over', b.down && ev.some(e => e.type === 'letterbox'), `${race.letterboxes.length} letterboxes`);
  race.reset();
  check('a new race stands the letterboxes back up', !b.down);
}

{
  // Aim at the nearest building cell and drive into it.
  const race = fresh(), car = race.cars[0];
  let target = null;
  for (let r = 6; r < 120 && !target; r++) {
    for (let a = 0; a < 64 && !target; a++) {
      const x = car.x + r * Math.cos(a / 64 * 2 * Math.PI), z = car.z + r * Math.sin(a / 64 * 2 * Math.PI);
      if (ground.inside(x, z) && ground.solid[Math.floor(z) * ground.W + Math.floor(x)] === 1) target = [x, z];
    }
  }
  const h = Math.atan2(target[0] - car.x, -(target[1] - car.z));
  const [fx, fz] = fwd(h);
  car.place(target[0] - fx * 9, target[1] - fz * 9, h);
  car.vx = fx * 20; car.vz = fz * 20;
  race.cars[1].place(car.x + 40, car.z, 0);
  const events = run(race, [{ throttle: 1 }, {}], 1.5);
  check('hitting a building damages the car', car.health < 100, `health ${car.health.toFixed(0)}`);
  check('the car stays out of the building', !race.footprintHits(car.x, car.z, car.heading).length || car.wrecked > 0);
  check('a crash event is reported', events.some(e => e.type === 'crash'));
}

{
  // Player 1 noses into player 2's side.
  const race = fresh(), [a, b] = race.cars, s = race.course.start;
  a.place(s.x, s.z, s.heading);
  const [fx, fz] = fwd(s.heading);
  b.place(s.x + fx * 7, s.z + fz * 7, s.heading + Math.PI / 2);
  a.vx = fx * 15; a.vz = fz * 15;
  const events = run(race, [{}, {}], 1);
  check('cars bump instead of passing through', events.some(e => e.type === 'bump'));
  check('both cars take damage', a.health < 100 && b.health < 100, `rammer ${a.health.toFixed(0)}, side-on ${b.health.toFixed(0)}`);
  check('the rammer takes less damage', a.health > b.health);
}

{
  const race = fresh(), car = race.cars[0];
  car.next = 3;
  car.health = 1;
  race.damage(car, 5, 'test');
  check('zero health wrecks the car', car.wrecked > 0);
  const [wx, wz] = [car.x, car.z];
  run(race, [{}, {}], CFG.wreckTime - 0.5);
  check('a wreck waits five seconds', car.wrecked > 0 && CFG.wreckTime === 5);
  run(race, [{}, {}], 0.7);
  check('then respawns repaired where it crashed', car.health === 100 && car.wrecked <= 0 && Math.hypot(car.x - wx, car.z - wz) < 0.5);
}

{
  // Wrecked in the dam: back on the nearest safe street instead.
  const race = fresh(), car = race.cars[0];
  let spot = null;
  for (let x = 900; x < 1300 && !spot; x += 7) for (let z = 1500; z < 1900 && !spot; z += 7) if (ground.isWater(x, z) && !ground.isWater(x + 30, z)) spot = [x, z];
  car.place(spot[0], spot[1], 0);
  car.health = 1;
  race.damage(car, 5, 'test');
  run(race, [{}, {}], CFG.wreckTime + 0.2);
  check('a wreck in water respawns on a nearby street', car.wrecked <= 0 && !ground.isWater(car.x, car.z) && !race.footprintHits(car.x, car.z, car.heading).length && Math.hypot(car.x - spot[0], car.z - spot[1]) < 80,
    `${Math.hypot(car.x - spot[0], car.z - spot[1]).toFixed(0)} m away`);
}

{
  const race = fresh(), car = race.cars[0], cps = race.course.checkpoints;
  car.place(cps[3].x, cps[3].z, 0);
  race.step([{}, {}], 1 / CFG.physicsHz);
  check('checkpoints only count in order', car.next === 0);
  for (const cp of cps) {
    car.place(cp.x, cp.z, car.heading);
    race.step([{}, {}], 1 / CFG.physicsHz);
  }
  check('passing every checkpoint finishes the race', car.finishTime !== null && race.winner === 0);
  run(race, [{}, {}], CFG.afterFinish + 0.5);
  check('the race ends after the grace period', race.state === 'over');
}

{
  // Autopilot that follows the recorded drive: the course must be drivable end to end.
  const race = fresh(), path = race.course.path;
  let k = 0;
  const pilot = r => {
    const car = r.cars[0];
    while (k < path.length - 1 && Math.hypot(path[k][0] - car.x, path[k][1] - car.z) < 12) k++;
    const cp = r.course.checkpoints[Math.min(car.next, r.course.checkpoints.length - 1)];
    const [tx, tz] = k < path.length - 1 ? path[k] : [cp.x, cp.z];
    const want = Math.atan2(tx - car.x, -(tz - car.z));
    const err = Math.atan2(Math.sin(want - car.heading), Math.cos(want - car.heading));
    return [{ throttle: car.speed > 14 ? 0.3 : 1, steer: Math.max(-1, Math.min(1, err * 2.5)), reset: false }, {}];
  };
  run(race, pilot, 400);
  const car = race.cars[0];
  check('an autopilot on the drive route finishes', car.finishTime !== null,
    car.finishTime !== null ? `${car.finishTime.toFixed(0)} s, health ${car.health.toFixed(0)}` : `stuck at checkpoint ${car.next}`);
}



{
  const race = new Race(scene, ground, { traffic: 8 });
  race.clock = 0; race.state = 'racing';
  check('traffic spawns, with a school bus and a fire truck', race.npcs.length >= 8 && race.npcs.some(n => n.spec.id === 'bus') && race.npcs.some(n => n.spec.id === 'firetruck'), `${race.npcs.length} vehicles`);
  let busStopped = false;
  let samples = 0, onRoad = 0, inside = 0, fastest = 0;
  for (const c of race.cars) c.frozen = 999;
  for (let t = 0; t < 120; t += 1 / CFG.physicsHz) {
    race.step([{}, {}], 1 / CFG.physicsHz);
    for (const n of race.npcs) {
      samples++;
      if (ground.isRoad(n.x, n.z)) onRoad++;
      if (ground.blocked(n.x, n.z)) inside++;
      if (n.chase === null && !n.knocked) fastest = Math.max(fastest, n.speed / (TRAFFIC.fastRoads[race.graph.roads[n.edge.ri].type] || 1));
      if (n.spec.id === 'bus' && n.dwell > 0) busStopped = true;
    }
  }
  for (const c of race.cars) c.frozen = 0;
  const moved = race.npcs.filter(n => n.speed > 1).length;
  check('traffic keeps to the roads', onRoad / samples > 0.85, `${(100 * onRoad / samples).toFixed(0)}% of samples on asphalt`);
  check('traffic never drives into buildings', inside === 0);
  check('traffic keeps to the speed limit', fastest <= 14.1, `top ${(fastest * 3.6).toFixed(0)} km/h in a 50 zone`);
  check('the school bus pulls up at a stop', busStopped);
  check('traffic keeps moving', moved >= race.npcs.length / 2, `${moved} of ${race.npcs.length} moving`);

  // Park a player car in front of an NPC: it should stop short.
  const car = race.cars[0];
  const left = c => { const [tx, tz] = race.graph.joint(c.edge, c.next); return Math.hypot(tx - c.x, tz - c.z); };
  const n = race.npcs.filter(c => c.wrecked <= 0 && !c.spec.length).sort((a, b) => left(b) - left(a))[0];
  const [fx, fz] = fwd(n.heading), ahead = Math.min(25, left(n) - 4);
  car.place(n.x + fx * ahead, n.z + fz * ahead, n.heading);
  car.frozen = 4;
  const ev = run(race, [{}, {}], 4);
  const gap = Math.hypot(car.x - n.x, car.z - n.z);
  check('traffic stops behind a stopped car', !ev.some(e => e.type === 'bump' && e.cars.includes(n.id)) && gap > CFG.carLength && gap < 20 && n.speed < 0.5,
    `gap ${gap.toFixed(1)} m, npc ${n.speed.toFixed(1)} m/s, placed ${ahead.toFixed(1)} m ahead, knocked ${n.knocked.toFixed(1)}`);

  // Ram an NPC side-on at speed: it takes damage and gets knocked.
  // One with a clear, level run in from the side (street trees stand on the verges).
  const clear = (c, sd) => {
    const [hx, hz] = fwd(c.heading), y = ground.heightAt(c.x, c.z), across = Math.atan2(hz * sd, hx * sd);
    return [0, 1, 2, 3, 4, 5, 6, 7, 8, 9].every(d => !race.footprintHits(c.x - hz * sd * d, c.z + hx * sd * d, across).length && Math.abs(ground.heightAt(c.x - hz * sd * d, c.z + hx * sd * d) - y) < 1);
  };
  const m = race.npcs.find(c => c !== n && c.wrecked <= 0 && !c.spec.length && (clear(c, 1) || clear(c, -1)));
  const side = clear(m, 1) ? 1 : -1;
  m.knocked = 3; m.vx = m.vz = 0;
  const [mx, mz] = fwd(m.heading), sx = -mz * side, sz = mx * side;
  car.place(m.x + sx * 8, m.z + sz * 8, Math.atan2(-sx, sz));
  const [cx, cz] = fwd(car.heading);
  car.vx = cx * 18; car.vz = cz * 18;
  const ev2 = run(race, [{ throttle: 1 }, {}], 0.8);
  check('ramming traffic damages it', m.health < 100 && ev2.some(e => e.type === 'bump' && e.npc), `npc health ${m.health.toFixed(0)}`);

  // Ramming traffic sets the police on you; they catch a car that waits, which pulls over and starts again.
  const cops = race.npcs.filter(c => c.spec.police);
  check('police patrol in the traffic', cops.length === 2);
check('crashing into traffic sends police after you', ev2.some(e => e.type === 'wanted' && e.car === 0) && cops.some(c => c.chase === 0),
    `${cops.filter(c => c.chase === 0).length} chasing`);
  const d0 = Math.min(...cops.map(c => Math.hypot(c.x - car.x, c.z - car.z)));
  let caughtAt = null, track = [];
  const ev3 = run(race, r => {
    if (caughtAt === null && r.events.some(e => e.type === 'busted')) caughtAt = r.clock;
    track.push(...cops.filter(c => c.chase === 0).map(c => ground.blocked(c.x, c.z)));
    return [{ brake: 1 }, {}];
  }, 60);
  const busted = ev3.find(e => e.type === 'busted' && e.car === 0);
  check('police catch you', !!busted, `from ${d0.toFixed(0)} m${caughtAt !== null ? ` in ${caughtAt.toFixed(0)} s of race clock` : ''}`);
  check('chasing police stay out of buildings', !track.some(Boolean));
  check('caught: you pull over and respawn', ev3.some(e => e.type === 'respawn' && e.car === 0) && car.busted <= 0 && car.wanted <= 0);
  check('police go back to patrolling', cops.every(c => c.chase === null));
}

{
  // One player: a single car, still racing traffic and police.
  const race = new Race(scene, ground, { traffic: 8 });
  race.reset(['sports']);
  const ev = run(race, [{ throttle: 1 }], CFG.countdown + 3);
  const car = race.cars[0];
  check('one player mode races a single car', race.cars.length === 1 && car.spec.id === 'sports' && car.speed > 5 && race.placeOf(car) === 1 && ev.some(e => e.type === 'go'),
    `${car.speed.toFixed(1)} m/s`);
  race.reset(['sedan', 'van']);
  check('two players again after a solo race', race.cars.length === 2);
}

{
  // Four players: a two-by-two grid, all distinct places, everyone gets going.
  const race = new Race(scene, ground, { traffic: 8 });
  race.reset(['sedan', 'van', 'hatch', 'sports']);
  const c = race.cars, gaps = [];
  for (let a = 0; a < 4; a++) for (let b = a + 1; b < 4; b++) gaps.push(Math.hypot(c[a].x - c[b].x, c[a].z - c[b].z));
  check('four players start in a grid without overlapping', c.length === 4 && Math.min(...gaps) > 4, `closest ${Math.min(...gaps).toFixed(1)} m`);
  run(race, [0, 1, 2, 3].map(() => ({ throttle: 1 })), CFG.countdown + 4);
  const places = c.map(car => race.placeOf(car)).sort();
  check('four players: places 1st to 4th', places.join() === '1,2,3,4', places.join());
  check('four players all moving', c.every(car => car.speed > 3 || car.wrecked > 0), c.map(car => car.speed.toFixed(0)).join(' '));
}

{
  // Police switched off: no patrols, and crashing into traffic brings no chase.
  const race = new Race(scene, ground, { traffic: 8 });
  race.police = false;
  race.reset(['sedan']);
  race.clock = 0; race.state = 'racing';
  race.offence(race.cars[0], 'crash');
  check('police can be switched off', !race.npcs.some(n => n.spec.police) && race.cars[0].wanted === 0);
}


{
  // The B1 double-decker runs on Condamine Street and pulls in at a B-Line stop.
  const race = new Race(scene, ground, { traffic: 8 });
  race.clock = 0; race.state = 'racing';
  for (const c of race.cars) c.frozen = 999;
  const b = race.npcs.find(n => n.spec.id === 'bline');
  let onStreet = 0, samples = 0, stopped = false;
  for (let t = 0; t < 300 && b && !stopped; t += 1 / CFG.physicsHz) {
    race.step([{}, {}], 1 / CFG.physicsHz);
    const bus = race.npcs.find(n => n.spec.id === 'bline');
    samples++;
    if (race.graph.roads[bus.edge.ri].name === 'Condamine Street') onStreet++;
    if (bus.dwell > 0) stopped = true;
  }
  check('a B1 double-decker runs on Condamine Street', b && onStreet / samples > 0.8, `${(100 * onStreet / Math.max(1, samples)).toFixed(0)}% on Condamine, ${race.graph.lineStops.bline.length} B-Line stops`);
  check('the B1 stops at a B-Line stop', stopped);
}

{
  // The Condamine Street median is a kerb: you can drive over it with a bump.
  const race = fresh(), car = race.cars[0];
  const m = scene.medians.find(l => l.length > 20), [mx, mz] = m[Math.floor(m.length / 2)], [nx, nz] = m[Math.floor(m.length / 2) + 1];
  const h = Math.atan2(nx - mx, -(nz - mz)) + Math.PI / 2, [fx, fz] = fwd(h);
  car.place(mx - fx * 8, mz - fz * 8, h);
  car.vx = fx * 12; car.vz = fz * 12;
  const ev = run(race, [{ throttle: 0.5 }, {}], 1.5);
  const past = (car.x - mx) * fx + (car.z - mz) * fz;
  check('you can drive over a road median', past > 4 && ev.some(e => e.type === 'kerb' && e.car === 0), `${past.toFixed(1)} m past it`);
}

{
  const race = fresh(), names = race.tracks.map(t => t.name), bad = [];
  for (let i = 0; i < race.tracks.length; i++) {
    race.setTrack(i);
    const c = race.course;
    if (c.checkpoints.length < 8 || !ground.isRoad(c.start.x, c.start.z) || race.cars.some(car => ground.blocked(car.x, car.z))) bad.push(names[i]);
  }
  check('every track has a start on the road and checkpoints', race.tracks.length > 1 && !bad.length, `${names.join(', ')}${bad.length ? ` · bad: ${bad.join(', ')}` : ''}`);
}

process.exit(failed ? 1 : 0);

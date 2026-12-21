import * as THREE from 'three';
import { CARS, CFG } from './config.js';
import { Controls } from './input.js';
import { CarModel, KerbBins, PLAYER_COLOURS, PLAYER_LAYERS, Particles, SkidMarks, drawHome } from './scene3d.js';
import { Ground, Race, fwd } from './sim.js';
import { Sound } from './sound.js';
import { Walker } from './people.js';
import { RIDES } from './play.js';

// The published site names its own (gzipped) copy of the map; locally the live export is used and watched.
const PUBLISHED = document.querySelector('meta[name="gamedata"]')?.content;
const DATA = new URL(PUBLISHED || '../../data/gamedata/manly_vale/', location.href);
const NAMES = ['Player 1', 'Player 2', 'Player 3', 'Player 4'];
const CSS_COLOURS = ['#4f93ff', '#ff5a4f', '#3ee07a', '#ffd23a'];
const SEATS = 4;

const loading = document.getElementById('loading');
const DATA_FILES = ['scene.json', 'height.bin', 'surface.bin', 'solid.bin'];
const VISUAL_MODULES = ['scene3d.js', 'signs.js', 'critters.js', 'people.js', 'playground.js', 'fences.js', 'beach.js'];

async function loadData() {
  const get = async f => {
    const gz = PUBLISHED && f.endsWith('.bin');
    const r = await fetch(new URL(gz ? `${f}.gz` : f, DATA), { cache: PUBLISHED ? 'default' : 'no-store' });
    if (!r.ok) throw new Error(`${f}: ${r.status}`);
    return gz ? new Response(r.body.pipeThrough(new DecompressionStream('gzip'))) : r;
  };
  const [d, h, s, so] = await Promise.all([
    get('scene.json').then(r => r.json()),
    get('height.bin').then(r => r.arrayBuffer()).then(b => new Float32Array(b)),
    get('surface.bin').then(r => r.arrayBuffer()).then(b => new Uint8Array(b)),
    get('solid.bin').then(r => r.arrayBuffer()).then(b => new Uint8Array(b)),
  ]);
  const [hw, hd] = d.height_size || [d.width, d.depth];
  if (h.length !== hw * hd || so.length !== d.width * d.depth) throw new Error('map files are mid-write');
  // Ground tiles (or one texture for older single-image maps) and the minimap overview.
  const t = Date.now(), loader = new THREE.TextureLoader();
  const list = d.tiles?.list || [{ file: 'ground.jpg', x: 0, z: 0, w: d.width, h: d.depth }];
  const tiles = await Promise.all(list.map(async tile => {
    const tex = await loader.loadAsync(new URL(`${tile.file}?t=${t}`, DATA).href);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 8;
    return { ...tile, tex };
  }));
  const mini = d.minimap ? await loader.loadAsync(new URL(`${d.minimap.file}?t=${t}`, DATA).href) : tiles[0].tex;
  return { data: d, ground: new Ground(d, h, s, so), tiles, mini: { image: mini.image, ppm: d.minimap?.px_per_m || tiles[0].tex.image.width / d.width } };
}

let { data, ground, tiles, mini } = await loadData();
const race = new Race(data, ground);
const controls = new Controls();
const sound = new Sound();

const canvas = document.getElementById('view');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
if (!PUBLISHED) window.dev = { race, THREE, renderer, scene: () => scene3, beach: () => beach };
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.shadowMap.autoUpdate = false;

const scene3 = new THREE.Scene();
let worldRoot = null;
let course3d = null;
let courseRoot = null;
let scene3d = null;
let streets = null;
let treeView = null;
let fences = null;
let aimShadow = null;
let letterboxes = null;
let critters = null, beach = null;
let playgrounds = null;
let smokeSources = [];
let people = null;
const fallDirs = new Map();
await buildVisuals('');
const models = PLAYER_COLOURS.map((c, i) => new CarModel(scene3, c, 'sedan', { number: i + 1 }));
const walkers = PLAYER_COLOURS.map(c => new Walker(scene3, c));
// Where a player is: their car, or themselves when out of it.
const me = car => car.foot || car;
const particles = new Particles(scene3);
const skids = new SkidMarks(scene3);
const kerbBins = new KerbBins(scene3);
const npcModels = new Map();
const carById = id => (id < 100 ? race.cars[id] : race.npcs.find(n => n.id === id));
const nearestSeat = (x, z) => {
  let best = 0;
  race.cars.forEach((c, i) => { if (Math.hypot(c.x - x, c.z - z) < Math.hypot(race.cars[best].x - x, race.cars[best].z - z)) best = i; });
  return best;
};
// Car k is driven from seat lineup[k]; rumble the pad in that seat, or every pad for a solo player.
const rumble = (k, ...a) => (race.cars.length === 1 ? [0, 1, 2, 3].forEach(s => controls.rumble(s, ...a)) : controls.rumble(lineup[k], ...a));
// A solo player can drive with any controller or either set of keys.
const merge = list => list.reduce((a, b) => {
  const s = { ...a, name: a.name || b.name };
  for (const k of ['throttle', 'brake']) s[k] = Math.max(a[k], b[k]);
  s.steer = a.steer || b.steer;
  s.stickY = a.stickY || b.stickY;
  for (const k of ['handbrake', 'boost', 'reset', 'horn', 'hornHeld', 'start', 'view', 'a', 'exit']) s[k] = a[k] || b[k];
  return s;
});

function syncNpcModels() {
  const live = new Set();
  for (const n of race.npcs) {
    live.add(n.id);
    let m = npcModels.get(n.id);
    if (!m) npcModels.set(n.id, m = new CarModel(scene3, n.colour, n.spec.id));
    m.setType(n.spec.id);
    m.update(n);
  }
  for (const [id, m] of npcModels) if (!live.has(id)) { scene3.remove(m.group); npcModels.delete(id); }
}
const cameras = PLAYER_LAYERS.map(layer => {
  const cam = new THREE.PerspectiveCamera(68, 1, 0.3, 900);
  cam.layers.enable(layer);
  return cam;
});

// Rebuilds every world mesh from the current data with freshly imported visual modules.
async function buildVisuals(version) {
  const q = version ? `?v=${version}` : '';
  const [s3, sg, cr, pp, pg, fz, bc] = await Promise.all(VISUAL_MODULES.map(m => import(`./${m}${q}`)));
  const root = new THREE.Group();
  const world = s3.buildWorld(root, data, ground, tiles);
  courseRoot = new THREE.Group();
  root.add(courseRoot);
  const course = s3.buildCourse3d(courseRoot, race, ground);
  scene3d = s3;
  const signs = sg.buildSigns(root, data, ground);
  const wildlife = new cr.Critters(root, data, ground);
  const walkers = new pp.People(root, data, ground);
  const play = new pg.Playgrounds(root, data, ground);
  const fenceView = new fz.Fences(root, data, ground);
  const shore = new bc.Beach(root, data, ground);
  if (worldRoot) {
    scene3.remove(worldRoot);
    disposeTree(worldRoot, new Set(tiles.map(t => t.tex)));
  }
  scene3.background = root.background;
  scene3.fog = root.fog;
  scene3.add(root);
  worldRoot = root;
  course3d = course;
  streets = streetIndex(data.roads || []);
  treeView = world?.trees || null;
  aimShadow = world?.sun || null;
  critters = wildlife;
  beach = shore;
  smokeSources = signs?.smoke || [];
  letterboxes = signs?.letterboxes || null;
  race.letterboxes?.forEach((b, i) => { if (b.down) letterboxes?.knock(i, 0, 0, 0); });
  people = walkers;
  playgrounds = play;
  fences = fenceView;
  race.fences?.forEach((p, i) => { if (p.broken) fences.lieFlat(i); });
  for (const [i, [dx, dz]] of fallDirs) treeView?.fell(i, dx, dz);
  renderer.shadowMap.needsUpdate = true;
}

function switchTrack(step) {
  race.setTrack(race.track + step);
  courseRoot.parent.remove(courseRoot);
  disposeTree(courseRoot, new Set());
  courseRoot = new THREE.Group();
  worldRoot.add(courseRoot);
  course3d = scene3d.buildCourse3d(courseRoot, race, ground);
  minimapBase = makeMinimapBase();
  trackMapKey = '';
  sound.tone(0, 440 + race.track * 80, 0.08, 'triangle', 0.08);
  restart();
}

function disposeTree(root, keep) {
  root.traverse(o => {
    o.geometry?.dispose();
    for (const m of [o.material].flat()) {
      if (!m) continue;
      for (const v of Object.values(m)) if (v?.isTexture && !keep.has(v)) v.dispose();
      m.dispose();
    }
  });
}

const stamps = {};
async function changed(urls) {
  let any = false;
  for (const u of urls) {
    const r = await fetch(u, { method: 'HEAD', cache: 'no-store' }).catch(() => null);
    const stamp = r?.ok ? `${r.headers.get('last-modified')}|${r.headers.get('content-length')}` : null;
    if (stamp && u in stamps && stamps[u] !== stamp) any = true;
    if (stamp) stamps[u] = stamp;
  }
  return any;
}

async function watchWorld() {
  const dataUrls = DATA_FILES.map(f => new URL(f, DATA).href);
  const codeUrls = VISUAL_MODULES.map(m => new URL(m, import.meta.url).href);
  await changed([...dataUrls, ...codeUrls]);
  for (;;) {
    await new Promise(r => setTimeout(r, 1500));
    const dataChanged = await changed(dataUrls);
    const codeChanged = await changed(codeUrls);
    if (!dataChanged && !codeChanged) continue;
    await new Promise(r => setTimeout(r, 400));
    try {
      if (dataChanged) {
        const next = await loadData();
        const oldTiles = tiles;
        ({ data, ground, tiles, mini } = next);
        race.ground = ground;
        race.setTrees(data.trees || []);
        race.setFences(data.fences || []);
        race.setLetterboxes(data.props || []);
        race.setPlayground(data);
        fallDirs.clear();
        await buildVisuals(Date.now());
        for (const t of oldTiles) t.tex.dispose();
        minimapBase = makeMinimapBase();
      } else {
        await buildVisuals(Date.now());
      }
      toast('World updated');
    } catch (e) {
      console.error(e);
      toast(`World update failed: ${e.message}`);
      for (const u of [...dataUrls, ...codeUrls]) delete stamps[u];
      await changed([...dataUrls, ...codeUrls]);
    }
  }
}

function toast(text) {
  const t = document.getElementById('toast');
  t.textContent = text;
  t.style.opacity = 1;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => (t.style.opacity = 0), 2500);
}

function streetIndex(roads) {
  const cell = 25, grid = new Map();
  for (const r of roads) {
    for (let i = 1; i < r.points.length; i++) {
      const [x0, z0] = r.points[i - 1], [x1, z1] = r.points[i];
      const seg = { name: r.name, x0, z0, x1, z1, half: r.width / 2 + 3 };
      for (let gx = Math.floor(Math.min(x0, x1) / cell) - 1; gx <= Math.floor(Math.max(x0, x1) / cell) + 1; gx++)
        for (let gz = Math.floor(Math.min(z0, z1) / cell) - 1; gz <= Math.floor(Math.max(z0, z1) / cell) + 1; gz++) {
          const k = gx * 100000 + gz;
          if (!grid.has(k)) grid.set(k, []);
          grid.get(k).push(seg);
        }
    }
  }
  return (x, z) => {
    let best = null, bestD = Infinity;
    for (const s of grid.get(Math.floor(x / cell) * 100000 + Math.floor(z / cell)) || []) {
      const dx = s.x1 - s.x0, dz = s.z1 - s.z0, L = dx * dx + dz * dz || 1;
      const t = Math.max(0, Math.min(1, ((x - s.x0) * dx + (z - s.z0) * dz) / L));
      const d = Math.hypot(x - s.x0 - dx * t, z - s.z0 - dz * t);
      if (d < s.half && d < bestD) { bestD = d; best = s.name; }
    }
    return best;
  };
}

const huds = [0, 1, 2, 3].map(i => makeHud(i));
const centre = document.getElementById('centre');
const menu = document.getElementById('menu');
const menuText = menu.querySelector('.text');
let minimapBase = makeMinimapBase();
// Opening credits stay up for a few seconds (a key or click skips them), then fade out.
const endCredits = () => {
  unlockSpeech();
  loading.classList.add('gone');
  setTimeout(() => loading.remove(), 900);
};
loading.querySelector('.status').textContent = 'Press any key or click to start';
loading.addEventListener('click', endCredits, { once: true });
addEventListener('keydown', endCredits, { once: true });
if (!PUBLISHED) watchWorld();

let paused = false;
let selecting = true;
// Player 1 is always on the home screen; 2 joins from the keyboard or a pad, 3 and 4 with a controller.
const joined = [true, false, false, false];
let lineup = [0];
const picks = [1, 1, 0, 3];
const ready = [false, false, false, false];
const selPrev = [0, 0, 0, 0];
let last = performance.now();
let acc = 0;
let lastBeep = null;
const snap = [true, true, true, true];
const flashUntil = [0, 0, 0, 0];
let layoutKey = '';

function frame(now) {
  const dt = Math.min((now - last) / 1000, 0.1);
  last = now;
  const raw = controls.poll(), wasSelecting = selecting;
  if (selecting) handleSelect(raw);
  const inputs = !selecting && lineup.length === 1 ? [merge(raw)] : lineup.map(s => raw[s]);
  if (!wasSelecting) handleMeta(inputs);
  else if (raw.some(s => s.view)) controls.swapped = !controls.swapped;
  layout(race.cars.length);
  for (let k = race.cars.length; k < SEATS; k++) {
    sound.update(k, 0, 0, false);
    sound.skid(k, 0);
    sound.siren(k, 0);
  }

  if (!paused && !selecting) {
    acc += dt;
    const step = 1 / CFG.physicsHz;
    let first = true;
    while (acc >= step) {
      race.step(inputs.map(s => ({ ...s, reset: first && s.reset, exit: first && s.exit })), step);
      handleEvents(race.events);
      first = false;
      acc -= step;
    }
  }
  inputs.forEach((s, i) => sound.hornHold(i, !!s.hornHeld && !paused && !race.cars[i]?.foot, race.cars[i]?.spec.id));
  if (!selecting) countdownBeeps();

  race.cars.forEach((car, i) => {
    models[i].setType(selecting ? CARS[picks[lineup[i]]].id : car.spec.id);
    models[i].update(car);
    walkers[i].update(selecting ? null : car.foot);
    sound.update(i, car.speed, car.wrecked > 0 || car.foot ? 0 : inputs[i].throttle, car.wrecked <= 0 && !car.foot && !paused);
    if (!paused) emitDamage(car, dt);
    if (!paused && !selecting) skidMarks(car, car.foot ? {} : inputs[i]);
    else sound.skid(i, 0);
    if (!paused && car.boosting > 0) {
      const [fx, fz] = fwd(car.heading), [rx, rz] = [-fz, fx];
      for (const side of [-0.5, 0.5]) particles.emit(car.x - fx * 2.3 + rx * side, car.y + 0.45, car.z - fz * 2.3 + rz * side, 'fire');
    }
  });
  models.forEach((m, i) => { m.group.visible = i < race.cars.length; });
  walkers.forEach((w, i) => { if (i >= race.cars.length) w.update(null); });
  const players = race.cars.map(me);
  course3d.update(race.cars);
  syncNpcModels();
  const trucks = race.npcs.filter(n => (n.spec.siren || n.chase != null) && n.wrecked <= 0);
  race.cars.forEach((c, i) => {
    const near = trucks.map(n => [Math.hypot(n.x - c.x, n.z - c.z), n]).sort((a, b) => a[0] - b[0])[0];
    const d = near ? near[0] : Infinity, yelp = !!near && near[1].chase != null && d < 70;
    sound.siren(i, paused || selecting ? 0 : Math.max(0, 1 - d / 160) ** 1.5, yelp);
  });
  if (!paused) for (const n of race.npcs) emitDamage(n, dt);
  if (!paused) for (const p of smokeSources) if (Math.random() < dt * 5) particles.emit(p.x, p.y, p.z, 'bbq');
  const movers = [...race.cars, ...race.npcs];
  const seen = race.events.length;
  for (const p of people?.update(paused ? 0 : dt, movers) || []) {
    sound.tone(nearestSeat(p.x, p.z), 700, 0.08, 'triangle', 0.05);
    if (!p.scaredBy?.npc && p.scaredBy?.speed > CFG.scareSpeed) race.offence(p.scaredBy, 'people');
  }
  handleEvents(race.events.splice(seen));
  for (const b of critters?.update(paused ? 0 : dt, players) || []) {
    if (!b.kind || b.kind === 'duck') sound.squawk(nearestSeat(b.x, b.z));
  }
  for (const b of beach?.update(paused ? 0 : dt, players) || []) sound.gull(nearestSeat(b.x, b.z));
  for (const s of critters?.sightings.splice(0) || []) {
    if (!selecting && race.state === 'racing') for (const k of s.cars) say(k, s.text || 'Look! The Manly Dam monster is waving at me!', NAMES[k].toUpperCase(), true);
  }
  for (const i of treeView?.update(paused ? 0 : dt) || []) {
    const t = race.trees[i];
    sound.crash(nearestSeat(t.x, t.z), 9);
    const [dx, dz] = fallDirs.get(i) || [0, 0], px = t.x + dx * 6, pz = t.z + dz * 6;
    for (let k = 0; k < 10; k++) particles.emit(px, ground.heightAt(px, pz) + 0.5, pz, 'dust');
    renderer.shadowMap.needsUpdate = true;
  }
  playgrounds?.update(race.playground.poses, players);
  if (fences?.update(paused ? 0 : dt)) renderer.shadowMap.needsUpdate = true;
  letterboxes?.update(paused ? 0 : dt);
  particles.update(paused ? 0 : dt);
  render(dt);
  race.cars.forEach((car, i) => updateHud(i, car, inputs[i]));
  updateCentre(inputs);
  requestAnimationFrame(frame);
}

function handleMeta(inputs) {
  if (inputs.some(s => s.view)) controls.swapped = !controls.swapped;
  if (paused && inputs.some(s => s.horn)) backToSelect();
  else if (race.state === 'over') {
    if (inputs.some(s => s.start || s.a)) backToSelect();
  } else if (inputs.some(s => s.start)) {
    paused = !paused;
  }
}

function handleSelect(raw) {
  let go = false;
  const step = raw.some(s => s.next) ? 1 : raw.some(s => s.prev) ? -1 : 0;
  if (step && race.tracks.length > 1) switchTrack(step);
  if (raw.some(s => s.reset)) {
    race.police = !race.police;
    sound.tone(0, race.police ? 660 : 330, 0.1, 'square', 0.07);
    restart();
  }
  if (raw.some(s => s.mode)) {
    race.explore = !race.explore;
    sound.tone(0, race.explore ? 520 : 390, 0.1, 'triangle', 0.08);
    minimapBase = makeMinimapBase();
    trackMapKey = '';
    restart();
  }
  const solo = joined.filter(Boolean).length === 1;
  raw.forEach((s, seat) => {
    if (!joined[seat]) {
      if ((seat === 1 || controls.pads[seat]) && (s.a || s.start)) {
        joined[seat] = true;
        sound.checkpoint(0);
        restart();
      }
      return;
    }
    const k = lineup.indexOf(seat), dir = s.steer > 0.6 ? 1 : s.steer < -0.6 ? -1 : 0;
    if (!ready[seat] && dir && dir !== selPrev[seat]) {
      picks[seat] = (picks[seat] + dir + CARS.length) % CARS.length;
      sound.tone(k, 330 + picks[seat] * 60, 0.06, 'square', 0.06);
    }
    selPrev[seat] = dir;
    if (ready[seat] && (s.start || (solo && s.a))) {
      go = true;
    } else if ((s.a || s.start) && !ready[seat]) {
      ready[seat] = true;
      sound.checkpoint(k);
    } else if (s.horn && ready[seat]) {
      ready[seat] = false;
    } else if (s.horn && seat >= 1) {
      joined[seat] = false;
      restart();
    }
  });
  // With two or more, it starts once everyone is ready; a ready player can press Menu to go now. Anyone who joined races.
  if ((!solo && joined.every((j, seat) => !j || ready[seat])) || go) {
    lineup = joined.flatMap((j, seat) => (j ? [seat] : []));
    selecting = false;
    restart();
  }
}

function backToSelect() {
  selecting = true;
  ready.fill(false);
  restart();
}

function restart() {
  if (selecting) lineup = joined.flatMap((j, seat) => (j ? [seat] : []));
  race.reset(lineup.map(seat => CARS[picks[seat]].id));
  skids.clear();
  kerbBins.reset();
  treeView?.reset();
  fences?.reset();
  letterboxes?.reset();
  fallDirs.clear();
  renderer.shadowMap.needsUpdate = true;
  paused = false;
  overviewView = null;
  snap.fill(true);
  placeLines();
  lastBeep = null;
}

const COP_LINES = {
  crash: ['Oi! We saw that crash. Pull over!', 'Police! Stop the car right now!', 'That was very naughty. Pull over!'],
  people: ['Oi! Watch out for the people!', 'You nearly hit someone! Pull over, you naughty driver!', 'Mind the people! Pull over now!'],
  chase: ['You are being very naughty!', 'Naughty, naughty! Pull over!', 'Slow down, you naughty driver!', 'We will catch you, you cheeky thing!',
    'This is the police. Stop being naughty!', 'Pull over, mate!', 'Naughty driving is not allowed in Manly Vale!'],
  busted: ['Naughty! You have been very naughty today.', 'Gotcha! That was very naughty driving.', 'Naughty! No more crashing, okay?'],
  escaped: ['They got away. This time!', 'Where did they go?'],
};
const copSaid = [0, 0, 0, 0];
// Kids' lines when a player first drives past a place; the school is "my school" only in the local copy.
let places = [];
function placeLines() {
  const school = data.signs?.find(s => s.kind === 'school_sign'), dam = data.dam_walls?.[0];
  places = [];
  if (school) places.push({ spots: [school], r: 45, line: data.home ? "Hey, that's my school!" : "Hey, there's the school!" });
  if (dam) {
    const cx = dam.ring.reduce((a, p) => a + p[0], 0) / dam.ring.length, cz = dam.ring.reduce((a, p) => a + p[1], 0) / dam.ring.length;
    const spots = (data.props || []).filter(p => ['bbq', 'picnic_table', 'shelter'].includes(p.kind) && Math.hypot(p.x - cx, p.z - cz) < 900);
    if (spots.length) places.push({ spots, r: 50, line: 'Hey, we should have a barbecue!' });
  }
  const sand = (data.surf || []).flatMap(c => c.filter((_, i) => i % 4 === 0).map(([x, z, nx, nz]) => ({ x: x - nx * 20, z: z - nz * 20 })));
  if (sand.length) places.push({ spots: sand, r: 70, line: 'Can we go for a swim?' });
  for (const p of places) p.said = [false, false, false, false];
}

// The police speak with an Australian voice where the browser has one, and the words show on screen.
function copSays(k, kind) {
  const list = COP_LINES[kind], line = list[Math.floor(Math.random() * list.length)];
  copSaid[k] = performance.now();
  say(k, line, 'POLICE');
}

function say(k, line, who, kid = false) {
  const hud = huds[k];
  hud.cop.dataset.who = who;
  hud.cop.textContent = line;
  hud.cop.style.opacity = 1;
  clearTimeout(hud.copTimer);
  hud.copTimer = setTimeout(() => (hud.cop.style.opacity = 0), 3200);
  const synth = window.speechSynthesis;
  if (!synth) return;
  const id = ++spoken;
  const attempt = (tries, wait) => setTimeout(() => {
    if (id !== spoken) return;
    const u = utterance(line, kid, synth.getVoices());
    // Chrome drops speech whose utterance is garbage-collected.
    speaking = u;
    u.onstart = () => (u.started = true);
    u.onerror = e => {
      if (e.error === 'interrupted' || e.error === 'canceled') return;
      console.warn('speech:', e.error);
      speechBlocked = e.error === 'not-allowed';
      hud.cop.textContent = `${line} (${speechBlocked ? 'click or press a key to hear voices' : `no voice: ${e.error}`})`;
    };
    synth.speak(u);
    // A stuck speech engine never starts the line: reset it and try again.
    if (tries) setTimeout(() => { if (speaking === u && !u.started && !speechBlocked) { synth.cancel(); attempt(tries - 1, 80); } }, 1500);
  }, wait);
  const busy = synth.speaking || synth.pending;
  if (busy) synth.cancel();
  attempt(1, busy ? 80 : 0);
}

function utterance(line, kid, voices) {
  const u = new SpeechSynthesisUtterance(line);
  const aussie = voices.find(v => v.lang === 'en-AU') || voices.find(v => v.lang.startsWith('en')) || null;
  const child = kid && voices.find(v => /^(Junior|Princess)\b/.test(v.name));
  u.voice = child || aussie;
  u.rate = kid ? 1.1 : 1.05;
  u.pitch = child ? 1.2 : kid ? 2 : 0.8;
  return u;
}

// Safari only lets a page talk after it has spoken from inside a key press or click, so say nothing then.
function unlockSpeech() {
  const synth = window.speechSynthesis;
  if (!synth) return;
  synth.cancel();
  const u = new SpeechSynthesisUtterance(' ');
  u.volume = 0;
  synth.speak(u);
  speechBlocked = false;
}
let speaking = null, spoken = 0, speechBlocked = false;
window.speechSynthesis?.getVoices();
for (const type of ['pointerdown', 'keydown']) addEventListener(type, () => speechBlocked && unlockSpeech());

function handleEvents(events) {
  for (const e of events) {
    if (e.type === 'crash') {
      const car = carById(e.car), [fx, fz] = fwd(car.heading);
      const seat = e.npc ? nearestSeat(car.x, car.z) : e.car;
      sound.crash(seat, e.npc ? e.impact * 0.6 : e.impact);
      if (!e.npc) rumble(e.car, e.impact / 15, 180);
      for (let k = 0; k < 8; k++) particles.emit(car.x + fx * 2, car.y + 0.8, car.z + fz * 2, 'spark');
      if (car.spec?.toy === 'brick') for (let k = 0; k < Math.min(14, e.impact); k++) particles.emit(car.x, car.y + 1, car.z, 'brick', PLAYER_COLOURS[e.car]);
    } else if (e.type === 'letterbox') {
      letterboxes?.knock(e.box, e.dx, e.dz, e.impact);
      sound.crash(e.car, Math.min(4, e.impact * 0.3));
      rumble(e.car, 0.25, 90);
    } else if (e.type === 'wanted') {
      flash(e.car, e.why === 'people' ? 'POLICE! Mind the people' : 'POLICE!', '#4da3ff');
      copSays(e.car, e.why === 'people' ? 'people' : 'crash');
      sound.tone(e.car, 520, 0.25, 'square', 0.08);
      rumble(e.car, 0.5, 300);
    } else if (e.type === 'busted') {
      copSays(e.car, 'busted');
      sound.tone(e.car, 180, 0.5, 'sawtooth', 0.1);
      rumble(e.car, 0.8, 500);
    } else if (e.type === 'escaped') {
      copSays(e.car, 'escaped');
      flash(e.car, 'GOT AWAY!', '#7dff8a');
    } else if (e.type === 'treehit' || e.type === 'treefall') {
      const car = carById(e.car), t = race.trees[e.tree], y = ground.heightAt(t.x, t.z);
      const seat = e.car < 100 ? e.car : nearestSeat(t.x, t.z);
      const s = Math.hypot(car.vx, car.vz) || 1, [hx, hz] = fwd(car.heading);
      const [dx, dz] = e.type === 'treefall' ? [e.dx, e.dz] : s > 0.5 ? [car.vx / s, car.vz / s] : [hx, hz];
      for (let k = 0; k < (e.type === 'treefall' ? 24 : 10); k++) particles.emit(t.x, y + 4 + Math.random() * 4, t.z, 'leaf');
      sound.crash(seat, e.impact * 0.7);
      if (e.car < 100) rumble(e.car, e.impact / 15, 200);
      if (e.type === 'treefall') {
        fallDirs.set(e.tree, [dx, dz]);
        treeView?.fell(e.tree, dx, dz);
        if (e.car < 100) flash(e.car, 'TIMBER!', '#9be36a');
      } else {
        treeView?.hit(e.tree, dx, dz, e.impact, e.health);
      }
    } else if (e.type === 'fencebreak') {
      const p = race.fences[e.panel], x = (p.a[0] + p.b[0]) / 2, z = (p.a[1] + p.b[1]) / 2, y = ground.heightAt(x, z);
      const seat = e.car < 100 ? e.car : nearestSeat(x, z);
      fences?.smash(e.panel, e.dx, e.dz, e.impact);
      for (let k = 0; k < 14; k++) particles.emit(x, y + 0.4 + Math.random(), z, k % 3 ? 'splinter' : 'dust');
      sound.crash(seat, Math.min(10, 3 + e.impact * 0.4));
      if (e.car < 100) rumble(e.car, Math.min(0.6, e.impact / 20), 140);
    } else if (e.type === 'binlift') {
      const seat = nearestSeat(e.x, e.z), me = race.cars[seat];
      sound.binLift(seat, Math.hypot(me.x - e.x, me.z - e.z));
    } else if (e.type === 'bin') {
      kerbBins.add(e.x, ground.heightAt(e.x, e.z), e.z, e.heading, e.colour);
    } else if (e.type === 'honk') {
      const n = carById(e.car), seat = nearestSeat(n.x, n.z), me = race.cars[seat];
      sound.honk(seat, e.kind, e.seconds, Math.hypot(me.x - n.x, me.z - n.z));
    } else if (e.type === 'kerb') {
      sound.tone(e.car, 70, 0.1, 'square', 0.2);
    } else if (e.type === 'land') {
      const car = race.cars[e.car];
      sound.crash(e.car, Math.min(12, e.impact * 2));
      rumble(e.car, Math.min(1, e.impact / 8), 160);
      for (let k = 0; k < 8; k++) particles.emit(car.x, car.y + 0.3, car.z, 'dust');
    } else if (e.type === 'roll') {
      const car = race.cars[e.car];
      sound.crash(e.car, 10 + e.impact * 2);
      rumble(e.car, 1, 300);
      for (let k = 0; k < 12; k++) particles.emit(car.x, car.y + 0.6, car.z, k % 2 ? 'spark' : 'dust');
      flash(e.car, 'ROLLED!', '#ff9a3d');
    } else if (e.type === 'righted') {
      sound.tone(e.car, 220, 0.12, 'square', 0.06);
    } else if (e.type === 'boost') {
      sound.boost(e.car);
      rumble(e.car, 0.45, 400);
      flash(e.car, 'BOOST!', '#5fd8ff');
    } else if (e.type === 'bump') {
      const [a, b] = e.cars.map(carById);
      for (const id of e.cars) if (id < 100) {
        sound.crash(id, e.impact);
        rumble(id, e.impact / 12, 220);
        flash(id, 'BUMP!', '#ffd84a');
      }
      for (let k = 0; k < 14; k++) particles.emit((a.x + b.x) / 2, (a.y + b.y) / 2 + 0.8, (a.z + b.z) / 2, 'spark');
    } else if (e.type === 'wreck' && e.npc) {
      const n = carById(e.car);
      sound.wreck(nearestSeat(n.x, n.z));
    } else if (e.type === 'wreck') {
      sound.wreck(e.car);
      rumble(e.car, 1, 600);
      flash(e.car, 'WRECKED!', '#ff5040');
    } else if (e.type === 'checkpoint' && !race.cars[e.car].finishTime) {
      sound.checkpoint(e.car);
    } else if (e.type === 'finish') {
      if (race.winner === e.car) sound.fanfare();
      flash(e.car, race.winner === e.car && race.cars.length > 1 ? 'WINNER!' : 'FINISHED', '#7dff8a');
    } else if (e.type === 'respawn') {
      snap[e.car] = true;
    } else if (e.type === 'getout' || e.type === 'getin') {
      snap[e.car] = true;
      sound.tone(e.car, e.type === 'getout' ? 520 : 390, 0.08, 'triangle', 0.06);
    } else if (e.type === 'moving') {
      flash(e.car, 'STOP FIRST!<small>It\'s dangerous to get out while the car is moving</small>', '#ffb84a');
      say(e.car, "It's dangerous to get out while the car is moving!", 'SAFETY');
    } else if (e.type === 'hopon' || e.type === 'hopoff') {
      sound.tone(e.car, e.type === 'hopon' ? 660 : 440, 0.08, 'triangle', 0.06);
    } else if (e.type === 'toofar') {
      flash(e.car, `Your car is ${Math.round(e.dist)} m away<small>Walk up to it to get in</small>`, '#ffd84a');
    } else if (e.type === 'noroom') {
      flash(e.car, 'No room to get out here', '#ffd84a');
    }
  }
}

function skidMarks(car, input) {
  const [fx, fz] = fwd(car.heading), rx = -fz, rz = fx;
  const side = Math.abs(car.vx * rx + car.vz * rz);
  const braking = input.brake > 0.5 && car.speed > 8 && (car.vx * fx + car.vz * fz) > 0;
  const sliding = car.wrecked <= 0 && car.speed > 4 && (side > 2.5 || braking || (input.handbrake && car.speed > 6));
  const onRoad = ground.isRoad(car.x, car.z);
  const level = sliding ? Math.min(1, Math.max(side / 8, braking ? 0.6 : 0, input.handbrake ? 0.7 : 0)) : 0;
  sound.skid(car.id, onRoad ? level : level * 0.3);
  for (const s of [-0.8, 0.8]) {
    const x = car.x - fx * 1.4 + rx * s, z = car.z - fz * 1.4 + rz * s;
    if (sliding && onRoad) skids.mark(`${car.id}${s}`, x, z, (px, pz) => ground.heightAt(px, pz));
    else skids.mark(`${car.id}${s}`, null);
  }
}

function emitDamage(car, dt) {
  const [fx, fz] = fwd(car.heading);
  const x = car.x - fx * 0.5, z = car.z - fz * 0.5, y = car.y + 1.3;
  if (car.wrecked > 0) {
    if (Math.random() < dt * 40) particles.emit(x, y, z, 'fire');
    if (Math.random() < dt * 20) particles.emit(x, y + 1, z, 'smoke');
    return;
  }
  if (car.health < 50 && Math.random() < dt * (50 - car.health) * 0.4) particles.emit(x, y, z, 'smoke');
  if (car.health < 25 && Math.random() < dt * 12) particles.emit(car.x + fx * 1.6, car.y + 0.9, car.z + fz * 1.6, 'fire');
  const surf = ground.surfaceAt(car.x, car.z);
  if (surf.max < 1 && car.speed > 6 && Math.random() < dt * car.speed) particles.emit(car.x - fx * 2, car.y + 0.3, car.z - fz * 2, 'dust');
}

const overview = new THREE.PerspectiveCamera(50, 1, 1, 6000);
const OVERVIEW_MIN_H = 140, OVERVIEW_MARGIN = 45, OVERVIEW_TILT = 0.38;
let overviewView = null;
const OVERVIEW_LAYER = 6;
overview.layers.enable(OVERVIEW_LAYER);

// Numbered player badges seen only from the overview camera.
const overviewMarkers = CSS_COLOURS.map((colour, i) => {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const x = c.getContext('2d');
  x.fillStyle = colour;
  x.strokeStyle = '#fff';
  x.lineWidth = 6;
  x.beginPath();
  x.arc(32, 32, 27, 0, Math.PI * 2);
  x.fill();
  x.stroke();
  x.fillStyle = '#fff';
  x.font = 'bold 38px system-ui, sans-serif';
  x.textAlign = 'center';
  x.textBaseline = 'middle';
  x.fillText(String(i + 1), 32, 35);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: false, sizeAttenuation: false }));
  sprite.scale.set(0.075, 0.075, 1);
  sprite.renderOrder = 10;
  sprite.layers.set(OVERVIEW_LAYER);
  scene3.add(sprite);
  return sprite;
});

// Player panes and the overview pane, as fractions of the screen from the top left.
function panes(n) {
  const r = (x, y, w, h) => ({ x, y, w, h });
  if (n <= 1) return { players: [r(0, 0, 0.5, 1)], overview: r(0.5, 0, 0.5, 1) };
  if (n === 2) return { players: [r(0, 0, 1 / 3, 1), r(2 / 3, 0, 1 / 3, 1)], overview: r(1 / 3, 0, 1 / 3, 1) };
  if (n === 3) return { players: [r(0, 0, 0.5, 0.5), r(0.5, 0, 0.5, 0.5), r(0, 0.5, 0.5, 0.5)], overview: r(0.5, 0.5, 0.5, 0.5) };
  return { players: [r(0, 0, 0.5, 1 / 3), r(0.5, 0, 0.5, 1 / 3), r(0, 2 / 3, 0.5, 1 / 3), r(0.5, 2 / 3, 0.5, 1 / 3)], overview: r(0, 1 / 3, 1, 1 / 3) };
}

// A pane in renderer pixels (origin bottom left), with a thin black gap between panes.
function toGl(p, w, h) {
  const g = 1.5, x0 = p.x * w + (p.x > 0 ? g : 0), x1 = (p.x + p.w) * w - (p.x + p.w < 1 ? g : 0);
  const y0 = p.y * h + (p.y > 0 ? g : 0), y1 = (p.y + p.h) * h - (p.y + p.h < 1 ? g : 0);
  return { x: x0, y: h - y1, w: x1 - x0, h: y1 - y0 };
}

const place = (el, p) => Object.assign(el.style, { left: `${p.x * 100}%`, top: `${p.y * 100}%`, width: `${p.w * 100}%`, height: `${p.h * 100}%` });

// HUD boxes, the menu, the centre messages and speaker panning follow the number of cars on screen.
function layout(n) {
  const key = `${n}/${selecting}/${innerWidth}x${innerHeight}`;
  if (key === layoutKey) return;
  layoutKey = key;
  const { players, overview: o } = panes(n);
  huds.forEach((hud, k) => {
    hud.el.style.display = k < n ? '' : 'none';
    if (k >= n) return;
    place(hud.el, players[k]);
    hud.el.classList.toggle('small', players[k].w * innerWidth < 600 || players[k].h * innerHeight < 480);
    hud.el.classList.toggle('tiny', players[k].h * innerHeight < 300);
  });
  place(menu, o);
  place(centre, o);
  const pw = o.w * innerWidth, ph = o.h * innerHeight;
  menu.classList.toggle('wide', pw > ph * 1.25);
  menu.classList.toggle('short', ph < 420);
  menu.style.fontSize = `${Math.max(11, Math.min(17, Math.min(pw, ph * 1.6) / 38))}px`;
  centre.style.fontSize = `${Math.max(40, Math.min(90, ph / 6))}px`;
  trackMapKey = '';
  sound.setPlayers(n);
}

const SHADOW_NEAR = 90;

// Each view gets its own sharp shadow box centred where it looks.
function shadowAt(x, y, z, size) {
  if (!aimShadow) return;
  aimShadow(x, y, z, size);
  renderer.shadowMap.needsUpdate = true;
}

function render(dt) {
  const w = innerWidth, h = innerHeight;
  if (canvas.width !== Math.floor(w * renderer.getPixelRatio()) || canvas.height !== Math.floor(h * renderer.getPixelRatio())) {
    renderer.setSize(w, h, false);
    canvas.style.width = w + 'px';
    canvas.style.height = h + 'px';
  }
  renderer.setScissorTest(true);
  const { players, overview: ov } = panes(race.cars.length);
  race.cars.forEach((car, i) => {
    const cam = cameras[i], r = toGl(players[i], w, h), [fx, fz] = fwd(car.heading);
    if (selecting) {
      const a = performance.now() * 0.0004 + i * Math.PI;
      cam.position.set(car.x + Math.sin(a) * 7, car.y + 2.4, car.z + Math.cos(a) * 7);
      cam.lookAt(car.x, car.y + 0.9, car.z);
      cam.fov = 55;
      cam.aspect = r.w / r.h;
      cam.updateProjectionMatrix();
      shadowAt(car.x, car.y, car.z, SHADOW_NEAR);
      renderer.setViewport(r.x, r.y, r.w, r.h);
      renderer.setScissor(r.x, r.y, r.w, r.h);
      renderer.render(scene3, cam);
      snap[i] = true;
      return;
    }
    if (car.foot) {
      // On foot: close behind your shoulder.
      const f = car.foot, [hx, hz] = fwd(f.heading), lift = f.swim ? 1.6 : 2.3;
      const want = new THREE.Vector3(f.x - hx * 4.5, f.y + lift, f.z - hz * 4.5);
      want.y = Math.max(want.y, ground.heightAt(want.x, want.z) + 1.2);
      if (snap[i]) cam.position.copy(want);
      else cam.position.lerp(want, 1 - Math.exp(-dt * 6));
      cam.lookAt(f.x + hx * 3, f.y + (f.swim ? 0.6 : 1.4), f.z + hz * 3);
      cam.aspect = r.w / r.h;
      cam.fov += (62 - cam.fov) * (1 - Math.exp(-dt * 4));
      cam.updateProjectionMatrix();
      shadowAt(f.x + hx * 15, f.y, f.z + hz * 15, SHADOW_NEAR);
      renderer.setViewport(r.x, r.y, r.w, r.h);
      renderer.setScissor(r.x, r.y, r.w, r.h);
      renderer.render(scene3, cam);
      snap[i] = false;
      return;
    }
    const behind = car.wrecked > 0 ? 14 : 9 + car.speed * 0.08;
    const want = new THREE.Vector3(car.x - fx * behind, car.y + 3.6 + car.speed * 0.03, car.z - fz * behind);
    want.y = Math.max(want.y, ground.heightAt(want.x, want.z) + 1.8);
    if (snap[i]) cam.position.copy(want);
    else cam.position.lerp(want, 1 - Math.exp(-dt * 5));
    cam.lookAt(car.x + fx * 5, car.y + 1.4, car.z + fz * 5);
    cam.aspect = r.w / r.h;
    cam.fov += ((car.boosting > 0 ? 80 : 68) - cam.fov) * (1 - Math.exp(-dt * 4));
    cam.updateProjectionMatrix();
    // The shadow box sits a little ahead of the car, where the player is looking.
    shadowAt(car.x + fx * 40, car.y, car.z + fz * 40, SHADOW_NEAR);
    renderer.setViewport(r.x, r.y, r.w, r.h);
    renderer.setScissor(r.x, r.y, r.w, r.h);
    renderer.render(scene3, cam);
    snap[i] = false;
  });
  // The overview pane shows everyone from above; on the home screen the menu covers it.
  if (!selecting) {
    // Centred on the cars and high enough to fit them all, easing between framings.
    const r = toGl(ov, w, h), xs = race.cars.map(c => me(c).x), zs = race.cars.map(c => me(c).z);
    const halfX = (Math.max(...xs) - Math.min(...xs)) / 2 + OVERVIEW_MARGIN, halfZ = (Math.max(...zs) - Math.min(...zs)) / 2 + OVERVIEW_MARGIN;
    const tan = Math.tan(THREE.MathUtils.degToRad(overview.fov / 2)), aspect = r.w / r.h;
    const want = { x: (Math.max(...xs) + Math.min(...xs)) / 2, z: (Math.max(...zs) + Math.min(...zs)) / 2, h: Math.max(OVERVIEW_MIN_H, halfZ * 1.2 / tan, halfX / (tan * aspect)) };
    if (!overviewView) overviewView = want;
    const k = 1 - Math.exp(-dt * 2.5);
    for (const f of ['x', 'z', 'h']) overviewView[f] += (want[f] - overviewView[f]) * k;
    const { x: cx, z: cz, h: up } = overviewView;
    overview.position.set(cx, up, cz + up * OVERVIEW_TILT);
    overview.lookAt(cx, 0, cz);
    overviewMarkers.forEach((m, i) => {
      const car = race.cars[i];
      m.visible = !!car;
      if (car) m.position.set(me(car).x, me(car).y + 8, me(car).z);
    });
    overview.aspect = r.w / r.h;
    overview.updateProjectionMatrix();
    shadowAt(cx, 0, cz, Math.min(400, Math.max(120, up * 0.9)));
    renderer.setViewport(r.x, r.y, r.w, r.h);
    renderer.setScissor(r.x, r.y, r.w, r.h);
    // No haze from up high.
    const fog = scene3.fog;
    scene3.fog = null;
    renderer.render(scene3, overview);
    scene3.fog = fog;
  }
}

const COMPASS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'].map((l, k) => [l, k * Math.PI / 4]);

// Which way you face: the points of the compass slide past a fixed marker, 90 degrees either side.
function drawCompass(el, heading) {
  el.querySelectorAll('span').forEach((s, k) => {
    const off = Math.atan2(Math.sin(COMPASS[k][1] - heading), Math.cos(COMPASS[k][1] - heading));
    s.style.display = Math.abs(off) < Math.PI / 2 ? '' : 'none';
    s.style.left = `${50 + off / (Math.PI / 2) * 50}%`;
  });
}

function makeHud(i) {
  const el = document.createElement('div');
  el.className = `half p${i}`;
  el.innerHTML = `
    <div class="tag" style="color:${CSS_COLOURS[i]}">${NAMES[i]}</div>
    <div class="who"></div>
    <div class="street"></div>
    <div class="compass">${COMPASS.map(([l], k) => `<span class="${k % 2 ? 'minor' : ''}${k ? '' : ' north'}">${l}</span>`).join('')}</div>
    <div class="place"></div>
    <div class="arrow"></div><div class="dist"></div>
    <div class="foot"></div>
    <div class="flash"></div>
    <div class="wanted" style="display:none"></div>
    <div class="cop"></div>
    <div class="select"></div>
    <div class="stats"><div class="speed"></div><div class="bar"><div></div></div><div class="boost"><div></div><span>BOOST</span></div><div class="cp"></div><div class="time"></div></div>
    <canvas class="mini" width="220" height="200"></canvas>`;
  document.body.appendChild(el);
  const q = s => el.querySelector(s);
  return { el, who: q('.who'), street: q('.street'), place: q('.place'), arrow: q('.arrow'), dist: q('.dist'), flash: q('.flash'), wanted: q('.wanted'), cop: q('.cop'), foot: q('.foot'), compass: q('.compass'),
    speed: q('.speed'), select: q('.select'), bar: q('.bar div'), boost: q('.boost div'), boostBox: q('.boost'), cp: q('.cp'), time: q('.time'), mini: q('.mini') };
}

function flash(i, text, colour) {
  const f = huds[i].flash;
  f.innerHTML = text;
  f.style.color = colour;
  f.style.opacity = 1;
  flashUntil[i] = performance.now() + 1100;
}

const STATS = [['Speed', c => c.top], ['Acceleration', c => c.accel], ['Handling', c => c.grip * c.steer], ['Toughness', c => c.tough]];

function selectPanel(i) {
  const seat = lineup[i], c = CARS[picks[seat]];
  const bars = STATS.map(([label, f]) => {
    const vals = CARS.map(f), lo = Math.min(...vals), hi = Math.max(...vals);
    const pct = 20 + 80 * (f(c) - lo) / (hi - lo || 1);
    return `<div class="stat"><span>${label}</span><div><div style="width:${pct.toFixed(0)}%"></div></div></div>`;
  }).join('');
  const dots = CARS.map((_, k) => `<i class="${k === picks[seat] ? 'on' : ''}"></i>`).join('');
  return `${controlsCard(seat)}<div class="carname">◀ ${c.name} ▶</div><div class="dots">${dots}</div><div class="blurb">${c.blurb}</div>${bars}
    <div class="ready ${ready[seat] ? 'yes' : ''}">${readyLine(seat)}</div>`;
}

// What each player presses, for their keyboard keys or their controller.
const KEY_CARDS = [
  [['W A S D', 'drive'], ['Space', 'handbrake'], ['E', 'boost'], ['Q', 'horn'], ['R', 'reset'], ['1', 'pause'], ['F', 'get out / in']],
  [['Arrows', 'drive'], ['.', 'handbrake'], ['R Shift', 'boost'], ['/', 'horn'], [',', 'reset'], ['2', 'pause'], ["'", 'get out / in']],
];
const PAD_CARD = [['RT / LT', 'gas / brake'], ['Stick', 'steer'], ['A', 'handbrake'], ['X', 'boost'], ['B', 'horn'], ['Y', 'reset'], ['LB', 'get out / in']];
const PLAY_TIPS = { swing: 'Forward and back to swing higher', basketswing: 'Forward and back to swing higher', roundabout: 'Left or right to spin it',
  spinner: 'Left or right to spin', seesaw: 'Up and down!', climbingframe: 'Forward to climb, back to climb down', springy: 'Forward and back to bounce',
  balancebeam: 'Forward to walk along, back to go back', trampoline: 'Forward to bounce higher' };
const exitKey = seat => (controls.pads[seat] ? 'LB' : seat === 1 ? "'" : 'F');

function controlsCard(seat) {
  const pad = controls.pads[seat], card = pad ? PAD_CARD : KEY_CARDS[seat];
  const dev = pad ? 'Controller' : 'Keyboard';
  return `<div class="keys"><span class="dev">${dev}</span>${card.map(([k, what]) => `<b>${k}</b><span>${what}</span>`).join('')}</div>`;
}

function readyLine(seat) {
  const pad = controls.pads[seat], lock = pad ? 'A' : seat === 0 ? 'Enter' : '2', back = pad ? 'B' : seat === 0 ? 'Q' : '/';
  const solo = joined.filter(Boolean).length === 1;
  if (ready[seat]) return solo ? `READY! ${lock} again to start · ${back} to change` : `READY! (${back} to change)`;
  return `Steer to choose · ${lock} to lock in${seat >= 1 ? ` · ${back} to leave` : ''}`;
}

function fmt(t) {
  t = Math.max(0, t);
  return `${Math.floor(t / 60)}:${(t % 60).toFixed(1).padStart(4, '0')}`;
}

function updateHud(i, car, input) {
  const hud = huds[i], cps = race.course.checkpoints;
  const seat = lineup[i];
  hud.who.textContent = input.name || (seat === 0 ? 'Keyboard: W A S D' : seat === 1 ? 'Keyboard: arrow keys' : 'Controller');
  hud.el.classList.toggle('selecting', selecting);
  hud.el.classList.toggle('explore', race.explore);
  if (selecting) {
    const html = selectPanel(i);
    if (hud.selHtml !== html) hud.select.innerHTML = hud.selHtml = html;
  }
  const p = me(car), f = car.foot;
  const street = streets(p.x, p.z);
  if (street) hud.lastStreet = street;
  hud.street.textContent = hud.lastStreet || '';
  drawCompass(hud.compass, p.heading);
  hud.place.textContent = race.cars.length === 1 ? '' : ['1st', '2nd', '3rd', '4th'][race.placeOf(car) - 1];
  const toy = f?.play && race.playground.items[f.play.i];
  hud.speed.innerHTML = f ? (toy ? `On the ${toy.name}` : f.swim ? 'Swimming' : f.running ? 'Running' : 'Walking') : `${Math.round(car.speed * 3.6)} <small>km/h</small>`;
  hud.foot.style.display = f || car.slowing > 0 ? '' : 'none';
  if (f) {
    const d = Math.hypot(f.x - car.x, f.z - car.z), key = exitKey(seat);
    const near = !toy && d > CFG.getInReach && race.playground.nearest(f);
    hud.foot.textContent = toy ? (RIDES.has(toy.kind) ? 'Wheee!' : `${PLAY_TIPS[toy.kind]} · ${key} to hop off`)
      : d <= CFG.getInReach ? `${key} to get in your car`
      : near !== null && near !== false ? `${key} to play on the ${race.playground.items[near].name}`
      : `On foot · your car is ${Math.round(d)} m away`;
  } else if (car.slowing > 0) hud.foot.textContent = 'Slowing down: person ahead';
  hud.foot.classList.toggle('warn', !f);
  hud.bar.style.width = `${car.health}%`;
  hud.bar.style.background = car.health > 60 ? '#3ddc6a' : car.health > 30 ? '#ffc93d' : '#ff4b3d';
  const boosting = car.boosting > 0, ready = !boosting && car.boostCharge >= 1;
  hud.boost.style.width = `${(boosting ? car.boosting / CFG.boostTime : car.boostCharge) * 100}%`;
  hud.boostBox.className = `boost${boosting ? ' on' : ready ? ' ready' : ''}`;
  hud.cp.textContent = car.finishTime !== null ? 'Finished!' : `Checkpoint ${Math.min(car.next + 1, cps.length)} of ${cps.length}${car.next === cps.length - 1 ? ' (finish)' : ''}`;
  hud.time.textContent = car.finishTime !== null ? `Time ${fmt(car.finishTime)}` : race.state === 'countdown' ? '' : `${race.explore ? 'Driving' : 'Time'} ${fmt(race.clock)}`;
  if (performance.now() > flashUntil[i]) hud.flash.style.opacity = 0;
  if (car.wrecked > 0) {
    hud.flash.textContent = `WRECKED! Back in ${Math.ceil(car.wrecked)}`;
    hud.flash.style.color = '#ff5040';
    hud.flash.style.opacity = 1;
  } else if (car.busted > 0) {
    hud.flash.innerHTML = 'Naughty!<small>Pulled over by the police</small>';
    hud.flash.style.color = '#ff6fb0';
    hud.flash.style.opacity = 1;
  }
  hud.wanted.style.display = car.wanted > 0 ? '' : 'none';
  // Close behind you, the police keep telling you off.
  const cop = car.wanted > 0 && race.npcs.find(n => n.chase === i && Math.hypot(n.x - car.x, n.z - car.z) < 90);
  if (cop && !paused && performance.now() - copSaid[i] > 6500) copSays(i, 'chase');
  for (const pl of places) {
    if (selecting || paused || pl.said[i] || race.state !== 'racing' || !pl.spots.some(o => Math.hypot(p.x - o.x, p.z - o.z) < pl.r)) continue;
    pl.said[i] = true;
    say(i, pl.line, NAMES[i].toUpperCase(), true);
  }
  hud.wanted.className = `wanted${Math.floor(performance.now() / 250) % 2 ? ' alt' : ''}`;
  if (car.wanted > 0) hud.wanted.textContent = `POLICE CHASE · ${Math.ceil(car.wanted)}`;

  const cp = cps[Math.min(car.next, cps.length - 1)];
  const bearing = Math.atan2(cp.x - p.x, -(cp.z - p.z)) - p.heading;
  hud.arrow.style.display = car.finishTime === null && !race.explore ? '' : 'none';
  hud.arrow.style.transform = `rotate(${bearing}rad)`;
  hud.dist.textContent = car.finishTime === null ? `${Math.round(Math.hypot(cp.x - p.x, cp.z - p.z))} m` : '';
  drawMinimap(hud.mini, i);
}

const MINI_VIEW_M = 600;

// The whole map at minimap scale, with the route; drawMinimap shows a window of it around each player.
function makeMinimapBase() {
  const c = document.createElement('canvas'), p = mini.ppm;
  c.width = Math.round(data.width * p);
  c.height = Math.round(data.depth * p);
  const x = c.getContext('2d');
  x.drawImage(mini.image, 0, 0, c.width, c.height);
  if (!race.explore) {
    x.strokeStyle = 'rgba(255,214,0,.9)';
    x.lineWidth = 3;
    x.beginPath();
    race.course.path.forEach(([px, pz], k) => (k ? x.lineTo(px * p, pz * p) : x.moveTo(px * p, pz * p)));
    x.stroke();
  }
  return { canvas: c, p };
}

function drawMinimap(canvas, i) {
  const x = canvas.getContext('2d'), { p } = minimapBase, mine = race.cars[i], at = me(mine);
  const k = canvas.width / MINI_VIEW_M, viewD = canvas.height / k, ox = at.x - MINI_VIEW_M / 2, oz = at.z - viewD / 2;
  const sx = gx => (gx - ox) * k, sz = gz => (gz - oz) * k;
  x.fillStyle = '#2a3a2a';
  x.fillRect(0, 0, canvas.width, canvas.height);
  x.globalAlpha = 0.92;
  x.drawImage(minimapBase.canvas, ox * p, oz * p, MINI_VIEW_M * p, viewD * p, 0, 0, canvas.width, canvas.height);
  x.globalAlpha = 1;
  const cps = race.course.checkpoints, cp = cps[Math.min(mine.next, cps.length - 1)];
  if (!race.explore) {
    const cx = Math.min(Math.max(sx(cp.x), 6), canvas.width - 6), cz = Math.min(Math.max(sz(cp.z), 6), canvas.height - 6);
    x.strokeStyle = CSS_COLOURS[i];
    x.lineWidth = 3;
    x.beginPath();
    x.arc(cx, cz, 6, 0, Math.PI * 2);
    x.stroke();
  }
  const blink = Math.floor(performance.now() / 250) % 2;
  for (const n of race.npcs) {
    x.fillStyle = n.chase != null ? (blink ? '#ff3030' : '#3070ff') : n.spec.police ? '#3070ff' : '#c8c8c8';
    x.beginPath();
    x.arc(sx(n.x), sz(n.z), 2.5, 0, Math.PI * 2);
    x.fill();
  }
  // Home on a blue badge, kept at the edge when out of view.
  if (data.home) {
    const m = 13, hx = Math.min(Math.max(sx(data.home[0]), m), canvas.width - m), hz = Math.min(Math.max(sz(data.home[1]), m), canvas.height - m);
    homeBadge(x, hx, hz, 11);
  }
  race.cars.forEach((car, c) => {
    x.fillStyle = CSS_COLOURS[c];
    x.strokeStyle = '#fff';
    // A parked car shows as a square, and its driver as the dot.
    if (car.foot) {
      x.lineWidth = 1;
      x.fillRect(sx(car.x) - 3, sz(car.z) - 3, 6, 6);
      x.strokeRect(sx(car.x) - 3, sz(car.z) - 3, 6, 6);
    }
    x.lineWidth = c === i ? 2 : 1;
    x.beginPath();
    x.arc(sx(me(car).x), sz(me(car).z), c === i ? 5 : 4, 0, Math.PI * 2);
    x.fill();
    x.stroke();
  });
}

function countdownBeeps() {
  if (race.state !== 'countdown') return;
  const n = Math.ceil(race.countdown);
  if (n !== lastBeep && n > 0 && n <= 3) sound.beep(false);
  lastBeep = n;
}

const trackMap = document.getElementById('trackmap');
let trackMapKey = '';

function homeBadge(x, cx, cy, r) {
  x.fillStyle = '#2b7de9';
  x.strokeStyle = '#fff';
  x.lineWidth = 2;
  x.beginPath();
  x.arc(cx, cy, r, 0, Math.PI * 2);
  x.fill();
  x.stroke();
  drawHome(x, cx, cy + 0.5, r * 0.64);
}

// Places worth spotting on the track chooser: home (local copy only), the school, the dam and the Mermaid Pool.
function landmarks() {
  const sign = (kind, word) => data.signs?.find(s => s.kind === kind && (!word || s.name?.includes(word)));
  const dam = data.dam_walls?.[0], out = [];
  if (data.home) out.push({ x: data.home[0], z: data.home[1], label: 'Home', home: true });
  const school = sign('school_sign');
  if (school) out.push({ x: school.x, z: school.z, label: 'School', colour: '#f2a33a' });
  if (dam) out.push({ x: dam.ring.reduce((a, p) => a + p[0], 0) / dam.ring.length - 90, z: dam.ring.reduce((a, p) => a + p[1], 0) / dam.ring.length, label: 'Manly Dam', colour: '#3aa7f2' });
  const pool = sign('entry_sign', 'Mermaid');
  if (pool) out.push({ x: pool.x, z: pool.z, label: 'Mermaid Pool', colour: '#3ee0c8' });
  return out;
}

// The suburb from above with every track, the chosen one bold, and the landmarks.
function drawTrackMap() {
  const key = `${race.track}/${race.explore}/${layoutKey}`;
  if (key === trackMapKey) return;
  trackMapKey = key;
  const pw = menu.clientWidth, ph = menu.clientHeight, wide = menu.classList.contains('wide');
  const size = Math.max(120, Math.round(wide ? Math.min(ph * 0.9, pw * 0.45) : Math.min(pw * 0.88, ph * 0.46)));
  const dpr = Math.min(devicePixelRatio, 2);
  trackMap.width = trackMap.height = size * dpr;
  trackMap.style.width = trackMap.style.height = `${size}px`;
  const x = trackMap.getContext('2d');
  x.setTransform(dpr, 0, 0, dpr, 0, 0);
  const marks = landmarks(), pts = [...race.tracks.flatMap(t => t.path), ...marks.map(m => [m.x, m.z])];
  const xs = pts.map(p => p[0]), zs = pts.map(p => p[1]);
  const span = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...zs) - Math.min(...zs)) * 1.15 + 200;
  const cx = (Math.max(...xs) + Math.min(...xs)) / 2, cz = (Math.max(...zs) + Math.min(...zs)) / 2, k = size / span;
  const sx = gx => (gx - cx) * k + size / 2, sz = gz => (gz - cz) * k + size / 2;
  x.fillStyle = '#2a3a2a';
  x.fillRect(0, 0, size, size);
  const p = mini.ppm;
  x.drawImage(mini.image, (cx - span / 2) * p, (cz - span / 2) * p, span * p, span * p, 0, 0, size, size);
  const line = (path, colour, width) => {
    x.strokeStyle = colour;
    x.lineWidth = width;
    x.lineJoin = x.lineCap = 'round';
    x.beginPath();
    path.forEach(([px, pz], i) => (i ? x.lineTo(sx(px), sz(pz)) : x.moveTo(sx(px), sz(pz))));
    x.stroke();
  };
  const chosen = race.tracks[race.track].path;
  if (!race.explore) {
    race.tracks.forEach((t, i) => { if (i !== race.track) line(t.path, 'rgba(255,255,255,.45)', 2); });
    line(chosen, 'rgba(0,0,0,.6)', 7);
    line(chosen, '#ffd400', 4);
  }
  // Start and finish flag.
  const [fx, fz] = [sx(chosen[0][0]), sz(chosen[0][1])];
  for (let r = 0; r < 2; r++) for (let c = 0; c < 3; c++) {
    x.fillStyle = (r + c) % 2 ? '#000' : '#fff';
    x.fillRect(fx + c * 5, fz - 14 + r * 5, 5, 5);
  }
  x.fillStyle = '#fff';
  x.fillRect(fx - 1, fz - 14, 2, 15);
  x.font = 'bold 13px system-ui, sans-serif';
  x.textAlign = 'center';
  for (const m of marks) {
    const mx = sx(m.x), mz = sz(m.z);
    if (m.home) homeBadge(x, mx, mz, 10);
    else {
      x.fillStyle = m.colour;
      x.strokeStyle = '#fff';
      x.lineWidth = 2;
      x.beginPath();
      x.arc(mx, mz, 7, 0, Math.PI * 2);
      x.fill();
      x.stroke();
    }
    x.lineWidth = 3;
    x.strokeStyle = 'rgba(0,0,0,.8)';
    x.strokeText(m.label, mx, mz - 13);
    x.fillStyle = '#fff';
    x.fillText(m.label, mx, mz - 13);
  }
}

function updateMenu() {
  const t = race.tracks[race.track], solo = joined.filter(Boolean).length === 1;
  let html = '<div class="game">Grand Tourer · Insular Peninsula</div><h1>Choose your car</h1>';
  html += `<div class="row modes"><span class="${race.explore ? '' : 'on'}">Race</span><span class="${race.explore ? 'on' : ''}">Explore</span><em>X (or M) to change</em></div>`;
  html += race.explore ? '<p class="blurb">Free drive: no checkpoints and no finish line. Go anywhere you like.</p>' : '';
  const many = race.tracks.length > 1 ? ` <em>(${race.track + 1} of ${race.tracks.length}) · LB / RB (or [ ]) to change</em>` : '';
  html += `<div class="row">${race.explore ? 'Start at' : 'Track'}: <b style="color:#ffd400">${t.name}</b>${many}</div>`;
  if (t.blurb && !race.explore) html += `<p class="blurb">${t.blurb}</p>`;
  html += `<div class="row">Police: <b style="color:${race.police ? '#7dff8a' : '#ff8a7a'}">${race.police ? 'ON' : 'OFF'}</b> <em>· Y (or R) to change</em></div>`;
  const seats = NAMES.map((name, seat) => {
    const pad = controls.pads[seat];
    let state;
    if (joined[seat]) state = ready[seat] ? '<span class="go">Ready</span>' : `Choosing a car · ${pad ? 'controller' : 'keyboard'}`;
    else if (seat === 1) state = pad ? 'Press A on controller 2 to join' : 'Press 2 (or full stop) to join, or connect controller 2';
    else state = pad ? `Press A on controller ${seat + 1} to join` : `Connect controller ${seat + 1} and press A to join`;
    return `<i style="background:${CSS_COLOURS[seat]}"></i><b>${name}</b><span class="state">${state}</span>`;
  }).join('');
  html += `<div class="seats">${seats}</div>`;
  const waiting = joined.some((j, k) => j && !ready[k]);
  if (solo) html += `<div class="row go">${ready[0] ? 'Press Enter (or A) again to start' : 'Lock in your car to play on your own'}</div>`;
  else if (ready.some(Boolean) && waiting) html += '<div class="row go">Waiting for everyone · Menu (or Enter) to start now</div>';
  html += '<small>Tab swaps controllers · Menu (or 1 / 2) pauses · in the pause menu, B (or Q) comes back here</small>';
  if (sound.blocked) html += '<small>Click or press a key to turn on sound</small>';
  if (menuText.innerHTML !== html) menuText.innerHTML = html;
}

function updateCentre(inputs) {
  document.body.classList.toggle('home', selecting);
  if (selecting) {
    drawTrackMap();
    updateMenu();
  }
  let html = '';
  if (selecting) {
    html = '';
  } else if (paused) {
    html = 'Paused<small>Menu to carry on · B (or Q) for the home screen</small>';
  } else if (race.state === 'countdown') {
    const n = Math.ceil(race.countdown);
    html = n > 0 ? `${n}<small>Race the route back to the start line. Bump your rival, mind the houses.</small>` : '';
  } else if (race.clock < 1 && race.state === 'racing') {
    if (lastBeep !== 'go') { sound.beep(true); lastBeep = 'go'; }
    html = race.explore ? 'Explore!<small>Drive anywhere you like</small>' : 'GO!';
  } else if (race.state === 'over' && race.cars.length === 1) {
    html = `Finished!<small>${fmt(race.cars[0].finishTime)} · press A or Menu to race again</small>`;
  } else if (race.state === 'over') {
    const w = race.winner;
    html = `<span style="color:${CSS_COLOURS[w]}">${NAMES[w]} wins!</span><small>${fmt(race.cars[w].finishTime)} · press A or Menu to race again</small>`;
  }
  if (sound.blocked && !selecting) html += '<small style="font-size:14px">Click or press a key to turn on sound</small>';
  const pads = inputs.filter(s => s.name).length;
  if (!selecting && pads < race.cars.length && race.state === 'countdown') html += `<small style="font-size:15px">${pads} controller${pads === 1 ? '' : 's'} found: press a button on each Xbox controller to connect it</small>`;
  if (centre.innerHTML !== html) centre.innerHTML = html;
}

restart();
requestAnimationFrame(frame);

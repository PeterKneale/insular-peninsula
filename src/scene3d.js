import * as THREE from 'three';
import { CARS, CFG } from './config.js';
import { fwd, right } from './sim.js';
import { TRAFFIC } from './traffic.js';

export const PLAYER_COLOURS = [0x2f7bff, 0xff3b30, 0x2fd36b, 0xffc21a];
export const PLAYER_LAYERS = [1, 2, 3, 4];
const TERRAIN_STEP = 2;

export function buildWorld(scene3, data, ground, tiles) {
  scene3.background = new THREE.Color(0x9cc6ec);
  scene3.fog = new THREE.Fog(0xb4d2ec, 160, 700);
  scene3.add(new THREE.HemisphereLight(0xdcecff, 0x55603f, 1.6));
  const sun = sunLight(data);
  scene3.add(sun);
  scene3.add(terrain(data, ground, tiles), buildings(data, ground));
  if (data.kerbs?.length) scene3.add(kerbs(data, ground));
  if (data.medians?.length) scene3.add(medians(data, ground));
  const treeView = new TreeView(data, ground);
  scene3.add(...treeView.meshes);
  return { trees: treeView, sun: sun.userData.aim };
}

// Late-afternoon summer sun from the west-north-west; one baked shadow map covers the race area.
function sunLight(data) {
  const sun = new THREE.DirectionalLight(0xfff2dd, 2.2);
  const dir = new THREE.Vector3(-0.72, 0.64, -0.26).normalize();
  const [x0, z0, x1, z1] = data.detail_box || [0, 0, data.width, data.depth];
  const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2, half = Math.hypot(x1 - x0, z1 - z0) / 2 + 20;
  sun.position.set(cx + dir.x * 800, dir.y * 800, cz + dir.z * 800);
  sun.target.position.set(cx, 0, cz);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  Object.assign(sun.shadow.camera, { left: -half, right: half, top: half, bottom: -half, near: 100, far: 1600 });
  sun.shadow.camera.updateProjectionMatrix();
  sun.shadow.bias = -0.0003;
  sun.shadow.normalBias = 0.05;
  const g = new THREE.Group();
  g.add(sun, sun.target);
  // Re-centres a tight shadow box on (x, z), snapped to whole shadow texels in light space so edges don't crawl.
  const across = new THREE.Vector3().crossVectors(dir, new THREE.Vector3(0, 1, 0)).normalize(), upward = new THREE.Vector3().crossVectors(across, dir);
  const p = new THREE.Vector3();
  g.userData.aim = (x, y, z, size) => {
    const texel = 2 * size / sun.shadow.mapSize.x;
    p.set(x, y, z);
    const a = p.dot(across), b = p.dot(upward);
    p.addScaledVector(across, Math.round(a / texel) * texel - a).addScaledVector(upward, Math.round(b / texel) * texel - b);
    sun.target.position.copy(p);
    sun.position.copy(p).addScaledVector(dir, 600);
    sun.target.updateMatrixWorld();
    sun.updateMatrixWorld();
    const cam = sun.shadow.camera;
    if (cam.right !== size) {
      Object.assign(cam, { left: -size, right: size, top: size, bottom: -size, near: 200, far: 1100 });
      cam.updateProjectionMatrix();
    }
  };
  return g;
}

// One mesh per ground tile: finer near the race, with skirts hiding cracks where tiles of different detail meet.
function terrain(data, ground, tiles) {
  const g = new THREE.Group(), box = data.detail_box;
  for (const t of tiles) {
    const near = !box || (t.x < box[2] && t.x + t.w > box[0] && t.z < box[3] && t.z + t.h > box[1]);
    const m = terrainTile(t, near ? TERRAIN_STEP : TERRAIN_STEP * 2, ground);
    m.receiveShadow = true;
    g.add(m);
  }
  return g;
}

function terrainTile(t, step, ground) {
  const nx = Math.ceil(t.w / step) + 1, nz = Math.ceil(t.h / step) + 1;
  const pos = [], uv = [], nrm = [], idx = [];
  const vert = (x, z, drop) => {
    const h = ground.heightAt(x, z), n = new THREE.Vector3(ground.heightAt(x - 1, z) - ground.heightAt(x + 1, z), 2, ground.heightAt(x, z - 1) - ground.heightAt(x, z + 1)).normalize();
    pos.push(x, h - drop, z);
    uv.push((x - t.x) / t.w, 1 - (z - t.z) / t.h);
    nrm.push(n.x, n.y, n.z);
    return pos.length / 3 - 1;
  };
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
    vert(t.x + Math.min(i * step, t.w), t.z + Math.min(j * step, t.h), 0);
    if (i < nx - 1 && j < nz - 1) {
      const k = j * nx + i;
      idx.push(k, k + nx, k + 1, k + 1, k + nx, k + nx + 1);
    }
  }
  const ring = [];
  for (let i = 0; i < nx; i++) ring.push(i);
  for (let j = 1; j < nz; j++) ring.push(j * nx + nx - 1);
  for (let i = nx - 2; i >= 0; i--) ring.push((nz - 1) * nx + i);
  for (let j = nz - 2; j > 0; j--) ring.push(j * nx);
  const skirt = ring.map(k => vert(pos[k * 3], pos[k * 3 + 2], 1.5));
  ring.forEach((k, n) => {
    const a = k, b = ring[(n + 1) % ring.length], a2 = skirt[n], b2 = skirt[(n + 1) % ring.length];
    idx.push(a, a2, b, b, a2, b2);
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  g.setIndex(idx);
  g.computeBoundingSphere();
  return new THREE.Mesh(g, new THREE.MeshLambertMaterial({ map: t.tex, side: THREE.DoubleSide }));
}

const PITCH = Math.tan(THREE.MathUtils.degToRad(22));
const OVERHANG = 0.45;
const FLAT_TYPES = new Set(['school', 'commercial', 'retail', 'industrial', 'warehouse', 'office', 'apartments', 'kindergarten', 'church', 'hospital', 'supermarket']);

// Smallest-area rectangle around the ring, trying each edge direction.
function fitRect(ring) {
  let best = null;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i], b = ring[(i + 1) % ring.length];
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    if (len < 0.5) continue;
    const ux = (b.x - a.x) / len, uy = (b.y - a.y) / len;
    let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity;
    for (const p of ring) {
      const u = p.x * ux + p.y * uy, v = -p.x * uy + p.y * ux;
      u0 = Math.min(u0, u); u1 = Math.max(u1, u); v0 = Math.min(v0, v); v1 = Math.max(v1, v);
    }
    const area = (u1 - u0) * (v1 - v0);
    if (!best || area < best.area) best = { area, ux, uy, u0, u1, v0, v1 };
  }
  if (!best) return null;
  let { ux, uy, u0, u1, v0, v1 } = best;
  if (v1 - v0 > u1 - u0) { [ux, uy] = [-uy, ux]; [u0, u1, v0, v1] = [v0, v1, -u1, -u0]; }
  const cu = (u0 + u1) / 2, cv = (v0 + v1) / 2;
  return { area: best.area, L: u1 - u0, W: v1 - v0, ux, uy, cx: cu * ux - cv * uy, cz: cu * uy + cv * ux };
}

function roofPlan(b, ring) {
  const shape = b.roofShape;
  const measured = b.eave != null;
  if (shape === 'flat' || (!measured && FLAT_TYPES.has(b.type)) || (measured && b.roof - b.eave < 0.5)) return null;
  const area = Math.abs(THREE.ShapeUtils.area(ring));
  const r = fitRect(ring);
  if (!r || area > 900 || r.W < 3 || area / r.area < 0.8) return null;
  if (measured) {
    const pitch = Math.min((b.roof - b.eave) / (r.W / 2 + OVERHANG), 1);
    const eave = Math.max(b.roof - (r.W / 2 + OVERHANG) * pitch, (b.groundHigh ?? b.base + 0.3) + 2.2);
    return { ...r, eave, ridge: b.roof, gable: shape === 'gabled', wallTop: eave + OVERHANG * pitch };
  }
  const rise = (r.W / 2 + OVERHANG) * PITCH;
  const eave = Math.max(b.roof - rise, (b.groundHigh ?? b.base + 0.3) + 2.6);
  return { ...r, eave, ridge: eave + rise, gable: shape === 'gabled', wallTop: eave + OVERHANG * PITCH };
}

const STOREY = 3;
const WALL_BRICK = 0, WALL_BOARD = 1, WALL_RENDER = 2, WALL_PLAIN = 3;
const NO_FACADE = [0, 0, 1, -1], PLAIN = [-1, -1, WALL_PLAIN, 0];

// Brick for red-brown walls, otherwise weatherboard or render.
function wallMaterial(b, wall, k) {
  const hsl = wall.getHSL({});
  if ((hsl.h < 0.08 || hsl.h > 0.95) && hsl.s > 0.25 && hsl.l < 0.6) return WALL_BRICK;
  const h = (Math.sin(k * 127.1) * 43758.5453) % 1;
  return FLAT_TYPES.has(b.type) || Math.abs(h) < 0.35 ? WALL_RENDER : WALL_BOARD;
}

// The wall facing the closest road within 30 m, as an edge index.
function frontEdge(ring, ground) {
  let best = -1, bestD = Infinity;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i], d = ring[(i + 1) % ring.length], L = a.distanceTo(d);
    if (L < 3) continue;
    const nx = (d.y - a.y) / L, nz = -(d.x - a.x) / L, mx = (a.x + d.x) / 2, mz = (a.y + d.y) / 2;
    for (let t = 1; t < Math.min(bestD, 30); t++) {
      if (ground.isRoad(mx + nx * t, mz + nz * t)) { bestD = t; best = i; break; }
    }
  }
  return best;
}

export function buildings(data, ground) {
  const pos = [], col = [], wallAttr = [], frontAttr = [];
  const c = new THREE.Color();
  let facade = NO_FACADE, front = PLAIN;
  const push = (p, colour) => { pos.push(...p); col.push(colour.r, colour.g, colour.b); wallAttr.push(...facade); frontAttr.push(...front); };
  const tri = (a, b, d, colour) => { push(a, colour); push(b, colour); push(d, colour); };
  const quad = (a, b, d, e, colour) => { tri(a, b, d, colour); tri(a, d, e, colour); };
  let pitched = 0;
  data.buildings.forEach((b, k) => {
    let ring = b.ring.map(([x, z]) => new THREE.Vector2(x, z));
    if (ring.length > 1 && ring[0].equals(ring[ring.length - 1])) ring = ring.slice(0, -1);
    if (ring.length < 3) return;
    if (THREE.ShapeUtils.isClockWise(ring)) ring.reverse();
    const wall = new THREE.Color(b.wall), roof = new THREE.Color(b.roofColour);
    const plan = roofPlan(b, ring);
    const top = plan ? plan.wallTop : b.roof;
    const mat = wallMaterial(b, wall, k), shop = FLAT_TYPES.has(b.type), frontI = b.front ? b.front[0] : ground ? frontEdge(ring, ground) : -1;
    const house = !shop && Math.abs(THREE.ShapeUtils.area(ring)) < 500, wallH = top - 0.4 - b.base;
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i], d = ring[(i + 1) % ring.length], L = a.distanceTo(d);
      // Window bays of about 3.5 m; the street wall gets a front door and, on a wide house, a double garage.
      const n = L < 2.2 ? 0 : Math.max(1, Math.round(L / 3.5)), sp = n ? L / n : 1;
      let kind = n ? 1 : 0, door = -1, garage = -1;
      if (i === frontI && shop) kind = 3;
      else if (i === frontI && n && b.front) {
        kind = b.front[1] >= 0 ? 2 : 1;
        [, door, garage] = b.front;
      } else if (i === frontI && n) {
        kind = 2;
        if (house && n >= 3) {
          garage = k % 2 ? 0 : n - 2;
          door = garage === 0 ? Math.min(n - 1, 2 + (n > 4 ? 1 : 0)) : Math.max(0, n - 3 - (n > 4 ? 1 : 0));
        } else door = Math.floor(n / 2);
      }
      // Slightly darker lower storey and a pale band under the eaves read as a building at a distance.
      const low = c.copy(wall).multiplyScalar(0.9).clone();
      for (const [y0, y1, colour, band] of [[b.base, top - 0.4, low, false], [top - 0.4, top, wall.clone().lerp(new THREE.Color(1, 1, 1), 0.35), true]]) {
        const v0 = y0 - b.base, v1 = y1 - b.base, w = (u, v) => [u, v, sp, band ? 0 : kind];
        front = band ? PLAIN : [door, garage, mat, wallH];
        facade = w(0, v0); push([a.x, y0, a.y], colour);
        facade = w(0, v1); push([a.x, y1, a.y], colour);
        facade = w(L, v1); push([d.x, y1, d.y], colour);
        facade = w(0, v0); push([a.x, y0, a.y], colour);
        facade = w(L, v1); push([d.x, y1, d.y], colour);
        facade = w(L, v0); push([d.x, y0, d.y], colour);
      }
    }
    facade = NO_FACADE;
    front = PLAIN;
    if (!plan) {
      for (const [i, j, kk] of THREE.ShapeUtils.triangulateShape(ring, [])) {
        for (const v of [ring[i], ring[kk], ring[j]]) push([v.x, b.roof, v.y], roof);
      }
      return;
    }
    pitched++;
    const { ux, uy, cx, cz, eave, ridge } = plan;
    const hl = plan.L / 2 + OVERHANG, hw = plan.W / 2 + OVERHANG;
    const at = (u, v, y) => [cx + ux * u - uy * v, y, cz + uy * u + ux * v];
    const ridgeHalf = plan.gable ? hl : Math.max(hl - hw, 0);
    const c00 = at(-hl, -hw, eave), c10 = at(hl, -hw, eave), c11 = at(hl, hw, eave), c01 = at(-hl, hw, eave);
    const r0 = at(-ridgeHalf, 0, ridge), r1 = at(ridgeHalf, 0, ridge);
    const shade = roof.clone().multiplyScalar(0.92);
    quad(c00, c10, r1, r0, roof);
    quad(c11, c01, r0, r1, shade);
    if (plan.gable) {
      const gw = wall.clone().lerp(new THREE.Color(1, 1, 1), 0.2);
      tri(c10, c11, r1, gw);
      tri(c01, c00, r0, gw);
    } else {
      tri(c10, c11, r1, roof);
      tri(c01, c00, r0, shade);
    }
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setAttribute('aWall', new THREE.Float32BufferAttribute(wallAttr, 4));
  g.setAttribute('aFront', new THREE.Float32BufferAttribute(frontAttr, 4));
  g.computeVertexNormals();
  const mesh = new THREE.Mesh(g, facadeMaterial());
  mesh.castShadow = mesh.receiveShadow = true;
  mesh.userData.pitched = pitched;
  return mesh;
}

// Lambert walls with windows, doors, garages and brick or weatherboard drawn in the fragment shader from wall metres.
function facadeMaterial() {
  const m = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide });
  m.onBeforeCompile = sh => {
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec4 aWall;\nattribute vec4 aFront;\nvarying vec4 vWall;\nvarying vec4 vFront;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvWall = aWall;\nvFront = aFront;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec4 vWall;\nvarying vec4 vFront;')
      .replace('#include <color_fragment>', `#include <color_fragment>
      if (vFront.z < 2.5) {
        float u = vWall.x, v = vWall.y, sp = vWall.z, kind = vWall.w, mat = vFront.z;
        float px = max(fwidth(u), fwidth(v));
        vec3 base = diffuseColor.rgb;
        if (mat < 0.5) {
          float row = floor(v / 0.086), bu = (u + mod(row, 2.0) * 0.12) / 0.24;
          float mortar = max(step(fract(v / 0.086), 0.13), step(fract(bu), 0.05));
          float h = fract(sin(dot(vec2(row, floor(bu)), vec2(12.9898, 78.233))) * 43758.5453);
          base = mix(mix(base * (0.88 + 0.24 * h), mix(base, vec3(0.78, 0.76, 0.72), 0.55), mortar), base, smoothstep(0.005, 0.014, px));
        } else if (mat < 1.5) {
          base *= mix(0.8 + 0.2 * smoothstep(0.0, 0.3, fract(v / 0.18)), 0.92, smoothstep(0.012, 0.04, px));
        }
        if (kind > 0.5) {
          float tile = floor(u / sp), lu = u - (tile + 0.5) * sp, storey = floor(v / ${STOREY}.0), lv = v - storey * ${STOREY}.0;
          bool fits = storey * ${STOREY}.0 + 2.35 < vFront.w, ground = storey < 0.5;
          vec3 glass = mix(vec3(0.16, 0.2, 0.26), vec3(0.42, 0.52, 0.6), smoothstep(1.2, 2.2, lv));
          vec3 frame = vec3(0.93, 0.93, 0.9);
          bool doorTile = ground && kind > 1.5 && kind < 2.5 && abs(tile - vFront.x) < 0.5;
          bool garageTile = ground && vFront.y > -0.5 && tile > vFront.y - 0.5 && tile < vFront.y + 1.5;
          if (ground && kind > 2.5) {
            float hw = sp * 0.5 - 0.25;
            if (abs(lu) < hw && lv > 0.35 && lv < 2.7) base = (abs(lu) > hw - 0.08 || lv < 0.43 || lv > 2.62) ? vec3(0.25) : glass;
          } else if (garageTile) {
            float gu = u - (vFront.y + 1.0) * sp;
            if (abs(gu) < sp - 0.35 && lv < 2.15) base = (abs(gu) > sp - 0.45 || lv > 2.05) ? frame : vec3(0.86, 0.86, 0.84) * (0.9 + 0.1 * step(0.08, fract(lv / 0.3)));
          } else if (doorTile) {
            if (abs(lu) < 0.5 && lv < 2.15) base = (abs(lu) > 0.42 || lv > 2.07) ? frame : vec3(0.36, 0.22, 0.14) * (0.92 + 0.08 * step(0.5, fract(lv / 0.5)));
          } else if (fits && abs(lu) < 0.72 && lv > 0.85 && lv < 2.3) {
            base = (abs(lu) > 0.64 || lv < 0.93 || lv > 2.22 || abs(lu) < 0.03) ? frame : glass;
          }
        }
        diffuseColor.rgb = base;
      }`);
  };
  return m;
}

// Raised concrete kerbs along road edges.
function kerbs(data, ground) {
  const pos = [], H = 0.13, W = 0.3;
  for (const line of data.kerbs) {
    for (let i = 1; i < line.length; i++) {
      const [x0, z0] = line[i - 1], [x1, z1] = line[i], L = Math.hypot(x1 - x0, z1 - z0);
      if (L < 0.05) continue;
      const nx = -(z1 - z0) / L * W / 2, nz = (x1 - x0) / L * W / 2;
      const y0 = ground.heightAt(x0, z0), y1 = ground.heightAt(x1, z1);
      const a = [x0 - nx, y0 + H, z0 - nz], b = [x0 + nx, y0 + H, z0 + nz], c = [x1 + nx, y1 + H, z1 + nz], d = [x1 - nx, y1 + H, z1 - nz];
      pos.push(...a, ...b, ...c, ...a, ...c, ...d);
      for (const [p, q] of [[a, d], [c, b]]) {
        const pl = [p[0], p[1] - H - 0.05, p[2]], ql = [q[0], q[1] - H - 0.05, q[2]];
        pos.push(...pl, ...p, ...q, ...pl, ...q, ...ql);
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.computeVertexNormals();
  const m = new THREE.Mesh(g, new THREE.MeshLambertMaterial({ color: 0xc4c0b6, side: THREE.DoubleSide }));
  m.receiveShadow = true;
  return m;
}

// Raised concrete medians between the carriageways of divided roads.
function medians(data, ground) {
  const pos = [], H = 0.22;
  for (const line of data.medians) {
    for (let i = 1; i < line.length; i++) {
      const [x0, z0, g0] = line[i - 1], [x1, z1, g1] = line[i], L = Math.hypot(x1 - x0, z1 - z0);
      if (L < 0.05) continue;
      const ux = -(z1 - z0) / L, uz = (x1 - x0) / L;
      const y0 = ground.heightAt(x0, z0) + H, y1 = ground.heightAt(x1, z1) + H;
      const a = [x0 - ux * g0 / 2, y0, z0 - uz * g0 / 2], b = [x0 + ux * g0 / 2, y0, z0 + uz * g0 / 2];
      const c = [x1 + ux * g1 / 2, y1, z1 + uz * g1 / 2], d = [x1 - ux * g1 / 2, y1, z1 - uz * g1 / 2];
      pos.push(...a, ...b, ...c, ...a, ...c, ...d);
      for (const [p, q] of [[a, d], [c, b]]) {
        const pl = [p[0], p[1] - H - 0.1, p[2]], ql = [q[0], q[1] - H - 0.1, q[2]];
        pos.push(...pl, ...p, ...q, ...pl, ...q, ...ql);
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.computeVertexNormals();
  const m = new THREE.Mesh(g, new THREE.MeshLambertMaterial({ color: 0xb9b4aa, side: THREE.DoubleSide }));
  m.receiveShadow = true;
  return m;
}

// Instanced trees that can lean, shake and fall over.
const TREE_CHUNK = 250;

// Trees as instanced meshes per map chunk, so chunks out of view are skipped.
class TreeView {
  constructor(data, ground) {
    const trunkGeo = new THREE.CylinderGeometry(0.22, 0.35, 1, 6).translate(0, 0.5, 0), crownGeo = new THREE.IcosahedronGeometry(1, 1);
    const trunkMat = new THREE.MeshLambertMaterial({ color: 0x6b5643 }), crownMat = new THREE.MeshLambertMaterial({ flatShading: true });
    const groups = new Map();
    data.trees.forEach(([x, z], i) => {
      const k = `${Math.floor(x / TREE_CHUNK)},${Math.floor(z / TREE_CHUNK)}`;
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k).push(i);
    });
    this.chunks = [];
    this.loc = new Array(data.trees.length);
    for (const list of groups.values()) {
      const c = { trunk: new THREE.InstancedMesh(trunkGeo, trunkMat, list.length), crown: new THREE.InstancedMesh(crownGeo, crownMat, list.length), dirty: false };
      for (const m of [c.trunk, c.crown]) m.castShadow = m.receiveShadow = true;
      list.forEach((i, n) => { this.loc[i] = [c, n]; });
      this.chunks.push(c);
    }
    this.meshes = this.chunks.flatMap(c => [c.trunk, c.crown]);
    const col = new THREE.Color();
    let seed = 7;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    this.items = data.trees.map(([x, z, r, h], i) => {
      const [c, n] = this.loc[i];
      c.crown.setColorAt(n, col.setHSL(0.24 + rnd() * 0.08, 0.3 + rnd() * 0.25, 0.22 + rnd() * 0.12));
      const t = { x, y: ground.heightAt(x, z), z, r, h, yaw: rnd() * 6.28, lean: 0, axis: [1, 0], shake: 0, shakeAmp: 0, fall: 0, fallV: 0, falling: false };
      this.pose(i, t);
      return t;
    });
    for (const c of this.chunks) {
      c.trunk.computeBoundingSphere();
      c.crown.computeBoundingSphere();
      // Room for a tree falling out of its chunk.
      c.crown.boundingSphere.radius += 20;
      c.trunk.boundingSphere.radius += 20;
    }
    this.active = new Set();
  }

  pose(i, t) {
    const [c, n] = this.loc[i];
    const m = new THREE.Matrix4(), yaw = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), t.yaw);
    const wobble = t.shakeAmp * Math.exp(-3 * t.shake) * Math.sin(18 * t.shake);
    const tilt = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(t.axis[1], 0, -t.axis[0]), t.lean + t.fall + wobble);
    const q = tilt.clone().multiply(yaw), base = new THREE.Vector3(t.x, t.y, t.z);
    c.trunk.setMatrixAt(n, m.compose(base, q, new THREE.Vector3(1, t.h * 0.55, 1)));
    const top = new THREE.Vector3(0, t.h * 0.62, 0).applyQuaternion(tilt).add(base);
    c.crown.setMatrixAt(n, m.compose(top, q, new THREE.Vector3(t.r, t.h * 0.33, t.r)));
    c.dirty = true;
  }

  flush() {
    for (const c of this.chunks) if (c.dirty) {
      c.trunk.instanceMatrix.needsUpdate = c.crown.instanceMatrix.needsUpdate = true;
      c.dirty = false;
    }
  }

  hit(i, dx, dz, impact, health) {
    const t = this.items[i];
    t.axis = [dx, dz];
    t.lean = (1 - health) * 0.25;
    t.shake = 0;
    t.shakeAmp = Math.min(impact / 12, 1) * 0.15;
    this.active.add(i);
  }

  fell(i, dx, dz) {
    const t = this.items[i];
    t.axis = [dx, dz];
    t.falling = true;
    t.fallV = 0.4;
    this.active.add(i);
  }

  // Returns the trees that hit the ground this frame.
  update(dt) {
    const landed = [];
    for (const i of this.active) {
      const t = this.items[i];
      t.shake += dt;
      if (t.falling) {
        t.fallV += 3.2 * Math.sin(t.lean + t.fall + 0.15) * dt;
        t.fall += t.fallV * dt;
        const flat = Math.PI / 2 - 0.08 - t.lean;
        if (t.fall >= flat) {
          t.fall = flat;
          t.falling = false;
          landed.push(i);
        }
      }
      this.pose(i, t);
      if (!t.falling && t.shake > 1.5) this.active.delete(i);
    }
    this.flush();
    return landed;
  }

  reset() {
    this.items.forEach((t, i) => {
      Object.assign(t, { lean: 0, shake: 0, shakeAmp: 0, fall: 0, fallV: 0, falling: false });
      this.pose(i, t);
    });
    this.active.clear();
    this.flush();
  }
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
  const at = race.scene?.home;
  if (at) {
    const home = new THREE.Sprite(new THREE.SpriteMaterial({ map: homeTexture(), depthWrite: false }));
    home.scale.set(3.2, 3.2, 1);
    home.position.set(at[0], ground.heightAt(at[0], at[1]) + 8.2, at[1]);
    scene3.add(home);
  }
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
      group.visible = !race.explore;
      beacons.forEach((b, i) => { b.visible = i < cars.length; });
      cars.forEach((car, i) => {
        const cp = cps[Math.min(car.next, cps.length - 1)];
        beacons[i].visible = car.finishTime === null && !race.explore;
        beacons[i].position.set(cp.x, ground.heightAt(cp.x, cp.z) + 30, cp.z);
      });
    },
  };
}

export function drawHome(x, cx, cy, r) {
  x.fillStyle = '#ffffff';
  x.strokeStyle = '#1b2a3a';
  x.lineWidth = Math.max(1, r * 0.12);
  x.beginPath();
  x.moveTo(cx, cy - r);
  x.lineTo(cx + r, cy - r * 0.05);
  x.lineTo(cx + r * 0.72, cy - r * 0.05);
  x.lineTo(cx + r * 0.72, cy + r * 0.8);
  x.lineTo(cx - r * 0.72, cy + r * 0.8);
  x.lineTo(cx - r * 0.72, cy - r * 0.05);
  x.lineTo(cx - r, cy - r * 0.05);
  x.closePath();
  x.fill();
  x.stroke();
  x.fillStyle = '#e0503a';
  x.fillRect(cx - r * 0.2, cy + r * 0.25, r * 0.4, r * 0.55);
}

function homeTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const x = c.getContext('2d');
  if (x) {
    x.fillStyle = '#2b7de9';
    x.beginPath();
    x.arc(64, 64, 60, 0, Math.PI * 2);
    x.fill();
    drawHome(x, 64, 66, 36);
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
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

// Body boxes per car type: [width, height, length, x, y, z, part, tilt] where part names a material and tilt leans the box nose down.
const CAR_SHAPES = {
  brickbuggy: [[2.0, 0.3, 4.0, 0, 0.52, 0, 'dark'], [1.9, 0.4, 1.3, 0, 0.87, -1.25, 'body'], [1.9, 0.4, 1.1, 0, 0.87, 1.4, 'body'],
    [0.4, 0.4, 1.3, -0.75, 0.87, 0.2, 'body'], [0.4, 0.4, 1.3, 0.75, 0.87, 0.2, 'body'], [1.7, 0.55, 0.12, 0, 1.35, -0.6, 'glass'],
    [0.9, 0.7, 0.3, 0, 1.02, 0.75, 'dark'], [0.12, 0.9, 0.12, -0.85, 1.5, 0.75, 'chrome'], [0.12, 0.9, 0.12, 0.85, 1.5, 0.75, 'chrome'],
    [1.82, 0.12, 0.12, 0, 1.95, 0.75, 'chrome'], [0.55, 0.45, 0.32, 0, 1.0, 0.35, 'stripe']],
  bricktow: [[2.0, 0.3, 4.4, 0, 0.55, 0, 'dark'], [1.9, 0.4, 1.4, 0, 0.9, -1.45, 'body'], [1.9, 1.2, 1.2, 0, 1.3, -0.15, 'body'],
    [1.94, 0.45, 0.9, 0, 1.45, -0.15, 'glass'], [1.84, 0.46, 0.06, 0, 1.45, -0.76, 'glass'], [1.9, 0.2, 2.0, 0, 0.8, 1.2, 'dark'],
    [0.2, 0.4, 2.0, -0.85, 1.1, 1.2, 'body'], [0.2, 0.4, 2.0, 0.85, 1.1, 1.2, 'body'], [1.3, 0.15, 0.3, 0, 1.98, -0.15, 'flashA'],
    [0.2, 1.2, 0.2, 0, 1.5, 1.85, 'toyYellow'], [0.2, 0.2, 1.3, 0, 2.05, 1.5, 'toyYellow', -0.5], [0.06, 0.6, 0.06, 0, 1.75, 2.15, 'dark']],
  flamerod: [[1.75, 0.42, 4.3, 0, 0.62, 0.05, 'paint'], [1.5, 0.5, 1.3, 0, 1.08, 0.75, 'paint'], [1.54, 0.36, 1.1, 0, 1.1, 0.75, 'glass'],
    [0.85, 0.32, 1.3, 0, 0.98, -1.05, 'chrome'], [0.55, 0.3, 0.5, 0, 1.28, -1.05, 'chrome'], [0.5, 0.08, 0.35, 0, 1.47, -1.05, 'dark'],
    [0.12, 0.12, 1.6, -0.95, 0.42, -0.4, 'chrome'], [0.12, 0.12, 1.6, 0.95, 0.42, -0.4, 'chrome'], [1.6, 0.1, 0.35, 0, 0.5, -2.2, 'chrome'],
    [0.01, 0.4, 2.0, -0.881, 0.62, -0.9, 'flamesL'], [0.01, 0.4, 2.0, 0.881, 0.62, -0.9, 'flamesR']],
  wedge: [[1.95, 0.3, 4.4, 0, 0.45, 0, 'paint'], [1.9, 0.22, 1.7, 0, 0.62, -1.3, 'paint', -0.22], [1.2, 0.4, 1.6, 0, 0.8, 0.3, 'glass'],
    [0.35, 0.35, 2.2, -0.8, 0.75, 0.9, 'paint'], [0.35, 0.35, 2.2, 0.8, 0.75, 0.9, 'paint'], [2.0, 0.08, 0.5, 0, 1.35, 2.0, 'dark'],
    [0.08, 0.5, 0.08, -0.6, 1.1, 2.0, 'dark'], [0.08, 0.5, 0.08, 0.6, 1.1, 2.0, 'dark'], [0.4, 0.02, 4.42, 0, 0.605, 0, 'stripe'],
    [0.14, 0.4, 0.14, -0.2, 0.95, 1.4, 'chrome'], [0.14, 0.4, 0.14, 0.2, 0.95, 1.4, 'chrome'],
    [0.01, 0.26, 2.0, -0.976, 0.45, -0.6, 'flamesL'], [0.01, 0.26, 2.0, 0.976, 0.45, -0.6, 'flamesR']],
  sedan: [[1.9, 0.55, 4.2, 0, 0.62, 0, 'body'], [1.62, 0.5, 2.0, 0, 1.12, 0.25, 'body'], [1.66, 0.38, 1.7, 0, 1.12, 0.25, 'glass'],
    [1.9, 0.06, 0.6, 0, 1.38, 0.25, 'stripe'], [1.6, 0.12, 0.06, 0, 0.62, -2.12, 'chrome']],
  hatch: [[1.8, 0.6, 3.8, 0, 0.64, 0, 'body'], [1.6, 0.58, 2.1, 0, 1.2, 0.45, 'body'], [1.64, 0.42, 1.9, 0, 1.2, 0.45, 'glass'],
    [1.5, 0.06, 0.35, 0, 1.52, 1.45, 'dark'], [1.8, 0.05, 3.82, 0, 0.5, 0, 'stripe']],
  sports: [[1.95, 0.42, 4.4, 0, 0.52, 0, 'body'], [1.5, 0.38, 1.7, 0, 0.9, 0.35, 'body'], [1.54, 0.3, 1.5, 0, 0.9, 0.35, 'glass'],
    [0.1, 0.3, 0.1, -0.7, 0.85, 1.95, 'dark'], [0.1, 0.3, 0.1, 0.7, 0.85, 1.95, 'dark'], [1.9, 0.06, 0.45, 0, 1.02, 2.0, 'body'],
    [0.5, 0.12, 0.7, 0, 0.78, -1.2, 'dark'], [0.22, 0.02, 4.42, -0.3, 0.735, 0, 'stripe'], [0.22, 0.02, 4.42, 0.3, 0.735, 0, 'stripe'],
    [0.22, 0.02, 1.72, -0.3, 1.1, 0.35, 'stripe'], [0.22, 0.02, 1.72, 0.3, 1.1, 0.35, 'stripe']],
  ute: [[1.9, 0.6, 4.6, 0, 0.68, 0, 'body'], [1.75, 0.62, 1.7, 0, 1.28, -0.55, 'body'], [1.79, 0.42, 1.5, 0, 1.3, -0.55, 'glass'],
    [0.08, 0.38, 1.9, -0.91, 1.17, 1.3, 'body'], [0.08, 0.38, 1.9, 0.91, 1.17, 1.3, 'body'], [1.9, 0.38, 0.08, 0, 1.17, 2.26, 'body'],
    [1.74, 0.02, 1.8, 0, 0.99, 1.3, 'dark'], [0.08, 0.7, 0.08, -0.8, 1.35, 0.4, 'chrome'], [0.08, 0.7, 0.08, 0.8, 1.35, 0.4, 'chrome'],
    [1.68, 0.08, 0.08, 0, 1.7, 0.4, 'chrome'], [1.3, 0.12, 0.15, 0, 1.65, -1.0, 'light'], [1.7, 0.45, 0.08, 0, 0.72, -2.38, 'chrome']],
  van: [[1.95, 1.75, 4.7, 0, 1.2, 0, 'body'], [1.8, 0.6, 0.06, 0, 1.6, -2.36, 'glass'], [1.99, 0.5, 1.0, 0, 1.6, -1.6, 'glass'],
    [1.99, 0.18, 3.2, 0, 1.25, 0.6, 'stripe'], [0.06, 0.06, 3.2, -0.8, 2.12, 0.5, 'chrome'], [0.06, 0.06, 3.2, 0.8, 2.12, 0.5, 'chrome'],
    [1.66, 0.05, 0.06, 0, 2.12, -1.0, 'chrome'], [1.66, 0.05, 0.06, 0, 2.12, 2.0, 'chrome'], [0.42, 0.04, 2.6, 0.45, 2.17, 0.5, 'chrome']],
  police: [[1.9, 0.55, 4.2, 0, 0.62, 0, 'body'], [1.62, 0.5, 2.0, 0, 1.12, 0.25, 'body'], [1.66, 0.38, 1.7, 0, 1.12, 0.25, 'glass'],
    [1.92, 0.18, 4.22, 0, 0.66, 0, 'blue'], [0.04, 0.3, 1.5, -0.97, 0.66, 0.1, 'policeSign'], [0.04, 0.3, 1.5, 0.97, 0.66, 0.1, 'policeSign'],
    [1.25, 0.1, 0.32, 0, 1.42, 0.2, 'dark'], [0.58, 0.14, 0.3, -0.31, 1.53, 0.2, 'flashR'], [0.58, 0.14, 0.3, 0.31, 1.53, 0.2, 'flashB'],
    [1.6, 0.12, 0.06, 0, 0.62, -2.12, 'chrome'], [1.7, 0.3, 0.1, 0, 0.55, -2.16, 'dark']],
  // Sydney route-bus scheme: white with a navy skirt and a sky-blue band; door on the kerb (left) side.
  bus: [[2.5, 2.6, 11, 0, 1.75, 0, 'body'], [2.52, 0.7, 11.02, 0, 0.8, 0, 'navy'], [2.53, 0.14, 11.03, 0, 1.25, 0, 'sky'],
    [2.54, 0.95, 8.6, 0, 2.3, 0.95, 'glass'], [2.3, 1.45, 0.06, 0, 2.08, -5.52, 'glass'], [2.2, 0.8, 0.06, 0, 2.35, 5.52, 'glass'],
    [1.9, 0.3, 0.07, 0, 2.9, -5.53, 'dest'], [0.05, 2.05, 1.1, -1.26, 1.5, -4.55, 'glass'], [0.06, 2.1, 0.08, -1.27, 1.5, -5.1, 'dark'],
    [1.6, 0.4, 0.04, 0, 1.05, -5.53, 'busSign'], [1.6, 0.4, 0.04, 0, 2.95, 5.53, 'busSign'],
    [1.8, 0.28, 2.6, 0, 3.19, 1.2, 'body'], [2.5, 0.3, 0.14, 0, 0.55, -5.56, 'dark'], [2.5, 0.3, 0.14, 0, 0.55, 5.56, 'dark'],
    [2.55, 0.95, 1.45, 0, 0.72, -3.2, 'dark'], [2.55, 0.95, 1.45, 0, 0.72, 2.3, 'dark'],
    [0.07, 0.07, 0.5, -1.4, 2.55, -5.45, 'dark'], [0.07, 0.07, 0.5, 1.4, 2.55, -5.45, 'dark'],
    [0.12, 0.45, 0.14, -1.62, 2.35, -5.75, 'dark'], [0.12, 0.45, 0.14, 1.62, 2.35, -5.75, 'dark'],
    [0.25, 0.18, 0.08, -1.0, 3.0, -5.55, 'flashA'], [0.25, 0.18, 0.08, 1.0, 3.0, -5.55, 'flashA'],
    [0.25, 0.18, 0.08, -1.0, 2.6, 5.55, 'flashA'], [0.25, 0.18, 0.08, 1.0, 2.6, 5.55, 'flashA']],
  // B-Line double-decker: yellow with dark window bands on both decks, doors on the kerb side.
  bline: [[2.5, 3.9, 12.5, 0, 2.35, 0, 'body'], [2.53, 0.95, 10.2, 0, 1.95, 0.7, 'glass'], [2.53, 0.95, 11.9, 0, 3.55, 0.05, 'glass'],
    [2.3, 1.45, 0.06, 0, 1.95, -6.26, 'glass'], [2.3, 0.95, 0.06, 0, 3.55, -6.26, 'glass'], [2.2, 0.8, 0.06, 0, 3.55, 6.26, 'glass'],
    [1.9, 0.3, 0.07, 0, 4.12, -6.27, 'blineDest'], [1.2, 0.3, 0.07, 0, 4.12, 6.27, 'blineDest'],
    [0.04, 0.6, 1.2, 1.27, 2.85, -3.8, 'bOne'], [0.04, 0.6, 1.2, -1.27, 2.85, 2.6, 'bOne'], [1.2, 0.6, 0.04, 0, 2.3, 6.27, 'bOne'],
    [0.05, 2.1, 1.1, -1.26, 1.5, -5.2, 'glass'], [0.05, 2.1, 1.1, -1.26, 1.5, 0.2, 'glass'],
    [2.52, 0.2, 12.52, 0, 2.75, 0, 'dark'], [2.5, 0.3, 0.14, 0, 0.55, -6.31, 'dark'], [2.5, 0.3, 0.14, 0, 0.55, 6.31, 'dark'],
    [2.55, 0.95, 1.45, 0, 0.72, -3.9, 'dark'], [2.55, 0.95, 1.45, 0, 0.72, 3.4, 'dark'],
    [0.12, 0.45, 0.14, -1.62, 2.35, -6.5, 'dark'], [0.12, 0.45, 0.14, 1.62, 2.35, -6.5, 'dark'],
    [0.25, 0.18, 0.08, -1.0, 1.25, 6.3, 'flashA'], [0.25, 0.18, 0.08, 1.0, 1.25, 6.3, 'flashA']],
  // Pumper: red with a white cab roof, roller-door lockers, a reflective chequer band and rear chevrons.
  firetruck: [[2.5, 2.4, 2.6, 0, 1.65, -3.2, 'body'], [2.52, 0.1, 2.62, 0, 2.9, -3.2, 'white'], [2.3, 1.0, 0.06, 0, 2.15, -4.52, 'glass'],
    [2.54, 0.8, 0.9, 0, 2.2, -3.9, 'glass'], [2.54, 0.6, 0.8, 0, 2.3, -2.6, 'glass'], [1.7, 0.75, 0.06, 0, 1.05, -4.52, 'dark'],
    [2.5, 2.3, 6.2, 0, 1.6, 1.35, 'body'], ...[-1.265, 1.265].flatMap(x => [-0.85, 0.75, 2.3, 3.75].map(z => [0.03, 1.45, 1.4, x, 1.7, z, 'locker'])), [2.56, 0.22, 8.95, 0, 0.72, -0.18, 'chequer'],
    [2.4, 1.2, 0.05, 0, 1.4, 4.47, 'chevron'], [2.4, 0.08, 6.0, 0, 2.79, 1.35, 'white'],
    [0.08, 0.08, 7.9, -0.45, 3.12, 0.8, 'chrome'], [0.08, 0.08, 7.9, 0.45, 3.12, 0.8, 'chrome'], ...Array.from({ length: 11 }, (_, i) => [0.9, 0.05, 0.05, 0, 3.12, -2.9 + i * 0.75, 'chrome']),
    [0.1, 0.32, 0.1, -0.45, 2.95, -2.4, 'chrome'], [0.1, 0.32, 0.1, 0.45, 2.95, -2.4, 'chrome'], [0.1, 0.32, 0.1, -0.45, 2.95, 4.0, 'chrome'], [0.1, 0.32, 0.1, 0.45, 2.95, 4.0, 'chrome'],
    [0.9, 0.16, 0.32, -0.55, 3.03, -3.6, 'flashR'], [0.9, 0.16, 0.32, 0.55, 3.03, -3.6, 'flashB'],
    [0.2, 0.2, 0.2, -1.15, 2.6, 4.35, 'flashR'], [0.2, 0.2, 0.2, 1.15, 2.6, 4.35, 'flashB'],
    [2.45, 0.32, 0.14, 0, 0.6, -4.58, 'chrome'], [0.12, 0.5, 0.14, -1.45, 2.2, -4.4, 'dark'], [0.12, 0.5, 0.14, 1.45, 2.2, -4.4, 'dark'],
    [2.56, 0.9, 1.3, 0, 0.72, -3.1, 'dark'], [2.56, 0.9, 2.4, 0, 0.72, 3.05, 'dark']],
  // Side-loading bin truck: white cab, green hopper with a yellow band, amber beacons, arm on the kerb side.
  bintruck: [[2.4, 0.35, 9.5, 0, 0.62, 0, 'dark'], [2.5, 2.5, 2.3, 0, 1.65, -3.6, 'body'], [2.3, 1.0, 0.06, 0, 2.25, -4.76, 'glass'],
    [2.54, 0.85, 1.3, 0, 2.25, -3.75, 'glass'], [1.7, 0.7, 0.06, 0, 1.0, -4.76, 'dark'], [2.45, 0.3, 0.14, 0, 0.6, -4.82, 'dark'],
    [0.12, 0.45, 0.14, -1.45, 2.2, -4.55, 'dark'], [0.12, 0.45, 0.14, 1.45, 2.2, -4.55, 'dark'],
    [0.28, 0.2, 0.28, -0.7, 2.98, -3.9, 'flashA'], [0.28, 0.2, 0.28, 0.7, 2.98, -3.9, 'flashA'],
    [2.5, 2.9, 6.6, 0, 1.95, 1.4, 'binGreen'], [2.54, 0.22, 6.62, 0, 1.15, 1.4, 'binYellow'], [2.56, 0.1, 6.66, 0, 3.42, 1.4, 'binYellow'],
    [1.9, 0.06, 1.3, 0, 3.45, -1.15, 'dark'], [2.4, 0.5, 0.1, 0, 0.9, 4.74, 'binYellow'], [0.5, 0.45, 1.0, -1.1, 0.95, -1.3, 'dark']],
};

// Axle positions along the body for long vehicles (default: one near each end).
const AXLES = { bus: [-3.2, 2.3], bline: [-3.9, 3.4], firetruck: [-3.1, 2.55, 3.55], bintruck: [-3.4, 2.6, 3.7] };
const BIG = new Set(['bus', 'bline', 'firetruck', 'bintruck']);
const TOY = Object.fromEntries(CARS.filter(c => c.toy).map(c => [c.id, c.toy]));
// Front and back wheel radius: die-cast hot rods have little front wheels and big back ones.
const WHEEL_R = { flamerod: [0.3, 0.5], wedge: [0.32, 0.46], brickbuggy: [0.44, 0.44], bricktow: [0.44, 0.44] };
// Which body box carries the player's number on its top.
const NUMBER_BOX = { brickbuggy: 2, bricktow: 2, flamerod: 1, wedge: 0, van: 0 };

function flamesTex(flip) {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 64;
  const x = c.getContext('2d'), grad = x.createLinearGradient(0, 0, 256, 0);
  grad.addColorStop(0, '#ffe14a');
  grad.addColorStop(0.5, '#ff8a1a');
  grad.addColorStop(1, '#e8261a');
  x.fillStyle = grad;
  x.fillRect(0, 4, 40, 56);
  for (const [len, y] of [[250, 13], [180, 24], [235, 34], [160, 44], [215, 53]]) {
    x.beginPath();
    x.moveTo(20, y - 10);
    x.quadraticCurveTo(len * 0.6, y - 9, len, y);
    x.quadraticCurveTo(len * 0.6, y + 9, 20, y + 10);
    x.fill();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  if (flip) {
    t.wrapS = THREE.RepeatWrapping;
    t.repeat.x = -1;
  }
  return t;
}
const BIN_LIDS = [0xc8202a, 0xf2c014, 0x7cb342];
const BIN_BODY = 0x1f4d2b;
const smooth = t => t * t * (3 - 2 * t);
// The arm's grip point (truck-local x, y) and the bin's tilt through an emptying, by phase 0..1.
const ARM_KEYS = [[0, -1.45, 0.9, 0], [0.15, -2.61, 0.55, 0], [0.3, -1.9, 2.3, 0.5], [0.45, -1.0, 3.9, 2.3], [0.55, -1.0, 3.9, 2.3],
  [0.7, -1.9, 2.3, 0.5], [0.85, -2.61, 0.55, 0], [1, -1.45, 0.9, 0]];

function wheelieBin() {
  const g = new THREE.Group(), body = new THREE.Mesh(new THREE.BoxGeometry(0.58, 1.0, 0.72), new THREE.MeshLambertMaterial({ color: BIN_BODY }));
  const lid = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.06, 0.76), new THREE.MeshLambertMaterial({ color: BIN_LIDS[0] }));
  body.position.set(-0.29, -0.05, 0);
  lid.position.set(-0.29, 0.48, 0);
  g.add(body, lid);
  g.userData.lid = lid;
  return g;
}

function patternTex(w, h, draw) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const x = c.getContext('2d');
  if (x) draw(x);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

const chequerTex = () => patternTex(512, 32, x => {
  for (let i = 0; i < 32; i++) for (let r = 0; r < 2; r++) {
    x.fillStyle = (i + r) % 2 ? '#f6d21c' : '#c8102e';
    x.fillRect(i * 16, r * 16, 16, 16);
  }
});

const chevronTex = () => patternTex(256, 128, x => {
  x.fillStyle = '#f6d21c'; x.fillRect(0, 0, 256, 128);
  x.strokeStyle = '#c8102e'; x.lineWidth = 18;
  for (let i = -6; i < 10; i++) {
    x.beginPath(); x.moveTo(i * 40, 128); x.lineTo(i * 40 + 64, 0); x.stroke();
  }
});

const destTex = () => patternTex(256, 40, x => {
  x.fillStyle = '#111'; x.fillRect(0, 0, 256, 40);
  x.fillStyle = '#ffa31a'; x.font = 'bold 28px monospace'; x.textAlign = 'center'; x.textBaseline = 'middle';
  x.fillText('SCHOOL SPECIAL', 128, 21);
});

const blineDestTex = () => patternTex(256, 40, x => {
  x.fillStyle = '#111'; x.fillRect(0, 0, 256, 40);
  x.fillStyle = '#ffa31a'; x.font = 'bold 28px monospace'; x.textAlign = 'center'; x.textBaseline = 'middle';
  x.fillText('B1 MONA VALE', 128, 21);
});

const bOneTex = () => patternTex(128, 64, x => {
  x.fillStyle = '#f7c21b'; x.fillRect(0, 0, 128, 64);
  x.fillStyle = '#111'; x.font = 'bold 54px system-ui, sans-serif'; x.textAlign = 'center'; x.textBaseline = 'middle';
  x.fillText('B1', 64, 35);
});

const lockerTex = () => patternTex(64, 64, x => {
  x.fillStyle = '#b9bec4'; x.fillRect(0, 0, 64, 64);
  x.fillStyle = '#8d9298';
  for (let y = 0; y < 64; y += 6) x.fillRect(0, y, 64, 2);
});

function busSignTex() {
  const c = document.createElement('canvas');
  c.width = 256; c.height = 64;
  const x = c.getContext('2d');
  if (x) {
    x.fillStyle = '#ffe14a'; x.fillRect(0, 0, 256, 64);
    x.fillStyle = '#111'; x.font = 'bold 40px system-ui, sans-serif'; x.textAlign = 'center'; x.textBaseline = 'middle';
    x.fillText('SCHOOL BUS', 128, 34);
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function policeTex() {
  const c = document.createElement('canvas');
  c.width = 256; c.height = 48;
  const x = c.getContext('2d');
  if (x) {
    x.fillStyle = '#1f3f9a'; x.fillRect(0, 0, 256, 48);
    x.fillStyle = '#fff'; x.font = 'bold 34px system-ui, sans-serif'; x.textAlign = 'center'; x.textBaseline = 'middle';
    x.fillText('POLICE', 128, 26);
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function numberTex(n) {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const x = c.getContext('2d');
  if (x) {
    x.fillStyle = '#fff';
    x.beginPath(); x.arc(64, 64, 62, 0, Math.PI * 2); x.fill();
    x.fillStyle = '#111';
    x.font = 'bold 92px system-ui, sans-serif';
    x.textAlign = 'center';
    x.textBaseline = 'middle';
    x.fillText(String(n), 64, 70);
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export class CarModel {
  constructor(scene3, colour, type = 'sedan', { number = null } = {}) {
    this.colour = new THREE.Color(colour);
    this.numberMat = number ? new THREE.MeshLambertMaterial({ map: numberTex(number), transparent: true }) : null;
    this.body = new THREE.MeshLambertMaterial({ color: this.colour.clone() });
    this.mats = {
      body: this.body,
      dark: new THREE.MeshLambertMaterial({ color: 0x1c1c1f }),
      glass: new THREE.MeshLambertMaterial({ color: 0x223344 }),
      stripe: new THREE.MeshLambertMaterial({ color: 0xffffff }),
      chrome: new THREE.MeshLambertMaterial({ color: 0xc9ced4 }),
      light: new THREE.MeshBasicMaterial({ color: 0xffc04a }),
      flashR: new THREE.MeshBasicMaterial({ color: 0x550000 }),
      flashB: new THREE.MeshBasicMaterial({ color: 0x000055 }),
      flashA: new THREE.MeshBasicMaterial({ color: 0x553300 }),
      paint: new THREE.MeshPhongMaterial({ color: this.colour.clone(), shininess: 90, specular: 0x777777 }),
    };
    this.addMats(type);
    this.group = new THREE.Group();
    scene3.add(this.group);
    this.setType(type);
  }

  addMats(type) {
    const m = this.mats;
    if (type === 'bus') {
      m.busSign ??= new THREE.MeshLambertMaterial({ map: busSignTex() });
      m.navy ??= new THREE.MeshLambertMaterial({ color: 0x1c2f6b });
      m.sky ??= new THREE.MeshLambertMaterial({ color: 0x2f8fd8 });
      m.dest ??= new THREE.MeshBasicMaterial({ map: destTex() });
    }
    if (type === 'bline') {
      m.blineDest ??= new THREE.MeshBasicMaterial({ map: blineDestTex() });
      m.bOne ??= new THREE.MeshLambertMaterial({ map: bOneTex() });
    }
    if (type === 'firetruck') {
      m.white ??= new THREE.MeshLambertMaterial({ color: 0xf2f2f0 });
      m.chequer ??= new THREE.MeshLambertMaterial({ map: chequerTex() });
      m.chevron ??= new THREE.MeshLambertMaterial({ map: chevronTex() });
      m.locker ??= new THREE.MeshLambertMaterial({ map: lockerTex() });
    }
    if (type === 'bintruck') {
      m.binGreen ??= new THREE.MeshLambertMaterial({ color: 0x2f7d3a });
      m.binYellow ??= new THREE.MeshLambertMaterial({ color: 0xf2c014 });
    }
    if (TOY[type]) {
      m.toyYellow ??= new THREE.MeshLambertMaterial({ color: 0xf5c518 });
      m.shinyChrome ??= new THREE.MeshPhongMaterial({ color: 0xd8dde3, shininess: 120, specular: 0xffffff });
      m.flamesL ??= new THREE.MeshBasicMaterial({ map: flamesTex(false), transparent: true, alphaTest: 0.4 });
      m.flamesR ??= new THREE.MeshBasicMaterial({ map: flamesTex(true), transparent: true, alphaTest: 0.4 });
    }
    m.plainChrome ??= m.chrome;
    m.chrome = TOY[type] === 'diecast' ? m.shinyChrome : m.plainChrome;
    if (type === 'police') {
      m.blue ??= new THREE.MeshLambertMaterial({ color: 0x1f3f9a });
      m.policeSign ??= new THREE.MeshLambertMaterial({ map: policeTex() });
    }
  }

  setType(type) {
    if (type === this.type) return;
    this.type = type;
    this.addMats(type);
    const g = this.group, m = this.mats;
    for (const c of [...g.children]) { g.remove(c); c.geometry?.dispose(); }
    const add = (geo, mat, x, y, z) => { const o = new THREE.Mesh(geo, mat); o.position.set(x, y, z); o.receiveShadow = o.castShadow = true; g.add(o); return o; };
    const shape = CAR_SHAPES[type] || CAR_SHAPES.sedan;
    for (const [w, h, l, x, y, z, part, tilt] of shape) add(new THREE.BoxGeometry(w, h, l), m[part], x, y, z).rotation.x = tilt || 0;
    // Toy-brick cars get round studs on top of every coloured brick, bar the one carrying the number.
    if (TOY[type] === 'brick') {
      const stud = new THREE.CylinderGeometry(0.13, 0.13, 0.1, 14);
      shape.forEach(([w, h, l, x, y, z, part, tilt], k) => {
        if (part !== 'body' || tilt || k === NUMBER_BOX[type]) return;
        const nx = Math.max(1, Math.round(w / 0.48)), nz = Math.max(1, Math.round(l / 0.48));
        for (let i = 0; i < nx; i++) for (let j = 0; j < nz; j++) add(stud, m.body, x - w / 2 + (i + 0.5) * w / nx, y + h / 2 + 0.05, z - l / 2 + (j + 0.5) * l / nz);
      });
      if (type === 'brickbuggy') {
        add(new THREE.CylinderGeometry(0.17, 0.17, 0.3, 16), m.toyYellow, 0, 1.4, 0.35);
        add(new THREE.CylinderGeometry(0.08, 0.08, 0.08, 12), m.toyYellow, 0, 1.59, 0.35);
      }
    }
    const [bw, bh, bl, , by] = shape[0];
    const big = BIG.has(type);
    const half = bl / 2, lightY = type === 'van' ? 0.75 : big ? 0.95 : by + bh * 0.15;
    add(new THREE.BoxGeometry(bw + 0.04, 0.12, 0.5), m.dark, 0, 0.45, -half + 0.2);
    for (const s of [-1, 1]) {
      add(new THREE.BoxGeometry(0.4, 0.15, 0.06), new THREE.MeshBasicMaterial({ color: 0xfff6d0 }), s * 0.6, lightY, -half - 0.01);
      add(new THREE.BoxGeometry(0.4, 0.15, 0.06), new THREE.MeshBasicMaterial({ color: 0xc01010 }), s * 0.6, lightY, half + 0.01);
    }
    const r = big ? 0.52 : type === 'van' || type === 'ute' ? 0.4 : 0.36;
    const wz = half - (type === 'sports' ? 0.85 : TOY[type] ? 0.8 : 0.75);
    const brick = TOY[type] === 'brick', wide = brick ? 0.45 : 0.3;
    for (const [x, z] of (AXLES[type] || [-wz, wz]).flatMap(z => [[-1, z], [1, z]])) {
      const rw = WHEEL_R[type]?.[z < 0 ? 0 : 1] ?? r, ww = wide * (rw > 0.45 && !brick ? 1.5 : 1);
      add(new THREE.CylinderGeometry(rw, rw, ww, brick ? 20 : 12).rotateZ(Math.PI / 2), m.dark, x * (bw / 2 - 0.05), rw, z);
      add(new THREE.CylinderGeometry(rw * (brick ? 0.72 : 0.55), rw * (brick ? 0.72 : 0.55), 0.04, 14).rotateZ(Math.PI / 2), brick ? m.stripe : m.chrome, x * (bw / 2 - 0.04 + ww / 2), rw, z);
    }
    if (this.numberMat) {
      const roof = shape[NUMBER_BOX[type] ?? 1], disc = new THREE.CircleGeometry(0.34, 24);
      const top = add(disc, this.numberMat, 0, roof[4] + roof[1] / 2 + 0.015, roof[5]);
      top.rotation.x = -Math.PI / 2;
      for (const sd of [-1, 1]) {
        const door = add(disc, this.numberMat, sd * (bw / 2 + 0.012), type === 'van' ? 0.9 : by, type === 'van' ? 0.4 : 0);
        door.rotation.y = sd * Math.PI / 2;
      }
    }
    this.arm = null;
    if (type === 'bintruck') {
      const boom = add(new THREE.BoxGeometry(1, 0.16, 0.2), m.dark, 0, 0, -1.3), grip = add(new THREE.BoxGeometry(0.12, 0.5, 0.5), m.binYellow, 0, 0, -1.3);
      const bin = wheelieBin();
      bin.position.z = -1.3;
      g.add(bin);
      this.arm = { boom, grip, bin };
    }
    const shadow = new THREE.Mesh(new THREE.PlaneGeometry(bw + 0.5, bl + 0.6).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.18, depthWrite: false }));
    shadow.position.y = 0.04;
    g.add(shadow);
  }

  update(car) {
    const g = this.group;
    // Rolling pivots on the body edge: lift the origin so the car rests on its side or roof.
    const a = car.rollAngle || 0;
    const lift = 0.95 * Math.abs(Math.sin(a)) + 0.7 * (1 - Math.cos(a));
    g.position.set(car.x, car.y + lift, car.z);
    g.rotation.set(0, 0, 0);
    g.rotateY(-car.heading);
    g.rotateX(car.pitch);
    g.rotateZ(car.roll + a);
    // Emergency lights: red and blue alternate on the fire truck and chasing police, amber on a stopped bus.
    const t = performance.now() / 1000, on = Math.floor(t * 4) % 2 === 0, m = this.mats;
    const lit = (car.spec?.siren || car.chase != null) && car.wrecked <= 0;
    m.flashR.color.setHex(lit && on ? 0xff2020 : 0x330000);
    m.flashB.color.setHex(lit && !on ? 0x2060ff : 0x000a33);
    m.flashA.color.setHex(car.dwell > 0 && on ? 0xffb020 : 0x553300);
    const wear = car.wrecked > 0 ? 1 : 1 - car.health / 100;
    this.body.color.copy(this.colour).lerp(new THREE.Color(0x2a2522), wear * 0.75);
    m.paint.color.copy(this.body.color);
    if (this.arm) this.swing(car);
  }

  // Side-loader arm: reach out, lift the bin over the hopper, shake it empty and set it back down.
  swing(car) {
    const { boom, grip, bin } = this.arm, busy = car.binTime > 0;
    const p = busy ? 1 - car.binTime / TRAFFIC.binDwell : 0;
    let k = 0;
    while (k < ARM_KEYS.length - 2 && p > ARM_KEYS[k + 1][0]) k++;
    const [p0, x0, y0, t0] = ARM_KEYS[k], [p1, x1, y1, t1] = ARM_KEYS[k + 1], u = smooth(Math.min(1, Math.max(0, (p - p0) / (p1 - p0))));
    const reach = Math.max(1.6, car.binReach ?? 2.61) / 2.61;
    const ax = x0 + (x1 - x0) * u, x = ax * (1 + (reach - 1) * Math.min(1, Math.max(0, (-ax - 1) / 1.61))), y = y0 + (y1 - y0) * u;
    const shake = p > 0.45 && p < 0.55 ? Math.sin(p * 400) * 0.15 : 0;
    const sx = -1.15, sy = 1.0, len = Math.hypot(x - sx, y - sy);
    boom.position.set((x + sx) / 2, (y + sy) / 2, -1.3);
    boom.scale.x = Math.max(0.2, len);
    boom.rotation.z = Math.atan2(y - sy, x - sx);
    grip.position.set(x, y, -1.3);
    bin.visible = busy;
    bin.position.set(x, y, -1.3);
    bin.rotation.z = -(t0 + (t1 - t0) * u + shake);
    if (busy) bin.userData.lid.material.color.setHex(BIN_LIDS[car.binColour || 0]);
  }
}

// Wheelie bins the bin truck has emptied and left at the kerb.
export class KerbBins {
  constructor(scene3, max = 120) {
    this.max = max;
    this.body = new THREE.InstancedMesh(new THREE.BoxGeometry(0.58, 1.0, 0.72), new THREE.MeshLambertMaterial({ color: BIN_BODY }), max);
    this.lid = new THREE.InstancedMesh(new THREE.BoxGeometry(0.62, 0.06, 0.76), new THREE.MeshLambertMaterial({ color: 0xffffff }), max);
    for (const m of [this.body, this.lid]) {
      m.count = 0;
      m.castShadow = true;
      scene3.add(m);
    }
    this.next = 0;
  }

  add(x, y, z, heading, colour) {
    const i = this.next++ % this.max, m = new THREE.Matrix4(), q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), -heading);
    this.body.setMatrixAt(i, m.compose(new THREE.Vector3(x, y + 0.5, z), q, new THREE.Vector3(1, 1, 1)));
    this.lid.setMatrixAt(i, m.compose(new THREE.Vector3(x, y + 1.03, z), q, new THREE.Vector3(1, 1, 1)));
    this.lid.setColorAt(i, new THREE.Color(BIN_LIDS[colour || 0]));
    for (const im of [this.body, this.lid]) {
      im.count = Math.min(this.next, this.max);
      im.instanceMatrix.needsUpdate = true;
    }
    this.lid.instanceColor.needsUpdate = true;
  }

  reset() {
    this.next = this.body.count = this.lid.count = 0;
  }
}

// Ring buffer of dark tyre-mark quads laid on the ground.
export class SkidMarks {
  constructor(scene3, max = 6000) {
    this.max = max;
    this.pos = new Float32Array(max * 6 * 3);
    this.geo = new THREE.BufferGeometry();
    this.geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3));
    this.geo.setDrawRange(0, 0);
    const mesh = new THREE.Mesh(this.geo, new THREE.MeshBasicMaterial({
      color: 0x111111, transparent: true, opacity: 0.42, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3,
    }));
    mesh.frustumCulled = false;
    mesh.renderOrder = 1;
    scene3.add(mesh);
    this.next = 0;
    this.count = 0;
    this.last = new Map();
  }

  // Extends wheel track `key` to (x, z); a null point breaks the track.
  mark(key, x, z, heightAt, width = 0.26) {
    const prev = this.last.get(key);
    if (x === null) { this.last.delete(key); return; }
    this.last.set(key, [x, z]);
    if (!prev) return;
    const dx = x - prev[0], dz = z - prev[1], len = Math.hypot(dx, dz);
    if (len < 0.05 || len > 4) return;
    const nx = -dz / len * width / 2, nz = dx / len * width / 2;
    const p = (px, pz) => [px, heightAt(px, pz) + 0.04, pz];
    const a = p(prev[0] - nx, prev[1] - nz), b = p(prev[0] + nx, prev[1] + nz), c = p(x + nx, z + nz), d = p(x - nx, z - nz);
    this.pos.set([...a, ...b, ...c, ...a, ...c, ...d], this.next * 18);
    this.next = (this.next + 1) % this.max;
    this.count = Math.min(this.count + 1, this.max);
    this.geo.setDrawRange(0, this.count * 6);
    this.geo.attributes.position.needsUpdate = true;
  }

  clear() {
    this.count = this.next = 0;
    this.last.clear();
    this.geo.setDrawRange(0, 0);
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

  emit(x, y, z, kind, colour) {
    const p = this.pool[this.cursor = (this.cursor + 1) % this.pool.length];
    const look = {
      smoke: [0x555555, 2.2, 0.7, 1.4], fire: [0xff7a1a, 0.9, 1.0, 2.6], spark: [0xffe066, 0.8, 0.45, 4],
      dust: [0xb8a88a, 1.6, 0.5, 0.8], leaf: [0x4f7a2a, 1.4, 0.9, 0.3], bbq: [0xe2e2e2, 2.6, 0.3, 1.6],
      splinter: [0x8a6a48, 1.1, 0.95, 0.2], brick: [0xffffff, 1.4, 1, 0.05],
    }[kind];
    p.s.material.color.setHex(colour ?? look[0]);
    p.s.material.blending = kind === 'fire' || kind === 'spark' ? THREE.AdditiveBlending : THREE.NormalBlending;
    p.s.position.set(x, y, z);
    p.life = p.max = look[1];
    p.grow = look[3];
    p.alpha = look[2];
    p.v = kind === 'leaf'
      ? [(Math.random() - 0.5) * 4, -0.8 - Math.random() * 1.2, (Math.random() - 0.5) * 4]
      : kind === 'splinter' || kind === 'brick' ? [(Math.random() - 0.5) * 6, 1 + Math.random() * 2, (Math.random() - 0.5) * 6]
      : [(Math.random() - 0.5) * 2, kind === 'spark' ? 3 + Math.random() * 3 : 1.5 + Math.random(), (Math.random() - 0.5) * 2];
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

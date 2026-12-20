import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { fencePanels } from './sim.js';

const STYLE = {
  school_fence: { color: 0x2e4a36, palisade: true },
  playground_fence: { color: 0x23272b, palisade: true },
  timber_fence: { color: 0x8a6a48, palisade: false },
  picket_fence: { color: 0xf4f2ec, board: 'picket', tile: 0.16 },
  brick_wall: { color: 0xffffff, board: 'brick', tile: 0.48 },
};

// Repeating board textures: pickets with gaps (alpha) or a running-bond brick wall.
function boardTex(kind) {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const x = c.getContext('2d');
  if (kind === 'picket') {
    x.fillStyle = '#ffffff';
    x.beginPath();
    x.moveTo(10, 64);
    x.lineTo(10, 10);
    x.lineTo(32, 0);
    x.lineTo(54, 10);
    x.lineTo(54, 64);
    x.fill();
  } else {
    x.fillStyle = '#c9c2b4';
    x.fillRect(0, 0, 64, 64);
    for (let r = 0; r < 8; r++) for (let k = -1; k < 3; k++) {
      x.fillStyle = ['#9c4a32', '#a8553a', '#8f432e'][(r + k * 2 + 3) % 3];
      x.fillRect(k * 32 + (r % 2) * 16 + 1, r * 8 + 1, 30, 6);
    }
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

// A box whose side faces tile the board texture every `tile` metres; `solid` pins every face to an opaque texel.
function boardBox(w, h, d, x, y, z, tile, solid, tileV = tile) {
  const g = box(w, h, d, x, y, z), uv = g.attributes.uv;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, solid ? 0.5 : uv.getX(i) * d / tile, solid ? 0.5 : uv.getY(i) * h / tileV);
  return g;
}
const box = (w, h, d, x, y, z) => {
  const g = new THREE.BoxGeometry(w, h, d);
  g.translate(x, y, z);
  return g;
};

// Each fence is one merged mesh of its standing panels; a smashed panel becomes its own mesh and goes flying.
export class Fences {
  constructor(scene3, data, ground) {
    this.ground = ground;
    this.group = new THREE.Group();
    this.mats = {};
    this.fences = data.fences || [];
    this.parts = fencePanels(this.fences).map(p => this.panel(this.fences[p.fence], p));
    this.standing = this.fences.map((f, i) => this.rebuild(i));
    for (const f of this.fences) if (f.gate) this.group.add(this.gate(f));
    this.loose = [];
    this.flying = [];
    scene3.add(this.group);
  }

  rebuild(fi) {
    const old = this.standing?.[fi];
    if (old) {
      this.group.remove(old);
      old.geometry.dispose();
    }
    const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), one = new THREE.Vector3(1, 1, 1);
    const geos = this.parts.filter(p => p.fence === fi && !p.down).map(p => {
      const [x, y, z, yaw] = p.home;
      return p.geo.clone().applyMatrix4(m4.compose(new THREE.Vector3(x, y, z), q.setFromAxisAngle(up, yaw), one));
    });
    if (!geos.length) return null;
    const mesh = new THREE.Mesh(mergeGeometries(geos), this.mat(this.fences[fi].kind));
    geos.forEach(g => g.dispose());
    mesh.castShadow = true;
    this.group.add(mesh);
    return mesh;
  }

  // The panel's own mesh, taken out of its fence.
  release(i) {
    const p = this.parts[i];
    if (p.down) return null;
    p.down = true;
    this.standing[p.fence] = this.rebuild(p.fence);
    const [x, y, z, yaw] = p.home, mesh = new THREE.Mesh(p.geo, this.mat(this.fences[p.fence].kind));
    mesh.position.set(x, y, z);
    mesh.rotation.set(0, yaw, 0, 'YXZ');
    mesh.castShadow = true;
    this.group.add(mesh);
    this.loose.push(mesh);
    return mesh;
  }

  mat(kind) {
    const st = STYLE[kind] || STYLE.timber_fence;
    return (this.mats[kind] ||= st.board
      ? new THREE.MeshLambertMaterial({ color: st.color, map: boardTex(st.board), alphaTest: 0.5, side: THREE.DoubleSide })
      : new THREE.MeshLambertMaterial({ color: st.color }));
  }

  panel(f, { a: [x0, z0], b: [x1, z1] }) {
    const g = this.ground, h = f.height, st = STYLE[f.kind] || STYLE.timber_fence;
    const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2, cy = Math.min(g.heightAt(x0, z0), g.heightAt(x1, z1));
    const L = Math.hypot(x1 - x0, z1 - z0), yaw = Math.atan2(x1 - x0, z1 - z0);
    const y0 = g.heightAt(x0, z0) - cy, y1 = g.heightAt(x1, z1) - cy, mid = (y0 + y1) / 2;
    // Built along local z, then turned to face its run.
    if (st.board) {
      const low = Math.min(y0, y1) - 0.25, top = mid + h, bh = top - low, thick = st.board === 'brick' ? 0.23 : 0.025;
      const parts = [boardBox(thick, bh, L, 0, (top + low) / 2, 0, st.tile, false, st.board === 'picket' ? bh : st.tile)];
      if (st.board === 'picket') parts.push(boardBox(0.05, 0.06, L, -0.03, mid + 0.25, 0, 1, true), boardBox(0.05, 0.06, L, -0.03, mid + h - 0.25, 0, 1, true), boardBox(0.09, h + 0.05, 0.09, 0, y0 + (h + 0.05) / 2, -L / 2, 1, true));
      else parts.push(boardBox(0.3, 0.06, L + 0.02, 0, mid + h + 0.03, 0, 1, true));
      const geo = mergeGeometries(parts);
      parts.forEach(p => p.dispose());
      return { geo, fence: this.fences.indexOf(f), home: [cx, cy, cz, yaw], down: false };
    }
    const parts = [box(0.05, 0.05, L, 0, mid + 0.18, 0), box(0.05, 0.05, L, 0, mid + h - 0.12, 0), box(0.09, h + 0.1, 0.09, 0, y0 + (h + 0.1) / 2, -L / 2)];
    const step = st.palisade ? 0.13 : 0.155, n = Math.max(1, Math.round(L / step));
    for (let k = 0; k < n; k++) {
      const t = (k + 0.5) / n, z = L * (t - 0.5), y = y0 + (y1 - y0) * t;
      parts.push(st.palisade ? box(0.03, h, 0.03, 0, y + h / 2, z) : box(0.02, h - 0.05, 0.14, 0.04, y + (h - 0.05) / 2, z));
    }
    const geo = mergeGeometries(parts);
    parts.forEach(p => p.dispose());
    return { geo, fence: this.fences.indexOf(f), home: [cx, cy, cz, yaw], down: false };
  }

  // Steel double gate swung 80 degrees inward.
  gate(f) {
    const g = new THREE.Group(), h = f.height, mat = this.mat(f.kind);
    const { x, z, along: [ux, uz], inward: [nx, nz], width } = f.gate, leaf = width / 2;
    const bar = (x0, z0, x1, z1, y) => {
      const m = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.05, Math.hypot(x1 - x0, z1 - z0)), mat);
      m.position.set((x0 + x1) / 2, y, (z0 + z1) / 2);
      m.rotation.y = Math.atan2(x1 - x0, z1 - z0);
      return m;
    };
    for (const s of [-1, 1]) {
      const hx = x + ux * s * leaf, hz = z + uz * s * leaf, y = this.ground.heightAt(hx, hz);
      const gp = new THREE.Mesh(new THREE.BoxGeometry(0.14, h + 0.3, 0.14), mat);
      gp.position.set(hx, y + (h + 0.3) / 2, hz);
      g.add(gp);
      const a = 80 * Math.PI / 180, dx = -ux * s * Math.cos(a) + nx * Math.sin(a), dz = -uz * s * Math.cos(a) + nz * Math.sin(a);
      const ex = hx + dx * leaf, ez = hz + dz * leaf;
      g.add(bar(hx, hz, ex, ez, y + 0.2), bar(hx, hz, ex, ez, y + h - 0.1));
      for (let k = 1; k <= 14; k++) {
        const t = k / 15, p = new THREE.Mesh(new THREE.BoxGeometry(0.03, h - 0.1, 0.03), mat);
        p.position.set(hx + dx * leaf * t, y + h / 2, hz + dz * leaf * t);
        g.add(p);
      }
    }
    return g;
  }

  smash(i, dx, dz, impact) {
    const m = this.release(i);
    if (!m) return;
    const speed = Math.min(16, impact * 0.8);
    m.userData.flying = {
      v: new THREE.Vector3(dx * speed + (Math.random() - 0.5) * 2, 2.5 + impact * 0.15, dz * speed + (Math.random() - 0.5) * 2),
      spin: new THREE.Vector3((Math.random() - 0.5) * 8, (Math.random() - 0.5) * 6, (Math.random() - 0.5) * 8),
      bounces: 0,
    };
    this.flying.push(m);
  }

  // A panel already down when the world is rebuilt lies flat where it stood.
  lieFlat(i) {
    const m = this.release(i);
    if (!m) return;
    m.rotation.set(0, this.parts[i].home[3], Math.PI / 2, 'YXZ');
    m.position.y = this.ground.heightAt(m.position.x, m.position.z) + 0.05;
  }

  update(dt) {
    if (!dt) return false;
    const q = new THREE.Quaternion(), e = new THREE.Euler();
    this.flying = this.flying.filter(m => {
      const f = m.userData.flying;
      f.v.y -= 9.8 * dt;
      m.position.addScaledVector(f.v, dt);
      e.set(f.spin.x * dt, f.spin.y * dt, f.spin.z * dt);
      m.quaternion.multiply(q.setFromEuler(e));
      const floor = this.ground.heightAt(m.position.x, m.position.z) + 0.1;
      if (m.position.y < floor && f.v.y < 0) {
        m.position.y = floor;
        f.v.multiplyScalar(0.45);
        f.v.y = -f.v.y * 0.3;
        f.spin.multiplyScalar(0.4);
        if (++f.bounces > 3 || f.v.length() < 1) {
          const yaw = new THREE.Euler().setFromQuaternion(m.quaternion, 'YXZ').y;
          m.rotation.set(0, yaw, Math.PI / 2, 'YXZ');
          m.position.y = floor - 0.05;
          m.userData.flying = null;
          return false;
        }
      }
      return true;
    });
    return this.flying.length > 0;
  }

  reset() {
    for (const m of this.loose) this.group.remove(m);
    this.loose = [];
    this.flying = [];
    const dirty = new Set(this.parts.filter(p => p.down).map(p => p.fence));
    for (const p of this.parts) p.down = false;
    for (const fi of dirty) this.standing[fi] = this.rebuild(fi);
  }
}

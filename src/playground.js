// Playground equipment from the map; swings, seesaws and roundabouts move as play.js says.
import * as THREE from 'three';

const mat = color => new THREE.MeshLambertMaterial({ color });
const RED = mat(0xd0342c), YELLOW = mat(0xf2c21b), BLUE = mat(0x2a6fd6), GREEN = mat(0x3aa04a), RUBBER = mat(0x222222), CHAIN = mat(0x9aa0a6);
const UP = new THREE.Vector3(0, 1, 0);

function rod(a, b, r, m) {
  const A = new THREE.Vector3(...a), B = new THREE.Vector3(...b), d = B.clone().sub(A);
  const mesh = new THREE.Mesh(new THREE.CylinderGeometry(r, r, d.length(), 6), m);
  mesh.position.copy(A).add(B).multiplyScalar(0.5);
  mesh.quaternion.setFromUnitVectors(UP, d.normalize());
  return mesh;
}

function block(w, h, d, m, x, y, z) {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m);
  mesh.position.set(x, y, z);
  return mesh;
}

function swing(g, anim) {
  const H = 2.3;
  g.add(rod([-1.9, H, 0], [1.9, H, 0], 0.05, RED));
  for (const sx of [-1.8, 1.8]) for (const sz of [-0.9, 0.9]) g.add(rod([sx, 0, sz], [sx, H, 0], 0.045, RED));
  [-0.7, 0.7].forEach((x, k) => {
    const pivot = new THREE.Group();
    pivot.position.set(x, H, 0);
    for (const cx of [-0.22, 0.22]) pivot.add(rod([cx, 0, 0], [cx, -1.85, 0], 0.012, CHAIN));
    pivot.add(block(0.5, 0.05, 0.22, RUBBER, 0, -1.87, 0));
    g.add(pivot);
    anim.push(st => { pivot.rotation.x = st.amps[k] * Math.sin(st.phase[k]); });
  });
}

function slide(g, anim, L = 3.5) {
  const z0 = L / 2, top = 1.4;
  for (const sx of [-0.4, 0.4]) for (const sz of [-0.4, 0.4]) g.add(rod([sx, 0, z0 + sz], [sx, 2.1, z0 + sz], 0.04, RED));
  g.add(block(0.9, 0.08, 0.9, BLUE, 0, top, z0));
  const roof = new THREE.Mesh(new THREE.ConeGeometry(0.75, 0.5, 4), YELLOW);
  roof.position.set(0, 2.35, z0);
  roof.rotation.y = Math.PI / 4;
  g.add(roof);
  for (const sx of [-0.3, 0.3]) g.add(rod([sx, 0, z0 + 0.9], [sx, top + 0.6, z0 + 0.45], 0.03, RED));
  for (let k = 1; k <= 5; k++) {
    const f = k / 6, z = z0 + 0.9 - 0.45 * f, y = (top + 0.6) * f;
    g.add(rod([-0.3, y, z], [0.3, y, z], 0.02, RED));
  }
  const a = [0, top, z0 - 0.45], b = [0, 0.25, -L / 2], len = Math.hypot(b[1] - a[1], b[2] - a[2]);
  const chute = new THREE.Group();
  chute.position.set(0, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2);
  chute.rotation.x = Math.atan2(a[1] - b[1], a[2] - b[2]);
  chute.add(block(0.6, 0.04, len, YELLOW, 0, 0, 0));
  for (const sx of [-0.3, 0.3]) chute.add(block(0.04, 0.2, len, YELLOW, sx, 0.1, 0));
  g.add(chute);
}

function climbingFrame(g) {
  const s = [-1, 0, 1];
  for (const x of s) for (const z of s) g.add(rod([x, 0, z], [x, 2, z], 0.035, BLUE));
  for (const y of [0.7, 1.35, 2]) {
    for (const v of s) {
      g.add(rod([-1, y, v], [1, y, v], 0.03, y === 2 ? YELLOW : BLUE));
      g.add(rod([v, y, -1], [v, y, 1], 0.03, y === 2 ? YELLOW : BLUE));
    }
  }
  g.add(block(0.95, 0.06, 0.95, RED, 0.5, 1.35, 0.5));
}

function roundabout(g, anim) {
  const spin = new THREE.Group();
  const disc = new THREE.Mesh(new THREE.CylinderGeometry(1, 1, 0.1, 24), RED);
  disc.position.y = 0.35;
  spin.add(disc, rod([0, 0, 0], [0, 0.95, 0], 0.05, YELLOW));
  for (let k = 0; k < 4; k++) {
    const a = k * Math.PI / 2, x = Math.cos(a) * 0.85, z = Math.sin(a) * 0.85;
    spin.add(rod([x, 0.4, z], [x * 0.3, 0.9, z * 0.3], 0.03, YELLOW));
  }
  g.add(spin);
  anim.push(st => { spin.rotation.y = -st.angle; });
}

function seesaw(g, anim) {
  g.add(block(0.3, 0.5, 0.4, BLUE, 0, 0.25, 0));
  const plank = new THREE.Group();
  plank.position.y = 0.55;
  plank.add(block(0.3, 0.06, 3.6, YELLOW, 0, 0, 0));
  for (const z of [-1.45, 1.45]) plank.add(rod([-0.15, 0.03, z + Math.sign(-z) * 0.3], [-0.15, 0.4, z + Math.sign(-z) * 0.3], 0.025, RED), rod([0.15, 0.03, z + Math.sign(-z) * 0.3], [0.15, 0.4, z + Math.sign(-z) * 0.3], 0.025, RED));
  g.add(plank);
  anim.push(st => { plank.rotation.x = st.tilt; });
}

function tunnel(g, anim, L = 3) {
  const tube = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.55, L, 18, 1, true), new THREE.MeshLambertMaterial({ color: 0x3aa04a, side: THREE.DoubleSide }));
  tube.rotation.x = Math.PI / 2;
  tube.position.y = 0.55;
  g.add(tube);
  for (const z of [-L / 2, L / 2]) {
    const rim = new THREE.Mesh(new THREE.TorusGeometry(0.55, 0.05, 6, 18), GREEN);
    rim.position.set(0, 0.55, z);
    g.add(rim);
  }
}

function basketSwing(g, anim) {
  const H = 2.2;
  g.add(rod([-1.5, H, 0], [1.5, H, 0], 0.05, BLUE));
  for (const sx of [-1.4, 1.4]) for (const sz of [-0.9, 0.9]) g.add(rod([sx, 0, sz], [sx, H, 0], 0.045, BLUE));
  const pivot = new THREE.Group();
  pivot.position.set(0, H, 0);
  for (const [cx, cz] of [[-0.4, 0], [0.4, 0], [0, -0.4], [0, 0.4]]) pivot.add(rod([cx * 0.3, 0, 0], [cx, -1.6, cz], 0.012, CHAIN));
  const basket = new THREE.Mesh(new THREE.TorusGeometry(0.5, 0.07, 6, 18), RED);
  basket.rotation.x = Math.PI / 2;
  basket.position.y = -1.62;
  const net = new THREE.Mesh(new THREE.CircleGeometry(0.48, 18), RUBBER);
  net.rotation.x = -Math.PI / 2;
  net.position.y = -1.64;
  pivot.add(basket, net);
  g.add(pivot);
  anim.push(st => { pivot.rotation.x = st.amps[0] * Math.sin(st.phase[0]); });
}

function spinner(g, anim) {
  g.add(block(0.5, 0.1, 0.5, RUBBER, 0, 0.05, 0));
  const spin = new THREE.Group();
  const dish = new THREE.Mesh(new THREE.CylinderGeometry(0.5, 0.3, 0.18, 18), YELLOW);
  dish.position.y = 0.4;
  spin.add(dish, rod([0, 0.1, 0], [0, 1.1, 0], 0.04, RED), rod([-0.3, 1.0, 0], [0.3, 1.0, 0], 0.03, RED));
  g.add(spin);
  anim.push(st => { spin.rotation.y = -st.angle; });
}

function springy(g, anim) {
  const spring = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.12, 0.45, 8), CHAIN);
  spring.position.y = 0.22;
  g.add(spring);
  const ride = new THREE.Group();
  ride.position.y = 0.45;
  const body = block(0.3, 0.32, 0.9, GREEN, 0, 0.16, 0);
  const head = block(0.26, 0.4, 0.3, GREEN, 0, 0.45, -0.42);
  ride.add(body, head, block(0.5, 0.04, 0.04, YELLOW, 0, 0.55, -0.35), block(0.34, 0.06, 0.3, RED, 0, 0.34, 0.05));
  g.add(ride);
  anim.push(st => { ride.rotation.x = st.rock || 0; });
}

function structure(g, anim, L = 3.5) {
  slide(g, anim, L);
  const z0 = L / 2;
  for (const [x, z, w, d] of [[-0.45, z0, 0.04, 0.9], [0.45, z0, 0.04, 0.9]]) g.add(block(w, 0.5, d, GREEN, x, 1.7, z));
  g.add(climbingWall(z0));
}

function climbingWall(z0) {
  const wall = new THREE.Group();
  wall.add(block(0.9, 1.4, 0.06, BLUE, 0, 0.7, 0));
  for (let k = 0; k < 6; k++) wall.add(block(0.1, 0.08, 0.08, [RED, YELLOW, GREEN][k % 3], (k % 2 ? 0.2 : -0.2), 0.2 + k * 0.2, -0.06));
  wall.position.set(0.85, 0, z0);
  wall.rotation.y = Math.PI / 2;
  return wall;
}

function balanceBeam(g) {
  g.add(block(0.12, 0.08, 3.4, YELLOW, 0, 0.42, 0));
  for (const z of [-1.4, 1.4]) g.add(block(0.08, 0.4, 0.08, BLUE, 0, 0.2, z));
}

function trampoline(g, anim) {
  const rim = new THREE.Mesh(new THREE.TorusGeometry(1.2, 0.07, 6, 24), BLUE);
  rim.rotation.x = Math.PI / 2;
  rim.position.y = 0.5;
  g.add(rim);
  for (let k = 0; k < 4; k++) g.add(rod([Math.cos(k * Math.PI / 2) * 1.1, 0, Math.sin(k * Math.PI / 2) * 1.1], [Math.cos(k * Math.PI / 2) * 1.2, 0.5, Math.sin(k * Math.PI / 2) * 1.2], 0.04, BLUE));
  const mat = new THREE.Mesh(new THREE.CircleGeometry(1.15, 24), RUBBER);
  mat.rotation.x = -Math.PI / 2;
  mat.position.y = 0.5;
  g.add(mat);
  anim.push(st => { mat.position.y = 0.5 - (st.dip || 0); });
}

function speakingTube(g) {
  g.add(rod([0, 0, 0], [0, 1.0, 0], 0.05, YELLOW));
  const bell = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.06, 0.25, 12, 1, true), new THREE.MeshLambertMaterial({ color: 0xf2c21b, side: THREE.DoubleSide }));
  bell.position.y = 1.1;
  g.add(bell);
}

function teenShelter(g) {
  for (const x of [-1.3, 1.3]) for (const z of [-0.9, 0.9]) g.add(rod([x, 0, z], [x, 2.4, z], 0.05, CHAIN));
  g.add(block(2.9, 0.08, 2.1, GREEN, 0, 2.45, 0), block(2.2, 0.06, 0.4, YELLOW, 0, 0.45, 0));
}

function mound(g) {
  const hill = new THREE.Mesh(new THREE.SphereGeometry(2, 16, 8, 0, Math.PI * 2, 0, Math.PI / 2), mat(0x5d9b3c));
  hill.scale.y = 0.4;
  g.add(hill);
}

const BUILDERS = { swing, slide, climbingframe: climbingFrame, roundabout, seesaw, tunnel_tube: tunnel, basketswing: basketSwing, spinner, springy,
  structure, balancebeam: balanceBeam, trampoline, speaking_tube: speakingTube, teenshelter: teenShelter, mound };
// Equipment further than this from every player is not drawn.
const DRAW_M = 350;

export class Playgrounds {
  constructor(root, data, ground) {
    this.anim = [];
    this.groups = [];
    let k = 0;
    for (const pg of data.playgrounds || []) {
      for (const e of pg.equipment) {
        const build = BUILDERS[e.kind], i = k++;
        if (!build) continue;
        const g = new THREE.Group(), anim = [];
        build(g, anim, e.length);
        for (const f of anim) this.anim.push(states => states[i] && f(states[i]));
        g.position.set(e.x, ground.heightAt(e.x, e.z), e.z);
        g.rotation.y = -e.yaw;
        g.traverse(o => { if (o.isMesh) o.castShadow = true; });
        root.add(g);
        this.groups.push(g);
      }
    }
  }

  // `states` come from Race.playground.poses, one per piece of equipment; `viewers` are where the players are.
  update(states, viewers = []) {
    for (const g of this.groups) g.visible = viewers.some(v => Math.abs(v.x - g.position.x) < DRAW_M && Math.abs(v.z - g.position.z) < DRAW_M);
    for (const f of this.anim) f(states);
  }
}

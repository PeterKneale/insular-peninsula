import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

const status = document.getElementById('status');
const meta = await (await fetch('meta.json')).json();
const buf = await (await fetch('region.bin')).arrayBuffer();
const W = meta.width, H = meta.height, N = W * H;
const height = new Uint16Array(buf, 0, N);
const bid = new Uint16Array(buf, N * 2, N);
const mat = new Uint8Array(buf, N * 4, N);

document.getElementById('attrib').textContent = meta.attribution.join(' · ');
const drivePins = meta.pins;
document.getElementById('summary').textContent =
  `${drivePins.length} photos · ${W} × ${H} m area · ${meta.buildings.length} buildings`;

function colour(value, fallback) {
  try { return new THREE.Color(value || fallback); } catch { return new THREE.Color(fallback); }
}
const matTop = meta.materials.map(m => new THREE.Color(m.color));
const matSide = matTop.map(c => c.clone().multiplyScalar(0.7));
const roof = [null, ...meta.buildings.map(b => colour(b.roof, '#8e3b2f'))];
const wall = [null, ...meta.buildings.map(b => colour(b.wall, '#e8dcc0'))];

const scene = new THREE.Scene();
scene.background = new THREE.Color(0xbfd9ef);
scene.fog = new THREE.Fog(0xbfd9ef, 900, 2600);
const camera = new THREE.PerspectiveCamera(55, innerWidth / innerHeight, 0.5, 6000);
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.setSize(innerWidth, innerHeight);
document.body.prepend(renderer.domElement);
const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.maxPolarAngle = Math.PI * 0.495;

scene.add(new THREE.HemisphereLight(0xe6f2ff, 0x5a6040, 1.4));
const sun = new THREE.DirectionalLight(0xffffff, 1.8);
sun.position.set(-0.6, 1.0, -0.35);
scene.add(sun);

const h = (x, z) => (x < 0 || z < 0 || x >= W || z >= H) ? 0 : height[z * W + x];

// Voxel surface mesher: merged top faces per row run, plus side walls where a neighbour is lower.
const CHUNK = 64;
const material = new THREE.MeshLambertMaterial({ vertexColors: true });
function buildChunk(cx, cz) {
  const pos = [], nor = [], col = [], idx = [];
  const quad = (a, b, c, d, n, k) => {
    const i = pos.length / 3;
    pos.push(...a, ...b, ...c, ...d);
    for (let j = 0; j < 4; j++) { nor.push(...n); col.push(k.r, k.g, k.b); }
    idx.push(i, i + 1, i + 2, i, i + 2, i + 3);
  };
  const x1 = Math.min(cx + CHUNK, W), z1 = Math.min(cz + CHUNK, H);
  for (let z = cz; z < z1; z++) {
    let x = cx;
    while (x < x1) {
      const i = z * W + x, y = height[i], b = bid[i], m = mat[i];
      let e = x + 1;
      while (e < x1 && height[z * W + e] === y && bid[z * W + e] === b && (b || mat[z * W + e] === m)) e++;
      quad([x, y, z], [x, y, z + 1], [e, y, z + 1], [e, y, z], [0, 1, 0], b ? roof[b] : matTop[m]);
      x = e;
    }
    for (let x = cx; x < x1; x++) {
      const i = z * W + x, y = height[i], b = bid[i];
      const side = b ? wall[b] : matSide[mat[i]];
      let n;
      if ((n = h(x + 1, z)) < y) quad([x + 1, n, z], [x + 1, y, z], [x + 1, y, z + 1], [x + 1, n, z + 1], [1, 0, 0], side);
      if ((n = h(x - 1, z)) < y) quad([x, n, z + 1], [x, y, z + 1], [x, y, z], [x, n, z], [-1, 0, 0], side);
      if ((n = h(x, z + 1)) < y) quad([x + 1, n, z + 1], [x + 1, y, z + 1], [x, y, z + 1], [x, n, z + 1], [0, 0, 1], side);
      if ((n = h(x, z - 1)) < y) quad([x, n, z], [x, y, z], [x + 1, y, z], [x + 1, n, z], [0, 0, -1], side);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(pos.length / 3 > 65535 ? new THREE.Uint32BufferAttribute(idx, 1) : new THREE.Uint16BufferAttribute(idx, 1));
  g.computeBoundingSphere();
  return new THREE.Mesh(g, material);
}

const chunks = [];
for (let cz = 0; cz < H; cz += CHUNK) for (let cx = 0; cx < W; cx += CHUNK) chunks.push([cx, cz]);
for (let i = 0; i < chunks.length; i++) {
  scene.add(buildChunk(...chunks[i]));
  if (i % 40 === 0) {
    status.textContent = `Building voxels… ${Math.round(100 * i / chunks.length)}%`;
    await new Promise(r => setTimeout(r));
  }
}

// GPS tracks, slightly above the road.
const tracks = new THREE.Group();
scene.add(tracks);
const trackToggle = document.getElementById('trackToggle');
trackToggle.onchange = () => { tracks.visible = trackToggle.checked; };
for (const t of meta.tracks) {
  const pts = t.points.map(([x, z]) => new THREE.Vector3(x, h(Math.floor(x), Math.floor(z)) + 0.6, z));
  if (pts.length < 2) continue;
  const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts),
    new THREE.LineBasicMaterial({ color: 0xffd400 }));
  tracks.add(line);
}

// Photo pins: stick, head and a cone pointing along the camera heading.
const n = drivePins.length;
const stickGeo = new THREE.CylinderGeometry(0.25, 0.25, 6, 6).translate(0, 3, 0);
const headGeo = new THREE.SphereGeometry(1.3, 14, 10).translate(0, 6.5, 0);
const coneGeo = new THREE.ConeGeometry(0.8, 2.6, 10).rotateX(-Math.PI / 2).translate(0, 6.5, -2.4);
const sticks = new THREE.InstancedMesh(stickGeo, new THREE.MeshLambertMaterial({ color: 0x333333 }), n);
const heads = new THREE.InstancedMesh(headGeo, new THREE.MeshLambertMaterial(), n);
const cones = new THREE.InstancedMesh(coneGeo, new THREE.MeshLambertMaterial(), n);
const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), e3 = new THREE.Euler(), one = new THREE.Vector3(1, 1, 1);
const pinColour = i => new THREE.Color().setHSL(0.33 * (1 - i / Math.max(n - 1, 1)), 0.8, 0.5);
drivePins.forEach((p, i) => {
  q.setFromEuler(e3.set(0, -THREE.MathUtils.degToRad(p.heading ?? 0), 0));
  m4.compose(new THREE.Vector3(p.x, p.ground, p.z), q, one);
  for (const im of [sticks, heads, cones]) im.setMatrixAt(i, m4);
  heads.setColorAt(i, pinColour(i));
  cones.setColorAt(i, pinColour(i));
});
scene.add(sticks, heads, cones);

// Camera framing.
const box = new THREE.Box3();
drivePins.forEach(p => box.expandByPoint(new THREE.Vector3(p.x, p.ground, p.z)));
const centre = box.getCenter(new THREE.Vector3());
const span = Math.max(box.max.x - box.min.x, box.max.z - box.min.z, 200);
function overview() {
  controls.target.copy(centre);
  camera.position.set(centre.x - span * 0.15, centre.y + span * 0.75, centre.z + span * 0.75);
  controls.update();
}
overview();
status.style.display = 'none';

// Selection and photo panel.
const panel = document.getElementById('panel');
const photo = document.getElementById('photo');
const info = document.getElementById('meta');
let selected = -1;
function select(i, fly = true) {
  if (selected >= 0) heads.setColorAt(selected, pinColour(selected));
  selected = (i + n) % n;
  heads.setColorAt(selected, new THREE.Color(0xffffff));
  heads.instanceColor.needsUpdate = true;
  const p = drivePins[selected];
  photo.src = p.photo;
  const t = new Date(p.time);
  info.innerHTML = `<b>Photo ${selected + 1} of ${n}</b> · ${t.toLocaleTimeString()}<br>` +
    `Heading ${Math.round(p.heading ?? 0)}° · pitch ${Math.round(p.pitch ?? 0)}° · GPS ±${p.accuracy ?? '?'} m`;
  panel.style.display = 'block';
  if (fly) {
    const d = camera.position.clone().sub(controls.target);
    controls.target.set(p.x, p.ground, p.z);
    camera.position.copy(controls.target).add(d);
  }
}
function streetView() {
  const p = drivePins[selected];
  const hd = THREE.MathUtils.degToRad(p.heading ?? 0), pt = THREE.MathUtils.degToRad(p.pitch ?? 0);
  const dir = new THREE.Vector3(Math.sin(hd) * Math.cos(pt), Math.sin(pt), -Math.cos(hd) * Math.cos(pt));
  camera.position.set(p.x, p.ground + 1.6, p.z);
  controls.target.copy(camera.position).addScaledVector(dir, 25);
  heads.visible = cones.visible = sticks.visible = false;
}
const pinToggle = document.getElementById('pinToggle');
function showPins() { heads.visible = cones.visible = sticks.visible = pinToggle.checked; }
pinToggle.onchange = showPins;
document.getElementById('prev').onclick = () => { showPins(); select(selected - 1); };
document.getElementById('next').onclick = () => { showPins(); select(selected + 1); };
document.getElementById('street').onclick = streetView;
document.getElementById('overview').onclick = () => { showPins(); overview(); };
document.getElementById('close').onclick = () => { showPins(); panel.style.display = 'none'; };
addEventListener('keydown', ev => {
  if (ev.key === 'ArrowRight') { showPins(); select(selected + 1); }
  if (ev.key === 'ArrowLeft') { showPins(); select(selected - 1); }
  if (ev.key === 'p' || ev.key === 'P') { pinToggle.checked = !pinToggle.checked; showPins(); }
  if (ev.key === 't' || ev.key === 'T') { trackToggle.checked = !trackToggle.checked; tracks.visible = trackToggle.checked; }
});

const ray = new THREE.Raycaster(), mouse = new THREE.Vector2();
let down = null;
renderer.domElement.addEventListener('pointerdown', ev => { down = [ev.clientX, ev.clientY]; });
renderer.domElement.addEventListener('pointerup', ev => {
  if (!down || Math.hypot(ev.clientX - down[0], ev.clientY - down[1]) > 5 || !heads.visible) return;
  mouse.set(ev.clientX / innerWidth * 2 - 1, -(ev.clientY / innerHeight) * 2 + 1);
  ray.setFromCamera(mouse, camera);
  const hit = ray.intersectObjects([heads, cones, sticks])[0];
  if (hit) select(hit.instanceId, false);
});

addEventListener('resize', () => {
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
});
renderer.setAnimationLoop(() => { controls.update(); renderer.render(scene, camera); });

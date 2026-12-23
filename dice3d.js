// Table de dés 3D avec moteur physique (three.js + cannon-es)
import * as THREE from 'three';
import { RoundedBoxGeometry } from './vendor/RoundedBoxGeometry.js';
import * as CANNON from './vendor/cannon-es.js';
import { drawFace } from './faces.js?v=15';
import { DiceSound } from './sounds.js?v=15';

// Zone de jeu nominale (unités 3D, un dé = 1) : la caméra la cadre entièrement, l'écran peut en montrer plus
const VIEW_W = 10.7, VIEW_H = 10.2;
const FELT_COLOR = '#245f3d';    // vert du tapis (repris du feutre du plateau d'origine)
// ordre des faces d'une BoxGeometry : +x, -x, +y, -y, +z, -z
const FACE_VALUES = [1, 6, 2, 5, 3, 4];

// les 24 façons de tourner un vrai dé (faces opposées = 7), sous forme de valeur par face (+x, -x, +y, -y, +z, -z)
const LABELINGS = (() => {
  const rotX = (L) => [L[0], L[1], L[5], L[4], L[2], L[3]];   // quart de tour autour de x
  const rotY = (L) => [L[4], L[5], L[2], L[3], L[1], L[0]];   // quart de tour autour de y
  const seen = new Map([[FACE_VALUES.join(), FACE_VALUES]]), todo = [FACE_VALUES];
  while (todo.length) {
    const L = todo.pop();
    for (const M of [rotX(L), rotY(L)]) if (!seen.has(M.join())) { seen.set(M.join(), M); todo.push(M); }
  }
  return [...seen.values()];
})();
const STEP = 1 / 120;                 // pas fixe de la physique
const FACE_NORMALS = [
  new THREE.Vector3(1, 0, 0), new THREE.Vector3(-1, 0, 0),
  new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, -1, 0),
  new THREE.Vector3(0, 0, 1), new THREE.Vector3(0, 0, -1),
];
// orientation de repos montrant la valeur v sur le dessus
const REST = {
  1: new THREE.Euler(0, 0, Math.PI / 2), 6: new THREE.Euler(0, 0, -Math.PI / 2),
  2: new THREE.Euler(0, 0, 0), 5: new THREE.Euler(Math.PI, 0, 0),
  3: new THREE.Euler(-Math.PI / 2, 0, 0), 4: new THREE.Euler(Math.PI / 2, 0, 0),
};

const rand = (a, b) => a + Math.random() * (b - a);
const MIX_STYLES = ['P1', 'N1', 'M'];
const FACE_BG = { P1: '#f7f7f9', N1: '#f7f7f9', M: '#f0f0f0' }; // mêmes fonds que faces.js
const FADE_DELAY = 0, FADE_DURATION = 2000;  // ms : l'effacement commence à l'arrêt et dure 2 s

// texture de feutre : fines fibres et légères nuances, répétée sur tout le sol
function feltTexture() {
  const N = 512;
  const c = document.createElement('canvas');
  c.width = c.height = N;
  const g = c.getContext('2d');
  g.fillStyle = FELT_COLOR;
  g.fillRect(0, 0, N, N);
  for (let i = 0; i < 60; i++) {         // nuances douces
    const x = Math.random() * N, y = Math.random() * N, r = 40 + Math.random() * 90;
    const grd = g.createRadialGradient(x, y, 0, x, y, r);
    const a = Math.random() * 0.05;
    grd.addColorStop(0, Math.random() < 0.5 ? `rgba(0,0,0,${a})` : `rgba(255,255,255,${a * 0.6})`);
    grd.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = grd;
    for (const dx of [-N, 0, N]) for (const dy of [-N, 0, N]) { g.save(); g.translate(dx, dy); g.fillRect(x - r, y - r, 2 * r, 2 * r); g.restore(); }
  }
  const img = g.getImageData(0, 0, N, N);    // grain
  for (let i = 0; i < img.data.length; i += 4) {
    const n = (Math.random() - 0.5) * 14;
    img.data[i] += n; img.data[i + 1] += n; img.data[i + 2] += n;
  }
  g.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(10, 10);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export class DiceTable {
  constructor(container) {
    this.container = container;
    this.style = 'P1';
    this.view = 'tilt';
    this.dice = [];          // { mesh, body }
    this.textures = {};      // cache par style
    this.rolling = false;
    this.sound = true;
    this.size = 1;           // taille des dés (1 = normale, 2 = double)
    this.insetBottom = 0;    // hauteur (px) cachée en bas de l'écran par la barre de boutons
    // décalage de l'image (tiroir d'aide) : zoom k et décalage (x, y) en px, sans toucher à la physique
    this.view2d = { k: 1, x: 0, y: 0 };
    this.view2dAnim = null;
    this.focusRect = null;
    this.audio = new DiceSound('E');

    // --- rendu
    const r = (this.renderer = new THREE.WebGLRenderer({ antialias: true }));
    r.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    r.shadowMap.enabled = true;
    r.shadowMap.type = THREE.PCFSoftShadowMap;
    r.outputColorSpace = THREE.SRGBColorSpace;
    r.toneMapping = THREE.ACESFilmicToneMapping;
    r.toneMappingExposure = 1.1;
    container.appendChild(r.domElement);

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(FELT_COLOR);
    this.camera = new THREE.PerspectiveCamera(38, 1, 0.1, 100);

    this.scene.add(new THREE.HemisphereLight('#ffffff', '#334433', 1.2));
    const sun = new THREE.DirectionalLight('#fff6e8', 2.2);
    sun.position.set(-4, 12, 5);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    Object.assign(sun.shadow.camera, { left: -14, right: 14, top: 14, bottom: -14, near: 1, far: 40 });
    sun.shadow.radius = 4;
    sun.shadow.bias = -0.0005;
    this.scene.add(sun);

    // --- tapis vert sur tout le fond (couleur exacte, sans éclairage) + capteur d'ombres des dés
    const feltTex = feltTexture();
    feltTex.anisotropy = r.capabilities.getMaxAnisotropy();
    const floorGeo = new THREE.PlaneGeometry(80, 80);
    const floor = new THREE.Mesh(floorGeo, new THREE.MeshBasicMaterial({ map: feltTex, toneMapped: false }));
    floor.rotation.x = -Math.PI / 2;
    this.scene.add(floor);
    const shadowCatcher = new THREE.Mesh(floorGeo, new THREE.ShadowMaterial({ opacity: 0.4 }));
    shadowCatcher.rotation.x = -Math.PI / 2;
    shadowCatcher.position.y = 0.003;
    shadowCatcher.receiveShadow = true;
    this.scene.add(shadowCatcher);

    // --- physique
    const world = (this.world = new CANNON.World({ gravity: new CANNON.Vec3(0, -40, 0) }));
    world.broadphase = new CANNON.SAPBroadphase(world);
    world.allowSleep = true;
    world.solver.iterations = 20;
    this.matDie = new CANNON.Material('die');
    const matFloor = (this.matFloor = new CANNON.Material('floor'));
    const matWall = new CANNON.Material('wall');
    world.addContactMaterial(new CANNON.ContactMaterial(this.matDie, matFloor, { friction: 0.28, restitution: 0.32 }));
    world.addContactMaterial(new CANNON.ContactMaterial(this.matDie, matWall, { friction: 0.1, restitution: 0.55 }));
    world.addContactMaterial(new CANNON.ContactMaterial(this.matDie, this.matDie, { friction: 0.12, restitution: 0.4 }));

    const plane = (mat, pos, axis, angle) => {
      const b = new CANNON.Body({ mass: 0, material: mat, shape: new CANNON.Plane() });
      b.position.set(...pos);
      b.quaternion.setFromAxisAngle(new CANNON.Vec3(...axis), angle);
      world.addBody(b);
    };
    plane(matFloor, [0, 0, 0], [1, 0, 0], -Math.PI / 2);
    // 4 bords invisibles, recalés sur les bords de l'écran (voir updateBounds)
    this.walls = [0, 1, 2, 3].map(() => {
      const b = new CANNON.Body({ mass: 0, material: matWall, shape: new CANNON.Plane() });
      world.addBody(b);
      return b;
    });
    plane(matWall, [0, 18, 0], [1, 0, 0], Math.PI / 2); // plafond invisible

    this.geometry = new RoundedBoxGeometry(1, 1, 1, 5, 0.12);

    this.resize();
    new ResizeObserver(() => this.resize()).observe(container);
    this.last = performance.now();
    r.setAnimationLoop((t) => this.tick(t));
  }

  resize() {
    const w = this.container.clientWidth, h = this.container.clientHeight;
    if (!w || !h) return;
    this.renderer.setSize(w, h);
    this.camera.aspect = w / h;
    this.placeCamera();
  }

  // --- tiroir d'aide : on « pousse » l'image pour que tous les dés tiennent dans la zone libre (en px),
  // en décalant et, si besoin, en rétrécissant le rendu. La physique et les dés ne bougent pas.
  focusOn(rect, duration = 500) {
    this.focusRect = rect;
    let target = { k: 1, x: 0, y: 0 };
    if (rect && this.dice.length) {
      const W = this.container.clientWidth, H = this.container.clientHeight;
      this.camera.clearViewOffset();                       // projection « normale » pour mesurer les dés
      this.camera.updateMatrixWorld();
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      const v = new THREE.Vector3();
      for (const dd of this.dice) {
        dd.mesh.updateMatrixWorld();
        const s = this.size * 0.5;
        for (const sx of [-1, 1]) for (const sy of [-1, 1]) for (const sz of [-1, 1]) {
          v.set(sx * s, sy * s, sz * s).applyMatrix4(dd.mesh.matrixWorld).project(this.camera);
          const px = (v.x + 1) / 2 * W, py = (1 - v.y) / 2 * H;
          x0 = Math.min(x0, px); x1 = Math.max(x1, px); y0 = Math.min(y0, py); y1 = Math.max(y1, py);
        }
      }
      const pad = 24;
      const bw = x1 - x0 + 2 * pad, bh = y1 - y0 + 2 * pad;
      const k = Math.min(1, rect.w / bw, rect.h / bh);
      const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;            // centre des dés à l'écran
      const tx = rect.x + rect.w / 2, ty = rect.y + rect.h / 2; // centre de la zone libre
      target = { k, x: k * cx - tx, y: k * cy - ty };
      this.applyView2d();
    }
    if (!duration) { this.view2d = target; this.view2dAnim = null; this.applyView2d(); return; }
    this.view2dAnim = { from: { ...this.view2d }, to: target, start: performance.now(), duration };
  }

  applyView2d() {
    const { k, x, y } = this.view2d;
    if (Math.abs(k - 1) < 1e-4 && Math.abs(x) < 0.05 && Math.abs(y) < 0.05) { this.camera.clearViewOffset(); return; }
    const W = this.container.clientWidth, H = this.container.clientHeight;
    this.camera.setViewOffset(W * k, H * k, x, y, W, H);
  }

  placeCamera() {
    const top = this.view === 'top';
    this.camera.fov = top ? 26 : 38;
    const dir = top ? new THREE.Vector3(0, 1, 0.0001) : new THREE.Vector3(0, 1, 0.62);
    dir.normalize();
    const tan = Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2));
    const needH = VIEW_H * (top ? 1 : 1.08);
    const dist = Math.max(VIEW_W / (2 * tan * this.camera.aspect), needH / (2 * tan)) + 1;
    this.camera.position.copy(dir.multiplyScalar(dist));
    this.camera.lookAt(0, 0, top ? 0 : 0.35);
    this.camera.updateProjectionMatrix();
    this.updateBounds();
  }

  // 4 bords invisibles = les 4 côtés du champ de la caméra (la pyramide de vision).
  // Un dé ne peut pas traverser un bord : même en l'air ou de travers, il reste donc entièrement à l'écran, quelle que soit sa taille.
  updateBounds() {
    if (!this.walls) return;
    this.camera.clearViewOffset();                        // bords calculés sur la vue normale (hors tiroir)
    this.camera.updateMatrixWorld();
    const ray = new THREE.Raycaster(), floor = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
    const dirAt = (x, y) => { ray.setFromCamera(new THREE.Vector2(x, y), this.camera); return ray.ray.direction.clone(); };
    const hit = (x, y) => { ray.setFromCamera(new THREE.Vector2(x, y), this.camera); return ray.ray.intersectPlane(floor, new THREE.Vector3()); };
    const h = this.container.clientHeight || 1;
    const yB = -1 + (2 * this.insetBottom) / h;          // bas visible = haut de la barre de boutons
    const C = this.camera.position;
    const inside = hit(0, (1 + yB) / 2);                 // un point au centre de la zone visible
    const corners = [dirAt(-1, yB), dirAt(-1, 1), dirAt(1, 1), dirAt(1, yB)]; // bas-g, haut-g, haut-d, bas-d
    this.planes = [];
    corners.forEach((a, k) => {
      const b = corners[(k + 1) % 4];
      const n = new THREE.Vector3().crossVectors(a, b).normalize();
      if (n.dot(inside.clone().sub(C)) < 0) n.negate();   // normale vers l'intérieur
      const p = C.clone().addScaledVector(n, 0.12 * this.size); // un peu rentré : absorbe le léger enfoncement lors des chocs rapides
      const wall = this.walls[k];
      wall.position.set(p.x, p.y, p.z);
      wall.quaternion.setFromVectors(new CANNON.Vec3(0, 0, 1), new CANNON.Vec3(n.x, n.y, n.z));
      this.planes.push({ n, p });
    });
    this.applyView2d();                                   // remet le décalage du tiroir s'il y en a un
  }

  // distance (positive = dedans) d'un point aux bords invisibles, moins le rayon d'un dé
  insideMargin(x, y, z) {
    const q = new THREE.Vector3(x, y, z);
    const r = this.size * Math.sqrt(3) / 2;               // rayon d'un dé, quelle que soit son orientation
    return Math.min(...this.planes.map(({ n, p }) => n.dot(q.clone().sub(p)))) - r;
  }

  setView(v) { this.view = v; this.placeCamera(); }

  setInsetBottom(px) {
    this.insetBottom = px;
    this.placeCamera();
  }

  // jeu de 6 textures d'un visuel (partagé entre les dés) + couleur de fond des faces
  async faceSet(style) {
    if (!this.textures[style]) {
      this.textures[style] = Promise.all(FACE_VALUES.map(async (v) => {
        const tex = new THREE.CanvasTexture(await drawFace(v, style, 512));
        tex.colorSpace = THREE.SRGBColorSpace;
        tex.anisotropy = this.renderer.capabilities.getMaxAnisotropy();
        return tex;
      })).then((tex) => ({ style, tex, bg: new THREE.Color(FACE_BG[style]) }));
    }
    return this.textures[style];
  }

  // 6 matériaux propres à un dé : chaque face peut s'effacer (uFade 0 → 1) vers sa couleur de fond
  dieMaterials() {
    return FACE_VALUES.map(() => {
      const m = new THREE.MeshStandardMaterial({ roughness: 0.32, metalness: 0 });
      m.userData.fade = { value: 0 };
      m.userData.bg = { value: new THREE.Color('#f7f7f9') };
      m.onBeforeCompile = (sh) => {
        sh.uniforms.uFade = m.userData.fade;
        sh.uniforms.uBg = m.userData.bg;
        sh.fragmentShader = 'uniform float uFade;\nuniform vec3 uBg;\n' + sh.fragmentShader.replace(
          '#include <map_fragment>', '#include <map_fragment>\n\tdiffuseColor.rgb = mix(diffuseColor.rgb, uBg, uFade);');
      };
      m.customProgramCacheKey = () => 'de-effacable';
      return m;
    });
  }

  applySet(d, set) {
    d.style = set.style;
    d.set = set;
    d.labels ||= FACE_VALUES;
    d.mats.forEach((m, i) => {
      m.map = set.tex[FACE_VALUES.indexOf(d.labels[i])];
      m.userData.bg.value.copy(set.bg);
    });
  }

  setFade(d, value, keepTop) {
    const top = keepTop ? this.topIndex(d) : -1;
    d.mats.forEach((m, i) => (m.userData.fade.value = i === top ? 0 : value));
  }

  async setStyle(style) {
    this.style = style;
    if (style === 'mix') {
      this.mixSets = await Promise.all(MIX_STYLES.map((s) => this.faceSet(s)));
      this.shuffleMix();
    } else {
      const set = await this.faceSet(style);
      this.dice.forEach((d) => this.applySet(d, set));
    }
  }

  // visuel « Mélange » : chaque dé reçoit un type de face au hasard, en variant le plus possible
  shuffleMix() {
    if (this.style !== 'mix' || !this.mixSets) return;
    let bag = [];
    this.dice.forEach((d) => {
      if (!bag.length) bag = [...this.mixSets].sort(() => Math.random() - 0.5);
      this.applySet(d, bag.pop());
    });
  }

  async setCount(n) {
    const set = await this.faceSet(this.style === 'mix' ? 'P1' : this.style);
    while (this.dice.length > n) {
      const d = this.dice.pop();
      this.scene.remove(d.mesh);
      this.world.removeBody(d.body);
    }
    while (this.dice.length < n) {
      const mats = this.dieMaterials();
      const mesh = new THREE.Mesh(this.geometry, mats);
      mesh.castShadow = true;
      mesh.scale.setScalar(this.size);
      this.scene.add(mesh);
      const body = new CANNON.Body({
        mass: 1, material: this.matDie, shape: new CANNON.Box(new CANNON.Vec3(this.size / 2, this.size / 2, this.size / 2)),
        linearDamping: 0.1, angularDamping: 0.12 + 0.08 * (this.size - 1), sleepSpeedLimit: 0.12 * this.size, sleepTimeLimit: 0.35,
      });
      body.addEventListener('collide', (e) => {
        const other = e.body;
        if (other.material === this.matDie && other.id < body.id) return; // un seul son par choc dé-dé
        const kind = other.material === this.matDie ? 'die' : other.material === this.matFloor ? 'floor' : 'wall';
        const v = Math.abs(e.contact.getImpactVelocityAlongNormal());
        if (this.recording) this.recording.push({ f: this.recFrame, kind, v }); // lancer pré-calculé : son rejoué plus tard
        else if (this.sound) this.audio.impact(kind, v);
      });
      this.world.addBody(body);
      const die = { mesh, body, mats };
      this.applySet(die, set);
      this.dice.push(die);
    }
    this.dice.forEach((d) => {
      const q = new THREE.Quaternion().setFromEuler(REST[1 + Math.floor(Math.random() * 6)]);
      d.body.quaternion.set(q.x, q.y, q.z, q.w);
    });
    this.layoutRest();
    this.shuffleMix();
    this.fadeAt = null;
    this.dice.forEach((d) => this.setFade(d, 0)); // nouvelles faces du dessus : tout réafficher
  }

  // disposition au repos, en rangées centrées (garde l'orientation, donc les valeurs)
  layoutRest() {
    const s = this.size, n = this.dice.length;
    const gap = 1.4 * s;
    const perRow = Math.max(1, Math.min(n, Math.floor(7.4 / gap)));
    const rows = Math.ceil(n / perRow);
    this.dice.forEach((d, i) => {
      const r = Math.floor(i / perRow);
      const inRow = r < rows - 1 ? perRow : n - perRow * (rows - 1);
      const c = i % perRow;
      d.body.position.set((c - (inRow - 1) / 2) * gap, s / 2, (r - (rows - 1) / 2) * gap);
      d.body.velocity.setZero();
      d.body.angularVelocity.setZero();
      d.body.sleep();
      this.sync(d, true);
    });
  }

  // change la taille des dés (rendu et physique), sans changer leurs valeurs
  setSize(s) {
    this.size = s;
    for (const d of this.dice) {
      d.mesh.scale.setScalar(s);
      const box = d.body.shapes[0];
      box.halfExtents.set(s / 2, s / 2, s / 2);
      box.updateConvexPolyhedronRepresentation();
      box.updateBoundingSphereRadius();
      d.body.updateBoundingRadius();
      d.body.updateMassProperties();
      d.body.aabbNeedsUpdate = true;
      // les gros dés s'immobilisent un peu plus vite, comme des dés plus lourds
      d.body.sleepSpeedLimit = 0.12 * s;
      d.body.angularDamping = 0.12 + 0.08 * (s - 1);
    }
    this.updateBounds();
    if (!this.rolling) this.layoutRest();
  }

  // faces du dessus une fois les dés arrêtés, de gauche à droite à l'écran : [{ value, style }], ou null pendant un lancer
  currentFaces() {
    if (this.rolling) return null;
    return this.dice
      .map((d) => ({ value: this.topValue(d).val, style: d.style, x: d.body.position.x }))
      .sort((a, b) => a.x - b.x);
  }

  topIndex(d) {
    const q = new THREE.Quaternion(d.body.quaternion.x, d.body.quaternion.y, d.body.quaternion.z, d.body.quaternion.w);
    let best = -2, idx = 0;
    FACE_NORMALS.forEach((n, i) => {
      const y = n.clone().applyQuaternion(q).y;
      if (y > best) { best = y; idx = i; }
    });
    return idx;
  }

  topValue(d) {
    const q = new THREE.Quaternion(d.body.quaternion.x, d.body.quaternion.y, d.body.quaternion.z, d.body.quaternion.w);
    let best = -2, val = 1;
    FACE_NORMALS.forEach((n, i) => {
      const y = n.clone().applyQuaternion(q).y;
      if (y > best) { best = y; val = (d.labels || FACE_VALUES)[i]; }
    });
    return { val, flat: best > 0.96 };
  }

  // lancer : les dés sont renversés d'un gobelet au-dessus du centre
  roll() {
    this.rolling = true;
    this.fadeAt = null;
    this.dice.forEach((d) => this.setFade(d, 0));
    this.shuffleMix();
    const n = this.dice.length;
    const s = this.size;
    // les dés partent en couronne au-dessus du centre, assez espacés pour ne jamais se toucher
    const R = n > 1 ? (0.9 * s) / Math.sin(Math.PI / n) : 0;
    const turn = rand(0, Math.PI * 2);
    const start = this.dice.map((d, i) => {
      const a = turn + (i / n) * Math.PI * 2;
      let x = Math.cos(a) * R + rand(-0.15, 0.15), z = Math.sin(a) * R + rand(-0.15, 0.15);
      let y = rand(4, 5.5) + i * 0.15;
      // on rapproche du centre puis on descend jusqu'à être entièrement dans le champ de la caméra
      for (let k = 0; k < 40 && this.insideMargin(x, y, z) < 0.05; k++) {
        if (y > s) y -= 0.25; else { x *= 0.9; z *= 0.9; }
      }
      return [x, Math.max(y, s), z];
    });
    this.dice.forEach((d, i) => {
      const b = d.body;
      b.wakeUp();
      const q = new CANNON.Quaternion();
      q.setFromEuler(rand(0, 6.28), rand(0, 6.28), rand(0, 6.28));
      b.quaternion.copy(q);
      b.position.set(...start[i]);
      b.velocity.set(rand(-4, 4), rand(-3, 0), rand(-3, 3));
      b.angularVelocity.set(rand(-15, 15), rand(-15, 15), rand(-15, 15));
    });
    this.simulate();
    this.applyMaxSum();
    this.rollStart = performance.now();
    return (this.settled = new Promise((res) => (this.onSettle = res)));
  }

  // tout le lancer est calculé d'avance (en quelques ms), puis rejoué image par image :
  // on connaît ainsi le résultat avant que les dés ne bougent à l'écran
  simulate() {
    const frames = [], events = [], levels = [];
    this.recording = events;
    const MAX = 12 * 120;
    for (let f = 0; f < MAX; f++) {
      this.recFrame = f;
      this.world.step(STEP);
      frames.push(this.dice.map((d) => [d.body.position.x, d.body.position.y, d.body.position.z,
        d.body.quaternion.x, d.body.quaternion.y, d.body.quaternion.z, d.body.quaternion.w]));
      let level = 0;
      for (const d of this.dice) if (d.body.position.y < this.size / 2 + 0.12) level += d.body.velocity.length() + d.body.angularVelocity.length() * 0.3;
      levels.push(level);
      if (this.dice.every((d) => d.body.sleepState === CANNON.Body.SLEEPING)) {
        // dé « cassé » (penché contre le bord) : petite pichenette, vers le centre
        const tilted = this.dice.filter((d) => !this.topValue(d).flat);
        if (!tilted.length || f > 9 * 120) break;
        tilted.forEach((d) => {
          d.body.wakeUp();
          const p = d.body.position, len = Math.hypot(p.x, p.z) || 1;
          d.body.velocity.set((-p.x / len) * rand(1.5, 3), 4, (-p.z / len) * rand(1.5, 3));
          d.body.angularVelocity.set(rand(-6, 6), rand(-6, 6), rand(-6, 6));
        });
      }
    }
    this.recording = null;
    this.dice.forEach((d) => { d.body.velocity.setZero(); d.body.angularVelocity.setZero(); d.body.sleep(); });
    this.replay = { frames, events, levels, next: 0 };
  }

  // somme maximale : si le tirage la dépasse, on tire une autre combinaison (uniforme parmi celles qui conviennent)
  // et on « tourne » les étiquettes des dés concernés pour que la face qui finit en haut porte la bonne valeur
  applyMaxSum() {
    const n = this.dice.length;
    const cap = this.maxSum ?? 6 * n;
    const natural = this.dice.map((d) => this.topValue(d).val);
    if (natural.reduce((a, b) => a + b, 0) <= cap) return;
    let want;
    do want = this.dice.map(() => 1 + Math.floor(Math.random() * 6));
    while (want.reduce((a, b) => a + b, 0) > cap);
    this.dice.forEach((d, i) => {
      if (want[i] === natural[i]) return;
      const top = this.topIndex(d);
      const choices = LABELINGS.filter((L) => L[top] === want[i]);
      d.labels = choices[Math.floor(Math.random() * choices.length)];
      this.applySet(d, d.set);
    });
  }

  // promesse résolue quand plus aucun lancer n'est en cours
  idle() { return this.rolling && this.settled ? this.settled : Promise.resolve(); }

  sync(d, snap) {
    const p = snap ? d.body.position : d.body.interpolatedPosition;
    const q = snap ? d.body.quaternion : d.body.interpolatedQuaternion;
    d.mesh.position.set(p.x, p.y, p.z);
    d.mesh.quaternion.set(q.x, q.y, q.z, q.w);
  }

  tick(t) {
    const dt = Math.min((t - this.last) / 1000, 0.1);
    this.last = t;
    if (this.rolling && this.replay) {
      // relecture du lancer pré-calculé, avec interpolation entre deux pas de physique
      const { frames, events, levels } = this.replay;
      const fp = ((performance.now() - this.rollStart) / 1000) / STEP;
      const last = frames.length - 1;
      const f0 = Math.min(Math.floor(fp), last), f1 = Math.min(f0 + 1, last), a = Math.min(1, fp - f0);
      const qa = new THREE.Quaternion(), qb = new THREE.Quaternion();
      this.dice.forEach((dd, k) => {
        const A = frames[f0][k], B = frames[f1][k];
        dd.mesh.position.set(A[0] + (B[0] - A[0]) * a, A[1] + (B[1] - A[1]) * a, A[2] + (B[2] - A[2]) * a);
        qa.set(A[3], A[4], A[5], A[6]); qb.set(B[3], B[4], B[5], B[6]);
        dd.mesh.quaternion.slerpQuaternions(qa, qb, a);
      });
      while (this.replay.next < events.length && events[this.replay.next].f <= fp) {
        const e = events[this.replay.next++];
        if (this.sound) this.audio.impact(e.kind, e.v);
      }
      this.audio.rolling(this.sound ? levels[f0] : 0);
      if (fp >= last) {
        this.replay = null;
        this.rolling = false;
        this.audio.rolling(0);
        this.dice.forEach((dd) => this.sync(dd, true));
        this.fadeAt = t + FADE_DELAY;
        this.onSettle?.(this.dice.map((dd) => this.topValue(dd).val));
      }
    } else {
      this.world.step(STEP, dt, 12);
      this.dice.forEach((dd) => this.sync(dd, true));
      this.audio.rolling(0);
    }
    // dès l'arrêt, les faces des côtés s'effacent progressivement en 2 s (seule la face du dessus reste)
    if (this.fadeAt != null && !this.rolling && t > this.fadeAt) {
      const p = Math.min(1, (t - this.fadeAt) / FADE_DURATION);
      const eased = p * p * (3 - 2 * p);
      this.dice.forEach((d) => this.setFade(d, eased, true));
      if (p >= 1) this.fadeAt = null;
    }
    if (this.view2dAnim) {
      const a = this.view2dAnim;
      const p = Math.min(1, (performance.now() - a.start) / a.duration);
      const e = 1 - Math.pow(1 - p, 3);                   // même courbe que le tiroir (ease-out cubique)
      for (const key of ['k', 'x', 'y']) this.view2d[key] = a.from[key] + (a.to[key] - a.from[key]) * e;
      this.applyView2d();
      if (p >= 1) this.view2dAnim = null;
    }
    this.renderer.render(this.scene, this.camera);
  }
}

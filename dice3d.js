// Table de dés 3D avec moteur physique (three.js + cannon-es)
import * as THREE from 'three';
import { RoundedBoxGeometry } from './vendor/RoundedBoxGeometry.js';
import * as CANNON from './vendor/cannon-es.js';
import { drawFace } from './faces.js?v=6';
import { DiceSound } from './sounds.js?v=6';

// Plateau octogonal, mesuré sur l'image img/plateau-dessus.jpg (coordonnées en pixels)
const TRAY = {
  img: [689, 653], center: [345, 326.5],
  outer: [[682, 476], [512, 646], [177, 646], [7, 476], [7, 178], [178, 7], [512, 7], [682, 177]],
  felt: [[626, 446], [481, 591], [208, 591], [64, 447], [64, 205], [207, 62], [482, 62], [626, 206]],
};
const S = 0.015;                 // unités 3D par pixel de l'image (un dé = 1)
const RIM_TOP = 1.1, RIM_BOTTOM = -0.75;
const toWorld = ([x, y]) => [(x - TRAY.center[0]) * S, (y - TRAY.center[1]) * S]; // -> [x, z]
const uvOf = (x, z) => [(x / S + TRAY.center[0]) / TRAY.img[0], 1 - (z / S + TRAY.center[1]) / TRAY.img[1]];
const FELT = TRAY.felt.map(toWorld);
const OUTER = TRAY.outer.map(toWorld).map(([x, z]) => [x * 0.988, z * 0.988]); // léger retrait : évite le fond blanc de l'image
const HALF_W = Math.max(...FELT.map((p) => p[0]));
const EXT_X = Math.max(...OUTER.map((p) => Math.abs(p[0])));
const EXT_Z = Math.max(...OUTER.map((p) => Math.abs(p[1])));
// ordre des faces d'une BoxGeometry : +x, -x, +y, -y, +z, -z
const FACE_VALUES = [1, 6, 2, 5, 3, 4];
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

const loadTex = (name) => {
  const t = new THREE.TextureLoader().load(new URL(`./img/${name}`, import.meta.url).href);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
};
const v2 = ([x, z]) => new THREE.Vector2(x, -z); // plan xz -> forme 2D (tournée ensuite de -90° autour de x)

export class DiceTable {
  constructor(container) {
    this.container = container;
    this.style = 'P1';
    this.view = 'tilt';
    this.dice = [];          // { mesh, body }
    this.textures = {};      // cache par style
    this.rolling = false;
    this.sound = true;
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
    this.scene.background = new THREE.Color('#151a24');
    this.camera = new THREE.PerspectiveCamera(38, 1, 0.1, 100);

    this.scene.add(new THREE.HemisphereLight('#ffffff', '#334433', 1.2));
    const sun = new THREE.DirectionalLight('#fff6e8', 2.2);
    sun.position.set(-4, 12, 5);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    Object.assign(sun.shadow.camera, { left: -8, right: 8, top: 8, bottom: -8, near: 1, far: 30 });
    sun.shadow.radius = 4;
    sun.shadow.bias = -0.0005;
    this.scene.add(sun);

    // --- plateau : le dessus reprend l'image vue de dessus, les côtés le bois de la vue de profil
    const topTex = loadTex('plateau-dessus.jpg');
    topTex.anisotropy = r.capabilities.getMaxAnisotropy();
    const sideTex = loadTex('plateau-cote.jpg');
    sideTex.wrapS = THREE.MirroredRepeatWrapping;
    const topMat = new THREE.MeshBasicMaterial({ map: topTex, toneMapped: false });
    const sideMat = new THREE.MeshStandardMaterial({ map: sideTex, roughness: 0.7 });

    const rimShape = new THREE.Shape(OUTER.map(v2));
    rimShape.holes.push(new THREE.Path(FELT.map(v2)));
    const depth = RIM_TOP - RIM_BOTTOM;
    const uvGen = {
      generateTopUV: (g, v, a, b, c) => [a, b, c].map((i) => new THREE.Vector2(...uvOf(v[i * 3], -v[i * 3 + 1]))),
      generateSideWallUV: (g, v, a, b, c, d) => {
        const useX = Math.abs(v[a * 3 + 1] - v[b * 3 + 1]) < Math.abs(v[a * 3] - v[b * 3]);
        return [a, b, c, d].map((i) => new THREE.Vector2(v[i * 3 + (useX ? 0 : 1)] / 3.2, v[i * 3 + 2] / depth));
      },
    };
    const rim = new THREE.Mesh(
      new THREE.ExtrudeGeometry(rimShape, { depth, bevelEnabled: false, UVGenerator: uvGen }),
      [topMat, sideMat]
    );
    rim.rotation.x = -Math.PI / 2;
    rim.position.y = RIM_BOTTOM;
    rim.castShadow = true;
    this.scene.add(rim);

    // paroi intérieure en feutre (couvre le bois côté intérieur)
    const wallPos = [], wallUv = [];
    FELT.forEach((p, i) => {
      const q = FELT[(i + 1) % FELT.length];
      const pin = [p[0] * 0.985, p[1] * 0.985], qin = [q[0] * 0.985, q[1] * 0.985]; // échantillonne le feutre, pas la dorure
      const quad = [[p, 0], [q, 0], [q, RIM_TOP], [p, 0], [q, RIM_TOP], [p, RIM_TOP]];
      for (const [pt, y] of quad) {
        wallPos.push(pt[0] * 0.999, y, pt[1] * 0.999);
        wallUv.push(...uvOf(...(pt === p ? pin : qin)));
      }
    });
    const wallGeo = new THREE.BufferGeometry();
    wallGeo.setAttribute('position', new THREE.Float32BufferAttribute(wallPos, 3));
    wallGeo.setAttribute('uv', new THREE.Float32BufferAttribute(wallUv, 2));
    this.scene.add(new THREE.Mesh(wallGeo, new THREE.MeshBasicMaterial({ map: topTex, toneMapped: false, side: THREE.DoubleSide, color: '#c8c8c8' })));

    // fond du plateau (feutre de l'image) + capteur d'ombres des dés
    const floorGeo = new THREE.ShapeGeometry(new THREE.Shape(FELT.map(v2)));
    const fp = floorGeo.attributes.position, fuv = floorGeo.attributes.uv;
    for (let i = 0; i < fp.count; i++) fuv.setXY(i, ...uvOf(fp.getX(i), -fp.getY(i)));
    const floor = new THREE.Mesh(floorGeo, topMat);
    floor.rotation.x = -Math.PI / 2;
    this.scene.add(floor);
    const shadowCatcher = new THREE.Mesh(floorGeo, new THREE.ShadowMaterial({ opacity: 0.4 }));
    shadowCatcher.rotation.x = -Math.PI / 2;
    shadowCatcher.position.y = 0.003;
    shadowCatcher.receiveShadow = true;
    this.scene.add(shadowCatcher);
    // ombre du plateau sur le fond
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(60, 60), new THREE.ShadowMaterial({ opacity: 0.35 }));
    ground.rotation.x = -Math.PI / 2;
    ground.position.y = RIM_BOTTOM;
    ground.receiveShadow = true;
    this.scene.add(ground);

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
    world.addContactMaterial(new CANNON.ContactMaterial(this.matDie, this.matDie, { friction: 0.2, restitution: 0.4 }));

    const plane = (mat, pos, axis, angle) => {
      const b = new CANNON.Body({ mass: 0, material: mat, shape: new CANNON.Plane() });
      b.position.set(...pos);
      b.quaternion.setFromAxisAngle(new CANNON.Vec3(...axis), angle);
      world.addBody(b);
    };
    plane(matFloor, [0, 0, 0], [1, 0, 0], -Math.PI / 2);
    // 8 bords qui suivent l'octogone du feutre (normale vers l'intérieur)
    FELT.forEach((p, i) => {
      const q = FELT[(i + 1) % FELT.length];
      let nx = q[1] - p[1], nz = -(q[0] - p[0]);
      const len = Math.hypot(nx, nz);
      nx /= len; nz /= len;
      if (nx * p[0] + nz * p[1] > 0) { nx = -nx; nz = -nz; }
      const b = new CANNON.Body({ mass: 0, material: matWall, shape: new CANNON.Plane() });
      b.position.set(p[0], 0, p[1]);
      b.quaternion.setFromVectors(new CANNON.Vec3(0, 0, 1), new CANNON.Vec3(nx, 0, nz));
      world.addBody(b);
    });
    plane(matWall, [0, 12, 0], [1, 0, 0], Math.PI / 2); // plafond invisible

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

  placeCamera() {
    const top = this.view === 'top';
    this.camera.fov = top ? 26 : 38;
    const dir = top ? new THREE.Vector3(0, 1, 0.0001) : new THREE.Vector3(0, 1, 0.62);
    dir.normalize();
    const tan = Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2));
    const needW = 2 * EXT_X + 0.6, needH = (2 * EXT_Z + 0.6) * (top ? 1 : 1.08);
    const d = Math.max(needW / (2 * tan * this.camera.aspect), needH / (2 * tan)) + RIM_TOP;
    this.camera.position.copy(dir.multiplyScalar(d));
    this.camera.lookAt(0, 0, top ? 0 : 0.35);
    this.camera.updateProjectionMatrix();
  }

  setView(v) { this.view = v; this.placeCamera(); }

  async materials(style) {
    if (!this.textures[style]) {
      this.textures[style] = Promise.all(FACE_VALUES.map(async (v) => {
        const tex = new THREE.CanvasTexture(await drawFace(v, style, 512));
        tex.colorSpace = THREE.SRGBColorSpace;
        tex.anisotropy = this.renderer.capabilities.getMaxAnisotropy();
        return new THREE.MeshStandardMaterial({ map: tex, roughness: 0.32, metalness: 0 });
      }));
    }
    return this.textures[style];
  }

  async setStyle(style) {
    this.style = style;
    if (style === 'mix') {
      this.mixSets = await Promise.all(MIX_STYLES.map((s) => this.materials(s)));
      this.shuffleMix();
    } else {
      const mats = await this.materials(style);
      this.dice.forEach((d) => (d.mesh.material = mats));
    }
  }

  // visuel « Mélange » : chaque dé reçoit un type de face au hasard, en variant le plus possible
  shuffleMix() {
    if (this.style !== 'mix' || !this.mixSets) return;
    let bag = [];
    this.dice.forEach((d) => {
      if (!bag.length) bag = [...this.mixSets].sort(() => Math.random() - 0.5);
      d.mesh.material = bag.pop();
    });
  }

  async setCount(n) {
    const mats = await this.materials(this.style === 'mix' ? 'P1' : this.style);
    while (this.dice.length > n) {
      const d = this.dice.pop();
      this.scene.remove(d.mesh);
      this.world.removeBody(d.body);
    }
    while (this.dice.length < n) {
      const mesh = new THREE.Mesh(this.geometry, mats);
      mesh.castShadow = true;
      this.scene.add(mesh);
      const body = new CANNON.Body({
        mass: 1, material: this.matDie, shape: new CANNON.Box(new CANNON.Vec3(0.5, 0.5, 0.5)),
        linearDamping: 0.1, angularDamping: 0.12, sleepSpeedLimit: 0.12, sleepTimeLimit: 0.35,
      });
      body.addEventListener('collide', (e) => {
        if (!this.sound) return;
        const other = e.body;
        if (other.material === this.matDie && other.id < body.id) return; // un seul son par choc dé-dé
        const kind = other.material === this.matDie ? 'die' : other.material === this.matFloor ? 'floor' : 'wall';
        this.audio.impact(kind, Math.abs(e.contact.getImpactVelocityAlongNormal()));
      });
      this.world.addBody(body);
      this.dice.push({ mesh, body });
    }
    // disposition au repos, alignés au centre
    this.dice.forEach((d, i) => {
      const x = (i - (n - 1) / 2) * 1.6;
      const q = new THREE.Quaternion().setFromEuler(REST[1 + Math.floor(Math.random() * 6)]);
      d.body.position.set(x, 0.5, 0);
      d.body.quaternion.set(q.x, q.y, q.z, q.w);
      d.body.velocity.setZero();
      d.body.angularVelocity.setZero();
      d.body.sleep();
      this.sync(d, true);
    });
    this.shuffleMix();
  }

  topValue(d) {
    const q = new THREE.Quaternion(d.body.quaternion.x, d.body.quaternion.y, d.body.quaternion.z, d.body.quaternion.w);
    let best = -2, val = 1;
    FACE_NORMALS.forEach((n, i) => {
      const y = n.clone().applyQuaternion(q).y;
      if (y > best) { best = y; val = FACE_VALUES[i]; }
    });
    return { val, flat: best > 0.96 };
  }

  // mode : 'side' (lancé depuis le bord) ou 'cup' (renversé d'un gobelet)
  roll(mode = 'side') {
    this.rolling = true;
    this.shuffleMix();
    const n = this.dice.length;
    this.dice.forEach((d, i) => {
      const b = d.body;
      b.wakeUp();
      const q = new CANNON.Quaternion();
      q.setFromEuler(rand(0, 6.28), rand(0, 6.28), rand(0, 6.28));
      b.quaternion.copy(q);
      if (mode === 'side') {
        const fromLeft = Math.random() < 0.5 ? -1 : 1;
        b.position.set(fromLeft * (HALF_W - 1.4) - fromLeft * (i % 2) * 1.1, rand(2, 3.5) + i * 0.4,
          (i - (n - 1) / 2) * 1.15 + rand(-0.2, 0.2));
        b.velocity.set(-fromLeft * rand(13, 19), rand(2, 6), rand(-4, 4));
        b.angularVelocity.set(rand(-22, 22), rand(-22, 22), rand(-22, 22));
      } else {
        const a = (i / n) * Math.PI * 2;
        b.position.set(Math.cos(a) * 0.8 * (n > 1) + rand(-1.5, 1.5), rand(5, 7) + i * 0.6, Math.sin(a) * 0.8 * (n > 1));
        b.velocity.set(rand(-5, 5), rand(-4, 0), rand(-3, 3));
        b.angularVelocity.set(rand(-15, 15), rand(-15, 15), rand(-15, 15));
      }
    });
    this.rollStart = performance.now();
    return (this.settled = new Promise((res) => (this.onSettle = res)));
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
    this.world.step(1 / 120, dt, 12);
    this.dice.forEach((d) => this.sync(d));
    if (this.sound) {
      // frottement : vitesse des dés posés sur le fond
      let level = 0;
      for (const d of this.dice) if (d.body.position.y < 0.62) level += d.body.velocity.length() + d.body.angularVelocity.length() * 0.3;
      this.audio.rolling(level);
    } else this.audio.rolling(0);

    if (this.rolling) {
      const elapsed = t - this.rollStart;
      const asleep = this.dice.every((d) => d.body.sleepState === CANNON.Body.SLEEPING);
      if (asleep || elapsed > 9000) {
        // dé « cassé » (penché contre le bord) : petite pichenette
        const tilted = this.dice.filter((d) => !this.topValue(d).flat);
        if (tilted.length && asleep && elapsed < 9000) {
          tilted.forEach((d) => {
            d.body.wakeUp();
            d.body.velocity.set(rand(-1.5, 1.5), 4, rand(-1.5, 1.5));
            d.body.angularVelocity.set(rand(-6, 6), rand(-6, 6), rand(-6, 6));
          });
        } else {
          this.rolling = false;
          this.onSettle?.(this.dice.map((d) => this.topValue(d).val));
        }
      }
    }
    this.renderer.render(this.scene, this.camera);
  }
}

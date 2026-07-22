import * as THREE from "./vendor/three.module.min.js";

export const WORLD_SIZE = 10800;
export const SEA_LEVEL = 0;
export const RUNWAY = Object.freeze({
  centerX: 0,
  centerZ: 1800,
  width: 92,
  length: 1800,
  elevation: 18,
  minX: -46,
  maxX: 46,
  minZ: 900,
  maxZ: 2700,
  headingNorth: 0,
  headingSouth: 180,
});

export const QUALITY_PRESETS = Object.freeze({
  low: {
    label: "低",
    pixelRatio: 0.9,
    shadow: false,
    shadowMapSize: 512,
    trees: 180,
    clouds: 24,
    buildings: 20,
    particles: 42,
    cameraFar: 5600,
    fogDensity: 0.00029,
    seaDetail: 0,
  },
  medium: {
    label: "中",
    pixelRatio: 1.2,
    shadow: true,
    shadowMapSize: 768,
    trees: 360,
    clouds: 42,
    buildings: 34,
    particles: 70,
    cameraFar: 6900,
    fogDensity: 0.00022,
    seaDetail: 1,
  },
  high: {
    label: "高",
    pixelRatio: 1.55,
    shadow: true,
    shadowMapSize: 1024,
    trees: 620,
    clouds: 66,
    buildings: 52,
    particles: 110,
    cameraFar: 8200,
    fogDensity: 0.00017,
    seaDetail: 2,
  },
});

const clamp = THREE.MathUtils.clamp;
const smooth = (x, min, max) => {
  const t = clamp((x - min) / (max - min), 0, 1);
  return t * t * (3 - 2 * t);
};
const gaussian = (x, z, cx, cz, sx, sz, height) => {
  const dx = (x - cx) / sx;
  const dz = (z - cz) / sz;
  return Math.exp(-(dx * dx + dz * dz) * 0.5) * height;
};

const lakeContains = (x, z) => {
  const dx = (x + 780) / 540;
  const dz = (z + 2200) / 330;
  return dx * dx + dz * dz < 1;
};

const airportBlend = (x, z) => {
  const dx = Math.max(Math.abs(x) - 500, 0);
  const dz = Math.max(Math.abs(z - RUNWAY.centerZ) - 1120, 0);
  return 1 - smooth(Math.hypot(dx, dz), 0, 380);
};

export function getTerrainHeight(x, z) {
  const radius = Math.hypot(x, z - 100);
  const island = 1 - smooth(radius, 4250, 5100);
  if (island <= 0.001) return SEA_LEVEL - 7;

  const coastalRise = 8 + 21 * smooth(island, 0.08, 0.72);
  const rolling =
    Math.sin(x * 0.0016 + z * 0.0004) * 12 +
    Math.cos(z * 0.00135 - x * 0.00032) * 10 +
    Math.sin((x + z) * 0.00225) * 5;

  let height = (coastalRise + rolling) * island;

  // Western highlands guide the checkpoint route without creating tight turns.
  height += gaussian(x, z, -2450, -1700, 720, 980, 430) * island;
  height += gaussian(x, z, -1500, -3050, 760, 650, 260) * island;
  height += gaussian(x, z, -3300, -400, 900, 1150, 220) * island;

  // Twin eastern ridges form a broad, low-altitude north/south valley.
  height += gaussian(x, z, 1250, -1450, 420, 1450, 390) * island;
  height += gaussian(x, z, 3150, -1450, 470, 1450, 430) * island;
  height += gaussian(x, z, 2300, -3100, 1050, 470, 180) * island;

  // Lower the valley floor and keep it flyable at mobile control precision.
  height -= gaussian(x, z, 2200, -1450, 620, 1420, 95) * island;
  height = Math.max(height, 3 + 5 * island);

  if (lakeContains(x, z)) {
    const dx = (x + 780) / 540;
    const dz = (z + 2200) / 330;
    const lakeEdge = smooth(dx * dx + dz * dz, 0.72, 1);
    height = THREE.MathUtils.lerp(13.5, height, lakeEdge);
  }

  const flatten = airportBlend(x, z);
  height = THREE.MathUtils.lerp(height, RUNWAY.elevation - 0.15, flatten);
  return height;
}

export function getTerrainSlope(x, z) {
  const sample = 7;
  const dx = (getTerrainHeight(x + sample, z) - getTerrainHeight(x - sample, z)) / (sample * 2);
  const dz = (getTerrainHeight(x, z + sample) - getTerrainHeight(x, z - sample)) / (sample * 2);
  return Math.hypot(dx, dz);
}

export function isOnRunway(x, z, margin = 0) {
  return x >= RUNWAY.minX - margin && x <= RUNWAY.maxX + margin && z >= RUNWAY.minZ - margin && z <= RUNWAY.maxZ + margin;
}

export function getSurface(x, z) {
  if (isOnRunway(x, z, 2)) return "runway";
  if (lakeContains(x, z)) return "water";
  if (Math.hypot(x, z - 100) > 4930) return "water";
  return "grass";
}

function mulberry32(seed) {
  let value = seed >>> 0;
  return () => {
    value += 0x6d2b79f5;
    let result = value;
    result = Math.imul(result ^ (result >>> 15), result | 1);
    result ^= result + Math.imul(result ^ (result >>> 7), result | 61);
    return ((result ^ (result >>> 14)) >>> 0) / 4294967296;
  };
}

function createTerrain() {
  const segments = 104;
  const size = WORLD_SIZE;
  const vertices = [];
  const colors = [];
  const indices = [];
  const color = new THREE.Color();

  for (let zIndex = 0; zIndex <= segments; zIndex += 1) {
    const z = -size / 2 + (zIndex / segments) * size;
    for (let xIndex = 0; xIndex <= segments; xIndex += 1) {
      const x = -size / 2 + (xIndex / segments) * size;
      const y = getTerrainHeight(x, z);
      vertices.push(x, y, z);

      const noise = Math.sin(x * 0.013 + z * 0.017) * 0.025;
      if (y < 6) color.setRGB(0.39 + noise, 0.53 + noise, 0.33 + noise);
      else if (y < 90) color.setRGB(0.27 + noise, 0.48 + noise, 0.28 + noise);
      else if (y < 260) color.setRGB(0.31 + noise, 0.39 + noise, 0.27 + noise);
      else color.setRGB(0.36 + noise, 0.37 + noise, 0.33 + noise);
      colors.push(color.r, color.g, color.b);
    }
  }

  for (let zIndex = 0; zIndex < segments; zIndex += 1) {
    for (let xIndex = 0; xIndex < segments; xIndex += 1) {
      const a = zIndex * (segments + 1) + xIndex;
      const b = a + 1;
      const c = a + segments + 1;
      const d = c + 1;
      if ((xIndex + zIndex) % 2 === 0) indices.push(a, c, b, b, c, d);
      else indices.push(a, c, d, a, d, b);
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(vertices, 3));
  geometry.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();

  const material = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.receiveShadow = true;
  mesh.name = "Island terrain";
  return mesh;
}

function createSea() {
  const geometry = new THREE.PlaneGeometry(18000, 18000, 48, 48);
  geometry.rotateX(-Math.PI / 2);
  const material = new THREE.ShaderMaterial({
    transparent: false,
    depthWrite: true,
    uniforms: {
      uTime: { value: 0 },
      uDetail: { value: 1 },
      uSunDirection: { value: new THREE.Vector3(-0.3, 0.75, -0.5).normalize() },
    },
    vertexShader: `
      uniform float uTime;
      uniform float uDetail;
      varying float vWave;
      varying vec3 vWorldPosition;
      void main() {
        vec3 p = position;
        float wave = sin(p.x * 0.006 + uTime * 0.7) * 0.65;
        wave += sin(p.z * 0.009 - uTime * 0.55) * 0.38;
        p.y += wave * uDetail;
        vWave = wave;
        vec4 world = modelMatrix * vec4(p, 1.0);
        vWorldPosition = world.xyz;
        gl_Position = projectionMatrix * viewMatrix * world;
      }
    `,
    fragmentShader: `
      uniform vec3 uSunDirection;
      varying float vWave;
      varying vec3 vWorldPosition;
      void main() {
        float horizon = clamp((vWorldPosition.z + 6000.0) / 12000.0, 0.0, 1.0);
        vec3 deep = vec3(0.035, 0.19, 0.25);
        vec3 shallow = vec3(0.08, 0.34, 0.40);
        float glint = pow(max(0.0, 0.5 + vWave * 0.38), 7.0) * 0.25;
        vec3 color = mix(deep, shallow, horizon * 0.35 + 0.25) + glint;
        gl_FragColor = vec4(color, 1.0);
      }
    `,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.position.y = SEA_LEVEL - 0.7;
  mesh.name = "Ocean";
  return { mesh, material };
}

function createSky() {
  const geometry = new THREE.SphereGeometry(7600, 24, 14);
  const material = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: {
      uTop: { value: new THREE.Color(0x427a98) },
      uHorizon: { value: new THREE.Color(0xc7d7ce) },
      uBottom: { value: new THREE.Color(0x879f99) },
    },
    vertexShader: `varying vec3 vPosition; void main(){ vPosition = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
    fragmentShader: `
      uniform vec3 uTop; uniform vec3 uHorizon; uniform vec3 uBottom; varying vec3 vPosition;
      void main(){
        float h = normalize(vPosition).y;
        vec3 c = h > 0.0 ? mix(uHorizon, uTop, smoothstep(0.0, 0.72, h)) : mix(uHorizon, uBottom, smoothstep(0.0, -0.24, h));
        gl_FragColor = vec4(c, 1.0);
      }
    `,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.frustumCulled = false;
  mesh.name = "Sky gradient";
  return mesh;
}

function createRunway(obstacles) {
  const group = new THREE.Group();
  group.name = "Island airfield";

  const apronMaterial = new THREE.MeshLambertMaterial({ color: 0x6f7771 });
  const apron = new THREE.Mesh(new THREE.BoxGeometry(430, 0.55, 520), apronMaterial);
  apron.position.set(-185, RUNWAY.elevation + 0.05, 2070);
  apron.receiveShadow = true;
  group.add(apron);

  const runwayMaterial = new THREE.MeshStandardMaterial({ color: 0x343b3d, roughness: 0.91 });
  const runway = new THREE.Mesh(new THREE.BoxGeometry(RUNWAY.width, 0.7, RUNWAY.length), runwayMaterial);
  runway.position.set(RUNWAY.centerX, RUNWAY.elevation + 0.22, RUNWAY.centerZ);
  runway.receiveShadow = true;
  group.add(runway);

  const shoulderMaterial = new THREE.MeshLambertMaterial({ color: 0x6f786b });
  const shoulder = new THREE.Mesh(new THREE.BoxGeometry(RUNWAY.width + 24, 0.25, RUNWAY.length + 24), shoulderMaterial);
  shoulder.position.set(0, RUNWAY.elevation - 0.01, RUNWAY.centerZ);
  shoulder.receiveShadow = true;
  group.add(shoulder);
  group.remove(runway);
  group.add(shoulder, runway);

  const markingGeometry = new THREE.BoxGeometry(3.4, 0.08, 34);
  const markingMaterial = new THREE.MeshBasicMaterial({ color: 0xf4f0d9 });
  const markings = new THREE.InstancedMesh(markingGeometry, markingMaterial, 24);
  const matrix = new THREE.Matrix4();
  for (let i = 0; i < 24; i += 1) {
    matrix.makeTranslation(0, RUNWAY.elevation + 0.62, RUNWAY.minZ + 75 + i * 70);
    markings.setMatrixAt(i, matrix);
  }
  markings.instanceMatrix.needsUpdate = true;
  group.add(markings);

  const edgeGeometry = new THREE.BoxGeometry(1.2, 0.08, RUNWAY.length - 24);
  for (const x of [-RUNWAY.width / 2 + 3, RUNWAY.width / 2 - 3]) {
    const edge = new THREE.Mesh(edgeGeometry, markingMaterial);
    edge.position.set(x, RUNWAY.elevation + 0.62, RUNWAY.centerZ);
    group.add(edge);
  }

  const thresholdGeometry = new THREE.BoxGeometry(5, 0.08, 44);
  const thresholds = new THREE.InstancedMesh(thresholdGeometry, markingMaterial, 12);
  let thresholdIndex = 0;
  for (const z of [RUNWAY.minZ + 38, RUNWAY.maxZ - 38]) {
    for (let lane = -2.5; lane <= 2.5; lane += 1) {
      matrix.makeTranslation(lane * 11.5, RUNWAY.elevation + 0.63, z);
      thresholds.setMatrixAt(thresholdIndex, matrix);
      thresholdIndex += 1;
    }
  }
  thresholds.instanceMatrix.needsUpdate = true;
  group.add(thresholds);

  const hangarMaterial = new THREE.MeshLambertMaterial({ color: 0x88959a });
  const roofMaterial = new THREE.MeshLambertMaterial({ color: 0x52616a });
  const hangarData = [
    [-255, 68, 54, 120, 2240],
    [-175, 58, 46, 92, 2280],
    [-275, 44, 36, 72, 1975],
  ];
  for (const [x, width, height, depth, z] of hangarData) {
    const body = new THREE.Mesh(new THREE.BoxGeometry(width, height, depth), hangarMaterial);
    body.position.set(x, RUNWAY.elevation + height / 2, z);
    body.castShadow = true;
    body.receiveShadow = true;
    const roof = new THREE.Mesh(new THREE.CylinderGeometry(width * 0.52, width * 0.52, depth, 6, 1, false, 0, Math.PI), roofMaterial);
    roof.rotation.x = Math.PI / 2;
    roof.rotation.z = Math.PI / 2;
    roof.scale.y = 0.48;
    roof.position.set(x, RUNWAY.elevation + height, z);
    roof.castShadow = true;
    group.add(body, roof);
    obstacles.push({ type: "building", reason: "撞上机场建筑", x, z, radius: Math.max(width, depth) * 0.52, height: height + 14, base: RUNWAY.elevation });
  }

  const towerBase = new THREE.Mesh(new THREE.BoxGeometry(16, 42, 16), new THREE.MeshLambertMaterial({ color: 0xd6d2c3 }));
  towerBase.position.set(-120, RUNWAY.elevation + 21, 2060);
  const towerCab = new THREE.Mesh(new THREE.BoxGeometry(25, 12, 25), new THREE.MeshLambertMaterial({ color: 0x365d68 }));
  towerCab.position.set(-120, RUNWAY.elevation + 47, 2060);
  towerBase.castShadow = towerCab.castShadow = true;
  group.add(towerBase, towerCab);
  obstacles.push({ type: "building", reason: "撞上塔台", x: -120, z: 2060, radius: 19, height: 58, base: RUNWAY.elevation, fatal: true });

  const lightGeometry = new THREE.SphereGeometry(0.7, 5, 4);
  const lightMaterial = new THREE.MeshBasicMaterial({ color: 0xb3fff1 });
  const lights = new THREE.InstancedMesh(lightGeometry, lightMaterial, 72);
  let lightIndex = 0;
  for (let i = 0; i < 36; i += 1) {
    const z = RUNWAY.minZ + i * (RUNWAY.length / 35);
    for (const x of [-RUNWAY.width / 2 - 2, RUNWAY.width / 2 + 2]) {
      matrix.makeTranslation(x, RUNWAY.elevation + 0.9, z);
      lights.setMatrixAt(lightIndex, matrix);
      lightIndex += 1;
    }
  }
  lights.instanceMatrix.needsUpdate = true;
  group.add(lights);

  return group;
}

function createLake() {
  const geometry = new THREE.CircleGeometry(1, 36);
  geometry.rotateX(-Math.PI / 2);
  const material = new THREE.MeshPhongMaterial({ color: 0x2a7b83, shininess: 75, transparent: true, opacity: 0.86 });
  const lake = new THREE.Mesh(geometry, material);
  lake.scale.set(540, 1, 330);
  lake.position.set(-780, 13.72, -2200);
  lake.receiveShadow = true;
  lake.name = "Mountain lake";
  return lake;
}

function createTrees(maxCount, obstacles) {
  const random = mulberry32(294701);
  const trunkGeometry = new THREE.CylinderGeometry(0.65, 0.9, 5, 5);
  const crownGeometry = new THREE.ConeGeometry(3.4, 11, 6);
  const trunkMaterial = new THREE.MeshLambertMaterial({ color: 0x5b4b35 });
  const crownMaterial = new THREE.MeshLambertMaterial({ color: 0x295d3e });
  const trunks = new THREE.InstancedMesh(trunkGeometry, trunkMaterial, maxCount);
  const crowns = new THREE.InstancedMesh(crownGeometry, crownMaterial, maxCount);
  trunks.name = "Instanced tree trunks";
  crowns.name = "Instanced tree crowns";
  trunks.castShadow = crowns.castShadow = false;
  trunks.receiveShadow = crowns.receiveShadow = true;

  const positions = [];
  const matrix = new THREE.Matrix4();
  const quaternion = new THREE.Quaternion();
  const scale = new THREE.Vector3();
  const position = new THREE.Vector3();
  let attempts = 0;

  while (positions.length < maxCount && attempts < maxCount * 30) {
    attempts += 1;
    const angle = random() * Math.PI * 2;
    const radius = 650 + Math.sqrt(random()) * 3850;
    const x = Math.cos(angle) * radius;
    const z = Math.sin(angle) * radius - 250;
    const y = getTerrainHeight(x, z);
    if (y < 10 || y > 330 || lakeContains(x, z) || airportBlend(x, z) > 0.08) continue;
    if (Math.abs(x - 2200) < 570 && z > -2850 && z < -200) continue;

    const size = 0.72 + random() * 0.72;
    position.set(x, y + 2.5 * size, z);
    scale.set(size, size, size);
    matrix.compose(position, quaternion, scale);
    trunks.setMatrixAt(positions.length, matrix);
    position.y = y + 7.2 * size;
    matrix.compose(position, quaternion, scale);
    crowns.setMatrixAt(positions.length, matrix);
    positions.push({ x, y, z, size });
  }
  trunks.instanceMatrix.needsUpdate = true;
  crowns.instanceMatrix.needsUpdate = true;

  const forestZones = [
    { x: -3050, z: 650, rx: 560, rz: 820 },
    { x: -2050, z: 850, rx: 650, rz: 620 },
    { x: 820, z: 300, rx: 510, rz: 720 },
    { x: -2350, z: -2750, rx: 580, rz: 420 },
    { x: 3450, z: -600, rx: 560, rz: 820 },
  ];
  for (const zone of forestZones) obstacles.push({ type: "forest", reason: "撞入树木密集区", ...zone });

  return { trunks, crowns, positions };
}

function createTown(maxCount, obstacles) {
  const random = mulberry32(8008135);
  const geometry = new THREE.BoxGeometry(1, 1, 1);
  const material = new THREE.MeshLambertMaterial({ vertexColors: false, color: 0xc1ad8e });
  const buildings = new THREE.InstancedMesh(geometry, material, maxCount);
  buildings.name = "Instanced town buildings";
  buildings.castShadow = true;
  buildings.receiveShadow = true;
  const matrix = new THREE.Matrix4();
  const position = new THREE.Vector3();
  const scale = new THREE.Vector3();
  const quaternion = new THREE.Quaternion();
  const data = [];

  for (let i = 0; i < maxCount; i += 1) {
    const cluster = i % 3;
    const cx = [-920, -520, -1380][cluster];
    const cz = [1760, 1250, 2180][cluster];
    const x = cx + (random() - 0.5) * 500;
    const z = cz + (random() - 0.5) * 420;
    const y = getTerrainHeight(x, z);
    const width = 12 + random() * 22;
    const depth = 12 + random() * 22;
    const height = 12 + random() * 42;
    position.set(x, y + height / 2, z);
    scale.set(width, height, depth);
    quaternion.setFromAxisAngle(new THREE.Vector3(0, 1, 0), (random() - 0.5) * 0.25);
    matrix.compose(position, quaternion, scale);
    buildings.setMatrixAt(i, matrix);
    data.push({ type: "building", reason: "撞上城镇建筑", x, z, radius: Math.hypot(width, depth) * 0.52, height, base: y, qualityIndex: i });
  }
  buildings.instanceMatrix.needsUpdate = true;
  obstacles.push(...data);
  return { buildings, data };
}

function createClouds(maxCount) {
  const random = mulberry32(424242);
  const geometry = new THREE.IcosahedronGeometry(1, 1);
  const material = new THREE.MeshLambertMaterial({ color: 0xf2f2e8, transparent: true, opacity: 0.72, depthWrite: false });
  const clouds = new THREE.InstancedMesh(geometry, material, maxCount);
  clouds.name = "Instanced low-poly clouds";
  clouds.frustumCulled = false;
  const data = [];
  const matrix = new THREE.Matrix4();
  const position = new THREE.Vector3();
  const quaternion = new THREE.Quaternion();
  const scale = new THREE.Vector3();

  for (let i = 0; i < maxCount; i += 1) {
    const angle = random() * Math.PI * 2;
    const radius = 700 + random() * 4300;
    const baseX = Math.cos(angle) * radius;
    const baseZ = Math.sin(angle) * radius;
    const y = 560 + random() * 650;
    const size = 42 + random() * 85;
    const stretch = 1.5 + random() * 1.8;
    data.push({ baseX, baseZ, y, size, stretch, drift: 5 + random() * 6, phase: random() * 9000 });
    position.set(baseX, y, baseZ);
    scale.set(size * stretch, size * 0.62, size);
    matrix.compose(position, quaternion, scale);
    clouds.setMatrixAt(i, matrix);
  }
  clouds.instanceMatrix.needsUpdate = true;
  return { clouds, data, matrix, position, quaternion, scale };
}

function createLighting(scene) {
  const hemisphere = new THREE.HemisphereLight(0xbfe4f2, 0x40523d, 1.65);
  scene.add(hemisphere);

  const sun = new THREE.DirectionalLight(0xfff1cf, 2.3);
  sun.position.set(-1100, 1650, 600);
  sun.castShadow = true;
  sun.shadow.camera.near = 50;
  sun.shadow.camera.far = 3800;
  sun.shadow.camera.left = -420;
  sun.shadow.camera.right = 420;
  sun.shadow.camera.top = 420;
  sun.shadow.camera.bottom = -420;
  sun.shadow.bias = -0.00045;
  sun.shadow.normalBias = 0.035;
  scene.add(sun, sun.target);

  const disc = new THREE.Mesh(
    new THREE.SphereGeometry(86, 12, 8),
    new THREE.MeshBasicMaterial({ color: 0xffe0a0, fog: false }),
  );
  disc.position.set(-3300, 2400, -4200);
  disc.name = "Sun disc";
  scene.add(disc);
  return { hemisphere, sun, disc };
}

export function createAirplane() {
  const group = new THREE.Group();
  group.name = "Player aircraft";

  const paint = new THREE.MeshStandardMaterial({ color: 0xf2eee0, roughness: 0.55, metalness: 0.05 });
  const accent = new THREE.MeshStandardMaterial({ color: 0xdb4a3f, roughness: 0.5 });
  const dark = new THREE.MeshStandardMaterial({ color: 0x27333a, roughness: 0.72 });
  const glass = new THREE.MeshPhongMaterial({ color: 0x68a9b9, transparent: true, opacity: 0.73, shininess: 90 });
  const rubber = new THREE.MeshLambertMaterial({ color: 0x15191a });

  const meshes = [];
  const addMesh = (geometry, material, x, y, z) => {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.set(x, y, z);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
    meshes.push(mesh);
    return mesh;
  };

  const body = addMesh(new THREE.CylinderGeometry(0.68, 0.4, 5.7, 10, 1), paint, 0, 0, -0.15);
  body.rotation.x = -Math.PI / 2;

  const nose = addMesh(new THREE.ConeGeometry(0.67, 1.25, 10), accent, 0, 0, -3.45);
  nose.rotation.x = -Math.PI / 2;

  const tailCone = addMesh(new THREE.ConeGeometry(0.4, 1.8, 9), paint, 0, 0, 3.45);
  tailCone.rotation.x = Math.PI / 2;

  const wing = addMesh(new THREE.BoxGeometry(9.1, 0.14, 1.28), paint, 0, 0.02, -0.15);
  wing.geometry.translate(0, 0, 0);
  addMesh(new THREE.BoxGeometry(9.2, 0.055, 0.22), accent, 0, 0.11, -0.2);
  addMesh(new THREE.BoxGeometry(3.35, 0.11, 0.72), paint, 0, 0.3, 2.65);
  addMesh(new THREE.BoxGeometry(3.39, 0.045, 0.16), accent, 0, 0.37, 2.7);

  const finGeometry = new THREE.BufferGeometry();
  finGeometry.setAttribute("position", new THREE.Float32BufferAttribute([
    -0.055, 0, 0.62, 0.055, 0, 0.62, -0.055, 1.72, 1.28,
    0.055, 0, 0.62, 0.055, 1.72, 1.28, -0.055, 1.72, 1.28,
  ], 3));
  finGeometry.computeVertexNormals();
  const fin = addMesh(finGeometry, accent, 0, 0.1, 1.7);
  fin.material.side = THREE.DoubleSide;

  const cockpit = addMesh(new THREE.SphereGeometry(0.78, 12, 7, 0, Math.PI * 2, 0, Math.PI * 0.58), glass, 0, 0.5, -1.03);
  cockpit.scale.set(0.82, 0.7, 1.3);
  cockpit.rotation.x = -0.08;

  const propeller = new THREE.Group();
  propeller.position.set(0, 0, -4.08);
  const bladeGeometry = new THREE.BoxGeometry(0.18, 3.2, 0.08);
  bladeGeometry.rotateZ(0.16);
  const blade = new THREE.Mesh(bladeGeometry, dark);
  blade.castShadow = true;
  const blade2 = blade.clone();
  blade2.rotation.z = Math.PI / 2;
  const hub = new THREE.Mesh(new THREE.SphereGeometry(0.24, 8, 6), accent);
  propeller.add(blade, blade2, hub);
  group.add(propeller);

  const strutMaterial = new THREE.MeshLambertMaterial({ color: 0xbec4c1 });
  const wheelGeometry = new THREE.CylinderGeometry(0.24, 0.24, 0.18, 8);
  wheelGeometry.rotateZ(Math.PI / 2);
  const strutGeometry = new THREE.CylinderGeometry(0.045, 0.045, 0.85, 6);
  for (const x of [-1.2, 1.2]) {
    const strut = addMesh(strutGeometry, strutMaterial, x, -0.5, 0.45);
    strut.rotation.z = x < 0 ? -0.18 : 0.18;
    addMesh(wheelGeometry, rubber, x * 1.08, -0.93, 0.48);
  }
  const noseStrut = addMesh(new THREE.CylinderGeometry(0.035, 0.035, 0.65, 6), strutMaterial, 0, -0.45, -2.4);
  noseStrut.rotation.x = -0.12;
  addMesh(wheelGeometry, rubber, 0, -0.79, -2.46);

  const navLeft = addMesh(new THREE.SphereGeometry(0.09, 6, 4), new THREE.MeshBasicMaterial({ color: 0xff4343 }), -4.58, 0.02, -0.18);
  const navRight = addMesh(new THREE.SphereGeometry(0.09, 6, 4), new THREE.MeshBasicMaterial({ color: 0x43ffbd }), 4.58, 0.02, -0.18);
  navLeft.castShadow = navRight.castShadow = false;

  const cockpitPanel = new THREE.Group();
  cockpitPanel.position.set(0, 0.37, -1.68);
  const panel = new THREE.Mesh(new THREE.BoxGeometry(1.03, 0.38, 0.12), dark);
  panel.rotation.x = -0.18;
  cockpitPanel.add(panel);
  for (let i = 0; i < 3; i += 1) {
    const dial = new THREE.Mesh(new THREE.CircleGeometry(0.095, 12), new THREE.MeshBasicMaterial({ color: 0xb6f5e9 }));
    dial.position.set((i - 1) * 0.27, 0.02, -0.07);
    dial.rotation.y = Math.PI;
    cockpitPanel.add(dial);
  }
  group.add(cockpitPanel);

  group.traverse((child) => {
    if (child.isMesh) child.frustumCulled = true;
  });

  return {
    group,
    propeller,
    cockpitPanel,
    meshes,
    setShadow(enabled) {
      for (const mesh of meshes) mesh.castShadow = enabled;
    },
  };
}

export function createWorld(scene, renderer, initialQuality = "medium") {
  const obstacles = [];
  scene.background = new THREE.Color(0x87a8b4);
  scene.fog = new THREE.FogExp2(0xaac1bf, QUALITY_PRESETS[initialQuality].fogDensity);

  const sky = createSky();
  const { mesh: sea, material: seaMaterial } = createSea();
  const terrain = createTerrain();
  const lake = createLake();
  const airfield = createRunway(obstacles);
  const trees = createTrees(QUALITY_PRESETS.high.trees, obstacles);
  const town = createTown(QUALITY_PRESETS.high.buildings, obstacles);
  const cloudSystem = createClouds(QUALITY_PRESETS.high.clouds);
  const lighting = createLighting(scene);
  scene.add(sky, sea, terrain, lake, airfield, trees.trunks, trees.crowns, town.buildings, cloudSystem.clouds);

  const cloudUpdate = {
    accumulator: 0,
    dummyMatrix: new THREE.Matrix4(),
  };
  let quality = initialQuality;
  let activePreset = QUALITY_PRESETS[quality];
  let shadowFollowTimer = 0;

  const applyQuality = (nextQuality, camera) => {
    quality = QUALITY_PRESETS[nextQuality] ? nextQuality : "medium";
    activePreset = QUALITY_PRESETS[quality];
    const deviceRatio = Math.max(1, window.devicePixelRatio || 1);
    renderer.setPixelRatio(Math.min(deviceRatio, activePreset.pixelRatio));
    renderer.shadowMap.enabled = activePreset.shadow;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    lighting.sun.castShadow = activePreset.shadow;
    lighting.sun.shadow.mapSize.set(activePreset.shadowMapSize, activePreset.shadowMapSize);
    lighting.sun.shadow.map?.dispose();
    lighting.sun.shadow.map = null;
    trees.trunks.count = Math.min(activePreset.trees, trees.positions.length);
    trees.crowns.count = Math.min(activePreset.trees, trees.positions.length);
    town.buildings.count = Math.min(activePreset.buildings, town.data.length);
    cloudSystem.clouds.count = Math.min(activePreset.clouds, cloudSystem.data.length);
    seaMaterial.uniforms.uDetail.value = activePreset.seaDetail === 0 ? 0 : activePreset.seaDetail === 1 ? 0.55 : 1;
    scene.fog.density = activePreset.fogDensity;
    if (camera) camera.far = activePreset.cameraFar;
    if (camera) camera.updateProjectionMatrix();
    return { quality, ...activePreset };
  };

  const update = (dt, elapsed, focusPosition) => {
    seaMaterial.uniforms.uTime.value = elapsed;
    sky.position.copy(focusPosition);
    lighting.disc.position.set(focusPosition.x - 3300, focusPosition.y + 2400, focusPosition.z - 4200);

    cloudUpdate.accumulator += dt;
    if (cloudUpdate.accumulator > 0.12) {
      cloudUpdate.accumulator = 0;
      const count = cloudSystem.clouds.count;
      for (let i = 0; i < count; i += 1) {
        const item = cloudSystem.data[i];
        const wrappedX = ((item.baseX + elapsed * item.drift + 5400) % 10800) - 5400;
        cloudSystem.position.set(wrappedX, item.y + Math.sin(elapsed * 0.08 + item.phase) * 4, item.baseZ);
        cloudSystem.scale.set(item.size * item.stretch, item.size * 0.62, item.size);
        cloudSystem.matrix.compose(cloudSystem.position, cloudSystem.quaternion, cloudSystem.scale);
        cloudSystem.clouds.setMatrixAt(i, cloudSystem.matrix);
      }
      cloudSystem.clouds.instanceMatrix.needsUpdate = true;
    }

    shadowFollowTimer -= dt;
    if (activePreset.shadow && shadowFollowTimer <= 0) {
      shadowFollowTimer = 0.35;
      lighting.sun.target.position.copy(focusPosition);
      lighting.sun.position.set(focusPosition.x - 1100, focusPosition.y + 1650, focusPosition.z + 600);
      lighting.sun.target.updateMatrixWorld();
    }
  };

  const checkObstacle = (position, radius = 2) => {
    const ground = getTerrainHeight(position.x, position.z);
    if (position.y - ground > 70) return null;

    for (let i = 0; i < obstacles.length; i += 1) {
      const obstacle = obstacles[i];
      if (Number.isFinite(obstacle.qualityIndex) && obstacle.qualityIndex >= activePreset.buildings) continue;
      if (obstacle.type === "forest") {
        const dx = (position.x - obstacle.x) / obstacle.rx;
        const dz = (position.z - obstacle.z) / obstacle.rz;
        if (dx * dx + dz * dz < 1 && position.y - ground < 10 + radius) {
          return { ...obstacle, safeSpeed: 10, damage: 36 };
        }
        continue;
      }

      const horizontalDistanceSq = (position.x - obstacle.x) ** 2 + (position.z - obstacle.z) ** 2;
      if (horizontalDistanceSq <= (obstacle.radius + radius) ** 2 && position.y - radius <= obstacle.base + obstacle.height) {
        return { ...obstacle, safeSpeed: 7, damage: 45 };
      }
    }
    return null;
  };

  const clampCameraHeight = (position, clearance = 2.5) => {
    const sampled = getTerrainHeight(position.x, position.z);
    const surfaceHeight = getSurface(position.x, position.z) === "water" && sampled < 1 ? SEA_LEVEL : sampled;
    const height = surfaceHeight + clearance;
    if (position.y < height) position.y = height;
    return position;
  };

  const dispose = () => {
    scene.traverse((object) => {
      if (object.geometry) object.geometry.dispose?.();
      if (object.material) {
        const materials = Array.isArray(object.material) ? object.material : [object.material];
        for (const material of materials) material.dispose?.();
      }
    });
  };

  applyQuality(initialQuality);

  return {
    scene,
    terrain,
    sea,
    lake,
    airfield,
    trees,
    town,
    clouds: cloudSystem,
    lighting,
    obstacles,
    update,
    applyQuality,
    checkObstacle,
    clampCameraHeight,
    getTerrainHeight,
    getTerrainSlope,
    getSurface,
    isOnRunway,
    get quality() { return quality; },
    get preset() { return activePreset; },
    dispose,
  };
}

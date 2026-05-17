import * as THREE from "three";

const ARENA_HALF = 18;
const PLAYER_RADIUS = 0.45;
const BOT_RADIUS = 0.5;
const EYE_HEIGHT = 1.45;
const MOVE_SPEED = 9;
const ROT_SPEED = Math.PI * 1.35;
const BULLET_SPEED = 62;
const BULLET_RADIUS = 0.12;
const MAX_HEALTH = 100;
const BOT_MAX_HEALTH = 100;
const DAMAGE = 22;
const FIRE_COOLDOWN = 0.28;
const BOT_FIRE_COOLDOWN = 0.55;

const INITIAL_PLAYER_POS = new THREE.Vector3(
  ARENA_HALF * 0.4,
  0,
  -ARENA_HALF * 0.35
);
const INITIAL_PLAYER_YAW = Math.PI * 0.85;
const INITIAL_BOT_POS = new THREE.Vector3(
  -ARENA_HALF * 0.55,
  0,
  ARENA_HALF * 0.45
);

const keys = Object.create(null);
const canvas = document.getElementById("canvas");

const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(innerWidth, innerHeight);
renderer.setClearColor(0x07070c, 1);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x080a10);
scene.fog = new THREE.Fog(0x0c0c14, 22, 55);

const camera = new THREE.PerspectiveCamera(
  72,
  innerWidth / innerHeight,
  0.05,
  200
);

const yawObject = new THREE.Group();
scene.add(yawObject);
camera.position.y = EYE_HEIGHT;
yawObject.add(camera);

/** @type {{ mesh: THREE.Mesh, health: number, radius: number, isBot?: boolean }} */
const bots = [];

const walls = [];

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

function buildArena() {
  const floor = new THREE.Mesh(
    new THREE.PlaneGeometry(ARENA_HALF * 2, ARENA_HALF * 2),
    new THREE.MeshStandardMaterial({
      color: 0x1a2332,
      roughness: 0.92,
      metalness: 0.05,
    })
  );
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  scene.add(floor);

  const grid = new THREE.GridHelper(
    ARENA_HALF * 2,
    24,
    0x2a3f5c,
    0x131a26
  );
  grid.material.opacity = 0.35;
  grid.material.transparent = true;
  grid.position.y = 0.01;
  scene.add(grid);

  const wallMat = new THREE.MeshStandardMaterial({
    color: 0x252836,
    roughness: 0.78,
    metalness: 0.08,
  });
  const h = 5;
  const t = 0.85;

  function addWall(x, z, w, d) {
    const mesh = new THREE.Mesh(
      new THREE.BoxGeometry(w, h, d),
      wallMat.clone()
    );
    mesh.position.set(x, h / 2, z);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    scene.add(mesh);
    walls.push({ minX: x - w / 2, maxX: x + w / 2, minZ: z - d / 2, maxZ: z + d / 2 });
  }

  // perimeter (inner faces sit at ±ARENA_HALF)
  addWall(ARENA_HALF, 0, t, ARENA_HALF * 2);
  addWall(-ARENA_HALF, 0, t, ARENA_HALF * 2);
  addWall(0, ARENA_HALF, ARENA_HALF * 2, t);
  addWall(0, -ARENA_HALF, ARENA_HALF * 2, t);

  addWall(8, -6, 2.8, t);
  addWall(-5, 4, t, 5);
  addWall(-10, -9, 4, t);
  addWall(2, 10, t, 4.5);

  scene.add(new THREE.AmbientLight(0x4a5570, 0.45));

  const spot = new THREE.SpotLight(0xd8e8ff, 520);
  spot.position.set(0, 24, 0);
  spot.angle = Math.PI / 2.4;
  spot.penumbra = 0.35;
  spot.castShadow = true;
  spot.shadow.mapSize.set(2048, 2048);
  spot.target.position.set(0, 0, 0);
  scene.add(spot);
  scene.add(spot.target);

  const rim = new THREE.PointLight(0x6688ee, 80, 50);
  rim.position.set(-12, 6, -10);
  scene.add(rim);
}

function overlapsWall(xz, radius) {
  const x = xz.x;
  const z = xz.z;
  for (let i = 0; i < walls.length; i++) {
    const w = walls[i];
    const cx = clamp(x, w.minX, w.maxX);
    const cz = clamp(z, w.minZ, w.maxZ);
    const dx = x - cx;
    const dz = z - cz;
    if (dx * dx + dz * dz < radius * radius) return true;
  }
  return false;
}

/** @typedef {{mesh:THREE.Mesh,pos:THREE.Vector3, vel:THREE.Vector3, ttl:number, shooterPlayer:boolean }} Bullet */
/** @type {Bullet[]} */
const bullets = [];

let playerHealth = MAX_HEALTH;

function spawnBullet(origin, dir, shooterPlayer) {
  const geo = new THREE.SphereGeometry(BULLET_RADIUS, 12, 12);
  const mat = new THREE.MeshStandardMaterial({
    color: shooterPlayer ? 0x66eeff : 0xff6644,
    emissive: shooterPlayer ? 0x224455 : 0x552211,
    emissiveIntensity: 0.6,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.copy(origin);
  mesh.castShadow = true;
  scene.add(mesh);
  bullets.push({
    mesh,
    pos: origin.clone(),
    vel: dir.clone().multiplyScalar(BULLET_SPEED),
    ttl: 2.8,
    shooterPlayer,
  });
}

/** True if ray from origin→target crosses any wall pillar (approximate LOS). */
function rayWallBlocked(origin, target) {
  const dist = origin.distanceTo(target);
  const steps = Math.max(14, Math.ceil(dist / 1.25));
  for (let s = 0; s <= steps; s++) {
    const p = origin.clone().lerp(target, s / steps);
    const yOk = p.y >= 0.15 && p.y <= 5.4;
    if (yOk && overlapsWall({ x: p.x, z: p.z }, 0.22)) return true;
  }
  return false;
}

function spawnBot() {
  const grp = new THREE.Group();
  const body = new THREE.Group();
  body.scale.setScalar(0.64);
  grp.add(body);

  const mats = {
    armor: new THREE.MeshStandardMaterial({
      color: 0x3a4a54,
      roughness: 0.52,
      metalness: 0.42,
    }),
    plating: new THREE.MeshStandardMaterial({
      color: 0x505c68,
      roughness: 0.38,
      metalness: 0.55,
    }),
    suit: new THREE.MeshStandardMaterial({
      color: 0x252a32,
      roughness: 0.82,
      metalness: 0.06,
    }),
    accent: new THREE.MeshStandardMaterial({
      color: 0x991c1c,
      roughness: 0.45,
      metalness: 0.35,
    }),
    rubber: new THREE.MeshStandardMaterial({
      color: 0x16191c,
      roughness: 0.94,
      metalness: 0.02,
    }),
    visor: new THREE.MeshStandardMaterial({
      color: 0x080a0d,
      roughness: 0.22,
      metalness: 0.75,
      emissive: 0xff3318,
      emissiveIntensity: 0.42,
    }),
    weapon: new THREE.MeshStandardMaterial({
      color: 0x15181c,
      roughness: 0.48,
      metalness: 0.65,
    }),
  };

  function addShadow(mesh) {
    mesh.castShadow = true;
    mesh.receiveShadow = true;
  }

  const s = BOT_RADIUS * 2;

  // —— Legs (boot → shin → thigh) ——————————————————————————
  function buildLeg(side) {
    const leg = new THREE.Group();
    const sx = side * (s * 0.38);

    const boot = new THREE.Mesh(new THREE.BoxGeometry(s * 0.34, s * 0.18, s * 0.45), mats.rubber);
    boot.position.set(sx * 1.08, s * 0.09, -s * 0.08);
    addShadow(boot);
    leg.add(boot);

    const shin = new THREE.Mesh(new THREE.BoxGeometry(s * 0.32, s * 0.42, s * 0.32), mats.armor);
    shin.position.set(sx * 1.05, s * 0.36, -s * 0.05);
    addShadow(shin);

    const kneepad = new THREE.Mesh(new THREE.BoxGeometry(s * 0.28, s * 0.12, s * 0.22), mats.plating);
    kneepad.position.set(sx * 1.02, s * 0.52, s * 0.12);
    kneepad.rotation.x = -0.15;
    addShadow(kneepad);
    leg.add(shin, kneepad);

    const thigh = new THREE.Mesh(new THREE.BoxGeometry(s * 0.36, s * 0.4, s * 0.34), mats.suit);
    thigh.position.set(sx, s * 0.84, 0);
    addShadow(thigh);
    leg.add(thigh);

    const thighPlate = new THREE.Mesh(new THREE.BoxGeometry(s * 0.14, s * 0.32, s * 0.08), mats.accent);
    thighPlate.position.set(sx * 0.95, s * 0.84, s * 0.2);
    addShadow(thighPlate);
    leg.add(thighPlate);

    return leg;
  }

  body.add(buildLeg(-1), buildLeg(1));

  // —— Torso & gear ———————————————————————————————————————
  const torso = new THREE.Group();
  torso.position.y = s * 0.95;

  const hips = new THREE.Mesh(new THREE.BoxGeometry(s * 0.72, s * 0.22, s * 0.38), mats.suit);
  hips.position.y = -s * 0.05;
  addShadow(hips);
  torso.add(hips);

  const abdomen = new THREE.Mesh(new THREE.BoxGeometry(s * 0.68, s * 0.28, s * 0.34), mats.suit);
  abdomen.position.y = s * 0.12;
  addShadow(abdomen);
  torso.add(abdomen);

  const chest = new THREE.Mesh(new THREE.BoxGeometry(s * 0.78, s * 0.36, s * 0.36), mats.armor);
  chest.position.y = s * 0.38;
  addShadow(chest);
  torso.add(chest);

  const vest = new THREE.Mesh(new THREE.BoxGeometry(s * 0.84, s * 0.32, s * 0.42), mats.suit);
  vest.position.set(0, s * 0.36, s * 0.04);
  addShadow(vest);
  torso.add(vest);

  for (let i = 0; i < 3; i++) {
    const pouch = new THREE.Mesh(new THREE.BoxGeometry(s * 0.16, s * 0.18, s * 0.1), mats.rubber);
    pouch.position.set(-s * 0.22 + i * s * 0.2, s * 0.22, s * 0.28);
    addShadow(pouch);
    torso.add(pouch);
  }

  const collar = new THREE.Mesh(new THREE.BoxGeometry(s * 0.5, s * 0.1, s * 0.26), mats.plating);
  collar.position.y = s * 0.58;
  addShadow(collar);
  torso.add(collar);

  const shoulder = (side) => {
    const sg = new THREE.Group();
    const sx = side * s * 0.46;
    const pad = new THREE.Mesh(new THREE.BoxGeometry(s * 0.32, s * 0.16, s * 0.28), mats.plating);
    pad.position.set(sx, s * 0.52, 0);
    pad.rotation.z = side * 0.12;
    addShadow(pad);
    sg.add(pad);
    const stripe = new THREE.Mesh(new THREE.BoxGeometry(s * 0.22, s * 0.06, s * 0.12), mats.accent);
    stripe.position.set(sx * 1.02, s * 0.5, -s * 0.06);
    addShadow(stripe);
    sg.add(stripe);
    return sg;
  };
  torso.add(shoulder(-1), shoulder(1));

  function arm(side) {
    const sx = side * (s * 0.72);
    const ag = new THREE.Group();

    const upper = new THREE.Mesh(new THREE.BoxGeometry(s * 0.24, s * 0.32, s * 0.22), mats.suit);
    upper.position.set(sx, s * 0.35, -s * 0.02);
    upper.rotation.z = side * -0.25;
    addShadow(upper);
    ag.add(upper);

    const fore = new THREE.Mesh(new THREE.BoxGeometry(s * 0.2, s * 0.28, s * 0.18), mats.armor);
    fore.position.set(sx * 1.18, s * 0.12, -s * 0.15);
    fore.rotation.z = side * -0.15;
    fore.rotation.x = 0.2;
    addShadow(fore);
    ag.add(fore);

    const glove = new THREE.Mesh(new THREE.BoxGeometry(s * 0.17, s * 0.12, s * 0.16), mats.rubber);
    glove.position.set(sx * 1.32, -s * 0.06, -s * 0.22);
    addShadow(glove);
    ag.add(glove);

    return ag;
  }
  torso.add(arm(-1), arm(1));

  body.add(torso);

  // —— Head: helmet / comms / breathing mask ———————————————
  const neck = new THREE.Mesh(new THREE.CylinderGeometry(s * 0.12, s * 0.14, s * 0.12, 8), mats.armor);
  neck.position.set(0, s * 1.18, -s * 0.02);
  addShadow(neck);
  torso.add(neck);

  const head = new THREE.Group();
  head.position.set(0, s * 1.32, -s * 0.06);

  const skullBase = new THREE.Mesh(new THREE.SphereGeometry(s * 0.22, 14, 12), mats.armor);
  skullBase.scale.set(1, 1.12, 1.05);
  addShadow(skullBase);
  head.add(skullBase);

  const helmetShell = new THREE.Mesh(
    new THREE.SphereGeometry(s * 0.24, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.55),
    mats.plating
  );
  helmetShell.position.y = s * 0.04;
  addShadow(helmetShell);
  head.add(helmetShell);

  const brow = new THREE.Mesh(new THREE.BoxGeometry(s * 0.44, s * 0.08, s * 0.18), mats.plating);
  brow.position.set(0, s * 0.02, -s * 0.16);
  brow.rotation.x = -0.18;
  addShadow(brow);
  head.add(brow);

  const visor = new THREE.Mesh(new THREE.BoxGeometry(s * 0.38, s * 0.12, s * 0.08), mats.visor);
  visor.position.set(0, -s * 0.02, -s * 0.2);
  addShadow(visor);
  head.add(visor);

  const jaw = new THREE.Mesh(new THREE.BoxGeometry(s * 0.32, s * 0.14, s * 0.22), mats.suit);
  jaw.position.set(0, -s * 0.16, -s * 0.12);
  addShadow(jaw);
  head.add(jaw);

  const filterL = new THREE.Mesh(new THREE.CylinderGeometry(s * 0.05, s * 0.05, s * 0.1, 8), mats.rubber);
  filterL.rotation.z = Math.PI / 2;
  filterL.position.set(-s * 0.1, -s * 0.14, -s * 0.08);
  addShadow(filterL);
  head.add(filterL);
  const filterR = filterL.clone();
  filterR.position.x = s * 0.1;
  head.add(filterR);

  const antenna = new THREE.Mesh(new THREE.CylinderGeometry(s * 0.02, s * 0.035, s * 0.22, 6), mats.weapon);
  antenna.position.set(s * 0.22, s * 0.18, -s * 0.06);
  antenna.rotation.z = -0.35;
  addShadow(antenna);
  head.add(antenna);

  torso.add(head);

  // —— Rifle (local -Z forward) —————————————————————————————
  const rifle = new THREE.Group();
  rifle.position.set(-s * 0.52, s * 0.28, -s * 0.55);
  torso.add(rifle);

  const receiver = new THREE.Mesh(new THREE.BoxGeometry(s * 0.45, s * 0.1, s * 0.12), mats.weapon);
  receiver.castShadow = true;
  rifle.add(receiver);

  const barrel = new THREE.Mesh(new THREE.CylinderGeometry(s * 0.028, s * 0.034, s * 0.55, 8), mats.weapon);
  barrel.rotation.x = Math.PI / 2;
  barrel.position.z = -s * 0.38;
  barrel.castShadow = true;
  rifle.add(barrel);

  const mag = new THREE.Mesh(new THREE.BoxGeometry(s * 0.06, s * 0.2, s * 0.08), mats.rubber);
  mag.position.set(s * 0.02, -s * 0.12, s * 0.02);
  mag.castShadow = true;
  rifle.add(mag);

  const stock = new THREE.Mesh(new THREE.BoxGeometry(s * 0.25, s * 0.12, s * 0.08), mats.rubber);
  stock.position.set(s * 0.32, s * 0.02, 0);
  stock.castShadow = true;
  rifle.add(stock);

  const rail = new THREE.Mesh(new THREE.BoxGeometry(s * 0.32, s * 0.04, s * 0.06), mats.plating);
  rail.position.set(-s * 0.04, s * 0.07, 0);
  rail.castShadow = true;
  rifle.add(rail);

  const scope = new THREE.Mesh(new THREE.CylinderGeometry(s * 0.05, s * 0.05, s * 0.12, 10), mats.armor);
  scope.rotation.x = Math.PI / 2;
  scope.position.set(-s * 0.15, s * 0.1, s * 0.02);
  scope.castShadow = true;
  rifle.add(scope);

  grp.position.copy(INITIAL_BOT_POS);
  scene.add(grp);

  bots.push({
    mesh: grp,
    health: BOT_MAX_HEALTH,
    radius: BOT_RADIUS,
    isBot: true,
  });
}

buildArena();
spawnBot();

yawObject.position.copy(INITIAL_PLAYER_POS);
yawObject.rotation.y = INITIAL_PLAYER_YAW;

function updateHud() {
  const ph = document.getElementById("player-health");
  const bh = document.getElementById("bot-health");
  ph.style.transform = `scaleX(${clamp(playerHealth / MAX_HEALTH, 0, 1)})`;
  bh.style.transform = `scaleX(${clamp(bots[0].health / BOT_MAX_HEALTH, 0, 1)})`;
}

let fireTimer = 0;
let botFireTimer = 0;
let gameOver = false;
let started = false;

const botState = {
  strafeSign: 1,
  changeDirTime: 0,
};

document.addEventListener("keydown", (e) => {
  keys[e.code] = true;
  if (e.code === "Space") e.preventDefault();
  if (e.code === "KeyR" && !e.repeat) {
    restartMatch();
    e.preventDefault();
  }
});
document.addEventListener("keyup", (e) => {
  keys[e.code] = false;
});

window.addEventListener("resize", () => {
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
});

function moveEntity(pos, vx, vz, radius) {
  pos.x += vx;
  if (overlapsWall(pos, radius)) pos.x -= vx;
  pos.z += vz;
  if (overlapsWall(pos, radius)) pos.z -= vz;

  pos.x = clamp(pos.x, -ARENA_HALF + radius + 0.5, ARENA_HALF - radius - 0.5);
  pos.z = clamp(pos.z, -ARENA_HALF + radius + 0.5, ARENA_HALF - radius - 0.5);
}

function tryHitPlayerProjectile(b) {
  if (b.shooterPlayer) return;
  const ox = yawObject.position.x;
  const oz = yawObject.position.z;
  const dx = b.pos.x - ox;
  const dz = b.pos.z - oz;
  if (dx * dx + dz * dz <= (PLAYER_RADIUS + BULLET_RADIUS) ** 2) {
    if (b.pos.y < EYE_HEIGHT + 0.35 && b.pos.y > 0.2) {
      playerHealth -= DAMAGE;
      if (playerHealth <= 0) playerHealth = 0;
      return true;
    }
  }
  return false;
}

function tryHitBot(b) {
  if (!b.shooterPlayer) return false;
  for (let i = 0; i < bots.length; i++) {
    const bot = bots[i];
    const p = bot.mesh.position;
    const dx = b.pos.x - p.x;
    const dz = b.pos.z - p.z;
    if (dx * dx + dz * dz <= (bot.radius + BULLET_RADIUS) ** 2) {
      if (b.pos.y < bot.radius * 5 && b.pos.y > 0) {
        bot.health -= DAMAGE;
        if (bot.health <= 0) bot.health = 0;
        return true;
      }
    }
  }
  return false;
}

function bulletWallHit(b, prevPos) {
  const p = b.pos;
  if (prevPos.distanceToSquared(p) < 1e-10) return false;

  let hitWall = overlapsWall({ x: p.x, z: p.z }, BULLET_RADIUS * 1.05);
  if (!hitWall) {
    hitWall =
      overlapsWall({ x: (prevPos.x + p.x) * 0.5, z: (prevPos.z + p.z) * 0.5 }, BULLET_RADIUS);
  }

  return hitWall;
}

function botThink(dt, bot) {
  botState.changeDirTime -= dt;

  const px = yawObject.position.x;
  const pz = yawObject.position.z;
  const bx = bot.mesh.position.x;
  const bz = bot.mesh.position.z;
  let dx = px - bx;
  let dz = pz - bz;
  const distSq = dx * dx + dz * dz;
  const dist = Math.sqrt(distSq) || 1;
  dx /= dist;
  dz /= dist;

  const targetYaw = Math.atan2(dx, dz);

  bot.mesh.rotation.y = THREE.MathUtils.lerp(
    bot.mesh.rotation.y,
    targetYaw,
    clamp(dt * 5.5, 0, 1)
  );

  const perpX = dz;
  const perpZ = -dx;

  const forwardMot = THREE.MathUtils.clamp((dist - 6.5) / 10, -0.5, 1);

  if (botState.changeDirTime <= 0) {
    botState.strafeSign = Math.random() < 0.5 ? -1 : 1;
    botState.changeDirTime = 0.8 + Math.random() * 1.6;
  }

  let strafe = botState.strafeSign * (dist < 9 ? 0.85 : 0.35);

  const spd = MOVE_SPEED * 0.82;
  const vx = dx * spd * forwardMot * dt + perpX * spd * strafe * dt;
  const vz = dz * spd * forwardMot * dt + perpZ * spd * strafe * dt;

  moveEntity(bot.mesh.position, vx, vz, bot.radius);

  const eye = new THREE.Vector3();
  bot.mesh.getWorldPosition(eye);
  eye.y += bot.radius * 2.85;

  const toPlayer = new THREE.Vector3(px, EYE_HEIGHT, pz).sub(eye).normalize();

  botFireTimer -= dt;
  if (bot.health > 0 && botFireTimer <= 0) {
    const aimTarget = new THREE.Vector3(px, EYE_HEIGHT, pz);
    if (!rayWallBlocked(eye, aimTarget)) {
      spawnBullet(eye.clone(), toPlayer.clone(), false);
      botFireTimer = BOT_FIRE_COOLDOWN + Math.random() * 0.15;
    }
  }
}

const msgEl = document.getElementById("message");
const startOverlay = document.getElementById("start-overlay");
const startBtn = document.getElementById("start-btn");
const hudEl = document.getElementById("hud");
const crosshairEl = document.getElementById("crosshair");

function clearBullets() {
  for (let i = bullets.length - 1; i >= 0; i--) {
    scene.remove(bullets[i].mesh);
    bullets.splice(i, 1);
  }
}

function restartMatch() {
  gameOver = false;
  playerHealth = MAX_HEALTH;
  fireTimer = 0;
  botFireTimer = 0;
  botState.strafeSign = 1;
  botState.changeDirTime = 0;
  msgEl.textContent = "";
  msgEl.className = "";

  yawObject.position.copy(INITIAL_PLAYER_POS);
  yawObject.rotation.y = INITIAL_PLAYER_YAW;

  const b = bots[0];
  if (b) {
    b.health = BOT_MAX_HEALTH;
    b.mesh.position.copy(INITIAL_BOT_POS);
    b.mesh.rotation.y = 0;
  }

  clearBullets();
  updateHud();
}

function beginGame() {
  if (started) return;
  started = true;
  startOverlay.classList.add("hidden");
  hudEl.classList.remove("hidden");
  crosshairEl.classList.remove("hidden");
  canvas.focus?.();
}

startBtn.addEventListener("click", beginGame);

function setEndState(won) {
  if (gameOver) return;
  gameOver = true;
  msgEl.textContent = won ? "You won — refresh to play again." : "Game over — refresh to retry.";
  msgEl.className = won ? "win" : "lose";
}

const clock = new THREE.Clock();

function tick() {
  requestAnimationFrame(tick);

  const dt = Math.min(clock.getDelta(), 0.083);

  if (!started) {
    renderer.render(scene, camera);
    return;
  }

  fireTimer -= dt;

  let moveZ = 0;
  let rot = 0;
  if (keys["ArrowUp"]) moveZ -= 1;
  if (keys["ArrowDown"]) moveZ += 1;
  if (keys["ArrowLeft"]) rot += 1;
  if (keys["ArrowRight"]) rot -= 1;

  if (!gameOver) {
    yawObject.rotation.y += rot * ROT_SPEED * dt;

    const forward = new THREE.Vector3(0, 0, -1).applyQuaternion(yawObject.quaternion);
    forward.y = 0;
    forward.normalize();

    const spd = MOVE_SPEED * dt;
    /** Arrow Up (moveZ = -1) walks along look direction */
    const walk = spd * (-moveZ);
    const vx = forward.x * walk;
    const vz = forward.z * walk;

    moveEntity(yawObject.position, vx, vz, PLAYER_RADIUS);

    if (
      keys["Space"] &&
      fireTimer <= 0 &&
      playerHealth > 0 &&
      bots[0]?.health > 0
    ) {
      fireTimer = FIRE_COOLDOWN;
      const origin = yawObject.position.clone();
      origin.y = EYE_HEIGHT;
      const dir = new THREE.Vector3(0, 0, -1).applyQuaternion(yawObject.quaternion);
      spawnBullet(origin.clone().add(dir.clone().multiplyScalar(0.4)), dir, true);
    }

    for (let i = 0; i < bots.length; i++) {
      botThink(dt, bots[i]);
    }

    const b = bots[0];
    if (b && playerHealth > 0 && b.health > 0) {
      const dx = b.mesh.position.x - yawObject.position.x;
      const dz = b.mesh.position.z - yawObject.position.z;
      if (dx * dx + dz * dz < (PLAYER_RADIUS + b.radius + 0.15) ** 2) {
        playerHealth -= 35 * dt;
        if (playerHealth < 0) playerHealth = 0;
      }
    }
  }

  for (let i = bullets.length - 1; i >= 0; i--) {
    const b = bullets[i];
    const prevPos = b.pos.clone();
    b.ttl -= dt;
    const step = b.vel.clone().multiplyScalar(dt);
    b.pos.add(step);
    b.mesh.position.copy(b.pos);

    let remove = false;
    if (b.ttl <= 0 || bulletWallHit(b, prevPos)) remove = true;
    else if (tryHitPlayerProjectile(b)) remove = true;
    else if (tryHitBot(b)) remove = true;

    if (remove) {
      scene.remove(b.mesh);
      bullets.splice(i, 1);
      updateHud();

      if (playerHealth <= 0) setEndState(false);
      if (bots[0] && bots[0].health <= 0) setEndState(true);
    }
  }

  renderer.render(scene, camera);
}

updateHud();
tick();

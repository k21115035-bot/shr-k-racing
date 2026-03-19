const express = require('express');
const http = require('http');
const { Server } = require('socket.io');

const app = express();
const server = http.createServer(app);
const io = new Server(server);

const PORT = process.env.PORT || 3000;
const TICK_RATE = 1000 / 30;
const BOT_COUNT = 6;
const MAX_SPEED = 260;
const ACCEL = 210;
const TURN_SPEED = 2.4;
const DRAG = 0.985;
const CRASH_SPEED = 210;
const ARENA = { width: 2200, height: 1400 };
const ITEM_TYPES = ['java-mug', 'byte-banana', 'null-pointer', 'semicolon-rocket'];
const WAYPOINTS = [
  { x: 420, y: 250 },
  { x: 1680, y: 260 },
  { x: 1870, y: 520 },
  { x: 1710, y: 1110 },
  { x: 520, y: 1130 },
  { x: 290, y: 830 },
  { x: 340, y: 510 }
];

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function wrapAngle(angle) {
  while (angle > Math.PI) angle -= Math.PI * 2;
  while (angle < -Math.PI) angle += Math.PI * 2;
  return angle;
}

function distance(a, b) {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

function randomItem() {
  return ITEM_TYPES[Math.floor(Math.random() * ITEM_TYPES.length)];
}

function createBot(slot) {
  const baseX = 430 + (slot % 3) * 80;
  const baseY = 360 + Math.floor(slot / 3) * 90;
  return {
    id: `bot-${slot}`,
    slot,
    isBot: true,
    label: `Gib-Bot ${slot + 1}`,
    color: ['#ff7a59', '#4ecdc4', '#ffd166', '#a78bfa', '#f472b6', '#60a5fa'][slot % 6],
    x: baseX,
    y: baseY,
    angle: -0.12,
    speed: 0,
    lap: 1,
    progress: 0,
    waypoint: slot % WAYPOINTS.length,
    item: randomItem(),
    input: { accelerate: false, brake: false, left: false, right: false, useItem: false },
    crashTimer: 0,
    crashIntensity: 0,
    stun: 0,
    ragdoll: []
  };
}

const state = {
  racers: Array.from({ length: BOT_COUNT }, (_, index) => createBot(index)),
  items: Array.from({ length: 8 }, (_, index) => ({
    id: `pickup-${index}`,
    x: 430 + (index % 4) * 430,
    y: index < 4 ? 470 : 940,
    kind: randomItem(),
    cooldown: 0
  })),
  projectiles: [],
  effects: [],
  lastUpdate: Date.now()
};

function publicState() {
  return {
    arena: ARENA,
    racers: state.racers.map((racer) => ({
      id: racer.id,
      slot: racer.slot,
      isBot: racer.isBot,
      label: racer.label,
      color: racer.color,
      x: racer.x,
      y: racer.y,
      angle: racer.angle,
      speed: racer.speed,
      lap: racer.lap,
      progress: racer.progress,
      item: racer.item,
      crashTimer: racer.crashTimer,
      ragdoll: racer.ragdoll
    })),
    items: state.items.map((item) => ({ ...item })),
    projectiles: state.projectiles.map((projectile) => ({ ...projectile })),
    effects: state.effects.map((effect) => ({ ...effect }))
  };
}

function assignPlayer(socket) {
  const bot = state.racers.find((racer) => racer.isBot);
  if (!bot) return null;
  bot.isBot = false;
  bot.id = socket.id;
  bot.label = `Spieler ${state.racers.filter((r) => !r.isBot).length}`;
  bot.input = { accelerate: false, brake: false, left: false, right: false, useItem: false };
  bot.item = bot.item || randomItem();
  return bot;
}

function restoreBot(socketId) {
  const racer = state.racers.find((entry) => entry.id === socketId);
  if (!racer) return;
  racer.id = `bot-${racer.slot}`;
  racer.isBot = true;
  racer.label = `Gib-Bot ${racer.slot + 1}`;
  racer.input = { accelerate: false, brake: false, left: false, right: false, useItem: false };
  racer.speed *= 0.35;
}

function spawnCrashEffect(racer, intensity) {
  const pieces = [];
  for (let index = 0; index < 6; index += 1) {
    const angle = (Math.PI * 2 * index) / 6 + racer.angle;
    pieces.push({
      x: racer.x + Math.cos(angle) * 18,
      y: racer.y + Math.sin(angle) * 18,
      vx: Math.cos(angle) * (80 + intensity * 0.45) + (Math.random() - 0.5) * 60,
      vy: Math.sin(angle) * (80 + intensity * 0.45) + (Math.random() - 0.5) * 60,
      radius: index === 0 ? 13 : 9,
      life: 1.6,
      limb: ['head', 'arm', 'arm', 'leg', 'leg', 'cup'][index]
    });
  }
  racer.ragdoll = pieces;
  racer.crashTimer = 1.6;
  racer.crashIntensity = intensity;
  racer.stun = 0.9;
  state.effects.push({
    id: `fx-${Date.now()}-${Math.random()}`,
    type: 'crash',
    x: racer.x,
    y: racer.y,
    life: 0.7,
    intensity
  });
}

function useItem(racer) {
  if (!racer.item) return;
  const projectile = {
    id: `proj-${Date.now()}-${Math.random()}`,
    ownerId: racer.id,
    kind: racer.item,
    x: racer.x + Math.cos(racer.angle) * 30,
    y: racer.y + Math.sin(racer.angle) * 30,
    vx: Math.cos(racer.angle) * 420,
    vy: Math.sin(racer.angle) * 420,
    life: 2.6,
    radius: 18
  };
  state.projectiles.push(projectile);
  state.effects.push({
    id: `fx-item-${Date.now()}-${Math.random()}`,
    type: 'item',
    x: racer.x,
    y: racer.y,
    kind: racer.item,
    life: 0.45
  });
  racer.item = null;
}

function updateBotInput(racer) {
  const target = WAYPOINTS[racer.waypoint];
  const desired = Math.atan2(target.y - racer.y, target.x - racer.x);
  const delta = wrapAngle(desired - racer.angle);
  racer.input.left = delta < -0.12;
  racer.input.right = delta > 0.12;
  racer.input.accelerate = true;
  racer.input.brake = Math.abs(delta) > 1.8;
  if (distance(racer, target) < 120) {
    racer.waypoint = (racer.waypoint + 1) % WAYPOINTS.length;
    racer.progress += 1;
    if (racer.waypoint === 0) racer.lap += 1;
  }
  racer.input.useItem = Boolean(racer.item) && Math.random() < 0.008;
}

function handleTrackBounds(racer) {
  let crashed = false;
  if (racer.x < 160 || racer.x > ARENA.width - 160) {
    racer.x = clamp(racer.x, 160, ARENA.width - 160);
    racer.speed *= -0.45;
    crashed = true;
  }
  if (racer.y < 130 || racer.y > ARENA.height - 130) {
    racer.y = clamp(racer.y, 130, ARENA.height - 130);
    racer.speed *= -0.45;
    crashed = true;
  }
  const inCenterBlock = racer.x > 630 && racer.x < 1540 && racer.y > 470 && racer.y < 930;
  if (inCenterBlock) {
    const left = Math.abs(racer.x - 630);
    const right = Math.abs(racer.x - 1540);
    const top = Math.abs(racer.y - 470);
    const bottom = Math.abs(racer.y - 930);
    const min = Math.min(left, right, top, bottom);
    if (min === left) racer.x = 628;
    else if (min === right) racer.x = 1542;
    else if (min === top) racer.y = 468;
    else racer.y = 932;
    racer.speed *= -0.35;
    crashed = true;
  }
  if (crashed && Math.abs(racer.speed) > 60) {
    spawnCrashEffect(racer, Math.abs(racer.speed));
  }
}

function updateRacer(racer, dt) {
  if (racer.isBot) updateBotInput(racer);
  if (racer.stun > 0) {
    racer.stun = Math.max(0, racer.stun - dt);
    racer.speed *= 0.95;
  } else {
    if (racer.input.left) racer.angle -= TURN_SPEED * dt * (0.5 + Math.min(1, Math.abs(racer.speed) / 120));
    if (racer.input.right) racer.angle += TURN_SPEED * dt * (0.5 + Math.min(1, Math.abs(racer.speed) / 120));
    if (racer.input.accelerate) racer.speed += ACCEL * dt;
    if (racer.input.brake) racer.speed -= ACCEL * dt * 0.9;
    racer.speed = clamp(racer.speed, -MAX_SPEED * 0.4, MAX_SPEED);
    if (racer.input.useItem) {
      useItem(racer);
      racer.input.useItem = false;
    }
  }

  racer.speed *= DRAG;
  racer.x += Math.cos(racer.angle) * racer.speed * dt;
  racer.y += Math.sin(racer.angle) * racer.speed * dt;
  handleTrackBounds(racer);

  if (racer.crashTimer > 0) {
    racer.crashTimer = Math.max(0, racer.crashTimer - dt);
    racer.ragdoll = racer.ragdoll
      .map((piece) => ({
        ...piece,
        x: piece.x + piece.vx * dt,
        y: piece.y + piece.vy * dt,
        vx: piece.vx * 0.98,
        vy: piece.vy * 0.98 + 80 * dt,
        life: piece.life - dt
      }))
      .filter((piece) => piece.life > 0);
  } else {
    racer.ragdoll = [];
  }
}

function updateItems(dt) {
  state.items.forEach((item) => {
    if (item.cooldown > 0) item.cooldown = Math.max(0, item.cooldown - dt);
    if (item.cooldown > 0) return;
    const collector = state.racers.find((racer) => distance(racer, item) < 42);
    if (!collector) return;
    collector.item = item.kind;
    item.cooldown = 6;
    item.kind = randomItem();
  });
}

function updateProjectiles(dt) {
  state.projectiles = state.projectiles.filter((projectile) => {
    projectile.x += projectile.vx * dt;
    projectile.y += projectile.vy * dt;
    projectile.life -= dt;

    const hit = state.racers.find(
      (racer) => racer.id !== projectile.ownerId && distance(racer, projectile) < projectile.radius + 22
    );
    if (hit) {
      hit.speed *= 0.15;
      spawnCrashEffect(hit, CRASH_SPEED);
      return false;
    }

    const outside = projectile.x < 0 || projectile.x > ARENA.width || projectile.y < 0 || projectile.y > ARENA.height;
    return projectile.life > 0 && !outside;
  });
}

function updateEffects(dt) {
  state.effects = state.effects
    .map((effect) => ({ ...effect, life: effect.life - dt }))
    .filter((effect) => effect.life > 0);
}

function updateCollisions() {
  for (let i = 0; i < state.racers.length; i += 1) {
    for (let j = i + 1; j < state.racers.length; j += 1) {
      const a = state.racers[i];
      const b = state.racers[j];
      const gap = distance(a, b);
      if (gap >= 42) continue;
      const overlap = 42 - gap;
      const angle = Math.atan2(b.y - a.y, b.x - a.x);
      a.x -= Math.cos(angle) * overlap * 0.5;
      a.y -= Math.sin(angle) * overlap * 0.5;
      b.x += Math.cos(angle) * overlap * 0.5;
      b.y += Math.sin(angle) * overlap * 0.5;
      const impulse = Math.abs(a.speed - b.speed);
      const aSpeed = a.speed;
      a.speed = b.speed * 0.72;
      b.speed = aSpeed * 0.72;
      if (impulse > 110) {
        spawnCrashEffect(a, impulse);
        spawnCrashEffect(b, impulse);
      }
    }
  }
}

function tick() {
  const now = Date.now();
  const dt = Math.min(0.05, (now - state.lastUpdate) / 1000);
  state.lastUpdate = now;

  state.racers.forEach((racer) => updateRacer(racer, dt));
  updateCollisions();
  updateItems(dt);
  updateProjectiles(dt);
  updateEffects(dt);

  io.emit('state', publicState());
}

io.on('connection', (socket) => {
  const racer = assignPlayer(socket);
  socket.emit('welcome', {
    playerId: racer ? racer.id : null,
    joined: Boolean(racer),
    message: racer
      ? 'Du hast eine AI ersetzt und steuerst jetzt einen Gib-Piloten.'
      : 'Alle Slots sind bereits von Spielern belegt.'
  });
  socket.emit('state', publicState());

  socket.on('input', (input) => {
    const target = state.racers.find((entry) => entry.id === socket.id);
    if (!target) return;
    target.input = {
      accelerate: Boolean(input.accelerate),
      brake: Boolean(input.brake),
      left: Boolean(input.left),
      right: Boolean(input.right),
      useItem: Boolean(input.useItem)
    };
  });

  socket.on('disconnect', () => {
    restoreBot(socket.id);
  });
});

app.use(express.static('public'));
app.get('/health', (_req, res) => {
  res.json({ ok: true, racers: state.racers.length });
});

setInterval(tick, TICK_RATE);

server.listen(PORT, () => {
  console.log(`Shrük Racing läuft auf http://localhost:${PORT}`);
});

const socket = io();
const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');
const statusEl = document.getElementById('status');
const leaderboardEl = document.getElementById('leaderboard');
const itemCardEl = document.getElementById('item-card');

const input = {
  accelerate: false,
  brake: false,
  left: false,
  right: false,
  useItem: false
};

const itemNames = {
  'java-mug': '☕ Java-Tasse',
  'byte-banana': '🟨 Byte-Banane',
  'null-pointer': '💥 NullPointer',
  'semicolon-rocket': '🚀 Semikolon-Rakete'
};

let playerId = null;
let world = { arena: { width: 2200, height: 1400 }, racers: [], items: [], projectiles: [], effects: [] };
let camera = { x: 0, y: 0 };

function sendInput() {
  socket.emit('input', input);
}

function handleKey(event, pressed) {
  const active = ['INPUT', 'TEXTAREA'].includes(document.activeElement?.tagName);
  if (active) return;

  switch (event.code) {
    case 'ArrowUp':
    case 'KeyW':
      input.accelerate = pressed;
      break;
    case 'ArrowDown':
    case 'KeyS':
      input.brake = pressed;
      break;
    case 'ArrowLeft':
    case 'KeyA':
      input.left = pressed;
      break;
    case 'ArrowRight':
    case 'KeyD':
      input.right = pressed;
      break;
    case 'Space':
      input.useItem = pressed;
      break;
    default:
      return;
  }

  event.preventDefault();
  sendInput();
}

document.addEventListener('keydown', (event) => handleKey(event, true));
document.addEventListener('keyup', (event) => handleKey(event, false));

socket.on('welcome', (payload) => {
  playerId = payload.playerId;
  statusEl.textContent = payload.message;
  statusEl.style.color = payload.joined ? '#5eead4' : '#fca5a5';
});

socket.on('state', (nextState) => {
  world = nextState;
  renderHud();
});

function getPlayer() {
  return world.racers.find((racer) => racer.id === playerId) || world.racers[0];
}

function renderHud() {
  const sorted = [...world.racers].sort((a, b) => (b.lap * 100 + b.progress) - (a.lap * 100 + a.progress));
  leaderboardEl.innerHTML = sorted
    .map((racer) => `<li><strong style="color:${racer.color}">${racer.label}</strong> — Runde ${racer.lap}${racer.isBot ? ' · AI' : ' · Spieler'}</li>`)
    .join('');

  const player = getPlayer();
  itemCardEl.textContent = player?.item ? itemNames[player.item] : 'Kein Item';
  itemCardEl.style.borderColor = player?.item ? 'rgba(94, 234, 212, 0.55)' : 'rgba(245, 158, 11, 0.4)';
}

function worldToScreen(x, y) {
  return {
    x: x - camera.x + canvas.width / 2,
    y: y - camera.y + canvas.height / 2
  };
}

function drawTrack() {
  const topLeft = worldToScreen(0, 0);
  ctx.fillStyle = '#20344d';
  ctx.fillRect(topLeft.x, topLeft.y, world.arena.width, world.arena.height);

  const outer = worldToScreen(150, 120);
  ctx.fillStyle = '#4b5563';
  ctx.fillRect(outer.x, outer.y, 1900, 1160);

  const inner = worldToScreen(640, 480);
  ctx.fillStyle = '#20344d';
  ctx.fillRect(inner.x, inner.y, 900, 460);

  ctx.strokeStyle = 'rgba(255,255,255,0.18)';
  ctx.lineWidth = 8;
  ctx.setLineDash([24, 18]);
  ctx.strokeRect(outer.x + 22, outer.y + 22, 1856, 1116);
  ctx.setLineDash([]);

  const start = worldToScreen(430, 380);
  ctx.fillStyle = '#e5e7eb';
  ctx.fillRect(start.x, start.y, 170, 10);
  for (let index = 0; index < 8; index += 1) {
    ctx.fillStyle = index % 2 === 0 ? '#111827' : '#f8fafc';
    ctx.fillRect(start.x + index * 21, start.y - 20, 21, 20);
  }

  ctx.fillStyle = 'rgba(34,197,94,0.17)';
  ctx.fillRect(outer.x + 65, outer.y + 65, 1770, 1030);
}

function drawItems() {
  world.items.forEach((item) => {
    if (item.cooldown > 0) return;
    const pos = worldToScreen(item.x, item.y);
    ctx.beginPath();
    ctx.arc(pos.x, pos.y, 19, 0, Math.PI * 2);
    ctx.fillStyle = '#f59e0b';
    ctx.fill();
    ctx.fillStyle = '#0b1020';
    ctx.font = '18px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(itemNames[item.kind].slice(0, 2), pos.x, pos.y + 6);
  });
}

function drawProjectile(projectile) {
  const pos = worldToScreen(projectile.x, projectile.y);
  ctx.beginPath();
  ctx.arc(pos.x, pos.y, 12, 0, Math.PI * 2);
  ctx.fillStyle = projectile.kind === 'null-pointer' ? '#f43f5e' : '#22d3ee';
  ctx.fill();
  ctx.fillStyle = '#fff';
  ctx.font = '12px monospace';
  ctx.fillText(projectile.kind === 'null-pointer' ? 'NPE' : '</>', pos.x, pos.y + 4);
}

function drawRagdoll(racer) {
  racer.ragdoll.forEach((piece) => {
    const pos = worldToScreen(piece.x, piece.y);
    ctx.beginPath();
    ctx.arc(pos.x, pos.y, piece.radius, 0, Math.PI * 2);
    ctx.fillStyle = piece.limb === 'head' ? '#fde68a' : piece.limb === 'cup' ? '#f59e0b' : racer.color;
    ctx.fill();
  });
}

function drawKart(racer) {
  const pos = worldToScreen(racer.x, racer.y);
  ctx.save();
  ctx.translate(pos.x, pos.y);
  ctx.rotate(racer.angle);

  ctx.fillStyle = '#111827';
  ctx.fillRect(-26, -18, 52, 36);
  ctx.fillStyle = racer.color;
  ctx.fillRect(-20, -14, 40, 28);
  ctx.fillStyle = '#dbeafe';
  ctx.fillRect(-4, -20, 8, 12);

  ctx.fillStyle = '#f8fafc';
  ctx.beginPath();
  ctx.arc(0, -4, 10, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = '#0f172a';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(-8, 10);
  ctx.lineTo(8, 10);
  ctx.stroke();

  ctx.fillStyle = '#f59e0b';
  ctx.fillRect(10, -24, 14, 10);

  if (racer.id === playerId) {
    ctx.strokeStyle = '#5eead4';
    ctx.lineWidth = 3;
    ctx.strokeRect(-28, -20, 56, 40);
  }

  ctx.restore();

  ctx.fillStyle = '#fff';
  ctx.font = '12px sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText(racer.label, pos.x, pos.y - 28);

  if (racer.crashTimer > 0) {
    drawRagdoll(racer);
  }
}

function drawEffects() {
  world.effects.forEach((effect) => {
    const pos = worldToScreen(effect.x, effect.y);
    if (effect.type === 'crash') {
      ctx.beginPath();
      ctx.arc(pos.x, pos.y, 28 * effect.life, 0, Math.PI * 2);
      ctx.strokeStyle = `rgba(248,113,113,${effect.life})`;
      ctx.lineWidth = 6;
      ctx.stroke();
    } else {
      ctx.fillStyle = `rgba(94,234,212,${effect.life})`;
      ctx.font = 'bold 18px monospace';
      ctx.fillText(itemNames[effect.kind] || 'ITEM', pos.x, pos.y - 14);
    }
  });
}

function render() {
  requestAnimationFrame(render);
  const player = getPlayer();
  if (!player) return;

  camera.x += (player.x - camera.x) * 0.08;
  camera.y += (player.y - camera.y) * 0.08;

  ctx.clearRect(0, 0, canvas.width, canvas.height);

  const gradient = ctx.createLinearGradient(0, 0, 0, canvas.height);
  gradient.addColorStop(0, '#38bdf8');
  gradient.addColorStop(1, '#0f172a');
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  drawTrack();
  drawItems();
  world.projectiles.forEach(drawProjectile);
  world.racers.forEach(drawKart);
  drawEffects();

  ctx.fillStyle = 'rgba(15,23,42,0.7)';
  ctx.fillRect(20, 20, 240, 88);
  ctx.fillStyle = '#fff';
  ctx.font = '16px sans-serif';
  ctx.fillText(`Pilot: ${player.label}`, 36, 48);
  ctx.fillText(`Runde: ${player.lap}`, 36, 72);
  ctx.fillText(`Speed: ${Math.round(player.speed)}`, 36, 96);
}

render();

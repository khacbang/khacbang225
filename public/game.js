const socket = io();

const lobbyView = document.getElementById('lobbyView');
const gameView = document.getElementById('gameView');
const roomWaitCard = document.getElementById('roomWaitCard');
const playerNameInput = document.getElementById('playerName');
const roomCodeInput = document.getElementById('roomCodeInput');
const createRoomBtn = document.getElementById('createRoomBtn');
const joinRoomBtn = document.getElementById('joinRoomBtn');
const lobbyError = document.getElementById('lobbyError');
const displayRoomCode = document.getElementById('displayRoomCode');
const copyCodeBtn = document.getElementById('copyCodeBtn');
const addBotBtn = document.getElementById('addBotBtn');
const removeBotBtn = document.getElementById('removeBotBtn');
const startGameBtn = document.getElementById('startGameBtn');
const lobbyPlayers = document.getElementById('lobbyPlayers');

const hudRoomCode = document.getElementById('hudRoomCode');
const roundBadge = document.getElementById('roundBadge');
const weaponBadge = document.getElementById('weaponBadge');
const scoreboard = document.getElementById('scoreboard');
const hudAddBotBtn = document.getElementById('hudAddBotBtn');
const hudRemoveBotBtn = document.getElementById('hudRemoveBotBtn');
const killFeed = document.getElementById('killFeed');
const soundToggle = document.getElementById('soundToggle');

const canvas = document.getElementById('gameCanvas');
const ctx = canvas.getContext('2d');

let myId = null;
let myRoomCode = null;
let isHost = false;
let currentMaze = null;
let latestSnapshot = null;

const renderState = new Map();
const treadMarks = [];
const muzzleFlashes = [];
const shockRings = [];
const particles = [];
const laserBeams = [];
let soundEnabled = true;
let audioCtx = null;

function ensureAudio() {
  if (!soundEnabled) return null;
  if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
  if (audioCtx.state === 'suspended') audioCtx.resume();
  return audioCtx;
}

function playTone(freq, duration, type = 'square', gainVal = 0.06) {
  const ac = ensureAudio();
  if (!ac) return;
  const osc = ac.createOscillator();
  const gain = ac.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, ac.currentTime);
  gain.gain.setValueAtTime(gainVal, ac.currentTime);
  gain.gain.exponentialRampToValueAtTime(0.001, ac.currentTime + duration);
  osc.connect(gain);
  gain.connect(ac.destination);
  osc.start();
  osc.stop(ac.currentTime + duration);
}

soundToggle.addEventListener('click', () => {
  soundEnabled = !soundEnabled;
  soundToggle.textContent = soundEnabled ? '🔊 Âm thanh: Bật' : '🔇 Âm thanh: Tắt';
});

createRoomBtn.addEventListener('click', () => {
  lobbyError.textContent = '';
  socket.emit('create_room', { name: playerNameInput.value.trim() || 'Tanker' });
});

joinRoomBtn.addEventListener('click', () => {
  lobbyError.textContent = '';
  const code = roomCodeInput.value.trim().toUpperCase();
  if (!code) {
    lobbyError.textContent = 'Vui lòng nhập mã phòng.';
    return;
  }
  socket.emit('join_room', { code, name: playerNameInput.value.trim() || 'Tanker' });
});

copyCodeBtn.addEventListener('click', async () => {
  if (!myRoomCode) return;
  try {
    await navigator.clipboard.writeText(myRoomCode);
    copyCodeBtn.textContent = 'Đã chép!';
    setTimeout(() => (copyCodeBtn.textContent = 'Sao chép'), 1200);
  } catch {}
});

addBotBtn.addEventListener('click', () => socket.emit('add_bot'));
removeBotBtn.addEventListener('click', () => socket.emit('remove_bot'));
hudAddBotBtn.addEventListener('click', () => socket.emit('add_bot'));
hudRemoveBotBtn.addEventListener('click', () => socket.emit('remove_bot'));
startGameBtn.addEventListener('click', () => socket.emit('start_game'));

socket.on('error_msg', (msg) => {
  lobbyError.textContent = msg;
});

socket.on('joined', ({ code, playerId }) => {
  myId = playerId;
  myRoomCode = code;
  displayRoomCode.textContent = code;
  hudRoomCode.textContent = code;
  roomWaitCard.classList.remove('hidden');
});

socket.on('lobby_update', (data) => {
  isHost = data.hostId === myId;
  const hasBot = data.players.some((p) => p.isBot);
  addBotBtn.classList.toggle('hidden', !isHost || data.players.length >= 6);
  removeBotBtn.classList.toggle('hidden', !isHost || !hasBot || data.players.length <= 1);
  startGameBtn.classList.toggle('hidden', !isHost);
  hudAddBotBtn.classList.toggle('hidden', !isHost || data.players.length >= 6);
  hudRemoveBotBtn.classList.toggle('hidden', !isHost || !hasBot || data.players.length <= 1);

  lobbyPlayers.innerHTML = data.players
    .map(
      (p) => `
      <div class="player-chip">
        <span class="dot" style="background:${p.color.body}"></span>
        <div>
          <strong>${escapeHtml(p.name)}</strong>
          <div style="font-size:12px;color:#94a3b8">${p.isBot ? 'Bot AI' : 'Người chơi'}${p.id === data.hostId ? ' · Chủ phòng' : ''}</div>
        </div>
      </div>`
    )
    .join('');
});

socket.on('maze', (maze) => {
  currentMaze = maze;
  canvas.width = maze.width;
  canvas.height = maze.height;
  renderState.clear();
  treadMarks.length = 0;
  laserBeams.length = 0;
  shockRings.length = 0;
  muzzleFlashes.length = 0;
  lobbyView.classList.add('hidden');
  gameView.classList.remove('hidden');
});

const WEAPON_LABELS = {
  normal: 'Đạn thường',
  laser: '🎯 Laser (8 lần phản xạ)',
  triple: '🔱 3 Tia',
  frag: '💣 Đạn nổ (bấm Space kích nổ)',
  homing: '🚀 Tên lửa đuổi',
  gatling: '🔫 Súng máy Gatling',
  mine: '💥 Mìn nổ',
};

socket.on('state', (snap) => {
  latestSnapshot = snap;
  if (snap.roundNumber) {
    roundBadge.textContent = `Ván ${snap.roundNumber}`;
  }

  // Sort scoreboard by kills (số mạng kết liễu) descending, then round wins
  const sortedPlayers = [...snap.players].sort((a, b) => ((b.kills || 0) - (a.kills || 0)) || (b.score - a.score));
  const topKills = sortedPlayers.length > 0 ? (sortedPlayers[0].kills || 0) : 0;

  // Update HUD scoreboard
  scoreboard.innerHTML = sortedPlayers
    .map(
      (p) => {
        const kills = p.kills || 0;
        const isLeader = topKills > 0 && kills === topKills;
        return `
      <div class="score-item ${p.alive ? '' : 'dead'} ${isLeader ? 'leader' : ''}">
        <span class="dot" style="background:${p.color.body}"></span>
        <span>${isLeader ? '👑 ' : ''}${escapeHtml(p.name)}</span>
        <strong>${kills}</strong>
        <span class="score-sub">(<strong>${p.score}</strong>)</span>
      </div>`;
      }
    )
    .join('');

  const me = snap.players.find((p) => p.id === myId);
  if (me) {
    weaponBadge.textContent = WEAPON_LABELS[me.weapon] || 'Đạn thường';
  }

  // Handle events (sound + particles + muzzle flash + shockwaves + kill feed)
  for (const ev of snap.events) {
    if (ev.type === 'shoot') {
      playTone(360, 0.07, 'square', 0.04);
      muzzleFlashes.push({ x: ev.x, y: ev.y, life: 0.08 });
    } else if (ev.type === 'bounce') {
      playTone(640, 0.03, 'triangle', 0.025);
    } else if (ev.type === 'powerup') {
      playTone(880, 0.12, 'sine', 0.06);
    } else if (ev.type === 'laser') {
      playTone(960, 0.18, 'sawtooth', 0.07);
      laserBeams.push({ points: ev.points, color: ev.color, life: 0.4 });
    } else if (ev.type === 'explosion') {
      playTone(110, 0.28, 'sawtooth', 0.09);
      shockRings.push({
        x: ev.x,
        y: ev.y,
        r: 6,
        maxR: ev.small ? 36 : 56,
        color: ev.color || '#fb923c',
        life: 0.35,
      });
      const count = ev.small ? 14 : 28;
      for (let i = 0; i < count; i++) {
        const ang = Math.random() * Math.PI * 2;
        const spd = 40 + Math.random() * 190;
        particles.push({
          x: ev.x,
          y: ev.y,
          vx: Math.cos(ang) * spd,
          vy: Math.sin(ang) * spd,
          r: 2 + Math.random() * 4,
          color: ev.color || '#fb923c',
          life: 0.4 + Math.random() * 0.4,
        });
      }
      if (ev.victimName) {
        addKillToast(
          ev.killerName === 'Tự bắn'
            ? `💥 ${ev.victimName} tự bắn mình!`
            : `🎯 ${ev.killerName} hạ gục ${ev.victimName}`
        );
      }
    }
  }
});

function addKillToast(text) {
  const el = document.createElement('div');
  el.className = 'kill-toast';
  el.textContent = text;
  killFeed.appendChild(el);
  setTimeout(() => el.remove(), 3200);
}

// Keyboard controls (WASD + Arrow Keys + Space)
const keys = { up: false, down: false, left: false, right: false };

function syncKeys() {
  socket.emit('input', { ...keys, shoot: false });
}

window.addEventListener('keydown', (e) => {
  if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(e.code)) {
    if (document.activeElement.tagName !== 'INPUT') e.preventDefault();
  }
  if (document.activeElement.tagName === 'INPUT') return;

  let changed = false;
  if ((e.code === 'KeyW' || e.code === 'ArrowUp') && !keys.up) { keys.up = true; changed = true; }
  if ((e.code === 'KeyS' || e.code === 'ArrowDown') && !keys.down) { keys.down = true; changed = true; }
  if ((e.code === 'KeyA' || e.code === 'ArrowLeft') && !keys.left) { keys.left = true; changed = true; }
  if ((e.code === 'KeyD' || e.code === 'ArrowRight') && !keys.right) { keys.right = true; changed = true; }

  if (e.code === 'Space' && !e.repeat) {
    socket.emit('input', { ...keys, shoot: true });
    return;
  }
  if (changed) syncKeys();
});

window.addEventListener('keyup', (e) => {
  let changed = false;
  if ((e.code === 'KeyW' || e.code === 'ArrowUp') && keys.up) { keys.up = false; changed = true; }
  if ((e.code === 'KeyS' || e.code === 'ArrowDown') && keys.down) { keys.down = false; changed = true; }
  if ((e.code === 'KeyA' || e.code === 'ArrowLeft') && keys.left) { keys.left = false; changed = true; }
  if ((e.code === 'KeyD' || e.code === 'ArrowRight') && keys.right) { keys.right = false; changed = true; }
  if (changed) syncKeys();
});

function drawPowerupCrate(pu) {
  ctx.save();
  ctx.translate(pu.x, pu.y);

  // Classic Tank Trouble / AZ Tank square crate with beveled border
  ctx.fillStyle = '#e2e8f0';
  ctx.strokeStyle = '#475569';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.roundRect(-13, -13, 26, 26, 4);
  ctx.fill();
  ctx.stroke();

  if (pu.kind === 'laser') {
    // Red targeting crosshair + laser ray
    ctx.strokeStyle = '#e11d48';
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.arc(0, 0, 7, 0, Math.PI * 2);
    ctx.moveTo(-10, 0); ctx.lineTo(10, 0);
    ctx.moveTo(0, -10); ctx.lineTo(0, 10);
    ctx.stroke();
    ctx.fillStyle = '#e11d48';
    ctx.beginPath();
    ctx.arc(0, 0, 2.2, 0, Math.PI * 2);
    ctx.fill();
  } else if (pu.kind === 'triple') {
    // 3 diverging shells (Shotgun / Triple)
    ctx.strokeStyle = '#0284c7';
    ctx.fillStyle = '#0284c7';
    ctx.lineWidth = 2;
    for (const ang of [-0.4, 0, 0.4]) {
      ctx.save();
      ctx.rotate(ang);
      ctx.beginPath();
      ctx.moveTo(-6, 5);
      ctx.lineTo(4, -5);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(5, -6, 2, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  } else if (pu.kind === 'frag') {
    // Classic black bomb with lit orange spark fuse (Đạn nổ / Frag)
    ctx.fillStyle = '#0f172a';
    ctx.beginPath();
    ctx.arc(-1, 2, 7.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#475569';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(3, -4);
    ctx.quadraticCurveTo(6, -9, 9, -8);
    ctx.stroke();
    ctx.fillStyle = '#f97316';
    ctx.beginPath();
    ctx.arc(9, -8, 2.6, 0, Math.PI * 2);
    ctx.fill();
  } else if (pu.kind === 'homing') {
    // Pointed AZ Tank / Tank Trouble rocket with red nose cone & swept fins
    ctx.save();
    ctx.rotate(-Math.PI / 4);
    ctx.fillStyle = '#334155';
    ctx.fillRect(-6, -3, 10, 6);
    ctx.fillStyle = '#e11d48';
    ctx.beginPath();
    ctx.moveTo(10, 0);
    ctx.lineTo(4, -3.5);
    ctx.lineTo(4, 3.5);
    ctx.closePath();
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(-4, -3); ctx.lineTo(-9, -6.5); ctx.lineTo(-7, -2);
    ctx.lineTo(-7, 2); ctx.lineTo(-9, 6.5); ctx.lineTo(-4, 3);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  } else if (pu.kind === 'gatling') {
    // Rotary 4-barrel minigun icon
    ctx.fillStyle = '#334155';
    ctx.fillRect(-9, -4, 7, 8);
    ctx.strokeStyle = '#ca8a04';
    ctx.lineWidth = 1.6;
    for (const dy of [-3.5, -1.2, 1.2, 3.5]) {
      ctx.beginPath();
      ctx.moveTo(-2, dy);
      ctx.lineTo(9, dy);
      ctx.stroke();
    }
    ctx.fillStyle = '#1e293b';
    ctx.fillRect(6, -5, 2.5, 10);
  } else if (pu.kind === 'mine') {
    // Spiky circular landmine (Booby Trap / Mìn nổ)
    ctx.strokeStyle = '#1e293b';
    ctx.fillStyle = '#1e293b';
    ctx.lineWidth = 1.8;
    for (let k = 0; k < 8; k++) {
      const a = (Math.PI * 2 * k) / 8;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(Math.cos(a) * 9.5, Math.sin(a) * 9.5);
      ctx.stroke();
    }
    ctx.beginPath();
    ctx.arc(0, 0, 5.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#ef4444';
    ctx.beginPath();
    ctx.arc(0, 0, 2, 0, Math.PI * 2);
    ctx.fill();
  } else if (pu.kind === 'shield') {
    // Cyan energy shield
    ctx.strokeStyle = '#0ea5e9';
    ctx.fillStyle = 'rgba(14, 165, 233, 0.22)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(0, -9);
    ctx.lineTo(8, -5);
    ctx.quadraticCurveTo(8, 5, 0, 10);
    ctx.quadraticCurveTo(-8, 5, -8, -5);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  }

  ctx.restore();
}

function raySegmentHit(ox, oy, dx, dy, rect) {
  const invX = dx !== 0 ? 1 / dx : 1e12;
  const invY = dy !== 0 ? 1 / dy : 1e12;
  const t1 = (rect.x - ox) * invX;
  const t2 = (rect.x + rect.w - ox) * invX;
  const t3 = (rect.y - oy) * invY;
  const t4 = (rect.y + rect.h - oy) * invY;

  const tminX = Math.min(t1, t2);
  const tmaxX = Math.max(t1, t2);
  const tminY = Math.min(t3, t4);
  const tmaxY = Math.max(t3, t4);

  const tEnter = Math.max(tminX, tminY);
  const tExit = Math.min(tmaxX, tmaxY);

  if (tExit < 0 || tEnter > tExit || tEnter < 0.001) return null;
  let nx = 0;
  let ny = 0;
  if (tminX > tminY) nx = dx > 0 ? -1 : 1;
  else ny = dy > 0 ? -1 : 1;
  return { t: tEnter, nx, ny };
}

function raycastWalls(ox, oy, dx, dy, walls, maxDist = 2000) {
  let bestT = maxDist;
  let bestHit = null;
  for (const w of walls) {
    const hit = raySegmentHit(ox, oy, dx, dy, w);
    if (hit && hit.t < bestT) {
      bestT = hit.t;
      bestHit = hit;
    }
  }
  return bestHit;
}

function computeLaserPreview(x, y, angle, maze) {
  const BARREL_LEN = 20;
  const BULLET_R = 4;
  const dirX = Math.cos(angle);
  const dirY = Math.sin(angle);

  // Match server barrelWallHit check with expanded wall rects
  let bestHit = null;
  let bestT = BARREL_LEN + BULLET_R;
  for (const w of maze.walls) {
    const exp = { x: w.x - BULLET_R, y: w.y - BULLET_R, w: w.w + BULLET_R * 2, h: w.h + BULLET_R * 2 };
    const hit = raySegmentHit(x, y, dirX, dirY, exp);
    if (hit && hit.t < bestT) {
      bestT = hit.t;
      bestHit = hit;
    }
  }

  const spawnDist = bestHit ? Math.max(0, bestHit.t - 0.5) : BARREL_LEN;
  let cx = x + dirX * spawnDist;
  let cy = y + dirY * spawnDist;
  let dx = dirX;
  let dy = dirY;
  if (bestHit) {
    const dot = dirX * bestHit.nx + dirY * bestHit.ny;
    if (dot < 0) {
      dx = dirX - 2 * dot * bestHit.nx;
      dy = dirY - 2 * dot * bestHit.ny;
    }
  }

  const points = [{ x: cx, y: cy }];
  let remaining = 1800;
  for (let bounce = 0; bounce < 8 && remaining > 0; bounce++) {
    const hit = raycastWalls(cx, cy, dx, dy, maze.walls, remaining);
    const segLen = hit ? Math.min(remaining, hit.t) : remaining;
    const nx = cx + dx * segLen;
    const ny = cy + dy * segLen;
    points.push({ x: nx, y: ny });
    remaining -= segLen;
    if (!hit || remaining <= 0) break;
    cx = nx + hit.nx * 1.5;
    cy = ny + hit.ny * 1.5;
    const dot = dx * hit.nx + dy * hit.ny;
    dx = dx - 2 * dot * hit.nx;
    dy = dy - 2 * dot * hit.ny;
  }
  return points;
}

function drawHomingMissile(b, now, targetColor) {
  const ang = b.angle || 0;
  const accent = targetColor || '#64748b';
  ctx.save();
  ctx.translate(b.x, b.y);
  ctx.rotate(ang);

  // Exhaust glow matching target tank color when locked & tracking
  if (b.locked) {
    const flicker = 5 + Math.sin(now * 0.06) * 2.5;
    ctx.fillStyle = accent;
    ctx.beginPath();
    ctx.moveTo(-7, -2.6);
    ctx.lineTo(-7 - flicker, 0);
    ctx.lineTo(-7, 2.6);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.globalAlpha = 0.65;
    ctx.beginPath();
    ctx.moveTo(-7, -1.2);
    ctx.lineTo(-7 - flicker * 0.55, 0);
    ctx.lineTo(-7, 1.2);
    ctx.closePath();
    ctx.fill();
    ctx.globalAlpha = 1;
  }

  // Swept tail fins matching target accent
  ctx.fillStyle = accent;
  ctx.beginPath();
  ctx.moveTo(-4, -3);
  ctx.lineTo(-9, -6.5);
  ctx.lineTo(-7, -2);
  ctx.lineTo(-7, 2);
  ctx.lineTo(-9, 6.5);
  ctx.lineTo(-4, 3);
  ctx.closePath();
  ctx.fill();

  // Metallic missile body
  ctx.fillStyle = '#1e293b';
  ctx.fillRect(-7, -3, 12, 6);
  ctx.fillStyle = '#cbd5e1';
  ctx.fillRect(-4, -1.5, 8, 3);

  // Pointed warhead nose cone matching target accent
  ctx.fillStyle = accent;
  ctx.beginPath();
  ctx.moveTo(11, 0);
  ctx.lineTo(5, -3.5);
  ctx.lineTo(5, 3.5);
  ctx.closePath();
  ctx.fill();

  ctx.restore();
}

function drawTank(p, rx, ry, rAngle, isTargeted, now) {
  ctx.save();
  ctx.translate(rx, ry);
  ctx.rotate(rAngle);

  // Treads
  ctx.fillStyle = '#1e293b';
  ctx.fillRect(-14, -15, 28, 6);
  ctx.fillRect(-14, 9, 28, 6);

  // Hull
  ctx.fillStyle = p.color.body;
  ctx.strokeStyle = p.color.dark;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.roundRect(-12, -10, 24, 20, 4);
  ctx.fill();
  ctx.stroke();

  // Barrel (20px from center, matching server BARREL_LEN)
  ctx.fillStyle = '#334155';
  ctx.fillRect(4, -3, 16, 6);

  // Turret cap
  ctx.fillStyle = p.color.dark;
  ctx.beginPath();
  ctx.arc(0, 0, 7, 0, Math.PI * 2);
  ctx.fill();

  ctx.restore();

  // Name tag
  ctx.fillStyle = '#0f172a';
  ctx.font = '600 11px Segoe UI, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText(p.name, rx, ry - 21);

  // Energy shield bubble
  if (p.shielded) {
    ctx.save();
    ctx.strokeStyle = '#0ea5e9';
    ctx.fillStyle = 'rgba(56, 189, 248, 0.16)';
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.arc(rx, ry, 21, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }

  // Target-lock reticle when chased by a homing missile
  if (isTargeted) {
    ctx.save();
    const pulse = 22 + Math.sin(now * 0.015) * 2.5;
    ctx.strokeStyle = 'rgba(239, 68, 68, 0.85)';
    ctx.lineWidth = 1.8;
    ctx.setLineDash([4, 3]);
    ctx.beginPath();
    ctx.arc(rx, ry, pulse, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }

  // Multi-bounce predicted laser aiming sight (8 bounces, 1800px)
  if (p.weapon === 'laser' && currentMaze) {
    const pts = computeLaserPreview(rx, ry, rAngle, currentMaze);
    ctx.save();
    ctx.strokeStyle = p.id === myId ? 'rgba(225, 29, 72, 0.78)' : 'rgba(225, 29, 72, 0.35)';
    ctx.lineWidth = p.id === myId ? 1.8 : 1.2;
    ctx.setLineDash([7, 5]);
    ctx.beginPath();
    pts.forEach((pt, idx) => {
      if (idx === 0) ctx.moveTo(pt.x, pt.y);
      else ctx.lineTo(pt.x, pt.y);
    });
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = p.id === myId ? 'rgba(225, 29, 72, 0.85)' : 'rgba(225, 29, 72, 0.45)';
    for (let i = 1; i < pts.length; i++) {
      ctx.beginPath();
      ctx.arc(pts[i].x, pts[i].y, 2.5, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }
}

let lastFrame = performance.now();
function render(now) {
  const dt = Math.min(0.05, (now - lastFrame) / 1000);
  lastFrame = now;

  ctx.clearRect(0, 0, canvas.width, canvas.height);

  if (currentMaze) {
    // Subtle floor grid
    ctx.strokeStyle = '#e2e8f0';
    ctx.lineWidth = 1;
    for (let x = 0; x <= currentMaze.width; x += currentMaze.cellSize) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, currentMaze.height);
      ctx.stroke();
    }
    for (let y = 0; y <= currentMaze.height; y += currentMaze.cellSize) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(currentMaze.width, y);
      ctx.stroke();
    }

    // Fading tank tread marks
    for (let i = treadMarks.length - 1; i >= 0; i--) {
      const tm = treadMarks[i];
      tm.life -= dt;
      if (tm.life <= 0) {
        treadMarks.splice(i, 1);
        continue;
      }
      ctx.save();
      ctx.translate(tm.x, tm.y);
      ctx.rotate(tm.angle);
      ctx.fillStyle = `rgba(100, 116, 139, ${Math.min(0.22, tm.life * 0.14)})`;
      ctx.fillRect(-2, -13, 3, 4);
      ctx.fillRect(-2, 9, 3, 4);
      ctx.restore();
    }

    // Powerups
    if (latestSnapshot) {
      for (const pu of latestSnapshot.powerups) {
        drawPowerupCrate(pu);
      }

      // Mines
      if (latestSnapshot.mines) {
        for (const m of latestSnapshot.mines) {
          if (m.armed && m.ownerId !== myId) continue; // Armed mines are hidden to enemies
          ctx.save();
          ctx.translate(m.x, m.y);
          ctx.fillStyle = m.armed ? 'rgba(239, 68, 68, 0.5)' : '#ef4444';
          ctx.beginPath();
          ctx.arc(0, 0, 6, 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
        }
      }

      // Collect locked homing target IDs
      const targetedIds = new Set();
      for (const b of latestSnapshot.bullets) {
        if (b.kind === 'homing' && b.locked && b.targetId) {
          targetedIds.add(b.targetId);
        }
      }

      // Smoothly interpolated tanks
      const alpha = Math.min(1, dt * 22);
      for (const p of latestSnapshot.players) {
        if (!p.alive) {
          renderState.delete(p.id);
          continue;
        }
        let rs = renderState.get(p.id);
        if (!rs || Math.hypot(p.x - rs.x, p.y - rs.y) > 90) {
          rs = { x: p.x, y: p.y, angle: p.angle, lastTreadX: p.x, lastTreadY: p.y };
          renderState.set(p.id, rs);
        } else {
          rs.x += (p.x - rs.x) * alpha;
          rs.y += (p.y - rs.y) * alpha;
          let da = p.angle - rs.angle;
          while (da > Math.PI) da -= Math.PI * 2;
          while (da < -Math.PI) da += Math.PI * 2;
          rs.angle += da * alpha;
        }
        if (Math.hypot(rs.x - rs.lastTreadX, rs.y - rs.lastTreadY) > 10) {
          treadMarks.push({ x: rs.x, y: rs.y, angle: rs.angle, life: 2.0 });
          if (treadMarks.length > 180) treadMarks.shift();
          rs.lastTreadX = rs.x;
          rs.lastTreadY = rs.y;
        }
        drawTank(p, rs.x, rs.y, rs.angle, targetedIds.has(p.id), now);
      }

      // Bullets & Homing Missiles
      for (const b of latestSnapshot.bullets) {
        if (b.kind === 'homing') {
          const targetTank = (b.locked && b.targetId)
            ? latestSnapshot.players.find((p) => p.id === b.targetId)
            : null;
          const targetColor = b.targetColor || (targetTank ? targetTank.color.body : null);
          const trailColor = targetColor || '#94a3b8';
          drawHomingMissile(b, now, targetColor);
          const ang = b.angle || 0;
          particles.push({
            x: b.x - Math.cos(ang) * 10,
            y: b.y - Math.sin(ang) * 10,
            vx: -Math.cos(ang) * 14 + (Math.random() - 0.5) * 16,
            vy: -Math.sin(ang) * 14 + (Math.random() - 0.5) * 16,
            r: b.locked ? 4.8 + Math.random() * 2.2 : 2.6,
            color: trailColor,
            life: 0.72,
            maxLife: 0.72,
            smoke: true,
          });
          continue;
        }
        ctx.fillStyle = b.kind === 'frag' ? '#0f172a' : b.kind === 'gatling' ? '#ca8a04' : '#0f172a';
        ctx.beginPath();
        ctx.arc(b.x, b.y, b.r, 0, Math.PI * 2);
        ctx.fill();
        if (b.kind === 'frag') {
          ctx.fillStyle = '#f97316';
          ctx.beginPath();
          ctx.arc(b.x + 3, b.y - 4, 2.5, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }

    // Muzzle flashes
    for (let i = muzzleFlashes.length - 1; i >= 0; i--) {
      const mf = muzzleFlashes[i];
      mf.life -= dt;
      if (mf.life <= 0) {
        muzzleFlashes.splice(i, 1);
        continue;
      }
      ctx.save();
      ctx.globalAlpha = Math.min(1, mf.life * 12);
      ctx.fillStyle = '#fde047';
      ctx.beginPath();
      ctx.arc(mf.x, mf.y, 7, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    // Explosion shockwave rings
    for (let i = shockRings.length - 1; i >= 0; i--) {
      const sr = shockRings[i];
      sr.life -= dt;
      if (sr.life <= 0) {
        shockRings.splice(i, 1);
        continue;
      }
      const prog = 1 - sr.life / 0.35;
      const curR = sr.r + (sr.maxR - sr.r) * prog;
      ctx.save();
      ctx.globalAlpha = Math.max(0, (1 - prog) * 0.75);
      ctx.strokeStyle = sr.color;
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(sr.x, sr.y, curR, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    // Laser beams
    for (let i = laserBeams.length - 1; i >= 0; i--) {
      const beam = laserBeams[i];
      beam.life -= dt;
      if (beam.life <= 0) {
        laserBeams.splice(i, 1);
        continue;
      }
      ctx.save();
      ctx.globalAlpha = Math.min(1, beam.life * 3);
      ctx.strokeStyle = beam.color || '#f43f5e';
      ctx.lineWidth = 4;
      ctx.beginPath();
      beam.points.forEach((pt, idx) => {
        if (idx === 0) ctx.moveTo(pt.x, pt.y);
        else ctx.lineTo(pt.x, pt.y);
      });
      ctx.stroke();
      ctx.restore();
    }

    // Particles
    for (let i = particles.length - 1; i >= 0; i--) {
      const pt = particles[i];
      pt.life -= dt;
      if (pt.life <= 0) {
        particles.splice(i, 1);
        continue;
      }
      pt.x += pt.vx * dt;
      pt.y += pt.vy * dt;
      if (pt.smoke) pt.r += dt * 4;
      ctx.save();
      ctx.globalAlpha = pt.smoke
        ? Math.max(0, (pt.life / (pt.maxLife || 0.72)) * 0.85)
        : Math.max(0, pt.life * 1.5);
      ctx.fillStyle = pt.color;
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, pt.r, 0, Math.PI * 2);
      ctx.fill();
      if (pt.smoke) {
        ctx.strokeStyle = 'rgba(15, 23, 42, 0.25)';
        ctx.lineWidth = 0.8;
        ctx.stroke();
      }
      ctx.restore();
    }

    // Maze walls
    ctx.fillStyle = '#334155';
    for (const w of currentMaze.walls) {
      ctx.fillRect(w.x, w.y, w.w, w.h);
    }

    // Round end winner banner
    if (latestSnapshot && latestSnapshot.state === 'round_end' && latestSnapshot.roundWinner) {
      ctx.save();
      ctx.fillStyle = 'rgba(15, 23, 42, 0.78)';
      ctx.beginPath();
      ctx.roundRect(canvas.width / 2 - 190, canvas.height / 2 - 36, 380, 72, 14);
      ctx.fill();
      ctx.strokeStyle = latestSnapshot.roundWinner.color || '#38bdf8';
      ctx.lineWidth = 2.5;
      ctx.stroke();

      ctx.fillStyle = '#f8fafc';
      ctx.font = 'bold 20px Segoe UI, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      const label = latestSnapshot.roundWinner.name === 'Hòa nhau!'
        ? '💥 Hòa nhau! Đang tạo ván mới...'
        : `🏆 ${latestSnapshot.roundWinner.name} thắng ván!`;
      ctx.fillText(label, canvas.width / 2, canvas.height / 2);
      ctx.restore();
    }
  }

  requestAnimationFrame(render);
}
requestAnimationFrame(render);

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

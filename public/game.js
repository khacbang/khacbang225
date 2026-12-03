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
const startGameBtn = document.getElementById('startGameBtn');
const lobbyPlayers = document.getElementById('lobbyPlayers');

const hudRoomCode = document.getElementById('hudRoomCode');
const roundBadge = document.getElementById('roundBadge');
const weaponBadge = document.getElementById('weaponBadge');
const scoreboard = document.getElementById('scoreboard');
const hudAddBotBtn = document.getElementById('hudAddBotBtn');
const killFeed = document.getElementById('killFeed');
const soundToggle = document.getElementById('soundToggle');

const canvas = document.getElementById('gameCanvas');
const ctx = canvas.getContext('2d');

let myId = null;
let myRoomCode = null;
let isHost = false;
let currentMaze = null;
let latestSnapshot = null;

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
hudAddBotBtn.addEventListener('click', () => socket.emit('add_bot'));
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
  addBotBtn.classList.toggle('hidden', !isHost || data.players.length >= 6);
  startGameBtn.classList.toggle('hidden', !isHost);
  hudAddBotBtn.classList.toggle('hidden', !isHost || data.players.length >= 6);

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
  lobbyView.classList.add('hidden');
  gameView.classList.remove('hidden');
});

const WEAPON_LABELS = {
  normal: 'Đạn thường',
  laser: '🎯 Laser (có tia ngắm)',
  triple: '🔱 3 Tia',
  frag: '💣 Đạn nổ (bấm Space lần 2 để kích nổ)',
  homing: '🚀 Tên lửa đuổi',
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

  // Handle events (sound + particles + kill feed)
  for (const ev of snap.events) {
    if (ev.type === 'shoot') {
      playTone(360, 0.07, 'square', 0.04);
    } else if (ev.type === 'bounce') {
      playTone(640, 0.03, 'triangle', 0.025);
    } else if (ev.type === 'powerup') {
      playTone(880, 0.12, 'sine', 0.06);
    } else if (ev.type === 'laser') {
      playTone(960, 0.18, 'sawtooth', 0.07);
      laserBeams.push({ points: ev.points, color: ev.color, life: 0.35 });
    } else if (ev.type === 'explosion') {
      playTone(110, 0.28, 'sawtooth', 0.09);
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
    // Finned homing rocket
    ctx.save();
    ctx.rotate(-Math.PI / 4);
    ctx.fillStyle = '#7e22ce';
    ctx.beginPath();
    ctx.moveTo(9, 0);
    ctx.lineTo(-4, -4);
    ctx.lineTo(-4, 4);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = '#ef4444';
    ctx.beginPath();
    ctx.moveTo(-4, -4); ctx.lineTo(-8, -7); ctx.lineTo(-6, 0);
    ctx.lineTo(-8, 7); ctx.lineTo(-4, 4);
    ctx.fill();
    ctx.restore();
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

function drawTank(p) {
  ctx.save();
  ctx.translate(p.x, p.y);
  ctx.rotate(p.angle);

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

  // Barrel
  ctx.fillStyle = '#334155';
  ctx.fillRect(4, -3, 18, 6);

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
  ctx.fillText(p.name, p.x, p.y - 21);

  // Energy shield bubble
  if (p.shielded) {
    ctx.save();
    ctx.strokeStyle = '#0ea5e9';
    ctx.fillStyle = 'rgba(56, 189, 248, 0.16)';
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.arc(p.x, p.y, 21, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }

  // Dotted laser aiming sight for local player holding Laser
  if (p.id === myId && p.weapon === 'laser') {
    ctx.save();
    ctx.strokeStyle = 'rgba(225, 29, 72, 0.55)';
    ctx.lineWidth = 1.5;
    ctx.setLineDash([5, 5]);
    ctx.beginPath();
    ctx.moveTo(p.x + Math.cos(p.angle) * 23, p.y + Math.sin(p.angle) * 23);
    ctx.lineTo(p.x + Math.cos(p.angle) * 260, p.y + Math.sin(p.angle) * 260);
    ctx.stroke();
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

      // Tanks
      for (const p of latestSnapshot.players) {
        if (p.alive) drawTank(p);
      }

      // Bullets
      for (const b of latestSnapshot.bullets) {
        ctx.fillStyle = b.kind === 'frag' ? '#0f172a' : b.kind === 'homing' ? '#9333ea' : '#0f172a';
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
      ctx.save();
      ctx.globalAlpha = Math.max(0, pt.life * 1.5);
      ctx.fillStyle = pt.color;
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, pt.r, 0, Math.PI * 2);
      ctx.fill();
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

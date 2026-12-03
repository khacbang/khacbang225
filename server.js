const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const path = require('path');
const { generateMaze } = require('./maze');

const app = express();
const server = http.createServer(app);
const io = new Server(server);

app.use(express.static(path.join(__dirname, 'public')));

const PORT = process.env.PORT || 3000;
const TICK_RATE = 60;
const DT = 1 / TICK_RATE;

const TANK_RADIUS = 15;
const TANK_SPEED = 168;
const TANK_REV_SPEED = 112;
const TANK_TURN_SPEED = 3.5;

const BULLET_RADIUS = 4;
const BULLET_SPEED = 330;
const BULLET_LIFETIME = 8.0;
const MAX_BULLETS_PER_TANK = 5;

const TANK_COLORS = [
  { body: '#38bdf8', dark: '#0284c7', name: 'Xanh Dương' },
  { body: '#f43f5e', dark: '#be123c', name: 'Đỏ' },
  { body: '#4ade80', dark: '#15803d', name: 'Xanh Lá' },
  { body: '#facc15', dark: '#a16207', name: 'Vàng' },
  { body: '#c084fc', dark: '#7e22ce', name: 'Tím' },
  { body: '#fb923c', dark: '#c2410c', name: 'Cam' },
];

const POWERUP_TYPES = ['laser', 'triple', 'frag', 'homing', 'mine', 'shield'];

const rooms = new Map();

function makeRoomCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = '';
  for (let i = 0; i < 4; i++) code += chars[Math.floor(Math.random() * chars.length)];
  return rooms.has(code) ? makeRoomCode() : code;
}

function resolveCircleRect(cx, cy, r, rect) {
  const closestX = Math.max(rect.x, Math.min(cx, rect.x + rect.w));
  const closestY = Math.max(rect.y, Math.min(cy, rect.y + rect.h));
  const dx = cx - closestX;
  const dy = cy - closestY;
  const distSq = dx * dx + dy * dy;

  if (distSq >= r * r) return null;

  const dist = Math.sqrt(distSq);
  if (dist > 0.0001) {
    const overlap = r - dist;
    return { nx: dx / dist, ny: dy / dist, overlap };
  }
  // Center is inside rect: push out along shallowest axis
  const left = cx - rect.x;
  const right = rect.x + rect.w - cx;
  const top = cy - rect.y;
  const bottom = rect.y + rect.h - cy;
  const minPen = Math.min(left, right, top, bottom);
  if (minPen === left) return { nx: -1, ny: 0, overlap: left + r };
  if (minPen === right) return { nx: 1, ny: 0, overlap: right + r };
  if (minPen === top) return { nx: 0, ny: -1, overlap: top + r };
  return { nx: 0, ny: 1, overlap: bottom + r };
}

function getSpawnCellPositions(maze, count) {
  const cells = [];
  for (let r = 0; r < maze.rows; r++) {
    for (let c = 0; c < maze.cols; c++) {
      cells.push({
        x: c * maze.cellSize + maze.cellSize / 2,
        y: r * maze.cellSize + maze.cellSize / 2,
      });
    }
  }
  // Pick well-separated cells
  const chosen = [];
  for (let i = 0; i < count; i++) {
    let best = cells[Math.floor(Math.random() * cells.length)];
    let bestMinDist = -1;
    for (let k = 0; k < 25; k++) {
      const cand = cells[Math.floor(Math.random() * cells.length)];
      let minDist = Infinity;
      for (const p of chosen) {
        minDist = Math.min(minDist, Math.hypot(cand.x - p.x, cand.y - p.y));
      }
      if (chosen.length === 0 || minDist > bestMinDist) {
        best = cand;
        bestMinDist = minDist;
      }
    }
    chosen.push(best);
  }
  return chosen;
}

function raySegmentHit(ox, oy, dx, dy, rect) {
  // Slab method for ray vs AABB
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
  if (tminX > tminY) {
    nx = dx > 0 ? -1 : 1;
  } else {
    ny = dy > 0 ? -1 : 1;
  }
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

function pointToSegmentDist(px, py, x1, y1, x2, y2) {
  const vx = x2 - x1;
  const vy = y2 - y1;
  const lenSq = vx * vx + vy * vy;
  if (lenSq === 0) return Math.hypot(px - x1, py - y1);
  let t = ((px - x1) * vx + (py - y1) * vy) / lenSq;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - (x1 + t * vx), py - (y1 + t * vy));
}

function createRoom(hostId, hostName) {
  const code = makeRoomCode();
  const room = {
    code,
    hostId,
    state: 'lobby', // 'lobby' | 'playing' | 'round_end'
    maze: generateMaze(),
    players: [],
    bullets: [],
    mines: [],
    powerups: [],
    events: [],
    roundTimer: 0,
    roundNumber: 0,
    roundWinner: null,
    powerupTimer: 4,
    nextId: 1,
    botCounter: 1,
  };
  addPlayerToRoom(room, hostId, hostName || 'Người chơi 1', false);
  rooms.set(code, room);
  return room;
}

function addPlayerToRoom(room, id, name, isBot) {
  const usedColors = new Set(room.players.map((p) => p.colorIdx));
  let colorIdx = 0;
  while (usedColors.has(colorIdx) && colorIdx < TANK_COLORS.length) colorIdx++;
  colorIdx = colorIdx % TANK_COLORS.length;

  const player = {
    id,
    name: name.slice(0, 16),
    isBot,
    colorIdx,
    color: TANK_COLORS[colorIdx],
    x: 100,
    y: 100,
    angle: 0,
    alive: false,
    score: 0,
    kills: 0,
    weapon: 'normal', // 'normal' | 'laser' | 'triple' | 'frag' | 'homing' | 'mine' | 'shield'
    ammo: 0,
    shieldTimer: 0,
    cooldown: 0,
    input: { up: false, down: false, left: false, right: false, shoot: false },
    botState: { turnDir: 0, timer: 0, stuckTimer: 0, lastX: 0, lastY: 0 },
  };
  room.players.push(player);
  return player;
}

function startRound(room) {
  room.maze = generateMaze();
  room.bullets = [];
  room.mines = [];
  room.powerups = [];
  room.powerupTimer = 5;
  room.state = 'playing';
  room.roundTimer = 0;
  room.roundNumber += 1;
  room.roundWinner = null;

  const spawns = getSpawnCellPositions(room.maze, room.players.length);
  room.players.forEach((p, idx) => {
    p.x = spawns[idx].x;
    p.y = spawns[idx].y;
    p.angle = Math.random() * Math.PI * 2;
    p.alive = true;
    p.weapon = 'normal';
    p.ammo = 0;
    p.shieldTimer = 0;
    p.cooldown = 0.35;
    p.input = { up: false, down: false, left: false, right: false, shoot: false };
  });
}

function fireWeapon(room, tank) {
  if (!tank.alive || tank.cooldown > 0) return;

  const barrelLen = TANK_RADIUS + 8;
  const dirX = Math.cos(tank.angle);
  const dirY = Math.sin(tank.angle);
  const barrelWallHit = raycastWalls(tank.x, tank.y, dirX, dirY, room.maze.walls, barrelLen + BULLET_RADIUS);
  const spawnDist = barrelWallHit ? Math.max(0, barrelWallHit.t - BULLET_RADIUS - 0.5) : barrelLen;
  const mx = tank.x + dirX * spawnDist;
  const my = tank.y + dirY * spawnDist;

  // If barrel is pressed into a wall, reflect initial shot angle off the wall normal
  let fireAngle = tank.angle;
  if (barrelWallHit) {
    const dot = dirX * barrelWallHit.nx + dirY * barrelWallHit.ny;
    if (dot < 0) {
      fireAngle = Math.atan2(dirY - 2 * dot * barrelWallHit.ny, dirX - 2 * dot * barrelWallHit.nx);
    }
  }

  if (tank.weapon === 'laser') {
    tank.cooldown = 0.4;
    tank.weapon = 'normal';
    const points = [{ x: mx, y: my }];
    let cx = mx;
    let cy = my;
    let dx = Math.cos(fireAngle);
    let dy = Math.sin(fireAngle);

    for (let bounce = 0; bounce < 5; bounce++) {
      const hit = raycastWalls(cx, cy, dx, dy, room.maze.walls, 1800);
      const nx = hit ? cx + dx * hit.t : cx + dx * 1800;
      const ny = hit ? cy + dy * hit.t : cy + dy * 1800;
      points.push({ x: nx, y: ny });

      // Check tank hits along segment
      for (const target of room.players) {
        if (!target.alive) continue;
        if (bounce === 0 && target.id === tank.id) continue;
        const d = pointToSegmentDist(target.x, target.y, cx, cy, nx, ny);
        if (d <= TANK_RADIUS + 3) {
          killTank(room, target, tank);
        }
      }

      if (!hit) break;
      cx = nx + hit.nx * 1.5;
      cy = ny + hit.ny * 1.5;
      const dot = dx * hit.nx + dy * hit.ny;
      dx = dx - 2 * dot * hit.nx;
      dy = dy - 2 * dot * hit.ny;
    }

    room.events.push({ type: 'laser', points, color: tank.color.body });
    return;
  }

  const ownedBullets = room.bullets.filter((b) => b.ownerId === tank.id).length;
  if (tank.weapon === 'normal' && ownedBullets >= MAX_BULLETS_PER_TANK) return;

  const initialBounces = barrelWallHit ? 1 : 0;

  if (tank.weapon === 'triple') {
    tank.cooldown = 0.28;
    tank.ammo--;
    if (tank.ammo <= 0) tank.weapon = 'normal';
    for (const offset of [-0.22, 0, 0.22]) {
      spawnBullet(room, tank, mx, my, fireAngle + offset, 'normal', BULLET_SPEED, 6.0, initialBounces);
    }
    room.events.push({ type: 'shoot', x: mx, y: my });
    return;
  }

  if (tank.weapon === 'frag') {
    tank.cooldown = 0.4;
    tank.weapon = 'normal';
    spawnBullet(room, tank, mx, my, fireAngle, 'frag', 260, 1.5, initialBounces);
    room.events.push({ type: 'shoot', x: mx, y: my });
    return;
  }

  if (tank.weapon === 'homing') {
    tank.cooldown = 0.4;
    tank.weapon = 'normal';
    spawnBullet(room, tank, mx, my, fireAngle, 'homing', 255, 7.5, initialBounces);
    room.events.push({ type: 'shoot', x: mx, y: my });
    return;
  }

  // Manual detonation if tank already has an active frag bomb in flight
  const activeFragIdx = room.bullets.findIndex((b) => b.ownerId === tank.id && b.kind === 'frag' && b.age > 0.12);
  if (activeFragIdx !== -1) {
    const fragB = room.bullets[activeFragIdx];
    room.bullets.splice(activeFragIdx, 1);
    detonateFrag(room, fragB);
    tank.cooldown = 0.2;
    return;
  }

  if (tank.weapon === 'mine') {
    tank.cooldown = 0.35;
    tank.weapon = 'normal';
    const backX = tank.x - Math.cos(tank.angle) * (TANK_RADIUS + 8);
    const backY = tank.y - Math.sin(tank.angle) * (TANK_RADIUS + 8);
    room.mines.push({
      id: room.nextId++,
      ownerId: tank.id,
      color: tank.color.body,
      x: backX,
      y: backY,
      armTimer: 0.8,
    });
    room.events.push({ type: 'powerup', x: backX, y: backY, kind: 'mine' });
    return;
  }

  // Normal shot
  tank.cooldown = 0.16;
  spawnBullet(room, tank, mx, my, fireAngle, 'normal', BULLET_SPEED, BULLET_LIFETIME, initialBounces);
  room.events.push({ type: 'shoot', x: mx, y: my });
}

function spawnBullet(room, tank, x, y, angle, kind, speed, life, initialBounces = 0) {
  room.bullets.push({
    id: room.nextId++,
    ownerId: tank.id,
    color: tank.color.body,
    kind,
    x,
    y,
    vx: Math.cos(angle) * speed,
    vy: Math.sin(angle) * speed,
    radius: kind === 'frag' ? 6 : BULLET_RADIUS,
    life,
    age: 0,
    bounces: initialBounces,
  });
}

function detonateFrag(room, b) {
  const owner = room.players.find((p) => p.id === b.ownerId) || { id: b.ownerId, color: { body: b.color } };
  // Area blast damage (46px radius)
  for (const p of room.players) {
    if (!p.alive) continue;
    if (Math.hypot(p.x - b.x, p.y - b.y) <= 46) {
      killTank(room, p, owner);
    }
  }
  // Scatter 10 shrapnel pieces
  for (let k = 0; k < 10; k++) {
    const ang = (Math.PI * 2 * k) / 10;
    spawnBullet(room, owner, b.x, b.y, ang, 'normal', 295, 2.2);
  }
  room.events.push({ type: 'explosion', x: b.x, y: b.y, color: '#fb923c', small: false });
}

function killTank(room, victim, killer) {
  if (!victim.alive) return;
  if (victim.shieldTimer > 0) return;
  victim.alive = false;
  if (killer && killer.id !== victim.id) {
    killer.kills += 1;
  }
  room.events.push({
    type: 'explosion',
    x: victim.x,
    y: victim.y,
    color: victim.color.body,
    victimName: victim.name,
    killerName: killer ? (killer.id === victim.id ? 'Tự bắn' : killer.name) : '',
  });
}

function updateBotAI(room, bot) {
  if (!bot.alive) return;
  const bs = bot.botState;
  bs.timer -= DT;

  const frontHit = raycastWalls(bot.x, bot.y, Math.cos(bot.angle), Math.sin(bot.angle), room.maze.walls, 95);
  const leftHit = raycastWalls(bot.x, bot.y, Math.cos(bot.angle - 0.65), Math.sin(bot.angle - 0.65), room.maze.walls, 80);
  const rightHit = raycastWalls(bot.x, bot.y, Math.cos(bot.angle + 0.65), Math.sin(bot.angle + 0.65), room.maze.walls, 80);

  bot.input.up = true;
  bot.input.down = false;
  bot.input.left = false;
  bot.input.right = false;
  bot.input.shoot = false;

  // Find nearest alive enemy
  let target = null;
  let bestDist = Infinity;
  for (const p of room.players) {
    if (p.id === bot.id || !p.alive) continue;
    const d = Math.hypot(p.x - bot.x, p.y - bot.y);
    if (d < bestDist) {
      bestDist = d;
      target = p;
    }
  }

  // Avoid walls first
  if (frontHit && frontHit.t < 46) {
    bot.input.up = false;
    if (!leftHit || (rightHit && leftHit.t > rightHit.t)) {
      bot.input.left = true;
    } else {
      bot.input.right = true;
    }
  } else if (target) {
    const desiredAngle = Math.atan2(target.y - bot.y, target.x - bot.x);
    let diff = desiredAngle - bot.angle;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;

    if (diff > 0.12) bot.input.right = true;
    else if (diff < -0.12) bot.input.left = true;

    // Check line of sight so bot doesn't shoot point-blank into a wall
    const wallDist = frontHit ? frontHit.t : 999;
    if (Math.abs(diff) < 0.25 && wallDist > 42 && Math.random() < 0.08) {
      bot.input.shoot = true;
    }
  } else if (bs.timer <= 0) {
    bs.turnDir = Math.random() < 0.33 ? -1 : Math.random() < 0.5 ? 1 : 0;
    bs.timer = 0.5 + Math.random() * 0.8;
  }

  if (!target || (frontHit && frontHit.t < 75)) {
    if (bs.turnDir < 0) bot.input.left = true;
    if (bs.turnDir > 0) bot.input.right = true;
  }
}

function stepRoom(room) {
  if (room.state === 'lobby') return;

  room.events = [];

  if (room.state === 'playing') {
    // Spawn powerups periodically
    room.powerupTimer -= DT;
    if (room.powerupTimer <= 0 && room.powerups.length < 3) {
      const [pos] = getSpawnCellPositions(room.maze, 1);
      const kind = POWERUP_TYPES[Math.floor(Math.random() * POWERUP_TYPES.length)];
      room.powerups.push({ id: room.nextId++, x: pos.x, y: pos.y, kind });
      room.powerupTimer = 8 + Math.random() * 5;
    }
  }

  // Update tanks
  for (const p of room.players) {
    if (!p.alive) continue;
    if (p.isBot) updateBotAI(room, p);
    if (p.cooldown > 0) p.cooldown = Math.max(0, p.cooldown - DT);
    if (p.shieldTimer > 0) p.shieldTimer = Math.max(0, p.shieldTimer - DT);

    const prevX = p.x;
    const prevY = p.y;
    const prevAngle = p.angle;

    if (p.input.left) p.angle -= TANK_TURN_SPEED * DT;
    if (p.input.right) p.angle += TANK_TURN_SPEED * DT;

    let speed = 0;
    if (p.input.up) speed = TANK_SPEED;
    else if (p.input.down) speed = -TANK_REV_SPEED;

    p.x += Math.cos(p.angle) * speed * DT;
    p.y += Math.sin(p.angle) * speed * DT;

    // Resolve wall collisions (2 passes for corners) with realistic wall friction
    let wallContact = false;
    for (let pass = 0; pass < 2; pass++) {
      for (const w of room.maze.walls) {
        const col = resolveCircleRect(p.x, p.y, TANK_RADIUS, w);
        if (col) {
          wallContact = true;
          p.x += col.nx * col.overlap;
          p.y += col.ny * col.overlap;
        }
      }
    }

    if (wallContact) {
      // Apply heavy wall friction: strong drag & turning resistance when scraping walls
      const dx = p.x - prevX;
      const dy = p.y - prevY;
      const WALL_SLIDE_FACTOR = 0.14;
      p.x = prevX + dx * WALL_SLIDE_FACTOR;
      p.y = prevY + dy * WALL_SLIDE_FACTOR;
      p.angle = prevAngle + (p.angle - prevAngle) * 0.45;
    }

    // Check powerup pickup
    for (let i = room.powerups.length - 1; i >= 0; i--) {
      const pu = room.powerups[i];
      if (Math.hypot(p.x - pu.x, p.y - pu.y) < TANK_RADIUS + 14) {
        if (pu.kind === 'shield') {
          p.shieldTimer = 6.0;
        } else {
          p.weapon = pu.kind;
          p.ammo = pu.kind === 'triple' ? 3 : 1;
        }
        room.events.push({ type: 'powerup', x: pu.x, y: pu.y, kind: pu.kind });
        room.powerups.splice(i, 1);
      }
    }

    if (p.input.shoot) {
      fireWeapon(room, p);
      if (p.weapon === 'normal') p.input.shoot = false; // semi-auto tap feel
    }
  }

  // Update bullets with sub-stepping
  const SUBSTEPS = 4;
  const subDt = DT / SUBSTEPS;

  for (let i = room.bullets.length - 1; i >= 0; i--) {
    const b = room.bullets[i];
    b.age += DT;
    b.life -= DT;

    if (b.kind === 'homing' && b.age > 0.25) {
      let nearest = null;
      let minDist = Infinity;
      for (const p of room.players) {
        if (!p.alive || p.id === b.ownerId) continue;
        const d = Math.hypot(p.x - b.x, p.y - b.y);
        if (d < minDist) {
          minDist = d;
          nearest = p;
        }
      }
      if (nearest) {
        const curAngle = Math.atan2(b.vy, b.vx);
        const speed = Math.hypot(b.vx, b.vy);
        const targetAngle = Math.atan2(nearest.y - b.y, nearest.x - b.x);
        let diff = targetAngle - curAngle;
        while (diff > Math.PI) diff -= Math.PI * 2;
        while (diff < -Math.PI) diff += Math.PI * 2;
        const turn = Math.max(-2.6 * DT, Math.min(2.6 * DT, diff));
        const newAngle = curAngle + turn;
        b.vx = Math.cos(newAngle) * speed;
        b.vy = Math.sin(newAngle) * speed;
      }
    }

    if (b.life <= 0) {
      if (b.kind === 'frag') {
        detonateFrag(room, b);
      }
      room.bullets.splice(i, 1);
      continue;
    }

    let removed = false;
    for (let s = 0; s < SUBSTEPS; s++) {
      b.x += b.vx * subDt;
      b.y += b.vy * subDt;

      for (const w of room.maze.walls) {
        const col = resolveCircleRect(b.x, b.y, b.radius, w);
        if (col) {
          b.x += col.nx * col.overlap;
          b.y += col.ny * col.overlap;
          const dot = b.vx * col.nx + b.vy * col.ny;
          if (dot < 0) {
            b.vx -= 2 * dot * col.nx;
            b.vy -= 2 * dot * col.ny;
            b.bounces++;
            room.events.push({ type: 'bounce', x: b.x, y: b.y });
          }
        }
      }

      for (const p of room.players) {
        if (!p.alive) continue;
        if (p.id === b.ownerId && b.bounces === 0 && b.age < 0.16) continue;
        if (Math.hypot(p.x - b.x, p.y - b.y) <= TANK_RADIUS + b.radius) {
          const killer = room.players.find((pl) => pl.id === b.ownerId);
          killTank(room, p, killer);
          room.bullets.splice(i, 1);
          removed = true;
          break;
        }
      }
      if (removed) break;
    }
  }

  // Update mines
  for (let i = room.mines.length - 1; i >= 0; i--) {
    const m = room.mines[i];
    if (m.armTimer > 0) {
      m.armTimer = Math.max(0, m.armTimer - DT);
      continue;
    }
    let triggered = false;
    for (const p of room.players) {
      if (!p.alive) continue;
      if (Math.hypot(p.x - m.x, p.y - m.y) <= TANK_RADIUS + 10) {
        triggered = true;
        break;
      }
    }
    if (triggered) {
      detonateFrag(room, { x: m.x, y: m.y, ownerId: m.ownerId, color: m.color });
      room.mines.splice(i, 1);
    }
  }

  // Check round end
  if (room.state === 'playing' && room.players.length >= 2) {
    const alivePlayers = room.players.filter((p) => p.alive);
    if (alivePlayers.length <= 1) {
      room.state = 'round_end';
      room.roundTimer = 2.2;
      if (alivePlayers.length === 1) {
        const winner = alivePlayers[0];
        winner.score += 1;
        room.roundWinner = { name: winner.name, color: winner.color.body };
      } else {
        room.roundWinner = { name: 'Hòa nhau!', color: '#94a3b8' };
      }
    }
  } else if (room.state === 'round_end') {
    room.roundTimer -= DT;
    if (room.roundTimer <= 0) {
      startRound(room);
      io.to(room.code).emit('maze', room.maze);
    }
  }

  // Broadcast snapshot
  io.to(room.code).emit('state', {
    state: room.state,
    roundNumber: room.roundNumber,
    roundWinner: room.roundWinner,
    players: room.players.map((p) => ({
      id: p.id,
      name: p.name,
      isBot: p.isBot,
      color: p.color,
      x: Math.round(p.x * 10) / 10,
      y: Math.round(p.y * 10) / 10,
      angle: Math.round(p.angle * 1000) / 1000,
      alive: p.alive,
      score: p.score,
      kills: p.kills,
      weapon: p.weapon,
      shielded: p.shieldTimer > 0,
    })),
    bullets: room.bullets.map((b) => ({
      x: Math.round(b.x * 10) / 10,
      y: Math.round(b.y * 10) / 10,
      kind: b.kind,
      color: b.color,
      r: b.radius,
    })),
    mines: room.mines.map((m) => ({
      x: Math.round(m.x * 10) / 10,
      y: Math.round(m.y * 10) / 10,
      armed: m.armTimer <= 0,
      ownerId: m.ownerId,
    })),
    powerups: room.powerups,
    events: room.events,
  });
}

setInterval(() => {
  for (const room of rooms.values()) {
    stepRoom(room);
  }
}, 1000 / TICK_RATE);

function emitLobby(room) {
  io.to(room.code).emit('lobby_update', {
    code: room.code,
    hostId: room.hostId,
    state: room.state,
    players: room.players.map((p) => ({
      id: p.id,
      name: p.name,
      isBot: p.isBot,
      color: p.color,
      score: p.score,
    })),
  });
}

io.on('connection', (socket) => {
  let currentRoom = null;

  socket.on('create_room', ({ name }) => {
    const room = createRoom(socket.id, name || 'Player 1');
    currentRoom = room;
    socket.join(room.code);
    socket.emit('joined', { code: room.code, playerId: socket.id });
    emitLobby(room);
  });

  socket.on('join_room', ({ code, name }) => {
    const cleanCode = String(code || '').trim().toUpperCase();
    const room = rooms.get(cleanCode);
    if (!room) return socket.emit('error_msg', 'Không tìm thấy phòng có mã ' + cleanCode);
    if (room.players.length >= 6) return socket.emit('error_msg', 'Phòng đã đầy (tối đa 6 xe).');

    addPlayerToRoom(room, socket.id, name || `Player ${room.players.length + 1}`, false);
    currentRoom = room;
    socket.join(room.code);
    socket.emit('joined', { code: room.code, playerId: socket.id });
    if (room.state !== 'lobby') {
      socket.emit('maze', room.maze);
    }
    emitLobby(room);
  });

  socket.on('add_bot', () => {
    if (!currentRoom || currentRoom.hostId !== socket.id) return;
    if (currentRoom.players.length >= 6) return;
    addPlayerToRoom(currentRoom, `bot_${currentRoom.botCounter}`, `Bot ${currentRoom.botCounter}`, true);
    currentRoom.botCounter++;
    emitLobby(currentRoom);
  });

  socket.on('start_game', () => {
    if (!currentRoom || currentRoom.hostId !== socket.id) return;
    if (currentRoom.players.length < 2) {
      // Automatically add 1 bot if solo player clicks Start!
      addPlayerToRoom(currentRoom, `bot_${currentRoom.botCounter}`, `Bot ${currentRoom.botCounter}`, true);
      currentRoom.botCounter++;
    }
    startRound(currentRoom);
    io.to(currentRoom.code).emit('maze', currentRoom.maze);
    emitLobby(currentRoom);
  });

  socket.on('input', (input) => {
    if (!currentRoom) return;
    const player = currentRoom.players.find((p) => p.id === socket.id);
    if (player && input) {
      player.input.up = !!input.up;
      player.input.down = !!input.down;
      player.input.left = !!input.left;
      player.input.right = !!input.right;
      if (input.shoot) player.input.shoot = true;
    }
  });

  socket.on('disconnect', () => {
    if (!currentRoom) return;
    currentRoom.players = currentRoom.players.filter((p) => p.id !== socket.id);
    const humansLeft = currentRoom.players.filter((p) => !p.isBot);
    if (humansLeft.length === 0) {
      rooms.delete(currentRoom.code);
      return;
    }
    if (currentRoom.hostId === socket.id) {
      currentRoom.hostId = humansLeft[0].id;
    }
    emitLobby(currentRoom);
  });
});

server.listen(PORT, () => {
  console.log(`AZ Tank Online running at http://localhost:${PORT}`);
});

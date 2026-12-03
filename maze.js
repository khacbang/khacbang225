/**
 * Procedural maze generator for AZ Tank Online.
 * Generates a connected grid maze with extra loops for tactical movement,
 * and exports wall rectangles/segments for fast physics & rendering.
 */

function generateMaze(cols = 11, rows = 8, cellSize = 84, wallThickness = 6) {
  const grid = Array.from({ length: rows }, () =>
    Array.from({ length: cols }, () => ({
      visited: false,
      top: true,
      right: true,
      bottom: true,
      left: true,
    }))
  );

  const stack = [];
  const startR = Math.floor(Math.random() * rows);
  const startC = Math.floor(Math.random() * cols);
  grid[startR][startC].visited = true;
  stack.push([startR, startC]);

  const dirs = [
    [-1, 0, 'top', 'bottom'],
    [0, 1, 'right', 'left'],
    [1, 0, 'bottom', 'top'],
    [0, -1, 'left', 'right'],
  ];

  while (stack.length > 0) {
    const [r, c] = stack[stack.length - 1];
    const neighbors = [];
    for (const [dr, dc, wallA, wallB] of dirs) {
      const nr = r + dr;
      const nc = c + dc;
      if (nr >= 0 && nr < rows && nc >= 0 && nc < cols && !grid[nr][nc].visited) {
        neighbors.push([nr, nc, wallA, wallB]);
      }
    }
    if (neighbors.length === 0) {
      stack.pop();
    } else {
      const [nr, nc, wallA, wallB] = neighbors[Math.floor(Math.random() * neighbors.length)];
      grid[r][c][wallA] = false;
      grid[nr][nc][wallB] = false;
      grid[nr][nc].visited = true;
      stack.push([nr, nc]);
    }
  }

  // Knock down ~18% of interior walls to create loops (classic Tank Trouble feel)
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      if (r < rows - 1 && grid[r][c].bottom && Math.random() < 0.18) {
        grid[r][c].bottom = false;
        grid[r + 1][c].top = false;
      }
      if (c < cols - 1 && grid[r][c].right && Math.random() < 0.18) {
        grid[r][c].right = false;
        grid[r][c + 1].left = false;
      }
    }
  }

  const walls = [];
  const halfT = wallThickness / 2;

  // Outer boundary walls
  const width = cols * cellSize;
  const height = rows * cellSize;
  walls.push({ x: 0, y: 0, w: width, h: wallThickness, dir: 'h' });
  walls.push({ x: 0, y: height - wallThickness, w: width, h: wallThickness, dir: 'h' });
  walls.push({ x: 0, y: 0, w: wallThickness, h: height, dir: 'v' });
  walls.push({ x: width - wallThickness, y: 0, w: wallThickness, h: height, dir: 'v' });

  // Interior walls
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const x = c * cellSize;
      const y = r * cellSize;
      if (r < rows - 1 && grid[r][c].bottom) {
        walls.push({
          x: x - halfT,
          y: y + cellSize - halfT,
          w: cellSize + wallThickness,
          h: wallThickness,
          dir: 'h',
        });
      }
      if (c < cols - 1 && grid[r][c].right) {
        walls.push({
          x: x + cellSize - halfT,
          y: y - halfT,
          w: wallThickness,
          h: cellSize + wallThickness,
          dir: 'v',
        });
      }
    }
  }

  const cells = grid.map((row) =>
    row.map((cell) => ({
      top: cell.top,
      right: cell.right,
      bottom: cell.bottom,
      left: cell.left,
    }))
  );

  return { cols, rows, cellSize, width, height, walls, cells };
}

module.exports = { generateMaze };

"use strict";

(() => {
  const canvas = document.getElementById("gameCanvas");
  const ctx = canvas.getContext("2d");
  const tileCountLabel = document.getElementById("tileCount");
  const completionPercentage = document.getElementById("completionPercentage");
  const progressBar = document.getElementById("progressBar");
  const statusText = document.getElementById("statusText");
  const statusCard = document.querySelector(".status-card");
  const phaseNumber = document.getElementById("phaseNumber");
  const hudPhase = document.getElementById("hudPhase");
  const tutorialText = document.getElementById("tutorialText");
  const continueButton = document.getElementById("continueButton");
  const resetButton = document.getElementById("resetButton");
  const winOverlay = document.getElementById("winOverlay");
  const editionPhase = document.getElementById("editionPhase");
  const signalHeading = document.getElementById("signalHeading");

  const WIDTH = 960;
  const HEIGHT = 560;
  const GRID_SIZE = 4;
  const TILE_SIZE = 84;
  const GAP = 12;
  const GRID_X = 294;
  const GRID_Y = 94;
  const PORTS = ["N", "E", "S", "W"];
  const ROUTE = [
    [0, 0], [0, 1], [0, 2], [1, 2],
    [2, 2], [2, 1], [1, 1], [1, 0],
    [2, 0], [3, 0], [3, 1], [3, 2],
    [3, 3], [2, 3], [1, 3], [0, 3]
  ];
  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  let tiles = [];
  let connected = new Set();
  let selectedTile = null;
  let solved = false;
  let phase3Unlocked = false;
  let elapsed = 0;
  let lastTime = 0;
  let layoutScale = 1;

  function directionBetween(from, to) {
    if (to[0] < from[0]) return "N";
    if (to[0] > from[0]) return "S";
    if (to[1] > from[1]) return "E";
    return "W";
  }

  function makeTargetGrid() {
    const targets = Array.from({ length: GRID_SIZE }, () => Array(GRID_SIZE));
    ROUTE.forEach(([row, col], index) => {
      const current = [row, col];
      const ports = [];
      if (index === 0) ports.push("W");
      else ports.push(directionBetween(current, ROUTE[index - 1]));
      if (index === ROUTE.length - 1) ports.push("E");
      else ports.push(directionBetween(current, ROUTE[index + 1]));
      targets[row][col] = ports;
    });
    return targets;
  }

  const TARGETS = makeTargetGrid();

  function makePuzzle() {
    solved = false;
    phase3Unlocked = false;
    selectedTile = null;
    connected.clear();
    tiles = TARGETS.map((row, r) => row.map((ports, c) => {
      const turns = r === 0 && c === 0 ? 1 : 1 + Math.floor(Math.random() * 3);
      return {
        row: r,
        col: c,
        ports,
        turns,
        angle: turns * Math.PI / 2,
        animating: false,
        startAngle: 0,
        endAngle: 0,
        animationStart: 0
      };
    }));
    winOverlay.classList.remove("visible");
    winOverlay.setAttribute("aria-hidden", "true");
    continueButton.disabled = true;
    continueButton.innerHTML = 'Phase 3 locked <span aria-hidden="true">→</span>';
    phaseNumber.textContent = "02";
    hudPhase.textContent = "02";
    editionPhase.textContent = "02";
    tutorialText.textContent = "Straight tiles connect opposite ends: horizontal ↔ or vertical ↕. Rotate to match neighboring tiles.";
    updateConnections();
  }

  function rotatePort(port, turns) {
    return PORTS[(PORTS.indexOf(port) + turns) % 4];
  }

  function tilePorts(tile) {
    return tile.ports.map(port => rotatePort(port, tile.turns));
  }

  function hasPort(tile, port) {
    return tilePorts(tile).includes(port);
  }

  function updateConnections() {
    connected = new Set();
    if (hasPort(tiles[0][0], "W")) {
      const queue = [[0, 0]];
      connected.add("0,0");
      while (queue.length) {
        const [row, col] = queue.shift();
        const tile = tiles[row][col];
        const neighbors = [
          ["N", row - 1, col, "S"],
          ["E", row, col + 1, "W"],
          ["S", row + 1, col, "N"],
          ["W", row, col - 1, "E"]
        ];
        for (const [port, nextRow, nextCol, opposite] of neighbors) {
          if (nextRow < 0 || nextRow >= GRID_SIZE || nextCol < 0 || nextCol >= GRID_SIZE || !hasPort(tile, port)) continue;
          const key = `${nextRow},${nextCol}`;
          if (!hasPort(tiles[nextRow][nextCol], opposite) || connected.has(key)) continue;
          connected.add(key);
          queue.push([nextRow, nextCol]);
        }
      }
    }

    const count = connected.size;
    const percent = Math.round(count / (GRID_SIZE * GRID_SIZE) * 100);
    tileCountLabel.textContent = String(count);
    completionPercentage.textContent = `${percent}%`;
    progressBar.style.width = `${percent}%`;
    const reachesExit = count === GRID_SIZE * GRID_SIZE && hasPort(tiles[0][GRID_SIZE - 1], "E");
    if (reachesExit) {
      solved = true;
      signalHeading.textContent = "SIGNAL RESTORED";
      statusText.textContent = "Grid complete";
      statusCard.classList.add("is-live");
      tutorialText.innerHTML = "Beautifully connected! The current is flowing through all 16 tiles. <b>Unlock Phase 3 when you are ready.</b>";
      continueButton.disabled = false;
      continueButton.innerHTML = 'Unlock Phase 3 <span aria-hidden="true">→</span>';
      winOverlay.classList.add("visible");
      winOverlay.setAttribute("aria-hidden", "false");
    } else {
      signalHeading.textContent = count ? "SIGNAL IN PROGRESS" : "THE SIGNAL IS LOST";
      statusText.textContent = count ? "Signal partial" : "Awaiting signal";
      statusCard.classList.remove("is-live");
    }
  }

  function startRotation(tile) {
    if (solved) return;
    selectedTile = `${tile.row},${tile.col}`;
    if (tile.animating) return;
    tile.turns = (tile.turns + 1) % 4;
    tile.startAngle = tile.angle;
    tile.endAngle = tile.angle + Math.PI / 2;
    tile.animationStart = elapsed;
    tile.animating = true;
  }

  function tilePosition(row, col) {
    return {
      x: GRID_X + col * (TILE_SIZE + GAP),
      y: GRID_Y + row * (TILE_SIZE + GAP)
    };
  }

  function drawBackground() {
    ctx.fillStyle = "#091625";
    ctx.fillRect(0, 0, WIDTH, HEIGHT);
    const gradient = ctx.createRadialGradient(479, 279, 40, 479, 279, 520);
    gradient.addColorStop(0, "rgba(14, 43, 67, .27)");
    gradient.addColorStop(1, "rgba(5, 14, 25, 0)");
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, WIDTH, HEIGHT);

    ctx.save();
    ctx.fillStyle = "rgba(79, 129, 165, .16)";
    for (let x = 20; x < WIDTH; x += 22) {
      for (let y = 16; y < HEIGHT; y += 22) {
        ctx.beginPath();
        ctx.arc(x, y, 1, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.strokeStyle = "rgba(47, 88, 119, .18)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(20, 42); ctx.lineTo(91, 42); ctx.lineTo(103, 54); ctx.lineTo(103, 75);
    ctx.moveTo(939, 41); ctx.lineTo(867, 41); ctx.lineTo(855, 53); ctx.lineTo(855, 76);
    ctx.moveTo(20, 503); ctx.lineTo(68, 503); ctx.lineTo(80, 491); ctx.lineTo(80, 479);
    ctx.moveTo(940, 505); ctx.lineTo(886, 505); ctx.lineTo(874, 493); ctx.lineTo(874, 478);
    ctx.stroke();
    ctx.restore();
  }

  function drawConnection(points, state) {
    ctx.save();
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.beginPath();
    ctx.moveTo(points[0][0], points[0][1]);
    for (let i = 1; i < points.length; i++) ctx.lineTo(points[i][0], points[i][1]);
    if (state === "live") {
      ctx.strokeStyle = "rgba(67, 196, 255, .98)";
      ctx.shadowColor = "#48bfff";
      ctx.shadowBlur = 13;
    } else if (state === "matched") {
      ctx.strokeStyle = "rgba(56, 142, 194, .68)";
      ctx.shadowColor = "#3e9bc9";
      ctx.shadowBlur = 4;
    } else {
      ctx.strokeStyle = "rgba(151, 65, 77, .7)";
    }
    ctx.lineWidth = 3;
    ctx.stroke();
    ctx.restore();
    if (state === "disconnected") {
      const [x1, y1] = points[0];
      const [x2, y2] = points[points.length - 1];
      ctx.save();
      ctx.beginPath();
      ctx.arc((x1 + x2) / 2, (y1 + y2) / 2, 2.2, 0, Math.PI * 2);
      ctx.fillStyle = "#a64f5a";
      ctx.shadowColor = "#a64f5a";
      ctx.shadowBlur = 4;
      ctx.fill();
      ctx.restore();
    }
  }

  function drawModule(x, y, kind, active) {
    const source = kind === "source";
    const color = source ? "#59c6ff" : (active ? "#70f0b2" : "#8093a7");
    ctx.save();
    ctx.translate(x, y);
    ctx.shadowColor = active ? color : "transparent";
    ctx.shadowBlur = active ? 17 : 0;
    ctx.fillStyle = "#102235";
    ctx.strokeStyle = active ? color : "#2a4054";
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.roundRect(-22, -22, 44, 44, 11);
    ctx.fill();
    ctx.stroke();
    ctx.shadowBlur = 0;
    if (source) {
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.moveTo(2, -13); ctx.lineTo(-8, 2); ctx.lineTo(-1, 2); ctx.lineTo(-3, 13); ctx.lineTo(8, -3); ctx.lineTo(1, -3);
      ctx.closePath();
      ctx.fill();
    } else {
      ctx.strokeStyle = color;
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.arc(0, 0, 9, 0, Math.PI * 2);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(0, 0, 3, 0, Math.PI * 2);
      ctx.fillStyle = color;
      ctx.fill();
    }
    ctx.restore();
  }

  function drawTerminals() {
    const first = tiles[0][0];
    const last = tiles[0][GRID_SIZE - 1];
    const sourceLive = hasPort(first, "W") && connected.has("0,0");
    const exitLive = solved && hasPort(last, "E");
    const centerY = GRID_Y + TILE_SIZE / 2;
    const exitX = GRID_X + GRID_SIZE * TILE_SIZE + (GRID_SIZE - 1) * GAP + 72;
    drawConnection([[252, centerY], [GRID_X, centerY]], sourceLive ? "live" : "disconnected");
    drawConnection([[GRID_X + GRID_SIZE * TILE_SIZE + (GRID_SIZE - 1) * GAP, centerY], [exitX - 24, centerY]], exitLive ? "live" : "disconnected");
    drawModule(230, centerY, "source", sourceLive);
    drawModule(exitX, centerY, "exit", exitLive);

    ctx.save();
    ctx.textAlign = "center";
    ctx.font = "500 9px 'DM Mono', monospace";
    ctx.fillStyle = "#9bb0c2";
    ctx.fillText("POWER", 230, centerY + 39);
    ctx.fillText("EXIT", exitX, centerY + 39);
    ctx.font = "400 7px 'DM Mono', monospace";
    ctx.fillStyle = sourceLive ? "#57bfff" : "#506a81";
    ctx.fillText(sourceLive ? "LIVE" : "SOURCE", 230, centerY + 51);
    ctx.fillStyle = exitLive ? "#72eeb1" : "#506a81";
    ctx.fillText(exitLive ? "ACTIVE" : "LOCKED", exitX, centerY + 51);
    ctx.restore();
  }

  function drawMatchedLinks() {
    for (let row = 0; row < GRID_SIZE; row++) {
      for (let col = 0; col < GRID_SIZE; col++) {
        const tile = tiles[row][col];
        const position = tilePosition(row, col);
        if (col < GRID_SIZE - 1) {
          const matched = hasPort(tile, "E") && hasPort(tiles[row][col + 1], "W");
          const live = matched && connected.has(`${row},${col}`) && connected.has(`${row},${col + 1}`);
          const y = position.y + TILE_SIZE / 2;
          drawConnection([[position.x + TILE_SIZE, y], [position.x + TILE_SIZE + GAP, y]], live ? "live" : (matched ? "matched" : "disconnected"));
        }
        if (row < GRID_SIZE - 1) {
          const matched = hasPort(tile, "S") && hasPort(tiles[row + 1][col], "N");
          const live = matched && connected.has(`${row},${col}`) && connected.has(`${row + 1},${col}`);
          const x = position.x + TILE_SIZE / 2;
          drawConnection([[x, position.y + TILE_SIZE], [x, position.y + TILE_SIZE + GAP]], live ? "live" : (matched ? "matched" : "disconnected"));
        }
      }
    }
  }

  function drawTile(tile) {
    const { x, y } = tilePosition(tile.row, tile.col);
    const center = TILE_SIZE / 2;
    const key = `${tile.row},${tile.col}`;
    const isConnected = connected.has(key);
    const isSelected = selectedTile === key;

    ctx.save();
    ctx.translate(x, y);
    ctx.fillStyle = isConnected ? "rgba(18, 45, 64, .97)" : "rgba(15, 31, 48, .98)";
    ctx.strokeStyle = isSelected ? "#e5f6ff" : (isConnected ? "rgba(74, 184, 232, .62)" : "rgba(47, 70, 91, .86)");
    ctx.lineWidth = isSelected ? 2.5 : 1.2;
    ctx.shadowColor = isSelected ? "#57c4ff" : (isConnected ? "rgba(40, 168, 230, .17)" : "transparent");
    ctx.shadowBlur = isSelected ? 14 : (isConnected ? 14 : 0);
    ctx.beginPath();
    ctx.roundRect(0, 0, TILE_SIZE, TILE_SIZE, 11);
    ctx.fill();
    ctx.stroke();
    ctx.shadowBlur = 0;

    ctx.strokeStyle = "rgba(84, 121, 150, .09)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(9, 19); ctx.lineTo(15, 19); ctx.lineTo(19, 15); ctx.lineTo(19, 9);
    ctx.moveTo(TILE_SIZE - 9, TILE_SIZE - 19); ctx.lineTo(TILE_SIZE - 15, TILE_SIZE - 19); ctx.lineTo(TILE_SIZE - 19, TILE_SIZE - 15); ctx.lineTo(TILE_SIZE - 19, TILE_SIZE - 9);
    ctx.stroke();

    ctx.save();
    ctx.translate(center, center);
    ctx.rotate(tile.angle);
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    const startPort = tile.ports[0];
    const endPort = tile.ports[1];
    const [startX, startY] = portPoint(startPort);
    const [endX, endY] = portPoint(endPort);
    const pathColor = isConnected ? "#61ceff" : "#77a7c7";
    ctx.beginPath();
    ctx.moveTo(startX, startY);
    ctx.lineTo(0, 0);
    ctx.lineTo(endX, endY);
    ctx.strokeStyle = "rgba(58, 93, 119, .3)";
    ctx.lineWidth = 9;
    ctx.stroke();
    ctx.strokeStyle = pathColor;
    ctx.lineWidth = 3.5;
    ctx.shadowColor = pathColor;
    ctx.shadowBlur = isConnected ? 10 : 4;
    ctx.stroke();
    ctx.shadowBlur = 0;

    for (const port of tile.ports) {
      const [px, py] = portPoint(port);
      ctx.beginPath();
      ctx.arc(px, py, 4, 0, Math.PI * 2);
      ctx.fillStyle = pathColor;
      ctx.shadowColor = pathColor;
      ctx.shadowBlur = isConnected ? 8 : 3;
      ctx.fill();
    }
    ctx.shadowBlur = 0;
    ctx.beginPath();
    ctx.arc(0, 0, 3.2, 0, Math.PI * 2);
    ctx.fillStyle = isConnected ? "#d0f3ff" : "#c0d8e9";
    ctx.fill();
    ctx.restore();

    ctx.fillStyle = isConnected ? "#8bd5f7" : "rgba(142, 164, 183, .6)";
    ctx.font = "500 7px 'DM Mono', monospace";
    ctx.textAlign = "left";
    ctx.fillText(String(tile.row * GRID_SIZE + tile.col + 1).padStart(2, "0"), 8, 13);
    ctx.restore();
  }

  function portPoint(port) {
    if (port === "N") return [0, -TILE_SIZE / 2];
    if (port === "E") return [TILE_SIZE / 2, 0];
    if (port === "S") return [0, TILE_SIZE / 2];
    return [-TILE_SIZE / 2, 0];
  }

  function drawFlow() {
    if (!solved) return;
    const points = [[252, GRID_Y + TILE_SIZE / 2]];
    for (const [row, col] of ROUTE) {
      const position = tilePosition(row, col);
      points.push([position.x + TILE_SIZE / 2, position.y + TILE_SIZE / 2]);
    }
    const exitX = GRID_X + GRID_SIZE * TILE_SIZE + (GRID_SIZE - 1) * GAP + 48;
    points.push([exitX, GRID_Y + TILE_SIZE / 2]);

    ctx.save();
    ctx.beginPath();
    ctx.moveTo(points[0][0], points[0][1]);
    for (let i = 1; i < points.length; i++) ctx.lineTo(points[i][0], points[i][1]);
    ctx.strokeStyle = "rgba(108, 205, 255, .78)";
    ctx.lineWidth = 2;
    ctx.setLineDash([6, 12]);
    ctx.lineDashOffset = -elapsed * .06;
    ctx.shadowColor = "#48bfff";
    ctx.shadowBlur = 8;
    ctx.stroke();
    ctx.setLineDash([]);

    let remaining = (elapsed * .11) % totalLength(points);
    let x = points[0][0];
    let y = points[0][1];
    for (let i = 1; i < points.length; i++) {
      const [nextX, nextY] = points[i];
      const length = Math.hypot(nextX - x, nextY - y);
      if (remaining <= length) {
        const fraction = length === 0 ? 0 : remaining / length;
        x += (nextX - x) * fraction;
        y += (nextY - y) * fraction;
        break;
      }
      remaining -= length;
      x = nextX;
      y = nextY;
    }
    ctx.beginPath();
    ctx.arc(x, y, 4, 0, Math.PI * 2);
    ctx.fillStyle = "#e0f6ff";
    ctx.shadowColor = "#75cfff";
    ctx.shadowBlur = 16;
    ctx.fill();
    ctx.restore();
  }

  function totalLength(points) {
    let length = 0;
    for (let i = 1; i < points.length; i++) length += Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]);
    return length;
  }

  function draw() {
    ctx.clearRect(0, 0, WIDTH, HEIGHT);
    drawBackground();
    drawTerminals();
    for (const row of tiles) for (const tile of row) drawTile(tile);
    drawMatchedLinks();
    drawFlow();
  }

  function resizeCanvas() {
    const rect = canvas.getBoundingClientRect();
    const pixelRatio = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(rect.width * pixelRatio);
    canvas.height = Math.round(rect.height * pixelRatio);
    layoutScale = rect.width / WIDTH;
    ctx.setTransform(canvas.width / WIDTH, 0, 0, canvas.height / HEIGHT, 0, 0);
    draw();
  }

  function animate(timestamp) {
    if (!lastTime) lastTime = timestamp;
    const delta = Math.min(timestamp - lastTime, 50);
    lastTime = timestamp;
    elapsed += reducedMotion ? 0 : delta;
    let animationFinished = false;

    for (const row of tiles) {
      for (const tile of row) {
        if (!tile.animating) continue;
        const progress = reducedMotion ? 1 : Math.min((elapsed - tile.animationStart) / 190, 1);
        const eased = 1 - Math.pow(1 - progress, 3);
        tile.angle = tile.startAngle + (tile.endAngle - tile.startAngle) * eased;
        if (progress === 1) {
          tile.animating = false;
          tile.angle = tile.endAngle;
          animationFinished = true;
        }
      }
    }
    if (animationFinished) updateConnections();
    draw();
    requestAnimationFrame(animate);
  }

  function pointToTile(event) {
    const rect = canvas.getBoundingClientRect();
    const x = (event.clientX - rect.left) / layoutScale;
    const y = (event.clientY - rect.top) / layoutScale;
    for (const row of tiles) {
      for (const tile of row) {
        const position = tilePosition(tile.row, tile.col);
        if (x >= position.x && x <= position.x + TILE_SIZE && y >= position.y && y <= position.y + TILE_SIZE) return tile;
      }
    }
    return null;
  }

  canvas.addEventListener("click", event => {
    const tile = pointToTile(event);
    if (tile) startRotation(tile);
  });
  canvas.addEventListener("pointermove", event => {
    canvas.style.cursor = pointToTile(event) ? "pointer" : "default";
  });
  resetButton.addEventListener("click", makePuzzle);
  continueButton.addEventListener("click", () => {
    if (!solved || phase3Unlocked) return;
    phase3Unlocked = true;
    statusText.textContent = "Phase 3 unlocked";
    tutorialText.innerHTML = "Phase 3 is unlocked. <b>Your completed Phase 2 circuit is ready to revisit any time.</b>";
    continueButton.disabled = true;
    continueButton.innerHTML = 'Phase 3 unlocked <span aria-hidden="true">✓</span>';
  });
  window.addEventListener("resize", resizeCanvas);

  makePuzzle();
  resizeCanvas();
  requestAnimationFrame(animate);
})();

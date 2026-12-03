"use strict";

(() => {
  const canvas = document.getElementById("gameCanvas");
  const ctx = canvas.getContext("2d");
  const activePathLabel = document.getElementById("activePathCount");
  const connectionPercentLabel = document.getElementById("connectionPercent");
  const connectionCountLabel = document.getElementById("connectionCount");
  const gridSizeLabel = document.getElementById("gridSizeLabel");
  const hintCountLabel = document.getElementById("hintCount");
  const progressBar = document.getElementById("progressBar");
  const exitStatusText = document.getElementById("exitStatusText");
  const statusCard = document.querySelector(".status-card");
  const phaseNumber = document.getElementById("phaseNumber");
  const tileInfoTitle = document.getElementById("tileInfoTitle");
  const tileInfoText = document.getElementById("tileInfoText");
  const resetButton = document.getElementById("resetButton");
  const hintButton = document.getElementById("hintButton");
  const soundButton = document.getElementById("soundButton");
  const continueButton = document.getElementById("continueButton");
  const winOverlay = document.getElementById("winOverlay");
  const tutorialOverlay = document.getElementById("tutorialOverlay");
  const tutorialCloseButton = document.getElementById("tutorialCloseButton");
  const editionPhase = document.getElementById("editionPhase");
  const signalHeading = document.getElementById("signalHeading");

  const WIDTH = 800;
  const HEIGHT = 430;
  const GRID_SIZE = 6;
  const TILE_SIZE = 54;
  const GAP = 8;
  const GRID_X = 218;
  const GRID_Y = 33;
  const PORTS = ["N", "E", "S", "W"];
  const SOURCE = [5, 0];
  const EXIT = [0, 5];
  const SOURCE_PORT = "W";
  const EXIT_PORT = "E";
  const ROUTE = [
    [5, 0], [5, 1], [5, 2], [5, 3], [4, 3],
    [3, 3], [2, 3], [2, 4], [2, 5], [1, 5],
    [1, 4], [1, 3], [1, 2], [1, 1], [0, 1],
    [0, 2], [0, 3], [0, 4], [0, 5]
  ];
  const ROUTE_BRANCHES = [
    [[3, 3], [3, 2]],
    [[3, 2], [3, 1]],
    [[3, 1], [3, 0]],
    [[3, 3], [3, 4]],
    [[3, 4], [3, 5]],
    [[4, 3], [4, 4]],
    [[4, 4], [4, 5]]
  ];
  const FLOW_STEP_MS = 145;
  const HINT_DURATION_MS = 3600;
  const HINT_LIMIT = 3;
  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const AudioContextClass = window.AudioContext || window.webkitAudioContext;
  let audioContext = null;
  let soundEnabled = true;
  let tiles = [];
  let initialTurns = null;
  let connected = new Set();
  let powered = new Set();
  let flowOrder = [];
  let selectedTile = null;
  let hintTile = null;
  let hintExpiresAt = 0;
  let hintsRemaining = HINT_LIMIT;
  let solved = false;
  let phaseFinished = false;
  let hasInteracted = false;
  let flowStartedAt = 0;
  let elapsed = 0;
  let lastTime = 0;
  let layoutScale = 1;

  function keyOf([row, col]) {
    return `${row},${col}`;
  }

  function directionBetween(from, to) {
    if (to[0] < from[0]) return "N";
    if (to[0] > from[0]) return "S";
    if (to[1] > from[1]) return "E";
    return "W";
  }

  function makeRequiredConnections() {
    const connections = [];
    for (let index = 0; index < ROUTE.length - 1; index++) {
      connections.push([ROUTE[index], ROUTE[index + 1]]);
    }
    return connections.concat(ROUTE_BRANCHES);
  }

  const REQUIRED_CONNECTIONS = makeRequiredConnections();
  const REQUIRED_TOTAL = REQUIRED_CONNECTIONS.length + 2;
  const REQUIRED_TILES = Array.from(new Map(
    REQUIRED_CONNECTIONS.flatMap(([from, to]) => [from, to]).map(cell => [keyOf(cell), cell])
  ).values());

  function makeTargetGrid() {
    const portSets = Array.from({ length: GRID_SIZE }, () =>
      Array.from({ length: GRID_SIZE }, () => new Set())
    );
    function addPort([row, col], port) {
      portSets[row][col].add(port);
    }
    function addEdge(from, to) {
      addPort(from, directionBetween(from, to));
      addPort(to, directionBetween(to, from));
    }

    for (let index = 0; index < ROUTE.length - 1; index++) {
      addEdge(ROUTE[index], ROUTE[index + 1]);
    }
    for (const [from, to] of ROUTE_BRANCHES) addEdge(from, to);
    addPort(SOURCE, SOURCE_PORT);
    addPort(EXIT, EXIT_PORT);

    return portSets.map(row => row.map(ports => PORTS.filter(port => ports.has(port))));
  }

  const TARGETS = makeTargetGrid();

  function rotatePort(port, turns) {
    return PORTS[(PORTS.indexOf(port) + turns) % PORTS.length];
  }

  function isStraight(ports) {
    return ports.length === 2 && rotatePort(ports[0], 2) === ports[1];
  }

  function isCorrectOrientation(tile) {
    const ports = tilePorts(tile);
    return ports.length === tile.ports.length && tile.ports.every(port => ports.includes(port));
  }

  function makeDecoyPorts(row, col) {
    const pattern = (row * GRID_SIZE + col) % 3;
    if (pattern === 0) return ["N", "S"];
    if (pattern === 1) return ["N", "E"];
    return ["N", "E", "W"];
  }

  function randomIncorrectTurns(ports, isSource) {
    if (isSource || isStraight(ports)) return Math.random() < 0.5 ? 1 : 3;
    return 1 + Math.floor(Math.random() * 3);
  }

  function makePuzzle() {
    solved = false;
    phaseFinished = false;
    hasInteracted = false;
    selectedTile = null;
    hintTile = null;
    hintExpiresAt = 0;
    connected.clear();
    powered.clear();
    flowOrder = [];
    flowStartedAt = elapsed;

    hintsRemaining = HINT_LIMIT;
    tiles = TARGETS.map((row, r) => row.map((targetPorts, c) => {
      const onRoute = targetPorts.length > 0;
      const ports = onRoute ? targetPorts : makeDecoyPorts(r, c);
      const turns = initialTurns
        ? initialTurns[r][c]
        : randomIncorrectTurns(ports, r === SOURCE[0] && c === SOURCE[1]);
      return {
        row: r,
        col: c,
        ports,
        turns,
        angle: turns * Math.PI / 2,
        animating: false,
        pendingTurns: 0,
        startAngle: 0,
        endAngle: 0,
        animationStart: 0
      };
    }));
    if (!initialTurns) initialTurns = tiles.map(row => row.map(tile => tile.turns));

    winOverlay.classList.remove("visible");
    winOverlay.setAttribute("aria-hidden", "true");
    continueButton.disabled = true;
    continueButton.innerHTML = 'Continue <span aria-hidden="true">→</span>';
    phaseNumber.textContent = "09";
    editionPhase.textContent = "09";
    signalHeading.textContent = "ROUTE OFFLINE";
    exitStatusText.textContent = "Locked";
    statusCard.classList.remove("is-live");
    gridSizeLabel.textContent = `${GRID_SIZE} × ${GRID_SIZE}`;
    hintCountLabel.textContent = String(hintsRemaining);
    tileInfoTitle.textContent = "ROUTE PREVIEW · SELECT A TILE";
    tileInfoText.textContent = "Blue tiles are connected to the source. Dim sections are disconnected; rotate a tile to extend the live preview.";
    hintButton.disabled = false;
    updateConnections();
  }

  function tilePorts(tile) {
    return tile.ports.map(port => rotatePort(port, tile.turns));
  }

  function hasPort(tile, port) {
    return tilePorts(tile).includes(port);
  }

  function updateTileInfo(tile) {
    if (!tile) {
      tileInfoTitle.textContent = "ROUTE PREVIEW · SELECT A TILE";
      tileInfoText.textContent = "Blue tiles are connected to the source. Dim sections are disconnected; rotate a tile to extend the live preview.";
      return;
    }

    const ports = tilePorts(tile);
    const type = tile.ports.length === 4 ? "CROSS" : (tile.ports.length === 3 ? "T-JUNCTION" : (tile.ports.length === 1 ? "ENDPOINT" : (isStraight(tile.ports) ? "STRAIGHT" : "CORNER")));
    const arrows = { N: "↑", E: "→", S: "↓", W: "←" };
    const directions = ports.map(port => arrows[port]).join(" ");
    const number = String(tile.row * GRID_SIZE + tile.col + 1).padStart(2, "0");
    tileInfoTitle.textContent = `TILE ${number} · ${type}`;
    tileInfoText.textContent = tile.ports.length === 4
      ? "Cross tiles connect in all four directions. Align every required neighbor."
      : `Open connections: ${directions}. Click to rotate 90° clockwise.`;
  }

  function getNeighbors(row, col) {
    return [
      ["N", row - 1, col, "S"],
      ["E", row, col + 1, "W"],
      ["S", row + 1, col, "N"],
      ["W", row, col - 1, "E"]
    ];
  }

  function countRepairedConnections() {
    let count = Number(hasPort(tiles[SOURCE[0]][SOURCE[1]], SOURCE_PORT)) +
      Number(hasPort(tiles[EXIT[0]][EXIT[1]], EXIT_PORT));
    for (const [from, to] of REQUIRED_CONNECTIONS) {
      const port = directionBetween(from, to);
      const opposite = directionBetween(to, from);
      if (hasPort(tiles[from[0]][from[1]], port) &&
          hasPort(tiles[to[0]][to[1]], opposite)) count++;
    }
    return count;
  }

  function updatePhaseHud(repairedConnections) {
    const activePathLength = REQUIRED_TILES.filter(cell => connected.has(keyOf(cell))).length;
    const percentage = Math.round(repairedConnections / REQUIRED_TOTAL * 100);
    activePathLabel.textContent = `${activePathLength} / ${REQUIRED_TILES.length}`;
    connectionPercentLabel.textContent = `${percentage}%`;
    connectionCountLabel.textContent = `${repairedConnections} / ${REQUIRED_TOTAL}`;
    progressBar.style.width = `${repairedConnections / REQUIRED_TOTAL * 100}%`;

    const exitKey = keyOf(EXIT);
    const exitPowered = solved && powered.has(exitKey);
    exitStatusText.textContent = exitPowered ? "Activated" : "Locked";
    statusCard.classList.toggle("is-live", exitPowered);
  }

  function isFullyConnectedCross(tile) {
    if (tile.ports.length !== PORTS.length) return false;
    return getNeighbors(tile.row, tile.col).every(([port, row, col, opposite]) =>
      row >= 0 && row < GRID_SIZE && col >= 0 && col < GRID_SIZE &&
      hasPort(tile, port) && hasPort(tiles[row][col], opposite)
    );
  }

  function updateConnections() {
    connected = new Set();
    powered = new Set();
    flowOrder = [];
    flowStartedAt = elapsed;
    const sourceKey = keyOf(SOURCE);
    const exitKey = keyOf(EXIT);

    if (hasPort(tiles[SOURCE[0]][SOURCE[1]], SOURCE_PORT)) {
      const queue = [SOURCE];
      connected.add(sourceKey);
      while (queue.length) {
        const [row, col] = queue.shift();
        const tile = tiles[row][col];
        for (const [port, nextRow, nextCol, opposite] of getNeighbors(row, col)) {
          if (nextRow < 0 || nextRow >= GRID_SIZE || nextCol < 0 || nextCol >= GRID_SIZE || !hasPort(tile, port)) continue;
          const nextKey = `${nextRow},${nextCol}`;
          if (!hasPort(tiles[nextRow][nextCol], opposite) || connected.has(nextKey)) continue;
          connected.add(nextKey);
          queue.push([nextRow, nextCol]);
          flowOrder.push(nextKey);
        }
      }
    }

    let pathPrefix = 0;
    if (hasPort(tiles[SOURCE[0]][SOURCE[1]], SOURCE_PORT)) {
      pathPrefix = 1;
      for (let index = 0; index < ROUTE.length - 1; index++) {
        const current = ROUTE[index];
        const next = ROUTE[index + 1];
        const port = directionBetween(current, next);
        const opposite = directionBetween(next, current);
        if (!hasPort(tiles[current[0]][current[1]], port) || !hasPort(tiles[next[0]][next[1]], opposite)) break;
        pathPrefix++;
      }
    }

    const repairedConnections = countRepairedConnections();
    const allConnectionsRepaired = repairedConnections === REQUIRED_TOTAL;
    const exitLive = connected.has(exitKey) &&
      hasPort(tiles[EXIT[0]][EXIT[1]], EXIT_PORT) &&
      pathPrefix === ROUTE.length &&
      allConnectionsRepaired;
    if (exitLive) {
      solved = true;
      flowOrder = Array.from(connected);
      powered = new Set([flowOrder[0]]);
    } else {
      solved = false;
      flowOrder = Array.from(connected);
      powered = new Set(connected.size ? [sourceKey] : []);
    }

    updatePhaseHud(repairedConnections);

    if (exitLive) {
      signalHeading.textContent = "POWER RESTORED";
    } else {
      signalHeading.textContent = hasInteracted ? "ROUTE IN PROGRESS" : "ROUTE OFFLINE";
    }
  }

  function startQuarterTurn(tile) {
    tile.startAngle = tile.angle;
    tile.endAngle = tile.angle + Math.PI / 2;
    tile.animationStart = elapsed;
    tile.animating = true;
  }

  function startRotation(tile) {
    if (solved) return;
    hasInteracted = true;
    selectedTile = keyOf([tile.row, tile.col]);
    hintTile = null;
    updateTileInfo(tile);
    playSound(tile.ports.length === 4 ? 610 : (tile.ports.length === 3 ? 490 : 360));
    tile.turns = (tile.turns + 1) % PORTS.length;
    if (tile.animating) {
      tile.pendingTurns++;
      return;
    }
    startQuarterTurn(tile);
  }

  function showHint() {
    if (solved || hintsRemaining <= 0) return;
    const firstUnfixed = REQUIRED_TILES.find(([row, col]) => !isCorrectOrientation(tiles[row][col]));
    const target = firstUnfixed || ROUTE[0];
    const tile = tiles[target[0]][target[1]];
    hintTile = keyOf(target);
    hintExpiresAt = elapsed + HINT_DURATION_MS;
    selectedTile = hintTile;
    hintsRemaining--;
    hintCountLabel.textContent = String(hintsRemaining);
    hintButton.disabled = hintsRemaining === 0;
    updateTileInfo(tile);
    tileInfoText.textContent += " Hint: this required tile needs attention.";
    playSound(650);
  }

  function playSound(frequency) {
    if (!soundEnabled || !AudioContextClass) return;
    if (!audioContext) audioContext = new AudioContextClass();
    if (audioContext.state === "suspended") audioContext.resume();
    const oscillator = audioContext.createOscillator();
    const gain = audioContext.createGain();
    const now = audioContext.currentTime;
    oscillator.type = "sine";
    oscillator.frequency.setValueAtTime(frequency, now);
    oscillator.frequency.exponentialRampToValueAtTime(frequency * 0.72, now + 0.075);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(0.035, now + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.095);
    oscillator.connect(gain);
    gain.connect(audioContext.destination);
    oscillator.start(now);
    oscillator.stop(now + 0.1);
  }

  function tilePosition(row, col) {
    return {
      x: GRID_X + col * (TILE_SIZE + GAP),
      y: GRID_Y + row * (TILE_SIZE + GAP)
    };
  }

  function tileCenter(key) {
    const [row, col] = key.split(",").map(Number);
    const position = tilePosition(row, col);
    return [position.x + TILE_SIZE / 2, position.y + TILE_SIZE / 2];
  }

  function drawBackground() {
    ctx.fillStyle = "#091625";
    ctx.fillRect(0, 0, WIDTH, HEIGHT);
    const gradient = ctx.createRadialGradient(WIDTH / 2, HEIGHT / 2, 40, WIDTH / 2, HEIGHT / 2, 440);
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
    ctx.restore();
  }

  function drawConnection(points, state) {
    const pulse = reducedMotion ? 0.8 : 0.65 + 0.35 * ((Math.sin(elapsed / 220) + 1) / 2);
    ctx.save();
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.beginPath();
    ctx.moveTo(points[0][0], points[0][1]);
    for (let i = 1; i < points.length; i++) ctx.lineTo(points[i][0], points[i][1]);
    if (state === "live") {
      ctx.strokeStyle = `rgba(67, 196, 255, ${0.72 + pulse * 0.26})`;
      ctx.shadowColor = "#48bfff";
      ctx.shadowBlur = 8 + pulse * 7;
    } else if (state === "preview") {
      ctx.strokeStyle = `rgba(78, 186, 239, ${0.62 + pulse * 0.3})`;
      ctx.shadowColor = "#48bfff";
      ctx.shadowBlur = 5 + pulse * 8;
    } else if (state === "matched") {
      ctx.strokeStyle = `rgba(56, 142, 194, ${0.35 + pulse * 0.4})`;
      ctx.shadowColor = "#3e9bc9";
      ctx.shadowBlur = 2 + pulse * 5;
    } else {
      ctx.strokeStyle = state === "disconnected" ? "rgba(151, 65, 77, .7)" : "rgba(65, 83, 101, .42)";
    }
    ctx.lineWidth = 3;
    ctx.stroke();
    ctx.restore();
    if (state === "disconnected") {
      const [x1, y1] = points[0];
      const [x2, y2] = points[points.length - 1];
      const centerX = (x1 + x2) / 2;
      const centerY = (y1 + y2) / 2;
      ctx.save();
      ctx.beginPath();
      ctx.arc(centerX, centerY, 2.2, 0, Math.PI * 2);
      ctx.fillStyle = "#a64f5a";
      ctx.shadowColor = "#a64f5a";
      ctx.shadowBlur = 4;
      ctx.fill();
      const spark = Math.sin(elapsed / 47 + x1 * 0.13 + y1 * 0.17);
      if (spark > 0.72) {
        const intensity = (spark - 0.72) / 0.28;
        ctx.beginPath();
        for (const [dx, dy] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
          ctx.moveTo(centerX + dx * 2, centerY + dy * 2);
          ctx.lineTo(centerX + dx * (4 + intensity * 2), centerY + dy * (4 + intensity * 2));
        }
        ctx.strokeStyle = `rgba(255, 177, 108, ${intensity})`;
        ctx.lineWidth = 1;
        ctx.shadowColor = "#ffad6e";
        ctx.shadowBlur = 5;
        ctx.stroke();
      }
      ctx.restore();
    }
  }

  function drawModule(x, y, kind, active) {
    const source = kind === "source";
    const color = source ? (active ? "#59c6ff" : "#526a7c") : (active ? "#70f0b2" : "#8093a7");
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
    const sourcePosition = tilePosition(SOURCE[0], SOURCE[1]);
    const exitPosition = tilePosition(EXIT[0], EXIT[1]);
    const sourceY = sourcePosition.y + TILE_SIZE / 2;
    const sourceModuleX = GRID_X - 58;
    const exitY = exitPosition.y + TILE_SIZE / 2;
    const exitModuleX = exitPosition.x + TILE_SIZE + 58;
    const sourceLive = powered.has(keyOf(SOURCE));
    const exitLive = solved && powered.has(keyOf(EXIT));
    drawConnection([[sourceModuleX + 22, sourceY], [sourcePosition.x, sourceY]], sourceLive ? "live" : "disconnected");
    drawConnection([[exitPosition.x + TILE_SIZE, exitY], [exitModuleX - 22, exitY]], exitLive ? "live" : "disconnected");
    drawModule(sourceModuleX, sourceY, "source", sourceLive);
    drawModule(exitModuleX, exitY, "exit", exitLive);
    ctx.save();
    ctx.textAlign = "center";
    ctx.font = "500 9px 'DM Mono', monospace";
    ctx.fillStyle = "#9bb0c2";
    ctx.fillText("POWER", sourceModuleX, sourceY + 39);
    ctx.fillText("EXIT", exitModuleX, exitY + 39);
    ctx.font = "400 7px 'DM Mono', monospace";
    ctx.fillStyle = sourceLive ? "#57bfff" : "#506a81";
    ctx.fillText(sourceLive ? "LIVE" : "SOURCE", sourceModuleX, sourceY + 51);
    ctx.fillStyle = exitLive ? "#72eeb1" : "#506a81";
    ctx.fillText(exitLive ? "ACTIVE" : "LOCKED", exitModuleX, exitY + 51);
    ctx.restore();
  }

  function drawMatchedLinks() {
    for (let row = 0; row < GRID_SIZE; row++) {
      for (let col = 0; col < GRID_SIZE; col++) {
        const tile = tiles[row][col];
        const position = tilePosition(row, col);
        if (col < GRID_SIZE - 1) {
          const neighbor = tiles[row][col + 1];
          const matched = hasPort(tile, "E") && hasPort(neighbor, "W");
          const live = matched && powered.has(`${row},${col}`) && powered.has(`${row},${col + 1}`);
          const inPreview = matched && connected.has(`${row},${col}`) && connected.has(`${row},${col + 1}`);
          const disconnected = hasPort(tile, "E") || hasPort(neighbor, "W");
          const y = position.y + TILE_SIZE / 2;
          const state = live ? "live" : (matched ? (inPreview ? "preview" : "matched") : (disconnected ? "disconnected" : "inactive"));
          drawConnection([[position.x + TILE_SIZE, y], [position.x + TILE_SIZE + GAP, y]], state);
        }
        if (row < GRID_SIZE - 1) {
          const neighbor = tiles[row + 1][col];
          const matched = hasPort(tile, "S") && hasPort(neighbor, "N");
          const live = matched && powered.has(`${row},${col}`) && powered.has(`${row + 1},${col}`);
          const inPreview = matched && connected.has(`${row},${col}`) && connected.has(`${row + 1},${col}`);
          const disconnected = hasPort(tile, "S") || hasPort(neighbor, "N");
          const x = position.x + TILE_SIZE / 2;
          const state = live ? "live" : (matched ? (inPreview ? "preview" : "matched") : (disconnected ? "disconnected" : "inactive"));
          drawConnection([[x, position.y + TILE_SIZE], [x, position.y + TILE_SIZE + GAP]], state);
        }
      }
    }
  }

  function drawTile(tile) {
    const { x, y } = tilePosition(tile.row, tile.col);
    const center = TILE_SIZE / 2;
    const key = keyOf([tile.row, tile.col]);
    const isConnected = connected.has(key);
    const isPowered = powered.has(key);
    const isSelected = selectedTile === key;
    const isHinted = hintTile === key && elapsed < hintExpiresAt;
    const pathColor = isPowered ? "#61ceff" : (isConnected ? "#65acd2" : "#5c768a");

    ctx.save();
    ctx.translate(x, y);
    ctx.fillStyle = isPowered ? "rgba(18, 45, 64, .97)" : "rgba(15, 31, 48, .98)";
    ctx.strokeStyle = isHinted ? "#c4a8ff" : (isSelected ? "#e5f6ff" : (isPowered ? "rgba(74, 184, 232, .68)" : "rgba(47, 70, 91, .86)"));
    ctx.lineWidth = isHinted || isSelected ? 2.5 : 1.2;
    ctx.shadowColor = isHinted ? "#aa83ff" : (isSelected ? "#57c4ff" : (isPowered ? "rgba(40, 168, 230, .24)" : "transparent"));
    ctx.shadowBlur = isHinted ? 17 : (isSelected ? 14 : (isPowered ? 15 : 0));
    ctx.beginPath();
    ctx.roundRect(0, 0, TILE_SIZE, TILE_SIZE, 10);
    ctx.fill();
    ctx.stroke();
    ctx.shadowBlur = 0;

    ctx.save();
    ctx.translate(center, center);
    ctx.rotate(tile.angle);
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    for (const port of tile.ports) {
      const [px, py] = portPoint(port);
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(px, py);
      ctx.strokeStyle = "rgba(58, 93, 119, .3)";
      ctx.lineWidth = 8;
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(px, py);
      ctx.strokeStyle = pathColor;
      ctx.lineWidth = 3.2;
      ctx.shadowColor = pathColor;
      ctx.shadowBlur = isPowered ? 10 : (isConnected ? 6 : 3);
      ctx.stroke();
      ctx.shadowBlur = 0;
      ctx.beginPath();
      ctx.arc(px, py, 3.7, 0, Math.PI * 2);
      ctx.fillStyle = pathColor;
      ctx.shadowColor = pathColor;
      ctx.shadowBlur = isPowered ? 7 : 2;
      ctx.fill();

      const indicatorAngle = port === "N" ? 0 : port === "E" ? Math.PI / 2 : port === "S" ? Math.PI : Math.PI * 1.5;
      ctx.save();
      ctx.translate(px * 0.67, py * 0.67);
      ctx.rotate(indicatorAngle);
      ctx.beginPath();
      ctx.moveTo(-2, 1.5);
      ctx.lineTo(0, -2);
      ctx.lineTo(2, 1.5);
      ctx.strokeStyle = isPowered ? "#d7f5ff" : "#bed4e4";
      ctx.lineWidth = 1.25;
      ctx.shadowBlur = 0;
      ctx.stroke();
      ctx.restore();
    }
    ctx.shadowBlur = 0;
    ctx.beginPath();
    ctx.arc(0, 0, 3, 0, Math.PI * 2);
    ctx.fillStyle = isPowered ? "#d0f3ff" : "#c0d8e9";
    ctx.fill();
    ctx.restore();

    ctx.fillStyle = isPowered ? "#8bd5f7" : "rgba(142, 164, 183, .6)";
    ctx.font = "500 6px 'DM Mono', monospace";
    ctx.textAlign = "left";
    ctx.fillText(String(tile.row * GRID_SIZE + tile.col + 1).padStart(2, "0"), 6, 10);
    ctx.restore();
    if (tile.ports.length === 4) drawCrossPulse(tile);
  }

  function drawCrossPulse(tile) {
    if (!isFullyConnectedCross(tile)) return;
    const { x, y } = tilePosition(tile.row, tile.col);
    const progress = reducedMotion ? 0.35 : (elapsed % 1150) / 1150;
    const radius = 9 + progress * 12;
    const alpha = (1 - progress) * 0.72;
    ctx.save();
    ctx.translate(x + TILE_SIZE / 2, y + TILE_SIZE / 2);
    ctx.beginPath();
    ctx.arc(0, 0, radius, 0, Math.PI * 2);
    ctx.strokeStyle = `rgba(154, 233, 255, ${alpha})`;
    ctx.lineWidth = 1.5;
    ctx.shadowColor = "#8ee9ff";
    ctx.shadowBlur = 5 + alpha * 12;
    ctx.stroke();
    ctx.restore();
  }

  function portPoint(port) {
    if (port === "N") return [0, -TILE_SIZE / 2];
    if (port === "E") return [TILE_SIZE / 2, 0];
    if (port === "S") return [0, TILE_SIZE / 2];
    return [-TILE_SIZE / 2, 0];
  }

  function drawElectricityFlow() {
    if (!powered.size || flowOrder.length < 2) return;
    const steps = (elapsed - flowStartedAt) / FLOW_STEP_MS;
    const edgeIndex = Math.floor(steps);
    if (edgeIndex < 0 || edgeIndex >= flowOrder.length - 1) return;
    const fraction = Math.max(0, Math.min(1, steps - edgeIndex));
    const [fromX, fromY] = tileCenter(flowOrder[edgeIndex]);
    const [toX, toY] = tileCenter(flowOrder[edgeIndex + 1]);
    const x = fromX + (toX - fromX) * fraction;
    const y = fromY + (toY - fromY) * fraction;
    ctx.save();
    ctx.beginPath();
    ctx.arc(x, y, 4.2, 0, Math.PI * 2);
    ctx.fillStyle = "#e0f6ff";
    ctx.shadowColor = "#75cfff";
    ctx.shadowBlur = 15;
    ctx.fill();
    ctx.restore();
  }

  function draw() {
    ctx.clearRect(0, 0, WIDTH, HEIGHT);
    drawBackground();
    drawTerminals();
    for (const row of tiles) for (const tile of row) drawTile(tile);
    drawMatchedLinks();
    drawElectricityFlow();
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

  function advanceElectricity() {
    if (!flowOrder.length) return;
    const poweredCount = reducedMotion
      ? flowOrder.length
      : Math.min(flowOrder.length, 1 + Math.floor(Math.max(0, elapsed - flowStartedAt) / FLOW_STEP_MS));
    powered = new Set(flowOrder.slice(0, poweredCount));
    updatePhaseHud(countRepairedConnections());
    if (solved && powered.has(keyOf(EXIT)) && powered.size === flowOrder.length) finishPhase();
  }

  function finishPhase() {
    if (phaseFinished) return;
    phaseFinished = true;
    signalHeading.textContent = "ROUTE COMPLETE";
    exitStatusText.textContent = "Activated";
    hintButton.disabled = true;
    continueButton.disabled = false;
    continueButton.innerHTML = 'Continue to Phase 10 <span aria-hidden="true">→</span>';
    winOverlay.classList.add("visible");
    winOverlay.setAttribute("aria-hidden", "false");
  }

  function animate(timestamp) {
    if (!lastTime) lastTime = timestamp;
    const delta = Math.min(timestamp - lastTime, 50);
    lastTime = timestamp;
    elapsed += delta;
    let shouldUpdateConnections = false;

    for (const row of tiles) {
      for (const tile of row) {
        if (!tile.animating) continue;
        const progress = reducedMotion ? 1 : Math.min((elapsed - tile.animationStart) / 190, 1);
        const eased = 1 - Math.pow(1 - progress, 3);
        tile.angle = tile.startAngle + (tile.endAngle - tile.startAngle) * eased;
        if (progress === 1) {
          tile.angle = tile.endAngle;
          if (tile.pendingTurns > 0) {
            tile.pendingTurns--;
            startQuarterTurn(tile);
          } else {
            tile.animating = false;
            shouldUpdateConnections = true;
          }
        }
      }
    }
    if (shouldUpdateConnections) updateConnections();
    advanceElectricity();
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
  hintButton.addEventListener("click", showHint);
  resetButton.addEventListener("click", () => {
    playSound(300);
    makePuzzle();
  });
  soundButton.addEventListener("click", () => {
    soundEnabled = !soundEnabled;
    soundButton.classList.toggle("is-muted", !soundEnabled);
    soundButton.setAttribute("aria-pressed", String(soundEnabled));
    soundButton.setAttribute("aria-label", soundEnabled ? "Mute sound effects" : "Enable sound effects");
    soundButton.title = soundEnabled ? "Mute sound effects" : "Enable sound effects";
    if (soundEnabled) playSound(560);
  });
  continueButton.addEventListener("click", () => {
    if (!winOverlay.classList.contains("visible")) return;
    winOverlay.classList.remove("visible");
    winOverlay.setAttribute("aria-hidden", "true");
    continueButton.disabled = true;
    continueButton.innerHTML = 'Phase 10 unlocked <span aria-hidden="true">✓</span>';
    signalHeading.textContent = "PHASE 10 UNLOCKED";
  });
  tutorialCloseButton.addEventListener("click", () => {
    tutorialOverlay.classList.add("is-dismissed");
    tutorialOverlay.setAttribute("aria-hidden", "true");
    hintButton.focus();
  });
  window.addEventListener("resize", resizeCanvas);

  if (!AudioContextClass) {
    soundButton.disabled = true;
    soundButton.title = "Sound effects unavailable";
    soundButton.setAttribute("aria-label", "Sound effects unavailable");
  }

  makePuzzle();
  resizeCanvas();
  tutorialCloseButton.focus();
  requestAnimationFrame(animate);
})();

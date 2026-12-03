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
  const tileInfoTitle = document.getElementById("tileInfoTitle");
  const tileInfoText = document.getElementById("tileInfoText");
  const resetButton = document.getElementById("resetButton");
  const nextPhaseButton = document.getElementById("nextPhaseButton");
  const winOverlay = document.getElementById("winOverlay");
  const editionPhase = document.getElementById("editionPhase");
  const signalHeading = document.getElementById("signalHeading");

  const WIDTH = 960;
  const HEIGHT = 480;
  const GRID_SIZE = 4;
  const TILE_SIZE = 84;
  const GAP = 12;
  const GRID_X = 294;
  const GRID_Y = 54;
  const PORTS = ["N", "E", "S", "W"];
  const SOURCE = [0, 0];
  const EXIT = [0, 3];
  const ROUTE = [
    [0, 0], [0, 1], [0, 2], [1, 2],
    [2, 2], [2, 1], [1, 1], [1, 0],
    [2, 0], [3, 0], [3, 1], [3, 2],
    [3, 3], [2, 3], [1, 3], [0, 3]
  ];
  const JUNCTION_LINKS = [
    [[0, 1], [1, 1]],
    [[2, 2], [2, 3]],
    [[3, 1], [2, 1]]
  ];
  const FLOW_STEP_MS = 145;
  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  let tiles = [];
  let connected = new Set();
  let powered = new Set();
  let flowOrder = [];
  let flowEdges = [];
  let flowStartedAt = 0;
  let activeRouteComplete = false;
  let selectedTile = null;
  let solved = false;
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
    const targets = Array.from({ length: GRID_SIZE }, () =>
      Array.from({ length: GRID_SIZE }, () => new Set())
    );
    function addPort(row, col, port) {
      targets[row][col].add(port);
    }

    ROUTE.forEach(([row, col], index) => {
      const current = [row, col];
      if (index === 0) addPort(row, col, "W");
      else addPort(row, col, directionBetween(current, ROUTE[index - 1]));
      if (index === ROUTE.length - 1) addPort(row, col, "E");
      else addPort(row, col, directionBetween(current, ROUTE[index + 1]));
    });

    for (const [a, b] of JUNCTION_LINKS) {
      addPort(a[0], a[1], directionBetween(a, b));
      addPort(b[0], b[1], directionBetween(b, a));
    }

    return targets.map(row => row.map(ports => PORTS.filter(port => ports.has(port))));
  }

  const TARGETS = makeTargetGrid();

  function rotatePort(port, turns) {
    return PORTS[(PORTS.indexOf(port) + turns) % PORTS.length];
  }

  function isStraight(ports) {
    return ports.length === 2 && rotatePort(ports[0], 2) === ports[1];
  }

  function randomIncorrectTurns(ports, isSource) {
    if (isSource || isStraight(ports)) return Math.random() < 0.5 ? 1 : 3;
    return 1 + Math.floor(Math.random() * 3);
  }

  function makePuzzle() {
    solved = false;
    selectedTile = null;
    powered.clear();
    connected.clear();
    flowOrder = [];
    flowEdges = [];
    activeRouteComplete = false;
    tiles = TARGETS.map((row, r) => row.map((ports, c) => {
      const isSource = r === SOURCE[0] && c === SOURCE[1];
      const turns = randomIncorrectTurns(ports, isSource);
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
    nextPhaseButton.hidden = true;
    nextPhaseButton.disabled = false;
    nextPhaseButton.innerHTML = 'Next phase <span aria-hidden="true">→</span>';
    phaseNumber.textContent = "04";
    editionPhase.textContent = "04";
    signalHeading.textContent = "THE SIGNAL IS LOST";
    updateTileInfo(null);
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
      tileInfoTitle.textContent = "TILE GUIDE · SELECT A TILE";
      tileInfoText.textContent = "Choose a circuit tile to see its type and open connection directions.";
      return;
    }

    const ports = tilePorts(tile);
    const type = tile.ports.length === 3 ? "T-JUNCTION" : (isStraight(tile.ports) ? "STRAIGHT" : "CORNER");
    const arrows = { N: "↑", E: "→", S: "↓", W: "←" };
    const directions = ports.map(port => arrows[port]).join(" ");
    const tileNumber = String(tile.row * GRID_SIZE + tile.col + 1).padStart(2, "0");
    tileInfoTitle.textContent = `TILE ${tileNumber} · ${type}`;
    tileInfoText.textContent = `Open connections: ${directions}. Click to rotate 90° clockwise.`;
  }

  function updateConnections() {
    connected = new Set();
    powered = new Set();
    flowOrder = [];
    flowEdges = [];
    const sourceKey = `${SOURCE[0]},${SOURCE[1]}`;
    const exitKey = `${EXIT[0]},${EXIT[1]}`;

    if (hasPort(tiles[SOURCE[0]][SOURCE[1]], "W")) {
      const queue = [SOURCE];
      connected.add(sourceKey);
      flowOrder.push(sourceKey);
      while (queue.length) {
        const [row, col] = queue.shift();
        const tile = tiles[row][col];
        const currentKey = `${row},${col}`;
        const neighbors = [
          ["N", row - 1, col, "S"],
          ["E", row, col + 1, "W"],
          ["S", row + 1, col, "N"],
          ["W", row, col - 1, "E"]
        ];
        for (const [port, nextRow, nextCol, opposite] of neighbors) {
          if (nextRow < 0 || nextRow >= GRID_SIZE || nextCol < 0 || nextCol >= GRID_SIZE || !hasPort(tile, port)) continue;
          const nextKey = `${nextRow},${nextCol}`;
          if (!hasPort(tiles[nextRow][nextCol], opposite) || connected.has(nextKey)) continue;
          connected.add(nextKey);
          queue.push([nextRow, nextCol]);
          flowOrder.push(nextKey);
          flowEdges.push([currentKey, nextKey]);
        }
      }
    }

    flowStartedAt = elapsed;
    activeRouteComplete = connected.size === GRID_SIZE * GRID_SIZE &&
      connected.has(exitKey) &&
      hasPort(tiles[EXIT[0]][EXIT[1]], "E");
    const count = connected.size;
    const percent = Math.round(count / (GRID_SIZE * GRID_SIZE) * 100);
    tileCountLabel.textContent = String(count);
    completionPercentage.textContent = `${percent}%`;
    progressBar.style.width = `${percent}%`;
    if (count) {
      signalHeading.textContent = "SIGNAL IN PROGRESS";
      statusText.textContent = "Connections found";
    } else {
      signalHeading.textContent = "THE SIGNAL IS LOST";
      statusText.textContent = "Awaiting signal";
    }
    if (!solved) statusCard.classList.remove("is-live");
  }

  function finishPhase() {
    if (solved) return;
    solved = true;
    signalHeading.textContent = "SIGNAL RESTORED";
    statusText.textContent = "Phase complete";
    statusCard.classList.add("is-live");
    nextPhaseButton.hidden = false;
    winOverlay.classList.add("visible");
    winOverlay.setAttribute("aria-hidden", "false");
  }

  function startRotation(tile) {
    if (solved) return;
    selectedTile = `${tile.row},${tile.col}`;
    updateTileInfo(tile);
    if (tile.animating) return;
    tile.turns = (tile.turns + 1) % PORTS.length;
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

  function tileCenter(key) {
    const [row, col] = key.split(",").map(Number);
    const position = tilePosition(row, col);
    return [position.x + TILE_SIZE / 2, position.y + TILE_SIZE / 2];
  }

  function drawBackground() {
    ctx.fillStyle = "#091625";
    ctx.fillRect(0, 0, WIDTH, HEIGHT);
    const gradient = ctx.createRadialGradient(479, 239, 40, 479, 239, 500);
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
    ctx.moveTo(20, 430); ctx.lineTo(68, 430); ctx.lineTo(80, 418); ctx.lineTo(80, 406);
    ctx.moveTo(940, 430); ctx.lineTo(886, 430); ctx.lineTo(874, 418); ctx.lineTo(874, 406);
    ctx.stroke();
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
    } else if (state === "matched") {
      ctx.strokeStyle = `rgba(56, 142, 194, ${0.35 + pulse * 0.4})`;
      ctx.shadowColor = "#3e9bc9";
      ctx.shadowBlur = 2 + pulse * 5;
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
    const sourceKey = `${SOURCE[0]},${SOURCE[1]}`;
    const exitKey = `${EXIT[0]},${EXIT[1]}`;
    const sourcePosition = tilePosition(SOURCE[0], SOURCE[1]);
    const exitPosition = tilePosition(EXIT[0], EXIT[1]);
    const sourceY = sourcePosition.y + TILE_SIZE / 2;
    const exitY = exitPosition.y + TILE_SIZE / 2;
    const exitX = GRID_X + GRID_SIZE * TILE_SIZE + (GRID_SIZE - 1) * GAP + 72;
    drawConnection([[252, sourceY], [GRID_X, sourceY]], powered.has(sourceKey) ? "live" : "disconnected");
    drawConnection([[exitPosition.x + TILE_SIZE, exitY], [exitX - 24, exitY]], powered.has(exitKey) ? "live" : "disconnected");
    drawModule(230, sourceY, "source", powered.has(sourceKey));
    drawModule(exitX, exitY, "exit", powered.has(exitKey));

    ctx.save();
    ctx.textAlign = "center";
    ctx.font = "500 9px 'DM Mono', monospace";
    ctx.fillStyle = "#9bb0c2";
    ctx.fillText("POWER", 230, sourceY + 39);
    ctx.fillText("EXIT", exitX, exitY + 39);
    ctx.font = "400 7px 'DM Mono', monospace";
    ctx.fillStyle = powered.has(sourceKey) ? "#57bfff" : "#506a81";
    ctx.fillText(powered.has(sourceKey) ? "LIVE" : "SOURCE", 230, sourceY + 51);
    ctx.fillStyle = powered.has(exitKey) ? "#72eeb1" : "#506a81";
    ctx.fillText(powered.has(exitKey) ? "ACTIVE" : "LOCKED", exitX, exitY + 51);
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
          const y = position.y + TILE_SIZE / 2;
          drawConnection([[position.x + TILE_SIZE, y], [position.x + TILE_SIZE + GAP, y]], live ? "live" : (matched ? "matched" : "disconnected"));
        }
        if (row < GRID_SIZE - 1) {
          const neighbor = tiles[row + 1][col];
          const matched = hasPort(tile, "S") && hasPort(neighbor, "N");
          const live = matched && powered.has(`${row},${col}`) && powered.has(`${row + 1},${col}`);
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
    const isPowered = powered.has(key);
    const isSelected = selectedTile === key;

    ctx.save();
    ctx.translate(x, y);
    ctx.fillStyle = isPowered ? "rgba(18, 45, 64, .97)" : "rgba(15, 31, 48, .98)";
    ctx.strokeStyle = isSelected ? "#e5f6ff" : (isPowered ? "rgba(74, 184, 232, .68)" : "rgba(47, 70, 91, .86)");
    ctx.lineWidth = isSelected ? 2.5 : 1.2;
    ctx.shadowColor = isSelected ? "#57c4ff" : (isPowered ? "rgba(40, 168, 230, .24)" : "transparent");
    ctx.shadowBlur = isSelected ? 14 : (isPowered ? 15 : 0);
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
    const ports = tile.ports;
    const pathColor = isPowered ? "#61ceff" : (isConnected ? "#65acd2" : "#7799b2");
    ctx.beginPath();
    for (const port of ports) {
      const [px, py] = portPoint(port);
      ctx.moveTo(0, 0);
      ctx.lineTo(px, py);
    }
    ctx.strokeStyle = "rgba(58, 93, 119, .3)";
    ctx.lineWidth = 9;
    ctx.stroke();
    ctx.strokeStyle = pathColor;
    ctx.lineWidth = 3.5;
    ctx.shadowColor = pathColor;
    ctx.shadowBlur = isPowered ? 11 : (isConnected ? 6 : 3);
    ctx.stroke();
    ctx.shadowBlur = 0;

    for (const port of ports) {
      const [px, py] = portPoint(port);
      const indicatorAngle = port === "N" ? 0 : port === "E" ? Math.PI / 2 : port === "S" ? Math.PI : Math.PI * 1.5;
      ctx.beginPath();
      ctx.arc(px, py, 4, 0, Math.PI * 2);
      ctx.fillStyle = pathColor;
      ctx.shadowColor = pathColor;
      ctx.shadowBlur = isPowered ? 8 : 3;
      ctx.fill();
      ctx.save();
      ctx.translate(px * 0.68, py * 0.68);
      ctx.rotate(indicatorAngle);
      ctx.beginPath();
      ctx.moveTo(-2.2, 1.7);
      ctx.lineTo(0, -2.2);
      ctx.lineTo(2.2, 1.7);
      ctx.strokeStyle = isPowered ? "#d7f5ff" : "#bed4e4";
      ctx.lineWidth = 1.4;
      ctx.shadowBlur = 0;
      ctx.stroke();
      ctx.restore();
    }
    ctx.shadowBlur = 0;
    ctx.beginPath();
    ctx.arc(0, 0, 3.2, 0, Math.PI * 2);
    ctx.fillStyle = isPowered ? "#d0f3ff" : "#c0d8e9";
    ctx.fill();
    ctx.restore();

    ctx.fillStyle = isPowered ? "#8bd5f7" : "rgba(142, 164, 183, .6)";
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

  function drawElectricityFlow() {
    if (!powered.size) return;
    const edgePosition = (elapsed - flowStartedAt) / FLOW_STEP_MS;
    const edgeIndex = Math.floor(edgePosition);
    if (edgeIndex < 0 || edgeIndex >= flowEdges.length) return;
    const fraction = Math.max(0, Math.min(1, edgePosition - edgeIndex));
    const [fromKey, toKey] = flowEdges[edgeIndex];
    const [fromX, fromY] = tileCenter(fromKey);
    const [toX, toY] = tileCenter(toKey);
    const x = fromX + (toX - fromX) * fraction;
    const y = fromY + (toY - fromY) * fraction;
    ctx.save();
    ctx.beginPath();
    ctx.arc(x, y, 4.5, 0, Math.PI * 2);
    ctx.fillStyle = "#e0f6ff";
    ctx.shadowColor = "#75cfff";
    ctx.shadowBlur = 17;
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
    if (!flowOrder.length) {
      powered = new Set();
      return;
    }
    const stepCount = reducedMotion
      ? flowOrder.length
      : Math.min(flowOrder.length, 1 + Math.floor(Math.max(0, elapsed - flowStartedAt) / FLOW_STEP_MS));
    powered = new Set(flowOrder.slice(0, stepCount));
    if (activeRouteComplete && stepCount === GRID_SIZE * GRID_SIZE) finishPhase();
  }

  function animate(timestamp) {
    if (!lastTime) lastTime = timestamp;
    const delta = Math.min(timestamp - lastTime, 50);
    lastTime = timestamp;
    elapsed += delta;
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
  resetButton.addEventListener("click", makePuzzle);
  nextPhaseButton.addEventListener("click", () => {
    if (!solved) return;
    nextPhaseButton.disabled = true;
    nextPhaseButton.innerHTML = 'Phase 5 unlocked <span aria-hidden="true">✓</span>';
    statusText.textContent = "Phase 5 unlocked";
  });
  window.addEventListener("resize", resizeCanvas);

  makePuzzle();
  resizeCanvas();
  requestAnimationFrame(animate);
})();

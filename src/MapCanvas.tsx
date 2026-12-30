import React, { useEffect, useRef } from "react";
import { CIVS, MINOR_FACTIONS, RESOURCE_INFO, TERRAIN_INFO, UNITS } from "./data";
import { hexNeighbors } from "./mapGen";
import type { GameState } from "./types";

interface MapCanvasProps {
  state: GameState;
  selectedUnitId: string | null;
  selectedHex: { col: number; row: number } | null;
  reachableHexes: { col: number; row: number }[];
  attackableHexes: { col: number; row: number }[];
  centerTarget: { col: number; row: number; seq: number } | null;
  zoomDelta: { delta: number; seq: number } | null;
  onSelectHex: (col: number, row: number) => void;
}

const BASE_HEX_R = 28;
const SQRT3 = Math.sqrt(3);

function hexToPixel(col: number, row: number, r: number): { x: number; y: number } {
  const x = r * SQRT3 * (col + 0.5 * (row & 1));
  const y = r * 1.5 * row;
  return { x, y };
}

function pixelToHex(px: number, py: number, r: number, width: number, height: number): { col: number; row: number } | null {
  const approxRow = Math.round(py / (r * 1.5));
  let bestCol = -1;
  let bestRow = -1;
  let bestDist = Infinity;

  for (let row = Math.max(0, approxRow - 2); row <= Math.min(height - 1, approxRow + 2); row++) {
    const approxCol = Math.round(px / (r * SQRT3) - 0.5 * (row & 1));
    for (let col = Math.max(0, approxCol - 2); col <= Math.min(width - 1, approxCol + 2); col++) {
      const p = hexToPixel(col, row, r);
      const dx = p.x - px;
      const dy = p.y - py;
      const d = dx * dx + dy * dy;
      if (d < bestDist) {
        bestDist = d;
        bestCol = col;
        bestRow = row;
      }
    }
  }
  if (bestCol < 0 || bestDist > r * r * 1.2) return null;
  return { col: bestCol, row: bestRow };
}

function drawHexPath(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number): void {
  ctx.beginPath();
  for (let i = 0; i < 6; i++) {
    const angle = (Math.PI / 180) * (60 * i - 30);
    const x = cx + r * Math.cos(angle);
    const y = cy + r * Math.sin(angle);
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
}

function hexCorner(cx: number, cy: number, r: number, i: number): { x: number; y: number } {
  const angle = (Math.PI / 180) * (60 * i - 30);
  return { x: cx + r * Math.cos(angle), y: cy + r * Math.sin(angle) };
}

// Neighbor direction index mapping to hex edge corners (pointy-top odd-r)
function getEdgeCornersForNeighbor(col: number, row: number, nCol: number, nRow: number): [number, number] | null {
  const isOdd = (row & 1) === 1;
  const dc = nCol - col;
  const dr = nRow - row;
  // Corners: 0 (-30°), 1 (30°), 2 (90°), 3 (150°), 4 (210°), 5 (270°)
  if (dc === 1 && dr === 0) return [0, 1]; // East
  if (dc === -1 && dr === 0) return [3, 4]; // West
  if (isOdd) {
    if (dc === 1 && dr === -1) return [5, 0]; // NE
    if (dc === 0 && dr === -1) return [4, 5]; // NW
    if (dc === 1 && dr === 1) return [1, 2]; // SE
    if (dc === 0 && dr === 1) return [2, 3]; // SW
  } else {
    if (dc === 0 && dr === -1) return [5, 0]; // NE
    if (dc === -1 && dr === -1) return [4, 5]; // NW
    if (dc === 0 && dr === 1) return [1, 2]; // SE
    if (dc === -1 && dr === 1) return [2, 3]; // SW
  }
  return null;
}

export const MapCanvas: React.FC<MapCanvasProps> = ({
  state,
  selectedUnitId,
  selectedHex,
  reachableHexes,
  attackableHexes,
  centerTarget,
  zoomDelta,
  onSelectHex,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const camRef = useRef({ x: 0, y: 0, zoom: 1.0, initialized: false });
  const dragRef = useRef({
    active: false,
    moved: false,
    startX: 0,
    startY: 0,
    camStartX: 0,
    camStartY: 0,
    pinchDist: 0,
    pinchZoom: 1,
  });

  // Center camera on target when requested
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    if (!camRef.current.initialized || centerTarget) {
      const target = centerTarget ?? (() => {
        const myUnit = state.units.find((u) => u.civId === state.humanCivId);
        const myCity = state.cities.find((c) => c.civId === state.humanCivId);
        if (myUnit) return { col: myUnit.col, row: myUnit.row };
        if (myCity) return { col: myCity.col, row: myCity.row };
        return { col: 15, row: 14 };
      })();
      const p = hexToPixel(target.col, target.row, BASE_HEX_R);
      camRef.current.x = p.x;
      camRef.current.y = p.y;
      camRef.current.initialized = true;
    }
  }, [centerTarget, state.humanCivId]);

  useEffect(() => {
    if (!zoomDelta) return;
    camRef.current.zoom = Math.max(0.45, Math.min(2.1, camRef.current.zoom + zoomDelta.delta));
  }, [zoomDelta]);

  // Main render loop triggered on state/selection changes + animation frame for smooth pan
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    let rafId = 0;

    const render = () => {
      const dpr = window.devicePixelRatio || 1;
      const rect = canvas.getBoundingClientRect();
      if (canvas.width !== Math.round(rect.width * dpr) || canvas.height !== Math.round(rect.height * dpr)) {
        canvas.width = Math.round(rect.width * dpr);
        canvas.height = Math.round(rect.height * dpr);
      }

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.fillStyle = "#12100e";
      ctx.fillRect(0, 0, rect.width, rect.height);

      const { x: camX, y: camY, zoom } = camRef.current;
      const r = BASE_HEX_R * zoom;

      ctx.save();
      ctx.translate(rect.width / 2 - camX * zoom, rect.height / 2 - camY * zoom);

      const human = state.humanCivId;
      const reachSet = new Set(reachableHexes.map((h) => `${h.col},${h.row}`));
      const atkSet = new Set(attackableHexes.map((h) => `${h.col},${h.row}`));

      // Compute visible bounds to skip offscreen tiles
      const minWorldX = camX * zoom - rect.width / 2 - r * 2;
      const maxWorldX = camX * zoom + rect.width / 2 + r * 2;
      const minWorldY = camY * zoom - rect.height / 2 - r * 2;
      const maxWorldY = camY * zoom + rect.height / 2 + r * 2;

      // 1. Draw hexes
      for (let row = 0; row < state.height; row++) {
        for (let col = 0; col < state.width; col++) {
          const p = hexToPixel(col, row, r);
          if (p.x < minWorldX || p.x > maxWorldX || p.y < minWorldY || p.y > maxWorldY) continue;

          const tile = state.tiles[row][col];
          const fog = tile.fog[human] ?? 0;

          drawHexPath(ctx, p.x, p.y, r + 0.4);
          if (fog === 0) {
            ctx.fillStyle = "#1c1814";
            ctx.fill();
            ctx.strokeStyle = "rgba(255,235,200,0.05)";
            ctx.lineWidth = 1;
            ctx.stroke();
            continue;
          }

          ctx.fillStyle = TERRAIN_INFO[tile.terrain].color;
          ctx.fill();

          // Subtle region ownership tint
          if (tile.regionId >= 0) {
            const reg = state.regions[tile.regionId];
            if (reg?.ownerCivId) {
              ctx.fillStyle = CIVS[reg.ownerCivId].color + "28";
              ctx.fill();
            }
          }

          // Subtle grid stroke
          ctx.strokeStyle = "rgba(0,0,0,0.22)";
          ctx.lineWidth = 0.8;
          ctx.stroke();

          // Terrain details
          if (tile.terrain === "mountain") {
            ctx.fillStyle = "#7c746c";
            ctx.beginPath();
            ctx.moveTo(p.x, p.y - r * 0.55);
            ctx.lineTo(p.x - r * 0.45, p.y + r * 0.35);
            ctx.lineTo(p.x + r * 0.45, p.y + r * 0.35);
            ctx.closePath();
            ctx.fill();
            ctx.fillStyle = "#e7e5e4";
            ctx.beginPath();
            ctx.moveTo(p.x, p.y - r * 0.55);
            ctx.lineTo(p.x - r * 0.16, p.y - r * 0.22);
            ctx.lineTo(p.x + r * 0.16, p.y - r * 0.22);
            ctx.closePath();
            ctx.fill();
          } else if (tile.terrain === "forest") {
            ctx.fillStyle = "#1b3b26";
            ctx.beginPath();
            ctx.arc(p.x - r * 0.22, p.y - r * 0.1, r * 0.22, 0, Math.PI * 2);
            ctx.arc(p.x + r * 0.2, p.y - r * 0.05, r * 0.2, 0, Math.PI * 2);
            ctx.arc(p.x, p.y + r * 0.18, r * 0.22, 0, Math.PI * 2);
            ctx.fill();
          } else if (tile.terrain === "hills") {
            ctx.strokeStyle = "rgba(55,42,28,0.45)";
            ctx.lineWidth = Math.max(1.2, 1.8 * zoom);
            ctx.beginPath();
            ctx.arc(p.x, p.y + r * 0.25, r * 0.38, Math.PI * 1.15, Math.PI * 1.85);
            ctx.stroke();
          }

          // River
          if (tile.river) {
            ctx.strokeStyle = "#38bdf8";
            ctx.lineWidth = Math.max(1.8, 2.8 * zoom);
            ctx.beginPath();
            ctx.moveTo(p.x - r * 0.3, p.y - r * 0.55);
            ctx.quadraticCurveTo(p.x + r * 0.15, p.y, p.x - r * 0.2, p.y + r * 0.55);
            ctx.stroke();
          }

          // Road
          if (tile.hasRoad) {
            ctx.strokeStyle = "#d6c3a5";
            ctx.lineWidth = Math.max(1.5, 2.2 * zoom);
            ctx.setLineDash([3 * zoom, 2 * zoom]);
            ctx.beginPath();
            ctx.moveTo(p.x - r * 0.4, p.y);
            ctx.lineTo(p.x + r * 0.4, p.y);
            ctx.stroke();
            ctx.setLineDash([]);
          }

          // Resource or Improvement icon
          if (zoom >= 0.65) {
            if (tile.improvement) {
              const impIcon = tile.improvement === "farm" ? "🌾" : tile.improvement === "mine" ? "⛏️" : "🏕️";
              ctx.font = `${Math.round(12 * zoom)}px sans-serif`;
              ctx.textAlign = "center";
              ctx.textBaseline = "middle";
              ctx.fillText(impIcon, p.x + r * 0.32, p.y + r * 0.3);
            } else if (tile.resource) {
              ctx.font = `${Math.round(12 * zoom)}px sans-serif`;
              ctx.textAlign = "center";
              ctx.textBaseline = "middle";
              ctx.fillText(RESOURCE_INFO[tile.resource].icon, p.x, p.y + r * 0.32);
            }
          }

          // Explored fog veil
          if (fog === 1) {
            drawHexPath(ctx, p.x, p.y, r + 0.3);
            ctx.fillStyle = "rgba(18, 15, 12, 0.52)";
            ctx.fill();
          }

          // Reachable / Attackable highlights
          const k = `${col},${row}`;
          if (reachSet.has(k)) {
            drawHexPath(ctx, p.x, p.y, r - 1.5);
            ctx.fillStyle = "rgba(56, 189, 248, 0.28)";
            ctx.fill();
            ctx.strokeStyle = "#38bdf8";
            ctx.lineWidth = 1.6;
            ctx.stroke();
          }
          if (atkSet.has(k)) {
            drawHexPath(ctx, p.x, p.y, r - 1.5);
            ctx.fillStyle = "rgba(239, 68, 68, 0.35)";
            ctx.fill();
            ctx.strokeStyle = "#ef4444";
            ctx.lineWidth = 2.2;
            ctx.stroke();
          }

          // Selected hex
          if (selectedHex && selectedHex.col === col && selectedHex.row === row) {
            drawHexPath(ctx, p.x, p.y, r - 1);
            ctx.strokeStyle = "#facc15";
            ctx.lineWidth = 2.6;
            ctx.stroke();
          }
        }
      }

      // 2. Draw Endless Legend Region Borders
      for (let row = 0; row < state.height; row++) {
        for (let col = 0; col < state.width; col++) {
          const tile = state.tiles[row][col];
          if (tile.regionId < 0 || (tile.fog[human] ?? 0) === 0) continue;
          const p = hexToPixel(col, row, r);
          if (p.x < minWorldX || p.x > maxWorldX || p.y < minWorldY || p.y > maxWorldY) continue;

          const reg = state.regions[tile.regionId];
          const borderColor = reg?.ownerCivId ? CIVS[reg.ownerCivId].color : "rgba(235, 215, 175, 0.42)";

          for (const n of hexNeighbors(col, row)) {
            const nt = state.tiles[n.row][n.col];
            if (nt.regionId === tile.regionId) continue;
            const corners = getEdgeCornersForNeighbor(col, row, n.col, n.row);
            if (!corners) continue;
            const c1 = hexCorner(p.x, p.y, r - 0.5, corners[0]);
            const c2 = hexCorner(p.x, p.y, r - 0.5, corners[1]);
            ctx.strokeStyle = borderColor;
            ctx.lineWidth = reg?.ownerCivId ? Math.max(2, 2.8 * zoom) : Math.max(1.2, 1.5 * zoom);
            ctx.beginPath();
            ctx.moveTo(c1.x, c1.y);
            ctx.lineTo(c2.x, c2.y);
            ctx.stroke();
          }
        }
      }

      // 3. Draw Region Names (subtle watermark when explored)
      if (zoom >= 0.55) {
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        for (const reg of state.regions) {
          const tCenter = state.tiles[reg.centerRow]?.[reg.centerCol];
          if (!tCenter || (tCenter.fog[human] ?? 0) === 0) continue;
          const p = hexToPixel(reg.centerCol, reg.centerRow, r);
          if (p.x < minWorldX || p.x > maxWorldX || p.y < minWorldY || p.y > maxWorldY) continue;
          ctx.font = `600 ${Math.max(9, Math.round(10.5 * zoom))}px sans-serif`;
          ctx.fillStyle = "rgba(0,0,0,0.65)";
          ctx.fillText(reg.name.toUpperCase(), p.x + 1, p.y - r * 0.95 + 1);
          ctx.fillStyle = reg.ownerCivId ? CIVS[reg.ownerCivId].accentColor : "rgba(243, 234, 216, 0.72)";
          ctx.fillText(reg.name.toUpperCase(), p.x, p.y - r * 0.95);
        }
      }

      // 4. Draw Minor Faction Villages
      for (const reg of state.regions) {
        if (!reg.minorFactionId || !reg.minorVillageHex) continue;
        const { col, row } = reg.minorVillageHex;
        const fog = state.tiles[row][col].fog[human] ?? 0;
        if (fog === 0) continue;
        const p = hexToPixel(col, row, r);
        const mf = MINOR_FACTIONS[reg.minorFactionId];
        const ringColor = reg.minorPacifiedBy ? CIVS[reg.minorPacifiedBy].color : "#f59e0b";

        ctx.beginPath();
        ctx.arc(p.x, p.y, r * 0.48, 0, Math.PI * 2);
        ctx.fillStyle = "rgba(24, 20, 16, 0.88)";
        ctx.fill();
        ctx.strokeStyle = ringColor;
        ctx.lineWidth = 2.4;
        ctx.stroke();

        ctx.font = `${Math.round(15 * zoom)}px sans-serif`;
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(mf.icon, p.x, p.y);
      }

      // 5. Draw Cities
      for (const city of state.cities) {
        const fog = state.tiles[city.row][city.col].fog[human] ?? 0;
        if (fog === 0) continue;
        const p = hexToPixel(city.col, city.row, r);
        const cDef = CIVS[city.civId];

        // Castle badge
        ctx.beginPath();
        ctx.arc(p.x, p.y, r * 0.56, 0, Math.PI * 2);
        ctx.fillStyle = cDef.color;
        ctx.fill();
        ctx.strokeStyle = city.isCapital ? "#facc15" : "#f8fafc";
        ctx.lineWidth = city.isCapital ? 2.6 : 1.8;
        ctx.stroke();

        ctx.font = `${Math.round(15 * zoom)}px sans-serif`;
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(city.isCapital ? "🏰" : "🏘️", p.x, p.y);

        // City nameplate
        const label = `${city.name} (${city.population})`;
        ctx.font = `700 ${Math.max(9, Math.round(10.5 * zoom))}px sans-serif`;
        const w = ctx.measureText(label).width + 10;
        const h = Math.max(14, 16 * zoom);
        const bx = p.x - w / 2;
        const by = p.y + r * 0.52;

        ctx.fillStyle = "rgba(15, 13, 11, 0.88)";
        ctx.fillRect(bx, by, w, h);
        ctx.strokeStyle = cDef.color;
        ctx.lineWidth = 1.3;
        ctx.strokeRect(bx, by, w, h);

        ctx.fillStyle = "#f8fafc";
        ctx.fillText(label, p.x, by + h / 2);

        // Governor crown if hero governs this city
        if (state.civs[city.civId].hero.governorCityId === city.id) {
          ctx.font = `${Math.round(12 * zoom)}px sans-serif`;
          ctx.fillText("👑", p.x + r * 0.45, p.y - r * 0.45);
        }

        // HP bar if damaged
        if (city.hp < city.maxHp) {
          const hpW = r * 1.1;
          ctx.fillStyle = "#1f2937";
          ctx.fillRect(p.x - hpW / 2, p.y - r * 0.72, hpW, 4);
          ctx.fillStyle = "#22c55e";
          ctx.fillRect(p.x - hpW / 2, p.y - r * 0.72, hpW * Math.max(0, city.hp / city.maxHp), 4);
        }
      }

      // 6. Draw Units & Heroes
      for (const unit of state.units) {
        const fog = state.tiles[unit.row][unit.col].fog[human] ?? 0;
        if (unit.civId !== human && fog < 2) continue;

        const p = hexToPixel(unit.col, unit.row, r);
        const cDef = CIVS[unit.civId];
        const isSelected = unit.id === selectedUnitId;

        // Slight offset if city is on same tile so both are visible
        const hasCityHere = state.cities.some((c) => c.col === unit.col && c.row === unit.row);
        const ux = hasCityHere ? p.x - r * 0.25 : p.x;
        const uy = hasCityHere ? p.y - r * 0.25 : p.y;
        const ur = r * (unit.isHero ? 0.5 : 0.42);

        // Hero golden aura
        if (unit.isHero) {
          ctx.beginPath();
          ctx.arc(ux, uy, ur + 3, 0, Math.PI * 2);
          ctx.strokeStyle = "#facc15";
          ctx.lineWidth = 2.5;
          ctx.stroke();
        }

        ctx.beginPath();
        ctx.arc(ux, uy, ur, 0, Math.PI * 2);
        ctx.fillStyle = cDef.color;
        ctx.fill();
        ctx.strokeStyle = isSelected ? "#ffffff" : "#0f172a";
        ctx.lineWidth = isSelected ? 2.6 : 1.5;
        ctx.stroke();

        const icon = unit.isHero ? state.civs[unit.civId].hero.icon : UNITS[unit.kind].icon;
        ctx.font = `${Math.round((unit.isHero ? 16 : 14) * zoom)}px sans-serif`;
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(icon, ux, uy);

        // Move ready dot for human units
        if (unit.civId === human && unit.movesLeft > 0) {
          ctx.beginPath();
          ctx.arc(ux + ur * 0.72, uy - ur * 0.72, Math.max(3, 3.6 * zoom), 0, Math.PI * 2);
          ctx.fillStyle = "#4ade80";
          ctx.fill();
        }

        // HP bar
        if (unit.hp < unit.maxHp) {
          const bw = ur * 2;
          ctx.fillStyle = "#111827";
          ctx.fillRect(ux - ur, uy + ur + 2, bw, 3.5);
          ctx.fillStyle = unit.hp / unit.maxHp > 0.4 ? "#22c55e" : "#ef4444";
          ctx.fillRect(ux - ur, uy + ur + 2, bw * Math.max(0, unit.hp / unit.maxHp), 3.5);
        }
      }

      ctx.restore();
      rafId = requestAnimationFrame(render);
    };

    rafId = requestAnimationFrame(render);
    return () => cancelAnimationFrame(rafId);
  }, [state, selectedUnitId, selectedHex, reachableHexes, attackableHexes]);

  const handleTap = (clientX: number, clientY: number) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const sx = clientX - rect.left;
    const sy = clientY - rect.top;
    const { x: camX, y: camY, zoom } = camRef.current;
    const wx = sx - rect.width / 2 + camX * zoom;
    const wy = sy - rect.height / 2 + camY * zoom;
    const hex = pixelToHex(wx, wy, BASE_HEX_R * zoom, state.width, state.height);
    if (hex) onSelectHex(hex.col, hex.row);
  };

  return (
    <canvas
      ref={canvasRef}
      style={{ width: "100%", height: "100%", display: "block", touchAction: "none", cursor: "grab" }}
      onMouseDown={(e) => {
        dragRef.current = {
          ...dragRef.current,
          active: true,
          moved: false,
          startX: e.clientX,
          startY: e.clientY,
          camStartX: camRef.current.x,
          camStartY: camRef.current.y,
        };
      }}
      onMouseMove={(e) => {
        if (!dragRef.current.active) return;
        const dx = e.clientX - dragRef.current.startX;
        const dy = e.clientY - dragRef.current.startY;
        if (Math.hypot(dx, dy) > 8) dragRef.current.moved = true;
        camRef.current.x = dragRef.current.camStartX - dx / camRef.current.zoom;
        camRef.current.y = dragRef.current.camStartY - dy / camRef.current.zoom;
      }}
      onMouseUp={(e) => {
        if (!dragRef.current.active) return;
        const wasMoved = dragRef.current.moved;
        dragRef.current.active = false;
        if (!wasMoved) handleTap(e.clientX, e.clientY);
      }}
      onWheel={(e) => {
        const delta = e.deltaY > 0 ? -0.12 : 0.12;
        camRef.current.zoom = Math.max(0.45, Math.min(2.1, camRef.current.zoom + delta));
      }}
      onTouchStart={(e) => {
        if (e.touches.length === 1) {
          const t = e.touches[0];
          dragRef.current = {
            ...dragRef.current,
            active: true,
            moved: false,
            startX: t.clientX,
            startY: t.clientY,
            camStartX: camRef.current.x,
            camStartY: camRef.current.y,
          };
        } else if (e.touches.length === 2) {
          const d = Math.hypot(
            e.touches[0].clientX - e.touches[1].clientX,
            e.touches[0].clientY - e.touches[1].clientY
          );
          dragRef.current.pinchDist = d;
          dragRef.current.pinchZoom = camRef.current.zoom;
          dragRef.current.moved = true;
        }
      }}
      onTouchMove={(e) => {
        if (e.touches.length === 1 && dragRef.current.active) {
          const t = e.touches[0];
          const dx = t.clientX - dragRef.current.startX;
          const dy = t.clientY - dragRef.current.startY;
          if (Math.hypot(dx, dy) > 8) dragRef.current.moved = true;
          camRef.current.x = dragRef.current.camStartX - dx / camRef.current.zoom;
          camRef.current.y = dragRef.current.camStartY - dy / camRef.current.zoom;
        } else if (e.touches.length === 2 && dragRef.current.pinchDist > 0) {
          const d = Math.hypot(
            e.touches[0].clientX - e.touches[1].clientX,
            e.touches[0].clientY - e.touches[1].clientY
          );
          const scale = d / dragRef.current.pinchDist;
          camRef.current.zoom = Math.max(0.45, Math.min(2.1, dragRef.current.pinchZoom * scale));
        }
      }}
      onTouchEnd={(e) => {
        if (e.touches.length === 0 && dragRef.current.active) {
          const wasMoved = dragRef.current.moved;
          dragRef.current.active = false;
          if (!wasMoved && e.changedTouches[0]) {
            handleTap(e.changedTouches[0].clientX, e.changedTouches[0].clientY);
          }
        }
      }}
    />
  );
};

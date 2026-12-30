import { CIV_IDS, MINOR_FACTIONS, REGION_DEFS } from "./data";
import type { CivId, HexTile, RegionState, ResourceType, TerrainType } from "./types";

export const MAP_WIDTH = 42;
export const MAP_HEIGHT = 28;

export function inBounds(col: number, row: number): boolean {
  return col >= 0 && col < MAP_WIDTH && row >= 0 && row < MAP_HEIGHT;
}

/** Odd-r offset hex neighbors */
export function hexNeighbors(col: number, row: number): { col: number; row: number }[] {
  const isOdd = (row & 1) === 1;
  const deltas = isOdd
    ? [
        [1, 0],
        [1, -1],
        [0, -1],
        [-1, 0],
        [0, 1],
        [1, 1],
      ]
    : [
        [1, 0],
        [0, -1],
        [-1, -1],
        [-1, 0],
        [-1, 1],
        [0, 1],
      ];
  const out: { col: number; row: number }[] = [];
  for (const [dc, dr] of deltas) {
    const nc = col + dc;
    const nr = row + dr;
    if (inBounds(nc, nr)) out.push({ col: nc, row: nr });
  }
  return out;
}

/** Cube distance between odd-r offset hexes */
export function hexDistance(c1: number, r1: number, c2: number, r2: number): number {
  const x1 = c1 - ((r1 - (r1 & 1)) >> 1);
  const z1 = r1;
  const y1 = -x1 - z1;
  const x2 = c2 - ((r2 - (r2 & 1)) >> 1);
  const z2 = r2;
  const y2 = -x2 - z2;
  return Math.max(Math.abs(x1 - x2), Math.abs(y1 - y2), Math.abs(z1 - z2));
}

function seededRand(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 0xffffffff;
  };
}

function emptyFog(): Record<CivId, number> {
  const fog = {} as Record<CivId, number>;
  for (const id of CIV_IDS) fog[id] = 0;
  return fog;
}

export interface GeneratedMap {
  tiles: HexTile[][];
  regions: RegionState[];
  startPositions: Record<CivId, { col: number; row: number }[]>;
}

export function generateMiddleEarthMap(seed = 3019): GeneratedMap {
  const rng = seededRand(seed);
  const tiles: HexTile[][] = [];

  for (let row = 0; row < MAP_HEIGHT; row++) {
    const rowArr: HexTile[] = [];
    for (let col = 0; col < MAP_WIDTH; col++) {
      // Western ocean (Belegaer) + Bay of Belfalas in southwest
      const coastWave = Math.sin(row * 0.35) * 1.4;
      const isWestOcean = col < 2 + coastWave;
      const isSouthBay = row >= 25 && col >= 5 && col <= 23 && Math.sin(col * 0.25) > -0.3;
      const isNorthIceSea = row === 0 && col < 10;

      if (isWestOcean || isSouthBay || isNorthIceSea) {
        const isDeep = col <= 0 || (isSouthBay && row === MAP_HEIGHT - 1);
        rowArr.push({
          col,
          row,
          terrain: isDeep ? "ocean" : "sea",
          regionId: -1,
          resource: null,
          improvement: null,
          hasRoad: false,
          river: false,
          fog: emptyFog(),
        });
        continue;
      }

      // Assign nearest region (Voronoi with slight organic warp)
      const warpX = Math.sin(row * 0.6 + col * 0.3) * 0.85;
      const warpY = Math.cos(col * 0.5 - row * 0.4) * 0.85;
      let bestRegionId = 0;
      let bestDist = Infinity;
      for (const reg of REGION_DEFS) {
        const dx = col + warpX - reg.centerCol;
        const dy = (row + warpY - reg.centerRow) * 1.15;
        const d = dx * dx + dy * dy;
        if (d < bestDist) {
          bestDist = d;
          bestRegionId = reg.id;
        }
      }

      const regDef = REGION_DEFS[bestRegionId];
      let terrain: TerrainType = regDef.biomeHint;
      const r = rng();

      // Regional terrain variety
      if (regDef.biomeHint === "plains") {
        if (r < 0.16) terrain = "forest";
        else if (r < 0.28) terrain = "hills";
      } else if (regDef.biomeHint === "forest") {
        if (r < 0.32) terrain = "plains";
        else if (r < 0.44) terrain = "hills";
      } else if (regDef.biomeHint === "hills") {
        if (r < 0.25) terrain = "plains";
        else if (r < 0.4) terrain = "forest";
        else if (r < 0.52) terrain = "mountain";
      } else if (regDef.biomeHint === "desert") {
        if (r < 0.18) terrain = "hills";
        else if (r < 0.28) terrain = "plains"; // oases
      } else if (regDef.biomeHint === "marsh") {
        if (r < 0.35) terrain = "plains";
        else if (r < 0.5) terrain = "forest";
      } else if (regDef.biomeHint === "wasteland") {
        if (r < 0.22) terrain = "hills";
        else if (r < 0.34) terrain = "plains";
      }

      // Iconic Middle-earth mountain ranges (with navigable passes!)
      // 1. Misty Mountains (Monts Brumeux) north-south spine around col 17..18, rows 3..14
      if (
        (col === 17 && row >= 3 && row <= 14 && row !== 7 && row !== 11) ||
        (col === 18 && row >= 5 && row <= 12 && row !== 7 && row !== 11)
      ) {
        terrain = "mountain";
      }

      // 2. Mordor mountain ring (Ephel Duath west wall + Ered Lithui north wall)
      // Passes left open at Black Gate (col 30, row 9), Cirith Ungol (col 29, row 15), and South Pass (col 35, row 19)
      const isMordorNorthWall = row === 7 && col >= 30 && col <= 40 && col !== 32 && col !== 36;
      const isMordorWestWall = col === 29 && row >= 8 && row <= 18 && row !== 10 && row !== 15;
      if (isMordorNorthWall || isMordorWestWall) {
        terrain = "mountain";
      }

      // 3. White Mountains (Ered Nimrais) between Rohan and Gondor (passes open)
      if (row === 20 && col >= 11 && col <= 17 && col !== 14 && col !== 17) {
        terrain = "mountain";
      }

      // River Anduin flowing north-to-south around col 22..23
      const anduinCol = Math.round(22 + Math.sin(row * 0.28) * 1.4);
      const isAnduin = col === anduinCol && row >= 3 && row <= 24;
      // Brandywine river in the Shire
      const isBrandywine = col === 8 && row >= 4 && row <= 11;
      const river = isAnduin || isBrandywine;
      if (river && terrain === "mountain") {
        terrain = "hills";
      }

      // Resources based on terrain
      let resource: ResourceType | null = null;
      const rr = rng();
      if (terrain === "plains" && rr < 0.14) resource = rr < 0.08 ? "wheat" : "horses";
      else if (terrain === "forest" && rr < 0.12) resource = "timber";
      else if (terrain === "hills" && rr < 0.2) resource = rr < 0.07 ? "mithril" : rr < 0.14 ? "iron" : "gold";
      else if (terrain === "desert" && rr < 0.16) resource = rr < 0.09 ? "spices" : "gold";
      else if (terrain === "wasteland" && rr < 0.16) resource = rr < 0.1 ? "iron" : "gold";

      rowArr.push({
        col,
        row,
        terrain,
        regionId: bestRegionId,
        resource,
        improvement: null,
        hasRoad: false,
        river,
        fog: emptyFog(),
      });
    }
    tiles.push(rowArr);
  }

  // Ensure every region center is passable (not mountain/ocean)
  const regions: RegionState[] = REGION_DEFS.map((regDef) => {
    const center = findPassableNear(tiles, regDef.centerCol, regDef.centerRow, regDef.id);
    if (tiles[center.row][center.col].terrain === "mountain") {
      tiles[center.row][center.col].terrain = regDef.biomeHint === "mountain" ? "hills" : regDef.biomeHint;
    }

    const minorDef = regDef.minorFaction ? MINOR_FACTIONS[regDef.minorFaction] : null;
    let minorVillageHex: { col: number; row: number } | undefined;
    if (minorDef) {
      // Place minor faction village near region center (slightly offset so city can still be founded nearby)
      minorVillageHex = findPassableNear(tiles, Math.min(MAP_WIDTH - 2, center.col + 1), center.row, regDef.id);
    }

    return {
      id: regDef.id,
      name: regDef.name,
      centerCol: center.col,
      centerRow: center.row,
      ownerCivId: null,
      cityId: null,
      minorFactionId: regDef.minorFaction ?? null,
      minorVillageHex,
      minorPacifiedBy: null,
      minorDefenderHp: minorDef ? minorDef.defenderHp : 0,
      minorDefenderMaxHp: minorDef ? minorDef.defenderHp : 0,
      minorDefenderDef: minorDef ? minorDef.defenderDef : 0,
    };
  });

  // Starting positions per civ (each settler gets a distinct passable tile in a home region)
  const startPositions: Record<CivId, { col: number; row: number }[]> = {
    comte: [regionCenter(regions, 0)],
    fondcombe: [regionCenter(regions, 3)],
    nains: [regionCenter(regions, 5)],
    lothlorien: [regionCenter(regions, 6)],
    rohan: [regionCenter(regions, 8)],
    gondor: [regionCenter(regions, 9)],
    // Mordor starts with 4 settlers across its 4 eastern regions!
    mordor: [
      regionCenter(regions, 15), // Plateau de Gorgoroth (Barad-dûr)
      regionCenter(regions, 14), // Porte Noire & Udûn
      regionCenter(regions, 16), // Vallée de Minas Morgul
      regionCenter(regions, 17), // Plaines de Nurn
    ],
    // Harad starts with 2 settlers across its 2 southern regions!
    harad: [
      regionCenter(regions, 18), // Haradwaith & Umbar
      regionCenter(regions, 19), // Extrême Harad
    ],
  };

  // Guarantee fertile/passable tiles right around every starting position
  for (const civId of CIV_IDS) {
    for (const pos of startPositions[civId]) {
      const tile = tiles[pos.row][pos.col];
      if (tile.terrain === "mountain" || tile.terrain === "ocean" || tile.terrain === "sea") {
        tile.terrain = civId === "harad" ? "desert" : civId === "mordor" ? "wasteland" : "plains";
      }
      for (const n of hexNeighbors(pos.col, pos.row)) {
        const nt = tiles[n.row][n.col];
        if (nt.terrain === "mountain") nt.terrain = "hills";
      }
    }
  }

  return { tiles, regions, startPositions };
}

function regionCenter(regions: RegionState[], id: number): { col: number; row: number } {
  const r = regions[id];
  return { col: r.centerCol, row: r.centerRow };
}

function findPassableNear(
  tiles: HexTile[][],
  col: number,
  row: number,
  preferredRegionId: number
): { col: number; row: number } {
  const clampedCol = Math.max(1, Math.min(MAP_WIDTH - 2, col));
  const clampedRow = Math.max(1, Math.min(MAP_HEIGHT - 2, row));
  const t0 = tiles[clampedRow][clampedCol];
  if (t0.terrain !== "ocean" && t0.terrain !== "sea" && t0.terrain !== "mountain") {
    return { col: clampedCol, row: clampedRow };
  }
  for (let radius = 1; radius <= 5; radius++) {
    for (let r = Math.max(0, clampedRow - radius); r <= Math.min(MAP_HEIGHT - 1, clampedRow + radius); r++) {
      for (let c = Math.max(0, clampedCol - radius); c <= Math.min(MAP_WIDTH - 1, clampedCol + radius); c++) {
        const tile = tiles[r][c];
        if (
          tile.regionId === preferredRegionId &&
          tile.terrain !== "ocean" &&
          tile.terrain !== "sea" &&
          tile.terrain !== "mountain"
        ) {
          return { col: c, row: r };
        }
      }
    }
  }
  // Fallback: make tile passable
  tiles[clampedRow][clampedCol].terrain = "plains";
  tiles[clampedRow][clampedCol].regionId = preferredRegionId;
  return { col: clampedCol, row: clampedRow };
}

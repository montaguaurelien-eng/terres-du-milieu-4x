import {
  BUILDINGS,
  CIV_IDS,
  CIVS,
  FACTION_QUESTS,
  HERO_LEVEL_CHOICES,
  HERO_SKILLS,
  HERO_TEMPLATES,
  HERO_XP_THRESHOLDS,
  MINOR_FACTIONS,
  RESOURCE_INFO,
  TECHS,
  TERRAIN_INFO,
  UNITS,
} from "./data";
import { generateMiddleEarthMap, hexDistance, hexNeighbors, inBounds, MAP_HEIGHT, MAP_WIDTH } from "./mapGen";
import type {
  BuildingId,
  CivId,
  CivState,
  City,
  CombatPreview,
  DiplomaticStatus,
  GameState,
  HeroSkillId,
  HexTile,
  ImprovementType,
  LogEntry,
  MinorFactionId,
  ProductionItem,
  RegionState,
  TechId,
  Unit,
  UnitKind,
} from "./types";

export const GAME_VERSION = "1.0.0";
export const SAVE_KEY = "terres_du_milieu_4x_save_v1";

function nextId(state: GameState, prefix: string): string {
  const id = `${prefix}_${state.nextEntityId}`;
  state.nextEntityId += 1;
  return id;
}

export function addLog(state: GameState, text: string, type: LogEntry["type"] = "info"): void {
  state.logs.unshift({ turn: state.turn, text, type });
  if (state.logs.length > 80) state.logs.length = 80;
}

export function getXpAttackBonus(xp: number): number {
  if (xp >= 100) return 3;
  if (xp >= 30) return 2;
  if (xp >= 10) return 1;
  return 0;
}

export function getHeroStats(civ: CivState): { att: number; def: number; maxHp: number; moves: number; range: number } {
  const tpl = HERO_TEMPLATES[civ.id];
  const h = civ.hero;
  const lvlBonus = h.level - 1;
  let att = tpl.baseAtt + lvlBonus * 2;
  let def = tpl.baseDef + lvlBonus * 1;
  let maxHp = tpl.baseHp + lvlBonus * 5;
  let moves = tpl.baseMoves;
  const range = tpl.range;
  if (h.skills.includes("heroic_fury")) {
    att += 4;
    maxHp += 20;
  }
  if (h.skills.includes("living_legend")) {
    moves += 1;
  }
  if (civ.techs.includes("paved_roads")) moves += 1;
  return { att, def, maxHp, moves, range };
}

export function createGame(humanCivId: CivId, seed = 3019): GameState {
  const { tiles, regions, startPositions } = generateMiddleEarthMap(seed);
  const diplomacy = {} as Record<CivId, Record<CivId, DiplomaticStatus>>;
  for (const a of CIV_IDS) {
    diplomacy[a] = {} as Record<CivId, DiplomaticStatus>;
    for (const b of CIV_IDS) {
      if (a === b) diplomacy[a][b] = "allied";
      else diplomacy[a][b] = CIVS[a].camp === CIVS[b].camp ? "allied" : "neutral";
    }
  }

  const civs = {} as Record<CivId, CivState>;
  const state: GameState = {
    version: GAME_VERSION,
    turn: 1,
    maxTurns: 200,
    width: MAP_WIDTH,
    height: MAP_HEIGHT,
    humanCivId,
    tiles,
    regions,
    civs,
    cities: [],
    units: [],
    diplomacy,
    logs: [],
    victory: null,
    nextEntityId: 1,
  };

  for (const civId of CIV_IDS) {
    const def = CIVS[civId];
    const hTpl = HERO_TEMPLATES[civId];
    const heroId = nextId(state, "hero");
    civs[civId] = {
      id: civId,
      camp: def.camp,
      isHuman: civId === humanCivId,
      alive: true,
      gold: def.camp === "mal" ? 70 : 40,
      science: 0,
      sciencePerTurn: 0,
      goldPerTurn: 0,
      techs: [],
      researching: civId === "mordor" || civId === "harad" ? "bronze_working" : "agriculture",
      researchProgress: 0,
      assimilatedMinors: [],
      hero: {
        id: heroId,
        civId,
        name: hTpl.name,
        title: hTpl.title,
        icon: hTpl.icon,
        level: 1,
        xp: 0,
        skillPoints: 0,
        skills: [...hTpl.startingSkills],
        governorCityId: null,
        woundedTurns: 0,
        unitId: null,
        maxHp: hTpl.baseHp,
        hp: hTpl.baseHp,
      },
      quest: {
        civId,
        currentStep: 0,
        completed: false,
        unitsKilled: 0,
        minesBuilt: 0,
        heroReachedGoal: false,
      },
      cityNameIdx: 0,
      score: 0,
      questAttBonus: 0,
      questDefBonus: 0,
      questCavAttBonus: 0,
      questCityProdBonus: 0,
      questCityFoodGoldBonus: 0,
    };

    const starts = startPositions[civId];
    // Spawn starting settlers
    for (let i = 0; i < def.startingSettlers; i++) {
      const pos = starts[i % starts.length];
      spawnUnit(state, civId, "settler", pos.col, pos.row);
    }

    // Spawn starting Hero on primary start (or adjacent tile)
    const primary = starts[0];
    const heroPos = findFreeUnitTile(state, primary.col, primary.row, civId) ?? primary;
    const heroUnit = spawnUnit(state, civId, "hero", heroPos.col, heroPos.row);
    civs[civId].hero.unitId = heroUnit.id;

    // Spawn starting workers (Mordor / Harad)
    for (let i = 0; i < def.startingWorkers; i++) {
      const pos = findFreeUnitTile(state, primary.col, primary.row, civId) ?? primary;
      spawnUnit(state, civId, "worker", pos.col, pos.row);
    }

    // Spawn extra military units (Mordor / Harad)
    for (let i = 0; i < def.startingExtraUnits.length; i++) {
      const base = starts[(i + 1) % starts.length];
      const pos = findFreeUnitTile(state, base.col, base.row, civId) ?? base;
      spawnUnit(state, civId, def.startingExtraUnits[i], pos.col, pos.row);
    }
  }

  for (const civId of CIV_IDS) {
    updateFog(state, civId);
    recalcCivEconomy(state, civId);
  }

  addLog(
    state,
    `Bienvenue en Terres du Milieu ! Vous menez ${CIVS[humanCivId].name} avec votre héros ${HERO_TEMPLATES[humanCivId].name}.`,
    "hero"
  );
  return state;
}

export function findFreeUnitTile(
  state: GameState,
  col: number,
  row: number,
  civId: CivId
): { col: number; row: number } | null {
  const occupied = (c: number, r: number) => state.units.some((u) => u.col === c && u.row === r && u.civId !== civId);
  const sameCivStacked = (c: number, r: number) => state.units.some((u) => u.col === c && u.row === r);
  const isPassable = (c: number, r: number) => TERRAIN_INFO[state.tiles[r][c].terrain].passable;

  if (isPassable(col, row) && !sameCivStacked(col, row)) return { col, row };
  for (const n of hexNeighbors(col, row)) {
    if (isPassable(n.col, n.row) && !sameCivStacked(n.col, n.row)) return n;
  }
  if (isPassable(col, row) && !occupied(col, row)) return { col, row };
  for (const n of hexNeighbors(col, row)) {
    if (isPassable(n.col, n.row) && !occupied(n.col, n.row)) return n;
  }
  return null;
}

export function spawnUnit(state: GameState, civId: CivId, kind: UnitKind, col: number, row: number): Unit {
  const civ = state.civs[civId];
  let maxHp = UNITS[kind].hp;
  let maxMoves = UNITS[kind].moves;
  if (kind === "hero") {
    const hs = getHeroStats(civ);
    maxHp = hs.maxHp;
    maxMoves = hs.moves;
  } else {
    if (UNITS[kind].isCavalry && civId === "rohan") maxMoves += 1;
    if (!UNITS[kind].isCivilian && civ.techs.includes("paved_roads")) maxMoves += 1;
  }
  const unit: Unit = {
    id: nextId(state, "u"),
    kind,
    civId,
    col,
    row,
    hp: maxHp,
    maxHp,
    movesLeft: maxMoves,
    maxMoves,
    xp: 0,
    hasAttacked: false,
    fortified: false,
    isHero: kind === "hero",
  };
  state.units.push(unit);
  return unit;
}

export function updateFog(state: GameState, civId: CivId): void {
  // Downgrade visible -> explored
  for (let r = 0; r < state.height; r++) {
    for (let c = 0; c < state.width; c++) {
      if (state.tiles[r][c].fog[civId] === 2) {
        state.tiles[r][c].fog[civId] = 1;
      }
    }
  }

  const visionBonus = state.civs[civId].techs.includes("cartography") ? 1 : 0;

  const reveal = (col: number, row: number, radius: number) => {
    const rMin = Math.max(0, row - radius);
    const rMax = Math.min(state.height - 1, row + radius);
    const cMin = Math.max(0, col - radius - 1);
    const cMax = Math.min(state.width - 1, col + radius + 1);
    for (let r = rMin; r <= rMax; r++) {
      for (let c = cMin; c <= cMax; c++) {
        if (hexDistance(col, row, c, r) <= radius) {
          state.tiles[r][c].fog[civId] = 2;
        }
      }
    }
  };

  for (const unit of state.units) {
    if (unit.civId === civId) {
      reveal(unit.col, unit.row, (unit.isHero ? 3 : 2) + visionBonus);
    }
  }
  for (const city of state.cities) {
    if (city.civId === civId) {
      const mirrorBonus = city.buildings.includes("mirror_of_galadriel") ? 2 : 0;
      reveal(city.col, city.row, 3 + mirrorBonus);
    }
  }
  // Reveal entire owned regions
  for (let r = 0; r < state.height; r++) {
    for (let c = 0; c < state.width; c++) {
      const tile = state.tiles[r][c];
      if (tile.regionId >= 0 && state.regions[tile.regionId]?.ownerCivId === civId) {
        tile.fog[civId] = 2;
      }
    }
  }
}

export function getTileYield(state: GameState, tile: HexTile, civId: CivId): { food: number; prod: number; gold: number; science: number } {
  const base = TERRAIN_INFO[tile.terrain];
  let food = base.food;
  let prod = base.prod;
  let gold = base.gold;
  let science = 0;

  const civ = state.civs[civId];

  // Civ terrain traits
  if (civId === "mordor" && tile.terrain === "wasteland") {
    food += 1;
    prod += 1;
  }
  if (civId === "harad" && tile.terrain === "desert") {
    food += 2;
    gold += 2;
  }
  if (civId === "lothlorien" && tile.terrain === "forest") {
    food += 1;
    science += 1;
  }
  if (civId === "nains" && tile.terrain === "hills") {
    prod += 2;
  }

  // Minor faction passive bonus
  if (civ.assimilatedMinors.includes("woodmen") && tile.terrain === "forest") {
    prod += 1;
  }

  // River bonus
  if (tile.river) {
    gold += 1;
    if (civ.techs.includes("irrigation")) food += 1;
  }

  // Resource bonus
  if (tile.resource) {
    const res = RESOURCE_INFO[tile.resource];
    food += res.food ?? 0;
    prod += res.prod ?? 0;
    gold += res.gold ?? 0;
  }

  // Improvement bonus
  if (tile.improvement === "farm") {
    food += civ.techs.includes("agriculture") ? 3 : 2;
  } else if (tile.improvement === "mine") {
    prod += civ.techs.includes("mining") ? 3 : 2;
    if (civId === "nains") prod += 1;
  } else if (tile.improvement === "camp") {
    prod += 1;
    gold += 2;
  }

  return { food, prod, gold, science };
}

export function autoAssignCitizens(state: GameState, city: City): void {
  const candidates: { col: number; row: number; score: number }[] = [];
  for (let r = Math.max(0, city.row - 2); r <= Math.min(state.height - 1, city.row + 2); r++) {
    for (let c = Math.max(0, city.col - 2); c <= Math.min(state.width - 1, city.col + 2); c++) {
      if (c === city.col && r === city.row) continue;
      if (hexDistance(city.col, city.row, c, r) > 2) continue;
      const tile = state.tiles[r][c];
      if (tile.terrain === "mountain" || tile.terrain === "ocean") continue;
      const y = getTileYield(state, tile, city.civId);
      const score = y.food * 2.1 + y.prod * 2.0 + y.gold * 1.2 + y.science * 2.2;
      candidates.push({ col: c, row: r, score });
    }
  }
  candidates.sort((a, b) => b.score - a.score);
  city.workedTiles = candidates.slice(0, city.population).map((x) => ({ col: x.col, row: x.row }));
}

export function getCityYields(state: GameState, city: City): { food: number; prod: number; gold: number; science: number } {
  const civ = state.civs[city.civId];
  const civDef = CIVS[city.civId];

  // Base city center yields
  let food = 2;
  let prod = 2 + civDef.baseCityProdBonus + civ.questCityProdBonus;
  let gold = 2 + (city.civId === "comte" ? 2 : 0) + civ.questCityFoodGoldBonus;
  let science = 2;

  food += civ.questCityFoodGoldBonus;

  // Worked tiles
  for (const wt of city.workedTiles) {
    const tile = state.tiles[wt.row]?.[wt.col];
    if (!tile) continue;
    const y = getTileYield(state, tile, city.civId);
    food += y.food;
    prod += y.prod;
    gold += y.gold;
    science += y.science;
  }

  // Buildings
  for (const bId of city.buildings) {
    const b = BUILDINGS[bId];
    food += b.food ?? 0;
    prod += b.prod ?? 0;
    gold += b.gold ?? 0;
    science += b.science ?? 0;
  }

  // Tech global city bonuses
  if (civ.techs.includes("royal_granaries")) food += 2;
  if (civ.techs.includes("lore_of_sages")) science += 3;
  if (civ.techs.includes("war_forges")) prod += 3;

  // Minor faction global bonuses
  if (civ.assimilatedMinors.includes("beornides")) food += 2;
  if (civ.assimilatedMinors.includes("easterlings")) gold += 3;

  // Hero Governor bonuses!
  if (civ.hero.governorCityId === city.id && civ.hero.woundedTurns === 0) {
    const skills = civ.hero.skills;
    food += 1;
    prod += 2;
    science += 1;
    if (skills.includes("master_miner")) {
      prod += 4;
      gold += 3;
    }
    if (skills.includes("hobbit_heart")) {
      food += 3;
      gold += 4;
    }
    if (skills.includes("caravan_tribute")) {
      gold += 5;
    }
    if (skills.includes("steward")) prod += 4;
    if (skills.includes("scholar")) science += 5;
    if (skills.includes("prosperity")) {
      food += 4;
      gold += 5;
    }
    if (skills.includes("golden_age")) {
      food = Math.round(food * 1.3);
      prod = Math.round(prod * 1.3);
      gold = Math.round(gold * 1.3);
      science = Math.round(science * 1.3);
    }
  }

  // Civ multipliers
  science = Math.max(1, Math.round(science * civDef.scienceMult));
  gold = Math.max(1, Math.round(gold * civDef.goldMult));

  return { food, prod, gold, science };
}

export function recalcCivEconomy(state: GameState, civId: CivId): void {
  const civ = state.civs[civId];
  const civDef = CIVS[civId];
  let totalGold = 0;
  let totalSci = 0;
  let upkeep = 0;

  for (const city of state.cities) {
    if (city.civId !== civId) continue;
    const y = getCityYields(state, city);
    totalGold += y.gold;
    totalSci += y.science;
    for (const bId of city.buildings) upkeep += BUILDINGS[bId].upkeep;
  }
  for (const unit of state.units) {
    if (unit.civId !== civId) continue;
    upkeep += UNITS[unit.kind].upkeep * civDef.upkeepMult;
  }
  // Suladan caravan tribute works even on map
  if (civ.hero.skills.includes("caravan_tribute") && civ.hero.governorCityId === null && civ.hero.woundedTurns === 0) {
    totalGold += 5;
  }

  civ.goldPerTurn = Math.round(totalGold - upkeep);
  civ.sciencePerTurn = Math.max(1, totalSci);

  // Score calculation
  const myCities = state.cities.filter((c) => c.civId === civId);
  const myUnits = state.units.filter((u) => u.civId === civId);
  const myRegions = state.regions.filter((r) => r.ownerCivId === civId);
  const popSum = myCities.reduce((acc, c) => acc + c.population, 0);
  civ.score =
    myRegions.length * 40 +
    popSum * 12 +
    civ.techs.length * 18 +
    myUnits.length * 6 +
    civ.assimilatedMinors.length * 30 +
    civ.hero.level * 15 +
    (civ.quest.completed ? 60 : civ.quest.currentStep * 15);
}

export function getProductionCost(state: GameState, civId: CivId, item: ProductionItem): number {
  const civ = state.civs[civId];
  const civDef = CIVS[civId];
  if (item.type === "building") {
    return BUILDINGS[item.id as BuildingId].cost;
  }
  const uDef = UNITS[item.id as UnitKind];
  let mult = uDef.isCivilian ? 1.0 : civDef.unitCostMult;
  if (!uDef.isCivilian && civ.assimilatedMinors.includes("mountain_orcs")) {
    mult *= 0.85;
  }
  return Math.max(10, Math.round(uDef.cost * mult));
}

export function getAvailableProduction(state: GameState, city: City): ProductionItem[] {
  const civ = state.civs[city.civId];
  const civDef = CIVS[city.civId];
  const items: ProductionItem[] = [];

  // Units
  for (const kind of Object.keys(UNITS) as UnitKind[]) {
    const u = UNITS[kind];
    if (u.isHero) continue;
    if (u.civOnly && u.civOnly !== city.civId) continue;
    if (u.minorOnly && !civ.assimilatedMinors.includes(u.minorOnly)) continue;
    if (u.reqTech && !civ.techs.includes(u.reqTech)) continue;
    // If civ has a unique unit that replaces a base unit and reqTech is satisfied, hide base unit
    if (civDef.uniqueUnitReplaces === kind) {
      const uu = UNITS[civDef.uniqueUnit];
      if (!uu.reqTech || civ.techs.includes(uu.reqTech)) continue;
    }
    items.push({ type: "unit", id: kind });
  }

  // Buildings
  for (const bId of Object.keys(BUILDINGS) as BuildingId[]) {
    const b = BUILDINGS[bId];
    if (city.buildings.includes(bId)) continue;
    if (b.civOnly && b.civOnly !== city.civId) continue;
    if (b.reqTech && !civ.techs.includes(b.reqTech)) continue;
    items.push({ type: "building", id: bId });
  }

  return items;
}

export function canFoundCity(state: GameState, unit: Unit): { ok: boolean; reason?: string } {
  if (unit.kind !== "settler") return { ok: false, reason: "Seul un Colon peut fonder une ville." };
  const tile = state.tiles[unit.row]?.[unit.col];
  if (!tile || tile.regionId < 0) return { ok: false, reason: "Impossible de fonder en mer." };
  if (!TERRAIN_INFO[tile.terrain].passable) return { ok: false, reason: "Terrain impraticable." };
  const region = state.regions[tile.regionId];
  if (region.cityId !== null) {
    const existing = state.cities.find((c) => c.id === region.cityId);
    return {
      ok: false,
      reason: `Une seule ville par région ! ${region.name} appartient déjà à ${existing?.name ?? "une ville"}.`,
    };
  }
  if (
    region.minorVillageHex &&
    region.minorVillageHex.col === unit.col &&
    region.minorVillageHex.row === unit.row
  ) {
    return { ok: false, reason: "Impossible de fonder directement sur un village mineur." };
  }
  return { ok: true };
}

export function foundCity(state: GameState, unitId: string): City | null {
  const idx = state.units.findIndex((u) => u.id === unitId);
  if (idx < 0) return null;
  const unit = state.units[idx];
  const check = canFoundCity(state, unit);
  if (!check.ok) return null;

  const civ = state.civs[unit.civId];
  const civDef = CIVS[unit.civId];
  const tile = state.tiles[unit.row][unit.col];
  const region = state.regions[tile.regionId];

  const isCapital = !state.cities.some((c) => c.civId === unit.civId);
  const name =
    civDef.cityNames[civ.cityNameIdx] ?? `${region.name} ${civ.cityNameIdx + 1}`;
  civ.cityNameIdx += 1;

  const city: City = {
    id: nextId(state, "c"),
    name,
    civId: unit.civId,
    regionId: region.id,
    col: unit.col,
    row: unit.row,
    isCapital,
    population: 1,
    foodStored: 0,
    hp: 60,
    maxHp: 60,
    buildings: [],
    producing: { type: "unit", id: unit.civId === "mordor" ? "mordor_orc" : "warrior" },
    prodStored: 0,
    workedTiles: [],
    hasAttacked: false,
  };

  // Clear any improvement on city tile
  tile.improvement = null;

  // City claims the entire region (Endless Legend!)
  region.ownerCivId = unit.civId;
  region.cityId = city.id;

  state.cities.push(city);
  state.units.splice(idx, 1);

  autoAssignCitizens(state, city);
  updateFog(state, unit.civId);
  recalcCivEconomy(state, unit.civId);
  updateFactionQuest(state, unit.civId);

  if (unit.civId === state.humanCivId) {
    addLog(state, `${name} fondée ! Vous contrôlez toute la région : ${region.name}.`, "info");
  }
  return city;
}

export function canBuildImprovement(state: GameState, unit: Unit, imp: ImprovementType): { ok: boolean; reason?: string } {
  if (unit.kind !== "worker") return { ok: false, reason: "Seul un Ouvrier peut construire." };
  if (unit.movesLeft <= 0) return { ok: false, reason: "Plus de points de mouvement." };
  // STRICTLY FORBIDDEN on city tiles!
  if (state.cities.some((c) => c.col === unit.col && c.row === unit.row)) {
    return { ok: false, reason: "Impossible de construire un aménagement sur une ville." };
  }
  const tile = state.tiles[unit.row][unit.col];
  if (!TERRAIN_INFO[tile.terrain].passable) return { ok: false, reason: "Terrain impraticable." };
  if (imp === "road") {
    if (tile.hasRoad) return { ok: false, reason: "Route déjà présente." };
    return { ok: true };
  }
  if (tile.improvement === imp) return { ok: false, reason: "Aménagement déjà construit ici." };
  if (imp === "farm" && !["plains", "wasteland", "desert"].includes(tile.terrain)) {
    return { ok: false, reason: "Ferme : plaine, désert ou terres désolées." };
  }
  if (imp === "mine" && tile.terrain !== "hills") {
    return { ok: false, reason: "Mine : uniquement sur une colline." };
  }
  if (imp === "camp" && tile.terrain !== "forest") {
    return { ok: false, reason: "Campement : uniquement en forêt." };
  }
  return { ok: true };
}

export function buildImprovement(state: GameState, unitId: string, imp: ImprovementType): boolean {
  const unit = state.units.find((u) => u.id === unitId);
  if (!unit) return false;
  const check = canBuildImprovement(state, unit, imp);
  if (!check.ok) return false;

  const tile = state.tiles[unit.row][unit.col];
  if (imp === "road") {
    tile.hasRoad = true;
  } else {
    tile.improvement = imp;
    if (imp === "mine") {
      state.civs[unit.civId].quest.minesBuilt += 1;
    }
  }
  unit.movesLeft = 0;

  for (const city of state.cities) {
    if (city.civId === unit.civId && hexDistance(city.col, city.row, unit.col, unit.row) <= 2) {
      autoAssignCitizens(state, city);
    }
  }
  recalcCivEconomy(state, unit.civId);
  updateFactionQuest(state, unit.civId);
  return true;
}

export function getMoveCost(state: GameState, fromCol: number, fromRow: number, toCol: number, toRow: number): number {
  const toTile = state.tiles[toRow]?.[toCol];
  if (!toTile) return 99;
  const tInfo = TERRAIN_INFO[toTile.terrain];
  if (!tInfo.passable) return 99;
  const fromTile = state.tiles[fromRow]?.[fromCol];
  if (toTile.hasRoad && fromTile?.hasRoad) return 0.5;
  return tInfo.moveCost;
}

export function getReachableHexes(state: GameState, unit: Unit): { col: number; row: number; cost: number }[] {
  if (unit.movesLeft <= 0) return [];
  const best = new Map<string, number>();
  const key = (c: number, r: number) => `${c},${r}`;
  const queue: { col: number; row: number; cost: number }[] = [{ col: unit.col, row: unit.row, cost: 0 }];
  best.set(key(unit.col, unit.row), 0);

  const result: { col: number; row: number; cost: number }[] = [];

  while (queue.length > 0) {
    queue.sort((a, b) => a.cost - b.cost);
    const cur = queue.shift()!;
    for (const n of hexNeighbors(cur.col, cur.row)) {
      const stepCost = getMoveCost(state, cur.col, cur.row, n.col, n.row);
      if (stepCost >= 99) continue;
      const newCost = cur.cost + stepCost;
      if (newCost > unit.movesLeft + 0.001) continue;

      // Cannot move onto enemy unit or enemy city or unpacified minor village
      const enemyUnit = state.units.find((u) => u.col === n.col && u.row === n.row && u.civId !== unit.civId);
      if (enemyUnit) continue;
      const enemyCity = state.cities.find((c) => c.col === n.col && c.row === n.row && c.civId !== unit.civId);
      if (enemyCity) continue;
      const reg = state.tiles[n.row][n.col].regionId >= 0 ? state.regions[state.tiles[n.row][n.col].regionId] : null;
      if (
        reg &&
        reg.minorFactionId &&
        !reg.minorPacifiedBy &&
        reg.minorVillageHex &&
        reg.minorVillageHex.col === n.col &&
        reg.minorVillageHex.row === n.row
      ) {
        continue;
      }

      const k = key(n.col, n.row);
      const prev = best.get(k);
      if (prev === undefined || newCost < prev) {
        best.set(k, newCost);
        // Only allow stopping on tile without same-civ unit (except hero + 1 friendly unit can stack!)
        const sameCivCount = state.units.filter((u) => u.col === n.col && u.row === n.row && u.civId === unit.civId).length;
        const canStop = sameCivCount === 0 || (sameCivCount === 1 && (unit.isHero || state.units.some((u) => u.col === n.col && u.row === n.row && u.isHero)));
        if (canStop) {
          result.push({ col: n.col, row: n.row, cost: newCost });
        }
        queue.push({ col: n.col, row: n.row, cost: newCost });
      }
    }
  }
  return result;
}

export function moveUnit(state: GameState, unitId: string, toCol: number, toRow: number): boolean {
  const unit = state.units.find((u) => u.id === unitId);
  if (!unit) return false;
  const reachable = getReachableHexes(state, unit);
  const target = reachable.find((h) => h.col === toCol && h.row === toRow);
  if (!target) return false;

  unit.col = toCol;
  unit.row = toRow;
  unit.movesLeft = Math.max(0, Math.round((unit.movesLeft - target.cost) * 10) / 10);
  unit.fortified = false;

  updateFog(state, unit.civId);
  updateFactionQuest(state, unit.civId);
  return true;
}

export function getHeroNearby(state: GameState, civId: CivId, col: number, row: number): CivState["hero"] | null {
  const hero = state.civs[civId].hero;
  if (hero.woundedTurns > 0 || hero.governorCityId !== null || !hero.unitId) return null;
  const hu = state.units.find((u) => u.id === hero.unitId);
  if (!hu) return null;
  return hexDistance(hu.col, hu.row, col, row) <= 1 ? hero : null;
}

export function getAttackableTargets(state: GameState, unit: Unit): { col: number; row: number; type: "unit" | "city" | "minor" }[] {
  if (unit.hasAttacked || unit.movesLeft <= 0) return [];
  const uDef = UNITS[unit.kind];
  if (uDef.isCivilian) return [];
  const range = unit.isHero ? getHeroStats(state.civs[unit.civId]).range : uDef.range;
  const targets: { col: number; row: number; type: "unit" | "city" | "minor" }[] = [];

  for (const other of state.units) {
    if (other.civId === unit.civId) continue;
    if (state.diplomacy[unit.civId][other.civId] !== "war") continue;
    if (hexDistance(unit.col, unit.row, other.col, other.row) <= range) {
      if (!targets.some((t) => t.col === other.col && t.row === other.row)) {
        targets.push({ col: other.col, row: other.row, type: "unit" });
      }
    }
  }
  for (const city of state.cities) {
    if (city.civId === unit.civId) continue;
    if (state.diplomacy[unit.civId][city.civId] !== "war") continue;
    if (hexDistance(unit.col, unit.row, city.col, city.row) <= range) {
      if (!targets.some((t) => t.col === city.col && t.row === city.row)) {
        targets.push({ col: city.col, row: city.row, type: "city" });
      }
    }
  }
  for (const reg of state.regions) {
    if (!reg.minorFactionId || reg.minorPacifiedBy || !reg.minorVillageHex) continue;
    if (hexDistance(unit.col, unit.row, reg.minorVillageHex.col, reg.minorVillageHex.row) <= range) {
      targets.push({ col: reg.minorVillageHex.col, row: reg.minorVillageHex.row, type: "minor" });
    }
  }
  return targets;
}

export function getCombatPreview(state: GameState, attackerId: string, targetCol: number, targetRow: number): CombatPreview | null {
  const attacker = state.units.find((u) => u.id === attackerId);
  if (!attacker || attacker.hasAttacked || attacker.movesLeft <= 0) return null;
  const aDef = UNITS[attacker.kind];
  if (aDef.isCivilian) return null;

  const aCiv = state.civs[attacker.civId];
  const aRange = attacker.isHero ? getHeroStats(aCiv).range : aDef.range;
  const dist = hexDistance(attacker.col, attacker.row, targetCol, targetRow);
  if (dist > aRange) return null;
  const isRanged = aRange >= 2 && dist >= 2;

  const targetTile = state.tiles[targetRow][targetCol];
  const aBonuses: string[] = [];
  const dBonuses: string[] = [];

  // Attacker base strength
  let attStr = attacker.isHero ? getHeroStats(aCiv).att : aDef.att;
  const xpBonus = attacker.isHero ? 0 : getXpAttackBonus(attacker.xp);
  if (xpBonus > 0) {
    attStr += xpBonus;
    aBonuses.push(`XP +${xpBonus}`);
  }
  if (aCiv.techs.includes("iron_working")) {
    attStr += 1;
    aBonuses.push("Fer +1");
  }
  if (aCiv.techs.includes("military_strategy")) {
    attStr += 2;
    aBonuses.push("Stratégie +2");
  }
  if (aCiv.questAttBonus > 0) {
    attStr += aCiv.questAttBonus;
    aBonuses.push(`Quête +${aCiv.questAttBonus}`);
  }
  if (aDef.isCavalry && aCiv.questCavAttBonus > 0) {
    attStr += aCiv.questCavAttBonus;
    aBonuses.push(`Serment d'Eorl +${aCiv.questCavAttBonus}`);
  }

  let attMult = 1.0;
  // Civ & terrain attack bonuses
  if (attacker.civId === "rohan" && targetTile.terrain === "plains") {
    attMult += 0.25;
    aBonuses.push("Rohan en plaine +25%");
  }
  if (attacker.civId === "fondcombe" && targetTile.terrain === "forest") {
    attMult += 0.2;
    aBonuses.push("Elfes en forêt +20%");
  }
  if (attacker.civId === "nains" && targetTile.terrain === "hills") {
    attMult += 0.25;
    aBonuses.push("Nains en colline +25%");
  }
  if (attacker.civId === "comte" && !attacker.isHero) {
    attMult -= 0.15;
    aBonuses.push("Hobbits pacifiques -15%");
  }
  if (!aDef.isCavalry && aCiv.assimilatedMinors.includes("dunlendings")) {
    attMult += 0.15;
    aBonuses.push("Dunlendings +15%");
  }

  // Friendly Hero aura on attacker
  const friendlyHero = getHeroNearby(state, attacker.civId, attacker.col, attacker.row);
  if (friendlyHero) {
    if (friendlyHero.skills.includes("rohirrim_charge") && targetTile.terrain === "plains") {
      attMult += 0.3;
      aBonuses.push(`${friendlyHero.name} : Charge +30%`);
    }
    if (friendlyHero.skills.includes("axe_durin") && targetTile.terrain === "hills") {
      attMult += 0.3;
      aBonuses.push(`${friendlyHero.name} : Hache +30%`);
    }
    if (friendlyHero.skills.includes("dune_path") && targetTile.terrain === "desert") {
      attMult += 0.25;
      aBonuses.push(`${friendlyHero.name} : Dunes +25%`);
    }
    if (friendlyHero.skills.includes("tactician")) {
      attMult += 0.15;
      aBonuses.push("Tacticien +15%");
    }
    if (friendlyHero.skills.includes("living_legend")) {
      attMult += 0.25;
      aBonuses.push("Légende Vivante +25%");
    }
  }

  // Check if Witch-King terror affects attacker
  for (const enemyCivId of CIV_IDS) {
    if (enemyCivId === attacker.civId) continue;
    const eh = getHeroNearby(state, enemyCivId, attacker.col, attacker.row);
    if (eh && eh.skills.includes("morgul_terror") && state.diplomacy[attacker.civId][enemyCivId] === "war") {
      attMult -= 0.2;
      aBonuses.push("Terreur de Morgul -20%");
    }
  }

  // Identify target: unit, city, or minor village
  const defUnit = state.units.find((u) => u.col === targetCol && u.row === targetRow && u.civId !== attacker.civId);
  const defCity = state.cities.find((c) => c.col === targetCol && c.row === targetRow && c.civId !== attacker.civId);
  const defRegion = targetTile.regionId >= 0 ? state.regions[targetTile.regionId] : null;
  const isMinor =
    !defUnit &&
    !defCity &&
    defRegion &&
    defRegion.minorFactionId &&
    !defRegion.minorPacifiedBy &&
    defRegion.minorVillageHex?.col === targetCol &&
    defRegion.minorVillageHex?.row === targetRow;

  if (defUnit) {
    const dCiv = state.civs[defUnit.civId];
    const dDef = UNITS[defUnit.kind];
    if (friendlyHero?.skills.includes("light_valinor") && dCiv.camp === "mal") {
      attMult += 0.25;
      aBonuses.push("Lumière de Valinor +25%");
    }
    if (friendlyHero?.skills.includes("morgul_blade") && dCiv.camp === "bien") {
      attMult += 0.3;
      aBonuses.push("Lame de Morgul +30%");
    }

    let defStr = defUnit.isHero ? getHeroStats(dCiv).def : dDef.def;
    if (dCiv.techs.includes("military_strategy")) {
      defStr += 2;
      dBonuses.push("Stratégie +2");
    }
    if (dCiv.questDefBonus > 0) {
      defStr += dCiv.questDefBonus;
      dBonuses.push(`Quête +${dCiv.questDefBonus}`);
    }

    let defMult = 1.0;
    const tDef = TERRAIN_INFO[targetTile.terrain].defBonus;
    if (tDef > 0) {
      defMult += tDef / 100;
      dBonuses.push(`${TERRAIN_INFO[targetTile.terrain].name} +${tDef}%`);
    }
    if (defUnit.fortified) {
      defMult += 0.25;
      dBonuses.push("Fortifié +25%");
    }
    if (defUnit.civId === "gondor" && (targetTile.terrain === "hills" || defCity)) {
      defMult += 0.25;
      dBonuses.push("Rempart de l'Ouest +25%");
    }
    if (defUnit.civId === "lothlorien" && targetTile.terrain === "forest") {
      defMult += 0.3;
      dBonuses.push("Bois d'Or +30%");
    }
    if (defUnit.civId === "nains" && targetTile.terrain === "hills") {
      defMult += 0.25;
      dBonuses.push("Nains en colline +25%");
    }
    if (defCity) {
      defMult += 0.35;
      dBonuses.push("Garnison ville +35%");
    }

    const defHero = getHeroNearby(state, defUnit.civId, defUnit.col, defUnit.row);
    if (defHero) {
      if (defHero.skills.includes("banner_elendil")) {
        defMult += 0.25;
        dBonuses.push("Bannière d'Elendil +25%");
      }
      if ((defHero.skills.includes("sylvan_veil") || defHero.skills.includes("shadow_lorien")) && targetTile.terrain === "forest") {
        defMult += 0.35;
        dBonuses.push("Voile en forêt +35%");
      }
      if (defHero.skills.includes("ring_invisibility") && defUnit.isHero) {
        defMult += 0.5;
        dBonuses.push("Anneau d'Invisibilité +50%");
      }
      if (defHero.skills.includes("command_aura")) {
        defMult += 0.15;
        dBonuses.push("Aura Commandement +15%");
      }
      if (defHero.skills.includes("living_legend")) {
        defMult += 0.25;
        dBonuses.push("Légende Vivante +25%");
      }
    }

    // Witch-King terror on defender
    if (friendlyHero?.skills.includes("morgul_terror")) {
      defMult -= 0.2;
      dBonuses.push("Terreur de Morgul -20%");
    }

    const effAtt = Math.max(1, Math.round(attStr * Math.max(0.4, attMult) * (0.65 + 0.35 * (attacker.hp / attacker.maxHp))));
    const effDef = Math.max(1, Math.round(defStr * Math.max(0.4, defMult) * (0.65 + 0.35 * (defUnit.hp / defUnit.maxHp))));

    const ratio = effAtt / Math.max(1, effDef);
    const estDmgToDefender = Math.max(4, Math.min(defUnit.hp, Math.round(11 * Math.pow(ratio, 0.85))));
    const estDmgToAttacker = isRanged ? 0 : Math.max(2, Math.min(attacker.hp, Math.round(9 * Math.pow(1 / ratio, 0.85))));
    const winChance = Math.max(5, Math.min(95, Math.round(50 + (ratio - 1) * 45)));

    return {
      attackerId: attacker.id,
      targetType: "unit",
      targetId: defUnit.id,
      targetCol,
      targetRow,
      attackerName: attacker.isHero ? aCiv.hero.name : aDef.name,
      defenderName: defUnit.isHero ? dCiv.hero.name : dDef.name,
      attackerEffStr: effAtt,
      defenderEffStr: effDef,
      estDmgToDefender,
      estDmgToAttacker,
      winChance,
      attackerBonuses: aBonuses,
      defenderBonuses: dBonuses,
      isRanged,
    };
  }

  if (defCity) {
    if (attacker.kind === "catapult" || attacker.kind === "olog_hai" || attacker.kind === "mumakil") {
      attMult += 0.4;
      aBonuses.push("Bonus de siège +40%");
    }
    let cityDef = 10 + defCity.population * 1.5;
    for (const bId of defCity.buildings) {
      cityDef += BUILDINGS[bId].cityDef ?? 0;
    }
    if (defCity.civId === "gondor") {
      cityDef *= 1.25;
      dBonuses.push("Rempart de l'Ouest +25%");
    }
    const effAtt = Math.max(1, Math.round(attStr * Math.max(0.4, attMult)));
    const effDef = Math.max(1, Math.round(cityDef));
    const ratio = effAtt / Math.max(1, effDef);
    const estDmgToDefender = Math.max(5, Math.min(defCity.hp, Math.round(14 * Math.pow(ratio, 0.9))));
    const estDmgToAttacker = isRanged ? 0 : Math.max(3, Math.min(attacker.hp, Math.round(10 * Math.pow(1 / ratio, 0.85))));
    const winChance = Math.max(5, Math.min(95, Math.round(50 + (ratio - 1) * 40)));

    return {
      attackerId: attacker.id,
      targetType: "city",
      targetId: defCity.id,
      targetCol,
      targetRow,
      attackerName: attacker.isHero ? aCiv.hero.name : aDef.name,
      defenderName: `Ville de ${defCity.name}`,
      attackerEffStr: effAtt,
      defenderEffStr: effDef,
      estDmgToDefender,
      estDmgToAttacker,
      winChance,
      attackerBonuses: aBonuses,
      defenderBonuses: dBonuses,
      isRanged,
    };
  }

  if (isMinor && defRegion && defRegion.minorFactionId) {
    const mf = MINOR_FACTIONS[defRegion.minorFactionId];
    const effAtt = Math.max(1, Math.round(attStr * Math.max(0.4, attMult)));
    const effDef = defRegion.minorDefenderDef;
    const ratio = effAtt / Math.max(1, effDef);
    const estDmgToDefender = Math.max(5, Math.min(defRegion.minorDefenderHp, Math.round(12 * Math.pow(ratio, 0.85))));
    const estDmgToAttacker = isRanged ? 0 : Math.max(2, Math.min(attacker.hp, Math.round(8 * Math.pow(1 / ratio, 0.85))));
    const winChance = Math.max(10, Math.min(95, Math.round(50 + (ratio - 1) * 45)));

    return {
      attackerId: attacker.id,
      targetType: "minor",
      targetId: String(defRegion.id),
      targetCol,
      targetRow,
      attackerName: attacker.isHero ? aCiv.hero.name : aDef.name,
      defenderName: `${mf.defenderName} (${mf.name})`,
      attackerEffStr: effAtt,
      defenderEffStr: effDef,
      estDmgToDefender,
      estDmgToAttacker,
      winChance,
      attackerBonuses: aBonuses,
      defenderBonuses: dBonuses,
      isRanged,
    };
  }

  return null;
}

export function grantHeroXp(state: GameState, civId: CivId, amount: number): void {
  const civ = state.civs[civId];
  const hero = civ.hero;
  hero.xp += amount;
  while (hero.level < 5 && hero.xp >= HERO_XP_THRESHOLDS[hero.level]) {
    hero.level += 1;
    hero.skillPoints += 1;
    const stats = getHeroStats(civ);
    hero.maxHp = stats.maxHp;
    hero.hp = Math.min(hero.maxHp, hero.hp + 10);
    if (hero.unitId) {
      const hu = state.units.find((u) => u.id === hero.unitId);
      if (hu) {
        hu.maxHp = stats.maxHp;
        hu.hp = hero.hp;
        hu.maxMoves = stats.moves;
      }
    }
    if (civId === state.humanCivId) {
      addLog(state, `${hero.name} passe niveau ${hero.level} ! Choisissez une compétence dans la fiche Héros.`, "hero");
    } else {
      // AI auto-picks a skill
      const choices = HERO_LEVEL_CHOICES[hero.level];
      if (choices) {
        const pick = civId === "comte" || civId === "fondcombe" || civId === "nains" ? choices[1] : choices[0];
        chooseHeroSkill(state, civId, pick);
      }
    }
  }
}

export function chooseHeroSkill(state: GameState, civId: CivId, skillId: HeroSkillId): boolean {
  const civ = state.civs[civId];
  const hero = civ.hero;
  if (hero.skillPoints <= 0 || hero.skills.includes(skillId)) return false;
  hero.skills.push(skillId);
  hero.skillPoints -= 1;
  const stats = getHeroStats(civ);
  hero.maxHp = stats.maxHp;
  if (hero.unitId) {
    const hu = state.units.find((u) => u.id === hero.unitId);
    if (hu) {
      hu.maxHp = stats.maxHp;
      hu.maxMoves = stats.moves;
    }
  }
  recalcCivEconomy(state, civId);
  return true;
}

export function assignHeroGovernor(state: GameState, civId: CivId, cityId: string): boolean {
  const civ = state.civs[civId];
  const hero = civ.hero;
  if (hero.woundedTurns > 0) return false;
  const city = state.cities.find((c) => c.id === cityId && c.civId === civId);
  if (!city) return false;

  // Remove hero unit from map if present
  if (hero.unitId) {
    const idx = state.units.findIndex((u) => u.id === hero.unitId);
    if (idx >= 0) {
      hero.hp = state.units[idx].hp;
      state.units.splice(idx, 1);
    }
    hero.unitId = null;
  }
  hero.governorCityId = cityId;
  recalcCivEconomy(state, civId);
  if (civId === state.humanCivId) {
    addLog(state, `${hero.name} est nommé gouverneur de ${city.name}.`, "hero");
  }
  return true;
}

export function recallHeroToMap(state: GameState, civId: CivId): boolean {
  const civ = state.civs[civId];
  const hero = civ.hero;
  if (hero.woundedTurns > 0 || !hero.governorCityId) return false;
  const city = state.cities.find((c) => c.id === hero.governorCityId && c.civId === civId);
  if (!city) return false;

  const pos = findFreeUnitTile(state, city.col, city.row, civId) ?? { col: city.col, row: city.row };
  const hu = spawnUnit(state, civId, "hero", pos.col, pos.row);
  hu.hp = Math.min(hu.maxHp, Math.max(10, hero.hp));
  hero.unitId = hu.id;
  hero.governorCityId = null;
  updateFog(state, civId);
  recalcCivEconomy(state, civId);
  if (civId === state.humanCivId) {
    addLog(state, `${hero.name} reprend la tête de vos armées depuis ${city.name} !`, "hero");
  }
  return true;
}

function woundHero(state: GameState, civId: CivId): void {
  const civ = state.civs[civId];
  const hero = civ.hero;
  hero.woundedTurns = 4;
  hero.hp = 0;
  hero.governorCityId = null;
  if (hero.unitId) {
    const idx = state.units.findIndex((u) => u.id === hero.unitId);
    if (idx >= 0) state.units.splice(idx, 1);
    hero.unitId = null;
  }
  if (civId === state.humanCivId) {
    addLog(state, `${hero.name} est gravement blessé ! Il reviendra dans votre capitale dans 4 tours.`, "hero");
  }
}

export function executeCombat(state: GameState, attackerId: string, targetCol: number, targetRow: number): boolean {
  const preview = getCombatPreview(state, attackerId, targetCol, targetRow);
  if (!preview) return false;

  const attacker = state.units.find((u) => u.id === attackerId);
  if (!attacker) return false;

  const jitter = () => 0.88 + Math.random() * 0.24;
  const dmgDef = Math.max(3, Math.round(preview.estDmgToDefender * jitter()));
  const dmgAtt = preview.isRanged ? 0 : Math.max(1, Math.round(preview.estDmgToAttacker * jitter()));

  attacker.hasAttacked = true;
  attacker.movesLeft = 0;

  if (preview.targetType === "unit") {
    const defUnit = state.units.find((u) => u.id === preview.targetId);
    if (!defUnit) return false;

    defUnit.hp -= dmgDef;
    attacker.hp -= dmgAtt;

    if (defUnit.hp <= 0) {
      if (defUnit.isHero) {
        woundHero(state, defUnit.civId);
      } else {
        state.units = state.units.filter((u) => u.id !== defUnit.id);
      }
      state.civs[attacker.civId].quest.unitsKilled += 1;
      if (attacker.isHero) grantHeroXp(state, attacker.civId, 15);
      else attacker.xp += 5;

      // Advance into tile if melee and attacker survived
      if (!preview.isRanged && attacker.hp > 0 && !state.cities.some((c) => c.col === targetCol && c.row === targetRow && c.civId !== attacker.civId)) {
        attacker.col = targetCol;
        attacker.row = targetRow;
      }
      if (attacker.civId === state.humanCivId || defUnit.civId === state.humanCivId) {
        addLog(state, `${preview.attackerName} vainc ${preview.defenderName} !`, "combat");
      }
    } else {
      if (attacker.isHero) grantHeroXp(state, attacker.civId, 8);
      if (defUnit.isHero) {
        state.civs[defUnit.civId].hero.hp = defUnit.hp;
        grantHeroXp(state, defUnit.civId, 6);
      }
    }

    if (attacker.hp <= 0) {
      if (attacker.isHero) {
        woundHero(state, attacker.civId);
      } else {
        state.units = state.units.filter((u) => u.id !== attacker.id);
      }
    } else if (attacker.isHero) {
      state.civs[attacker.civId].hero.hp = attacker.hp;
    }

    updateFog(state, attacker.civId);
    updateFactionQuest(state, attacker.civId);
    checkAliveAndVictory(state);
    return true;
  }

  if (preview.targetType === "city") {
    const city = state.cities.find((c) => c.id === preview.targetId);
    if (!city) return false;
    const oldOwner = city.civId;
    city.hp -= dmgDef;
    attacker.hp -= dmgAtt;

    if (city.hp <= 0) {
      // Capture city & entire region!
      city.civId = attacker.civId;
      city.hp = Math.round(city.maxHp * 0.5);
      city.isCapital = false;
      city.producing = { type: "unit", id: attacker.civId === "mordor" ? "mordor_orc" : "warrior" };
      city.prodStored = 0;

      // Remove enemy governor if any
      if (state.civs[oldOwner].hero.governorCityId === city.id) {
        state.civs[oldOwner].hero.governorCityId = null;
        woundHero(state, oldOwner);
      }

      const region = state.regions[city.regionId];
      if (region) region.ownerCivId = attacker.civId;

      if (!preview.isRanged && attacker.hp > 0) {
        attacker.col = city.col;
        attacker.row = city.row;
      }
      if (attacker.isHero) grantHeroXp(state, attacker.civId, 20);
      else attacker.xp += 10;

      addLog(state, `${CIVS[attacker.civId].name} capture ${city.name} et la région ${region?.name ?? ""} !`, "combat");
      recalcCivEconomy(state, oldOwner);
      recalcCivEconomy(state, attacker.civId);
      updateFog(state, attacker.civId);
      updateFactionQuest(state, attacker.civId);
    }

    if (attacker.hp <= 0) {
      if (attacker.isHero) woundHero(state, attacker.civId);
      else state.units = state.units.filter((u) => u.id !== attacker.id);
    } else if (attacker.isHero) {
      state.civs[attacker.civId].hero.hp = attacker.hp;
    }

    checkAliveAndVictory(state);
    return true;
  }

  if (preview.targetType === "minor") {
    const regId = Number(preview.targetId);
    const region = state.regions[regId];
    if (!region || !region.minorFactionId || region.minorPacifiedBy) return false;

    region.minorDefenderHp -= dmgDef;
    attacker.hp -= dmgAtt;

    if (region.minorDefenderHp <= 0) {
      assimilateMinorFaction(state, attacker.civId, regId, "combat");
      if (attacker.isHero) grantHeroXp(state, attacker.civId, 18);
      else attacker.xp += 5;
    }

    if (attacker.hp <= 0) {
      if (attacker.isHero) woundHero(state, attacker.civId);
      else state.units = state.units.filter((u) => u.id !== attacker.id);
    } else if (attacker.isHero) {
      state.civs[attacker.civId].hero.hp = attacker.hp;
    }
    return true;
  }

  return false;
}

export function assimilateMinorFaction(
  state: GameState,
  civId: CivId,
  regionId: number,
  method: "gold" | "hero" | "combat"
): boolean {
  const region = state.regions[regionId];
  if (!region || !region.minorFactionId || region.minorPacifiedBy) return false;
  const mfId = region.minorFactionId;
  const mf = MINOR_FACTIONS[mfId];

  region.minorPacifiedBy = civId;
  region.minorDefenderHp = 0;
  if (!state.civs[civId].assimilatedMinors.includes(mfId)) {
    state.civs[civId].assimilatedMinors.push(mfId);
  }
  recalcCivEconomy(state, civId);
  updateFactionQuest(state, civId);

  const methodText =
    method === "gold" ? "par la diplomatie" : method === "hero" ? "grâce au héros" : "par les armes";
  if (civId === state.humanCivId) {
    addLog(
      state,
      `Faction mineure assimilée (${methodText}) : ${mf.name} ! Bonus : ${mf.bonusDesc} + unité ${UNITS[mf.specialUnit].name}.`,
      "minor"
    );
  }
  return true;
}

export function pacifyMinorByGold(state: GameState, civId: CivId, regionId: number): boolean {
  const region = state.regions[regionId];
  if (!region || !region.minorFactionId || region.minorPacifiedBy) return false;
  const mf = MINOR_FACTIONS[region.minorFactionId];
  const civ = state.civs[civId];
  if (civ.gold < mf.bribeCost) return false;
  civ.gold -= mf.bribeCost;
  return assimilateMinorFaction(state, civId, regionId, "gold");
}

export function canHeroPacifyMinor(state: GameState, civId: CivId, regionId: number): boolean {
  const region = state.regions[regionId];
  if (!region || !region.minorFactionId || region.minorPacifiedBy || !region.minorVillageHex) return false;
  const hero = state.civs[civId].hero;
  if (hero.woundedTurns > 0 || !hero.unitId) return false;
  const hu = state.units.find((u) => u.id === hero.unitId);
  if (!hu) return false;
  return hexDistance(hu.col, hu.row, region.minorVillageHex.col, region.minorVillageHex.row) <= 1;
}

export function pacifyMinorByHero(state: GameState, civId: CivId, regionId: number): boolean {
  if (!canHeroPacifyMinor(state, civId, regionId)) return false;
  grantHeroXp(state, civId, 20);
  return assimilateMinorFaction(state, civId, regionId, "hero");
}

export function setDiplomacy(state: GameState, civA: CivId, civB: CivId, status: DiplomaticStatus): void {
  if (civA === civB) return;
  const prev = state.diplomacy[civA][civB];
  if (prev === status) return;
  state.diplomacy[civA][civB] = status;
  state.diplomacy[civB][civA] = status;
  if (civA === state.humanCivId || civB === state.humanCivId) {
    const label = status === "war" ? "Guerre déclarée" : status === "allied" ? "Alliance scellée" : "Paix signée";
    addLog(state, `${label} entre ${CIVS[civA].name} et ${CIVS[civB].name}.`, "diplomacy");
  }
}

export function buyProductionItem(state: GameState, cityId: string, item: ProductionItem): boolean {
  const city = state.cities.find((c) => c.id === cityId);
  if (!city) return false;
  const civ = state.civs[city.civId];
  const prodCost = getProductionCost(state, city.civId, item);
  const goldCost = Math.round(prodCost * 2.2);
  if (civ.gold < goldCost) return false;

  civ.gold -= goldCost;
  completeProduction(state, city, item);
  recalcCivEconomy(state, city.civId);
  updateFactionQuest(state, city.civId);
  return true;
}

function completeProduction(state: GameState, city: City, item: ProductionItem): void {
  if (item.type === "building") {
    const bId = item.id as BuildingId;
    if (!city.buildings.includes(bId)) {
      city.buildings.push(bId);
      if (bId === "walls") {
        city.maxHp += 25;
        city.hp += 25;
      }
    }
    if (city.civId === state.humanCivId) {
      addLog(state, `${city.name} a terminé : ${BUILDINGS[bId].name}.`, "info");
    }
  } else {
    const kind = item.id as UnitKind;
    const pos = findFreeUnitTile(state, city.col, city.row, city.civId) ?? { col: city.col, row: city.row };
    const unit = spawnUnit(state, city.civId, kind, pos.col, pos.row);
    // Apply barracks / war_pit / edoras_stables XP bonus
    let bonusXp = 0;
    if (city.buildings.includes("barracks")) bonusXp += 10;
    if (city.buildings.includes("war_pit")) bonusXp += 15;
    if (city.buildings.includes("edoras_stables") && UNITS[kind].isCavalry) bonusXp += 15;
    unit.xp += bonusXp;
    if (city.civId === state.humanCivId) {
      addLog(state, `${city.name} a formé : ${UNITS[kind].name}.`, "info");
    }
  }
}

export function updateFactionQuest(state: GameState, civId: CivId): void {
  const civ = state.civs[civId];
  if (civ.quest.completed) return;

  const myCities = state.cities.filter((c) => c.civId === civId);
  const myUnits = state.units.filter((u) => u.civId === civId);
  const myRegions = state.regions.filter((r) => r.ownerCivId === civId);

  let stepDone = false;
  const step = civ.quest.currentStep;

  if (civId === "rohan") {
    if (step === 0) stepDone = myCities.some((c) => c.buildings.includes("edoras_stables"));
    else if (step === 1) stepDone = myUnits.filter((u) => u.kind === "cavalry" || u.kind === "rohirrim").length >= 2;
    else if (step === 2) stepDone = myRegions.length >= 3;
  } else if (civId === "gondor") {
    if (step === 0) stepDone = myCities.some((c) => c.buildings.includes("white_tower"));
    else if (step === 1) stepDone = civ.techs.includes("iron_working");
    else if (step === 2) stepDone = state.regions[11]?.ownerCivId === civId || myRegions.length >= 3;
  } else if (civId === "fondcombe") {
    if (step === 0) stepDone = myCities.some((c) => c.buildings.includes("house_of_elrond"));
    else if (step === 1) stepDone = civ.techs.length >= 3;
    else if (step === 2) stepDone = civ.assimilatedMinors.length >= 1 || myRegions.length >= 3;
  } else if (civId === "lothlorien") {
    if (step === 0) stepDone = myCities.some((c) => c.buildings.includes("mirror_of_galadriel"));
    else if (step === 1) stepDone = myUnits.filter((u) => u.kind === "archer" || u.kind === "galadhrim").length >= 2;
    else if (step === 2) stepDone = myRegions.length >= 3;
  } else if (civId === "nains") {
    if (step === 0) stepDone = myCities.some((c) => c.buildings.includes("great_forge"));
    else if (step === 1) stepDone = civ.quest.minesBuilt >= 2;
    else if (step === 2) stepDone = civ.assimilatedMinors.includes("mountain_orcs") || myRegions.length >= 3;
  } else if (civId === "comte") {
    if (step === 0) stepDone = myCities.some((c) => c.population >= 3);
    else if (step === 1) {
      const cap = myCities[0];
      const hu = civ.hero.unitId ? state.units.find((u) => u.id === civ.hero.unitId) : null;
      if (cap && hu && hexDistance(cap.col, cap.row, hu.col, hu.row) >= 8) {
        civ.quest.heroReachedGoal = true;
      }
      stepDone = civ.quest.heroReachedGoal;
    } else if (step === 2) stepDone = civ.assimilatedMinors.length >= 1 || civ.gold >= 150;
  } else if (civId === "mordor") {
    if (step === 0) stepDone = myCities.length >= 4;
    else if (step === 1) stepDone = myCities.some((c) => c.buildings.includes("war_pit"));
    else if (step === 2) stepDone = myRegions.length >= 6 || civ.quest.unitsKilled >= 3;
  } else if (civId === "harad") {
    if (step === 0) stepDone = myCities.length >= 2;
    else if (step === 1) stepDone = myCities.some((c) => c.buildings.includes("umbar_bazaar"));
    else if (step === 2) stepDone = myUnits.some((u) => u.kind === "mumakil") || civ.gold >= 200;
  }

  if (stepDone) {
    civ.quest.currentStep += 1;
    const qDef = FACTION_QUESTS[civId];
    if (civ.quest.currentStep < 3) {
      grantHeroXp(state, civId, 15);
      if (civId === state.humanCivId) {
        addLog(state, `Quête « ${qDef.title} » : étape ${civ.quest.currentStep}/3 accomplie ! (+15 XP héros)`, "quest");
      }
      // Check if next step is already met
      updateFactionQuest(state, civId);
    } else {
      civ.quest.completed = true;
      grantQuestReward(state, civId);
    }
  }
}

function grantQuestReward(state: GameState, civId: CivId): void {
  const civ = state.civs[civId];
  const cap = state.cities.find((c) => c.civId === civId);
  if (civId === "rohan") {
    civ.gold += 140;
    civ.questCavAttBonus += 2;
    grantHeroXp(state, civId, 25);
  } else if (civId === "gondor") {
    civ.gold += 150;
    civ.questDefBonus += 2;
    grantHeroXp(state, civId, 25);
  } else if (civId === "fondcombe") {
    civ.gold += 150;
    civ.researchProgress += 80;
    grantHeroXp(state, civId, 25);
  } else if (civId === "lothlorien") {
    civ.gold += 140;
    civ.researchProgress += 60;
    grantHeroXp(state, civId, 25);
  } else if (civId === "nains") {
    civ.gold += 180;
    civ.questCityProdBonus += 2;
    grantHeroXp(state, civId, 25);
  } else if (civId === "comte") {
    civ.gold += 200;
    civ.questCityFoodGoldBonus += 2;
    grantHeroXp(state, civId, 30);
  } else if (civId === "mordor") {
    civ.gold += 200;
    grantHeroXp(state, civId, 25);
    if (cap) {
      for (let i = 0; i < 2; i++) {
        const pos = findFreeUnitTile(state, cap.col, cap.row, civId) ?? { col: cap.col, row: cap.row };
        spawnUnit(state, civId, "olog_hai", pos.col, pos.row);
      }
    }
  } else if (civId === "harad") {
    civ.gold += 200;
    grantHeroXp(state, civId, 25);
    if (cap) {
      const pos = findFreeUnitTile(state, cap.col, cap.row, civId) ?? { col: cap.col, row: cap.row };
      spawnUnit(state, civId, "mumakil", pos.col, pos.row);
    }
  }
  if (civId === state.humanCivId) {
    addLog(state, `Quête de faction terminée : ${FACTION_QUESTS[civId].title} ! ${FACTION_QUESTS[civId].rewardDesc}`, "quest");
  }
}

export function getAvailableTechs(civ: CivState): TechId[] {
  return (Object.keys(TECHS) as TechId[]).filter(
    (id) => !civ.techs.includes(id) && TECHS[id].prereqs.every((p) => civ.techs.includes(p))
  );
}

export function processCivTurn(state: GameState, civId: CivId): void {
  const civ = state.civs[civId];
  if (!civ.alive) return;

  const civDef = CIVS[civId];

  // 1. Gold & Science
  recalcCivEconomy(state, civId);
  civ.gold = Math.max(0, civ.gold + civ.goldPerTurn);
  civ.science += civ.sciencePerTurn;

  if (!civ.researching) {
    const avail = getAvailableTechs(civ);
    civ.researching = avail[0] ?? null;
  }
  if (civ.researching) {
    civ.researchProgress += civ.sciencePerTurn;
    const tDef = TECHS[civ.researching];
    if (civ.researchProgress >= tDef.cost) {
      civ.researchProgress -= tDef.cost;
      civ.techs.push(civ.researching);
      if (civId === state.humanCivId) {
        addLog(state, `Technologie découverte : ${tDef.name} !`, "info");
      }
      const nextAvail = getAvailableTechs(civ);
      civ.researching = nextAvail[0] ?? null;
    }
  }

  // 2. Hero recovery & governor XP
  if (civ.hero.woundedTurns > 0) {
    civ.hero.woundedTurns -= 1;
    if (civ.hero.woundedTurns === 0) {
      const cap = state.cities.find((c) => c.civId === civId && c.isCapital) ?? state.cities.find((c) => c.civId === civId);
      if (cap) {
        const pos = findFreeUnitTile(state, cap.col, cap.row, civId) ?? { col: cap.col, row: cap.row };
        const hu = spawnUnit(state, civId, "hero", pos.col, pos.row);
        civ.hero.unitId = hu.id;
        civ.hero.hp = hu.maxHp;
        if (civId === state.humanCivId) {
          addLog(state, `${civ.hero.name} est rétabli et prêt au combat à ${cap.name} !`, "hero");
        }
      }
    }
  } else if (civ.hero.governorCityId) {
    grantHeroXp(state, civId, 2);
  }

  // 3. Cities: growth, production, regen
  for (const city of state.cities) {
    if (city.civId !== civId) continue;
    city.hasAttacked = false;
    if (city.hp < city.maxHp) city.hp = Math.min(city.maxHp, city.hp + 5);

    const y = getCityYields(state, city);
    const growthNeed = Math.round((14 + city.population * 8) / civDef.growthMult);
    city.foodStored += Math.max(0, y.food - city.population * 1.2);
    if (city.foodStored >= growthNeed) {
      city.foodStored -= growthNeed;
      city.population += 1;
      autoAssignCitizens(state, city);
    }

    if (city.producing) {
      city.prodStored += y.prod;
      const cost = getProductionCost(state, civId, city.producing);
      if (city.prodStored >= cost) {
        city.prodStored -= cost;
        completeProduction(state, city, city.producing);
        if (city.producing.type === "building" || !civ.isHuman) {
          city.producing = null;
        }
      }
    }
  }

  // 4. Units: reset moves, heal, hero Athelas / Swift Steed auras
  const heroUnit = civ.hero.unitId ? state.units.find((u) => u.id === civ.hero.unitId) : null;
  for (const unit of state.units) {
    if (unit.civId !== civId) continue;
    let maxM = unit.maxMoves;
    if (heroUnit && civ.hero.skills.includes("swift_steed") && hexDistance(heroUnit.col, heroUnit.row, unit.col, unit.row) <= 1) {
      maxM += 1;
    }
    unit.movesLeft = maxM;
    unit.hasAttacked = false;

    // Heal if in own territory or near Aragorn (Athelas)
    const tile = state.tiles[unit.row][unit.col];
    const inOwnRegion = tile.regionId >= 0 && state.regions[tile.regionId]?.ownerCivId === civId;
    let heal = 0;
    if (inOwnRegion) heal += unit.fortified ? 6 : 3;
    if (heroUnit && civ.hero.skills.includes("athelas") && hexDistance(heroUnit.col, heroUnit.row, unit.col, unit.row) <= 1) {
      heal += 8;
    }
    if (heal > 0 && unit.hp < unit.maxHp) {
      unit.hp = Math.min(unit.maxHp, unit.hp + heal);
      if (unit.isHero) civ.hero.hp = unit.hp;
    }
  }

  updateFog(state, civId);
  updateFactionQuest(state, civId);
  recalcCivEconomy(state, civId);
}

export function checkAliveAndVictory(state: GameState): void {
  if (state.victory) return;

  for (const civId of CIV_IDS) {
    const hasCity = state.cities.some((c) => c.civId === civId);
    const hasSettler = state.units.some((u) => u.civId === civId && u.kind === "settler");
    if (!hasCity && !hasSettler && state.civs[civId].alive) {
      state.civs[civId].alive = false;
      // Remove remaining units of eliminated civ
      state.units = state.units.filter((u) => u.civId !== civId);
      addLog(state, `${CIVS[civId].name} a été éliminé des Terres du Milieu !`, "combat");
    }
  }

  const aliveCivs = CIV_IDS.filter((id) => state.civs[id].alive);
  if (aliveCivs.length === 1) {
    const w = aliveCivs[0];
    state.victory = {
      winnerCivId: w,
      type: "domination",
      camp: CIVS[w].camp,
      turn: state.turn,
      summary: `${CIVS[w].name} règne en maître absolu sur les Terres du Milieu !`,
    };
    return;
  }

  // Camp alliance victory: opposing camp completely eliminated and all survivors of winning camp are allied
  const aliveBien = aliveCivs.filter((id) => CIVS[id].camp === "bien");
  const aliveMal = aliveCivs.filter((id) => CIVS[id].camp === "mal");

  if (aliveMal.length === 0 && aliveBien.length > 0) {
    const allAllied = aliveBien.every((a) => aliveBien.every((b) => a === b || state.diplomacy[a][b] === "allied"));
    if (allAllied) {
      const top = [...aliveBien].sort((a, b) => state.civs[b].score - state.civs[a].score)[0];
      state.victory = {
        winnerCivId: top,
        type: "camp",
        camp: "bien",
        turn: state.turn,
        summary: `Les Forces du Bien ont vaincu l'Ombre ! Victoire d'alliance menée par ${CIVS[top].name}.`,
      };
      return;
    }
  }

  if (aliveBien.length === 0 && aliveMal.length > 0) {
    const allAllied = aliveMal.every((a) => aliveMal.every((b) => a === b || state.diplomacy[a][b] === "allied"));
    if (allAllied) {
      const top = [...aliveMal].sort((a, b) => state.civs[b].score - state.civs[a].score)[0];
      state.victory = {
        winnerCivId: top,
        type: "camp",
        camp: "mal",
        turn: state.turn,
        summary: `Les Forces du Mal ont submergé les Terres du Milieu ! Victoire d'alliance menée par ${CIVS[top].name}.`,
      };
      return;
    }
  }

  if (state.turn >= state.maxTurns) {
    const top = [...aliveCivs].sort((a, b) => state.civs[b].score - state.civs[a].score)[0];
    state.victory = {
      winnerCivId: top,
      type: "score",
      camp: CIVS[top].camp,
      turn: state.turn,
      summary: `Fin de l'Âge (tour ${state.maxTurns}) : ${CIVS[top].name} remporte la victoire au score (${state.civs[top].score} pts).`,
    };
  }
}

/** Smart AI for non-human civs */
export function runAiTurn(state: GameState, civId: CivId): void {
  const civ = state.civs[civId];
  if (!civ.alive) return;

  // 1. Settlers: found city immediately if region free, else walk toward nearest free region
  const settlers = state.units.filter((u) => u.civId === civId && u.kind === "settler");
  for (const s of settlers) {
    if (canFoundCity(state, s).ok) {
      foundCity(state, s.id);
    } else {
      const freeRegions = state.regions.filter((r) => r.cityId === null);
      if (freeRegions.length > 0) {
        freeRegions.sort(
          (a, b) => hexDistance(s.col, s.row, a.centerCol, a.centerRow) - hexDistance(s.col, s.row, b.centerCol, b.centerRow)
        );
        const goal = freeRegions[0];
        moveUnitToward(state, s, goal.centerCol, goal.centerRow);
        if (canFoundCity(state, s).ok) foundCity(state, s.id);
      }
    }
  }

  // 2. Pacify nearby minor factions with Gold if rich
  for (const reg of state.regions) {
    if (!reg.minorFactionId || reg.minorPacifiedBy || !reg.minorVillageHex) continue;
    const mf = MINOR_FACTIONS[reg.minorFactionId];
    if (canHeroPacifyMinor(state, civId, reg.id)) {
      pacifyMinorByHero(state, civId, reg.id);
    } else if (civ.gold >= mf.bribeCost + 45 && reg.ownerCivId === civId) {
      pacifyMinorByGold(state, civId, reg.id);
    }
  }

  // 3. Diplomacy: Evil expands first, then declares war on Good once armed (turn 18+)
  const myCities = state.cities.filter((c) => c.civId === civId);
  const myMil = state.units.filter((u) => u.civId === civId && !UNITS[u.kind].isCivilian);
  const atWarWithAny = CIV_IDS.some((other) => other !== civId && state.civs[other].alive && state.diplomacy[civId][other] === "war");

  // AI allies of the same camp rally to defend an ally under attack (never forces human!)
  if (!atWarWithAny && state.turn >= 15 && myMil.length >= 3) {
    for (const allyId of CIV_IDS) {
      if (allyId === civId || !state.civs[allyId].alive || state.diplomacy[civId][allyId] !== "allied") continue;
      const aggressor = CIV_IDS.find(
        (e) => e !== civId && state.civs[e].alive && CIVS[e].camp !== civ.camp && state.diplomacy[allyId][e] === "war"
      );
      if (aggressor && Math.random() < 0.35) {
        setDiplomacy(state, civId, aggressor, "war");
        break;
      }
    }
  }

  if (!atWarWithAny && state.turn >= 18 && myCities.length >= 1) {
    const threshold = civ.camp === "mal" ? 5 : 6;
    if (myMil.length >= threshold) {
      // Find closest alive opposing-camp civ
      const oppCivs = CIV_IDS.filter((id) => state.civs[id].alive && CIVS[id].camp !== civ.camp);
      if (oppCivs.length > 0 && myCities.length > 0) {
        const myCap = myCities[0];
        oppCivs.sort((a, b) => {
          const ca = state.cities.find((c) => c.civId === a);
          const cb = state.cities.find((c) => c.civId === b);
          const da = ca ? hexDistance(myCap.col, myCap.row, ca.col, ca.row) : 999;
          const db = cb ? hexDistance(myCap.col, myCap.row, cb.col, cb.row) : 999;
          return da - db;
        });
        const target = oppCivs[0];
        if (Math.random() < (civ.camp === "mal" ? 0.25 : 0.12)) {
          setDiplomacy(state, civId, target, "war");
        }
      }
    }
  }

  // 4. City production choices
  const freeRegionCount = state.regions.filter((r) => r.cityId === null).length;
  const maxDesiredCities = civId === "mordor" ? 6 : civId === "harad" ? 4 : 4;
  const workerCount = state.units.filter((u) => u.civId === civId && u.kind === "worker").length;
  const settlerCount = state.units.filter((u) => u.civId === civId && u.kind === "settler").length;

  for (const city of myCities) {
    if (city.producing) continue;
    const avail = getAvailableProduction(state, city);
    if (avail.length === 0) continue;

    // Priority: unique building -> settler if room -> worker -> buildings -> military
    const uniqueB = CIVS[civId].uniqueBuilding;
    if (!city.buildings.includes(uniqueB) && avail.some((a) => a.type === "building" && a.id === uniqueB)) {
      city.producing = { type: "building", id: uniqueB };
    } else if (myCities.length + settlerCount < maxDesiredCities && freeRegionCount > 0 && city.population >= 2 && myMil.length >= 2) {
      city.producing = { type: "unit", id: "settler" };
    } else if (workerCount < Math.min(2, myCities.length) && avail.some((a) => a.type === "unit" && a.id === "worker")) {
      city.producing = { type: "unit", id: "worker" };
    } else if (!city.buildings.includes("granary") && avail.some((a) => a.type === "building" && a.id === "granary")) {
      city.producing = { type: "building", id: "granary" };
    } else if (!city.buildings.includes("walls") && avail.some((a) => a.type === "building" && a.id === "walls") && atWarWithAny) {
      city.producing = { type: "building", id: "walls" };
    } else if (myMil.length < (civ.camp === "mal" ? 14 : 11)) {
      // Pick strongest available military unit
      const milChoices = avail.filter((a) => a.type === "unit" && !UNITS[a.id as UnitKind].isCivilian);
      milChoices.sort((a, b) => UNITS[b.id as UnitKind].att - UNITS[a.id as UnitKind].att);
      city.producing = milChoices[0] ?? avail[0];
    } else {
      const bChoices = avail.filter((a) => a.type === "building");
      city.producing = bChoices[0] ?? avail[0];
    }
  }

  // 5. Workers: build farms/mines around cities (never on city tiles!)
  const workers = state.units.filter((u) => u.civId === civId && u.kind === "worker");
  for (const w of workers) {
    const tile = state.tiles[w.row][w.col];
    const onCity = state.cities.some((c) => c.col === w.col && c.row === w.row);
    if (!onCity && !tile.improvement) {
      if (canBuildImprovement(state, w, "mine").ok) {
        buildImprovement(state, w.id, "mine");
        continue;
      }
      if (canBuildImprovement(state, w, "farm").ok) {
        buildImprovement(state, w.id, "farm");
        continue;
      }
      if (canBuildImprovement(state, w, "camp").ok) {
        buildImprovement(state, w.id, "camp");
        continue;
      }
    }
    // Move to unimproved neighbor near own city
    const ownCity = myCities[0];
    if (ownCity) {
      const neighbors = hexNeighbors(ownCity.col, ownCity.row).filter((n) => {
        const t = state.tiles[n.row][n.col];
        return (
          TERRAIN_INFO[t.terrain].passable &&
          !t.improvement &&
          !state.cities.some((c) => c.col === n.col && c.row === n.row)
        );
      });
      if (neighbors.length > 0) {
        moveUnitToward(state, w, neighbors[0].col, neighbors[0].row);
      }
    }
  }

  // 6. Military & Hero movement/combat
  const milUnits = state.units.filter((u) => u.civId === civId && !UNITS[u.kind].isCivilian);
  const enemyCities = state.cities.filter((c) => c.civId !== civId && state.diplomacy[civId][c.civId] === "war");
  const enemyUnits = state.units.filter((u) => u.civId !== civId && state.diplomacy[civId][u.civId] === "war");

  for (const u of milUnits) {
    if (!state.units.some((x) => x.id === u.id)) continue;

    // Attack if target in range
    const targets = getAttackableTargets(state, u);
    const warTargets = targets.filter((t) => t.type !== "minor");
    if (warTargets.length > 0) {
      executeCombat(state, u.id, warTargets[0].col, warTargets[0].row);
      continue;
    }

    // Move toward nearest enemy unit or enemy city
    let goal: { col: number; row: number } | null = null;
    if (enemyUnits.length > 0 || enemyCities.length > 0) {
      let bestDist = Infinity;
      for (const eu of enemyUnits) {
        const d = hexDistance(u.col, u.row, eu.col, eu.row);
        if (d < bestDist) {
          bestDist = d;
          goal = { col: eu.col, row: eu.row };
        }
      }
      for (const ec of enemyCities) {
        const d = hexDistance(u.col, u.row, ec.col, ec.row);
        if (d < bestDist) {
          bestDist = d;
          goal = { col: ec.col, row: ec.row };
        }
      }
    } else if (u.isHero) {
      // Hero explores toward nearest unpacified minor faction
      const minorRegs = state.regions.filter((r) => r.minorFactionId && !r.minorPacifiedBy && r.minorVillageHex);
      if (minorRegs.length > 0) {
        minorRegs.sort(
          (a, b) =>
            hexDistance(u.col, u.row, a.minorVillageHex!.col, a.minorVillageHex!.row) -
            hexDistance(u.col, u.row, b.minorVillageHex!.col, b.minorVillageHex!.row)
        );
        goal = minorRegs[0].minorVillageHex!;
      }
    }

    if (goal) {
      moveUnitToward(state, u, goal.col, goal.row);
      // Try attacking after move
      const afterTargets = getAttackableTargets(state, u).filter((t) => t.type !== "minor");
      if (afterTargets.length > 0) {
        executeCombat(state, u.id, afterTargets[0].col, afterTargets[0].row);
      }
      // Hero pacify minor if reached
      if (u.isHero) {
        for (const reg of state.regions) {
          if (canHeroPacifyMinor(state, civId, reg.id)) {
            pacifyMinorByHero(state, civId, reg.id);
          }
        }
      }
    }
  }
}

function moveUnitToward(state: GameState, unit: Unit, goalCol: number, goalRow: number): void {
  const reach = getReachableHexes(state, unit);
  if (reach.length === 0) return;
  const curDist = hexDistance(unit.col, unit.row, goalCol, goalRow);
  reach.sort((a, b) => hexDistance(a.col, a.row, goalCol, goalRow) - hexDistance(b.col, b.row, goalCol, goalRow));
  if (hexDistance(reach[0].col, reach[0].row, goalCol, goalRow) < curDist) {
    moveUnit(state, unit.id, reach[0].col, reach[0].row);
  }
}

export function endHumanTurn(state: GameState): void {
  if (state.victory) return;

  // Run AI civs
  for (const civId of CIV_IDS) {
    if (civId === state.humanCivId) continue;
    if (!state.civs[civId].alive) continue;
    runAiTurn(state, civId);
    processCivTurn(state, civId);
  }

  state.turn += 1;
  processCivTurn(state, state.humanCivId);
  checkAliveAndVictory(state);
}

/** Run full AI-only turn (for balance simulation) */
export function runAllAiTurn(state: GameState): void {
  if (state.victory) return;
  for (const civId of CIV_IDS) {
    if (!state.civs[civId].alive) continue;
    runAiTurn(state, civId);
    processCivTurn(state, civId);
  }
  state.turn += 1;
  checkAliveAndVictory(state);
}

export function saveGame(state: GameState): void {
  try {
    localStorage.setItem(SAVE_KEY, JSON.stringify(state));
  } catch {
    // ignore quota errors
  }
}

export function loadGame(): GameState | null {
  try {
    const raw = localStorage.getItem(SAVE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as GameState;
    if (parsed && parsed.version && parsed.tiles && parsed.civs) return parsed;
    return null;
  } catch {
    return null;
  }
}

export function clearSave(): void {
  try {
    localStorage.removeItem(SAVE_KEY);
  } catch {
    // ignore
  }
}

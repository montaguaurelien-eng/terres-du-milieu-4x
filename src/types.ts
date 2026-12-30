export type Camp = "bien" | "mal";

export type CivId =
  | "rohan"
  | "gondor"
  | "fondcombe"
  | "lothlorien"
  | "nains"
  | "comte"
  | "mordor"
  | "harad";

export type TerrainType =
  | "ocean"
  | "sea"
  | "plains"
  | "forest"
  | "hills"
  | "mountain"
  | "desert"
  | "marsh"
  | "wasteland";

export type ResourceType =
  | "wheat"
  | "gold"
  | "iron"
  | "mithril"
  | "horses"
  | "spices"
  | "timber";

export type ImprovementType = "farm" | "mine" | "camp" | "road";

export type DiplomaticStatus = "allied" | "neutral" | "war";

export type MinorFactionId =
  | "beornides"
  | "woodmen"
  | "dunlendings"
  | "mountain_orcs"
  | "easterlings";

export type TechId =
  | "agriculture"
  | "irrigation"
  | "royal_granaries"
  | "paved_roads"
  | "bronze_working"
  | "archery"
  | "horseback"
  | "siege_weapons"
  | "writing"
  | "cartography"
  | "lore_of_sages"
  | "military_strategy"
  | "mining"
  | "iron_working"
  | "war_forges";

export type UnitKind =
  | "settler"
  | "worker"
  | "warrior"
  | "archer"
  | "cavalry"
  | "catapult"
  | "hero"
  // Unique civ units
  | "rohirrim"
  | "citadel_guard"
  | "rivendell_archer"
  | "galadhrim"
  | "khazad_guard"
  | "shirriff"
  | "mordor_orc"
  | "olog_hai"
  | "mumakil"
  // Minor faction units
  | "skin_changer"
  | "wood_ranger"
  | "dunlending_raider"
  | "cave_goblin"
  | "rhun_chariot";

export type BuildingId =
  | "granary"
  | "barracks"
  | "forge"
  | "library"
  | "market"
  | "walls"
  // Unique civ buildings
  | "edoras_stables"
  | "white_tower"
  | "house_of_elrond"
  | "mirror_of_galadriel"
  | "great_forge"
  | "green_dragon"
  | "war_pit"
  | "umbar_bazaar";

export type HeroSkillId =
  // Starting signature skills (2 per hero)
  | "rohirrim_charge"
  | "swift_steed"
  | "athelas"
  | "banner_elendil"
  | "light_valinor"
  | "sylvan_veil"
  | "golden_arrow"
  | "shadow_lorien"
  | "master_miner"
  | "axe_durin"
  | "ring_invisibility"
  | "hobbit_heart"
  | "morgul_terror"
  | "morgul_blade"
  | "dune_path"
  | "caravan_tribute"
  // Level-up skill tree choices (levels 2..5)
  | "tactician"
  | "steward"
  | "command_aura"
  | "scholar"
  | "heroic_fury"
  | "prosperity"
  | "living_legend"
  | "golden_age";

export interface HeroSkillDef {
  id: HeroSkillId;
  name: string;
  description: string;
  branch: "signature" | "warlord" | "governor";
  levelReq?: number;
}

export interface HeroTemplate {
  name: string;
  title: string;
  civId: CivId;
  icon: string;
  baseAtt: number;
  baseDef: number;
  baseHp: number;
  baseMoves: number;
  range: number;
  startingSkills: [HeroSkillId, HeroSkillId];
}

export interface HeroState {
  id: string;
  civId: CivId;
  name: string;
  title: string;
  icon: string;
  level: number;
  xp: number;
  skillPoints: number;
  skills: HeroSkillId[];
  /** If assigned as governor of a city, cityId is set and hero is off-map */
  governorCityId: string | null;
  /** If > 0, hero is wounded and recovering (will respawn in capital when 0) */
  woundedTurns: number;
  /** Unit ID when on the map */
  unitId: string | null;
  /** Stats */
  maxHp: number;
  hp: number;
}

export interface CivDef {
  id: CivId;
  name: string;
  camp: Camp;
  color: string;
  accentColor: string;
  icon: string;
  traitName: string;
  traitDesc: string;
  startingSettlers: number;
  startingWorkers: number;
  startingExtraUnits: UnitKind[];
  uniqueUnit: UnitKind;
  uniqueUnitReplaces?: UnitKind;
  uniqueBuilding: BuildingId;
  cityNames: string[];
  /** Balance modifiers */
  unitCostMult: number;
  upkeepMult: number;
  growthMult: number;
  scienceMult: number;
  goldMult: number;
  baseCityProdBonus: number;
}

export interface RegionDef {
  id: number;
  name: string;
  centerCol: number;
  centerRow: number;
  biomeHint: TerrainType;
  preferredCiv?: CivId;
  minorFaction?: MinorFactionId;
}

export interface RegionState {
  id: number;
  name: string;
  centerCol: number;
  centerRow: number;
  ownerCivId: CivId | null;
  cityId: string | null;
  minorFactionId: MinorFactionId | null;
  minorVillageHex?: { col: number; row: number };
  minorPacifiedBy: CivId | null;
  minorDefenderHp: number;
  minorDefenderMaxHp: number;
  minorDefenderDef: number;
}

export interface MinorFactionDef {
  id: MinorFactionId;
  name: string;
  icon: string;
  bonusDesc: string;
  bribeCost: number;
  specialUnit: UnitKind;
  defenderName: string;
  defenderDef: number;
  defenderHp: number;
}

export interface HexTile {
  col: number;
  row: number;
  terrain: TerrainType;
  regionId: number; // -1 for ocean/sea
  resource: ResourceType | null;
  improvement: ImprovementType | null;
  hasRoad: boolean;
  river: boolean;
  /** Visibility per civ: 0 = unexplored, 1 = explored, 2 = visible */
  fog: Record<CivId, number>;
}

export interface UnitDef {
  kind: UnitKind;
  name: string;
  icon: string;
  att: number;
  def: number;
  hp: number;
  moves: number;
  range: number; // 1 = melee, 2 = ranged
  cost: number;
  upkeep: number;
  reqTech?: TechId;
  civOnly?: CivId;
  minorOnly?: MinorFactionId;
  isCavalry?: boolean;
  isCivilian?: boolean;
  isHero?: boolean;
  desc: string;
}

export interface Unit {
  id: string;
  kind: UnitKind;
  civId: CivId;
  col: number;
  row: number;
  hp: number;
  maxHp: number;
  movesLeft: number;
  maxMoves: number;
  xp: number;
  hasAttacked: boolean;
  fortified: boolean;
  isHero?: boolean;
}

export interface BuildingDef {
  id: BuildingId;
  name: string;
  icon: string;
  cost: number;
  upkeep: number;
  reqTech?: TechId;
  civOnly?: CivId;
  food?: number;
  prod?: number;
  gold?: number;
  science?: number;
  cityDef?: number;
  unitAttBonus?: number;
  cavalryAttBonus?: number;
  desc: string;
}

export interface TechDef {
  id: TechId;
  name: string;
  icon: string;
  branch: "agriculture" | "war" | "lore" | "forge";
  cost: number;
  prereqs: TechId[];
  desc: string;
}

export interface ProductionItem {
  type: "unit" | "building";
  id: UnitKind | BuildingId;
}

export interface City {
  id: string;
  name: string;
  civId: CivId;
  regionId: number;
  col: number;
  row: number;
  isCapital: boolean;
  population: number;
  foodStored: number;
  hp: number;
  maxHp: number;
  buildings: BuildingId[];
  producing: ProductionItem | null;
  prodStored: number;
  workedTiles: { col: number; row: number }[];
  hasAttacked: boolean;
}

export interface QuestStep {
  id: string;
  title: string;
  desc: string;
}

export interface FactionQuestDef {
  civId: CivId;
  title: string;
  lore: string;
  steps: [QuestStep, QuestStep, QuestStep];
  rewardDesc: string;
}

export interface QuestState {
  civId: CivId;
  currentStep: number; // 0, 1, 2, or 3 = completed
  completed: boolean;
  unitsKilled: number;
  minesBuilt: number;
  heroReachedGoal: boolean;
}

export interface CivState {
  id: CivId;
  camp: Camp;
  isHuman: boolean;
  alive: boolean;
  gold: number;
  science: number;
  sciencePerTurn: number;
  goldPerTurn: number;
  techs: TechId[];
  researching: TechId | null;
  researchProgress: number;
  assimilatedMinors: MinorFactionId[];
  hero: HeroState;
  quest: QuestState;
  cityNameIdx: number;
  score: number;
  /** Quest reward permanent bonuses */
  questAttBonus: number;
  questDefBonus: number;
  questCavAttBonus: number;
  questCityProdBonus: number;
  questCityFoodGoldBonus: number;
}

export interface CombatPreview {
  attackerId: string;
  targetType: "unit" | "city" | "minor";
  targetId: string; // unitId, cityId, or regionId string
  targetCol: number;
  targetRow: number;
  attackerName: string;
  defenderName: string;
  attackerEffStr: number;
  defenderEffStr: number;
  estDmgToDefender: number;
  estDmgToAttacker: number;
  winChance: number; // 0..100
  attackerBonuses: string[];
  defenderBonuses: string[];
  isRanged: boolean;
}

export interface LogEntry {
  turn: number;
  text: string;
  type: "info" | "combat" | "quest" | "hero" | "diplomacy" | "minor";
}

export interface VictoryInfo {
  winnerCivId: CivId;
  type: "domination" | "camp" | "score";
  camp: Camp;
  turn: number;
  summary: string;
}

export interface GameState {
  version: string;
  turn: number;
  maxTurns: number;
  width: number;
  height: number;
  humanCivId: CivId;
  tiles: HexTile[][]; // [row][col]
  regions: RegionState[];
  civs: Record<CivId, CivState>;
  cities: City[];
  units: Unit[];
  diplomacy: Record<CivId, Record<CivId, DiplomaticStatus>>;
  logs: LogEntry[];
  victory: VictoryInfo | null;
  nextEntityId: number;
}

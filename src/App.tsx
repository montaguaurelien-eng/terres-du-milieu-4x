import React, { useEffect, useMemo, useState } from "react";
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
  TECHS,
  TERRAIN_INFO,
  UNITS,
} from "./data";
import {
  assignHeroGovernor,
  buildImprovement,
  buyProductionItem,
  canBuildImprovement,
  canFoundCity,
  canHeroPacifyMinor,
  chooseHeroSkill,
  createGame,
  endHumanTurn,
  executeCombat,
  foundCity,
  GAME_VERSION,
  getAttackableTargets,
  getAvailableProduction,
  getAvailableTechs,
  getCityYields,
  getCombatPreview,
  getHeroStats,
  getProductionCost,
  getReachableHexes,
  getXpAttackBonus,
  loadGame,
  moveUnit,
  pacifyMinorByGold,
  pacifyMinorByHero,
  recallHeroToMap,
  saveGame,
  setDiplomacy,
} from "./engine";
import { MapCanvas } from "./MapCanvas";
import type { CivId, CombatPreview, GameState, ImprovementType, ProductionItem, TechId, UnitKind } from "./types";

type ModalTab =
  | null
  | "menu"
  | "city"
  | "hero"
  | "quest"
  | "tech"
  | "diplomacy"
  | "minors"
  | "scores"
  | "rules"
  | "logs";

export const App: React.FC = () => {
  const [screen, setScreen] = useState<"title" | "game">("title");
  const [pickedCiv, setPickedCiv] = useState<CivId>("gondor");
  const [hasSave, setHasSave] = useState<boolean>(() => loadGame() !== null);

  const [state, setState] = useState<GameState | null>(null);
  const [tick, setTick] = useState(0); // forces re-render after in-place engine mutations
  const [selectedUnitId, setSelectedUnitId] = useState<string | null>(null);
  const [selectedCityId, setSelectedCityId] = useState<string | null>(null);
  const [selectedHex, setSelectedHex] = useState<{ col: number; row: number } | null>(null);
  const [modal, setModal] = useState<ModalTab>(null);
  const [combatPreview, setCombatPreview] = useState<CombatPreview | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [centerTarget, setCenterTarget] = useState<{ col: number; row: number; seq: number } | null>(null);
  const [zoomDelta, setZoomDelta] = useState<{ delta: number; seq: number } | null>(null);

  const refresh = (s?: GameState) => {
    const target = s ?? state;
    if (target) saveGame(target);
    setTick((n) => n + 1);
  };

  const showToast = (msg: string) => {
    setToast(msg);
  };

  useEffect(() => {
    if (!toast) return;
    const id = setTimeout(() => setToast(null), 2600);
    return () => clearTimeout(id);
  }, [toast]);

  const startNewGame = (civId: CivId) => {
    const g = createGame(civId, 3019 + Math.floor(Math.random() * 1000));
    saveGame(g);
    setState(g);
    setHasSave(true);
    setScreen("game");
    setModal(null);
    setCombatPreview(null);
    const firstUnit = g.units.find((u) => u.civId === civId && u.kind === "settler") ?? g.units.find((u) => u.civId === civId);
    setSelectedUnitId(firstUnit?.id ?? null);
    setSelectedHex(firstUnit ? { col: firstUnit.col, row: firstUnit.row } : null);
    if (firstUnit) setCenterTarget({ col: firstUnit.col, row: firstUnit.row, seq: Date.now() });
    setTick((n) => n + 1);
  };

  const continueSavedGame = () => {
    const saved = loadGame();
    if (!saved) {
      showToast("Aucune sauvegarde trouvée.");
      return;
    }
    setState(saved);
    setScreen("game");
    setModal(null);
    const u = saved.units.find((x) => x.civId === saved.humanCivId);
    const c = saved.cities.find((x) => x.civId === saved.humanCivId);
    const focus = u ?? c;
    if (focus) setCenterTarget({ col: focus.col, row: focus.row, seq: Date.now() });
    setTick((n) => n + 1);
  };

  const quitToMenu = () => {
    if (state) saveGame(state);
    setHasSave(true);
    setModal(null);
    setCombatPreview(null);
    setScreen("title");
  };

  const selectedUnit = useMemo(() => {
    if (!state || !selectedUnitId) return null;
    return state.units.find((u) => u.id === selectedUnitId) ?? null;
  }, [state, selectedUnitId, tick]);

  const selectedCity = useMemo(() => {
    if (!state || !selectedCityId) return null;
    return state.cities.find((c) => c.id === selectedCityId) ?? null;
  }, [state, selectedCityId, tick]);

  const reachableHexes = useMemo(() => {
    if (!state || !selectedUnit || selectedUnit.civId !== state.humanCivId) return [];
    return getReachableHexes(state, selectedUnit);
  }, [state, selectedUnit, tick]);

  const attackableHexes = useMemo(() => {
    if (!state || !selectedUnit || selectedUnit.civId !== state.humanCivId) return [];
    return getAttackableTargets(state, selectedUnit);
  }, [state, selectedUnit, tick]);

  const handleSelectHex = (col: number, row: number) => {
    if (!state) return;
    const human = state.humanCivId;

    // 1. If a human unit is selected and user tapped an attackable target -> open Combat Preview!
    if (selectedUnit && selectedUnit.civId === human) {
      const atkTarget = attackableHexes.find((h) => h.col === col && h.row === row);
      if (atkTarget) {
        const preview = getCombatPreview(state, selectedUnit.id, col, row);
        if (preview) {
          setCombatPreview(preview);
          return;
        }
      }
      // 2. If user tapped a reachable hex -> move unit!
      const reachTarget = reachableHexes.find((h) => h.col === col && h.row === row);
      if (reachTarget) {
        moveUnit(state, selectedUnit.id, col, row);
        setSelectedHex({ col, row });
        refresh();
        return;
      }
    }

    // 3. Otherwise select unit or city on that hex (smart cycling if both present!)
    setSelectedHex({ col, row });
    const unitsHere = state.units.filter((u) => u.col === col && u.row === row && u.civId === human);
    const cityHere = state.cities.find((c) => c.col === col && c.row === row && c.civId === human);

    if (unitsHere.length > 0 && cityHere) {
      // Alternate between unit(s) and city on repeated taps
      if (selectedUnit && selectedUnit.col === col && selectedUnit.row === row) {
        const idx = unitsHere.findIndex((u) => u.id === selectedUnit.id);
        if (idx >= 0 && idx + 1 < unitsHere.length) {
          setSelectedUnitId(unitsHere[idx + 1].id);
        } else {
          setSelectedUnitId(null);
          setSelectedCityId(cityHere.id);
          setModal("city");
        }
      } else {
        setSelectedUnitId(unitsHere[0].id);
      }
      return;
    }

    if (unitsHere.length > 0) {
      setSelectedUnitId(unitsHere[0].id);
      return;
    }
    if (cityHere) {
      setSelectedUnitId(null);
      setSelectedCityId(cityHere.id);
      setModal("city");
      return;
    }

    // Check if user tapped a minor faction village -> open Minors panel
    const tile = state.tiles[row][col];
    if (tile.regionId >= 0) {
      const reg = state.regions[tile.regionId];
      if (reg.minorFactionId && reg.minorVillageHex?.col === col && reg.minorVillageHex?.row === row) {
        setModal("minors");
        return;
      }
    }

    setSelectedUnitId(null);
  };

  const handleEndTurn = () => {
    if (!state) return;
    endHumanTurn(state);
    setCombatPreview(null);
    refresh();
  };

  const cycleNextUnit = () => {
    if (!state) return;
    const ready = state.units.filter((u) => u.civId === state.humanCivId && u.movesLeft > 0);
    if (ready.length === 0) {
      showToast("Toutes vos unités ont déjà agi ce tour.");
      return;
    }
    const idx = ready.findIndex((u) => u.id === selectedUnitId);
    const next = ready[(idx + 1) % ready.length];
    setSelectedUnitId(next.id);
    setSelectedHex({ col: next.col, row: next.row });
    setCenterTarget({ col: next.col, row: next.row, seq: Date.now() });
  };

  // ==================== TITLE SCREEN ====================
  if (screen === "title" || !state) {
    const bienCivs = CIV_IDS.filter((id) => CIVS[id].camp === "bien");
    const malCivs = CIV_IDS.filter((id) => CIVS[id].camp === "mal");
    const selDef = CIVS[pickedCiv];
    const selHero = HERO_TEMPLATES[pickedCiv];

    return (
      <div
        style={{
          width: "100%",
          height: "100%",
          overflowY: "auto",
          overflowX: "hidden",
          background: "linear-gradient(180deg, #1b1611 0%, #0f0d0a 100%)",
          color: "#f3ead8",
          padding: "16px 14px 28px",
        }}
      >
        <div style={{ maxWidth: 520, margin: "0 auto" }}>
          <div style={{ textAlign: "center", marginBottom: 14 }}>
            <div style={{ fontSize: 11, letterSpacing: 2, color: "#d4af37", fontWeight: 700 }}>
              TERRES DU MILIEU • v{GAME_VERSION}
            </div>
            <h1 style={{ margin: "4px 0 4px", fontSize: 24, fontWeight: 800, color: "#fef3c7" }}>
              💍 Chroniques des Terres du Milieu
            </h1>
            <div style={{ fontSize: 12.5, color: "#c4b59d" }}>
              4X Stratégique inspiré d&apos;Endless Legend • Régions, Héros &amp; Quêtes
            </div>
          </div>

          {hasSave && (
            <button
              onClick={continueSavedGame}
              style={{
                width: "100%",
                padding: "12px 14px",
                marginBottom: 12,
                borderRadius: 10,
                border: "1px solid #d4af37",
                background: "linear-gradient(135deg, #3b2f17, #261e0f)",
                color: "#fef08a",
                fontWeight: 700,
                fontSize: 15,
                cursor: "pointer",
              }}
            >
              ▶ Continuer la partie sauvegardée
            </button>
          )}

          {/* Camp du Bien */}
          <div style={{ fontSize: 12, fontWeight: 700, color: "#60a5fa", marginBottom: 6, letterSpacing: 0.6 }}>
            🛡️ FORCES DU BIEN (6 peuples • 1 Colon + 1 Héros)
          </div>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8, marginBottom: 14 }}>
            {bienCivs.map((id) => {
              const c = CIVS[id];
              const active = pickedCiv === id;
              return (
                <button
                  key={id}
                  onClick={() => setPickedCiv(id)}
                  style={{
                    textAlign: "left",
                    padding: "9px 10px",
                    borderRadius: 10,
                    border: active ? `2px solid ${c.accentColor}` : "1px solid rgba(255,255,255,0.12)",
                    background: active ? c.color + "44" : "rgba(255,255,255,0.04)",
                    color: "#f8fafc",
                    cursor: "pointer",
                  }}
                >
                  <div style={{ fontWeight: 700, fontSize: 13.5 }}>
                    {c.icon} {c.name}
                  </div>
                  <div style={{ fontSize: 11, color: "#cbd5e1", marginTop: 2 }}>
                    Héros : {HERO_TEMPLATES[id].name}
                  </div>
                </button>
              );
            })}
          </div>

          {/* Camp du Mal */}
          <div style={{ fontSize: 12, fontWeight: 700, color: "#f87171", marginBottom: 6, letterSpacing: 0.6 }}>
            🔥 FORCES DU MAL (2 empires • Avantages massifs)
          </div>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8, marginBottom: 14 }}>
            {malCivs.map((id) => {
              const c = CIVS[id];
              const active = pickedCiv === id;
              return (
                <button
                  key={id}
                  onClick={() => setPickedCiv(id)}
                  style={{
                    textAlign: "left",
                    padding: "9px 10px",
                    borderRadius: 10,
                    border: active ? `2px solid ${c.accentColor}` : "1px solid rgba(239,68,68,0.3)",
                    background: active ? c.color + "44" : "rgba(220,38,38,0.08)",
                    color: "#f8fafc",
                    cursor: "pointer",
                  }}
                >
                  <div style={{ fontWeight: 700, fontSize: 13.5 }}>
                    {c.icon} {c.name}
                  </div>
                  <div style={{ fontSize: 11, color: "#fecaca", marginTop: 2 }}>
                    {c.startingSettlers} Colons • {HERO_TEMPLATES[id].name}
                  </div>
                </button>
              );
            })}
          </div>

          {/* Selected Civ Detail Card */}
          <div
            style={{
              padding: 12,
              borderRadius: 12,
              border: `1px solid ${selDef.color}`,
              background: "rgba(30,24,18,0.92)",
              marginBottom: 14,
            }}
          >
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 6 }}>
              <div style={{ fontSize: 16, fontWeight: 800 }}>
                {selDef.icon} {selDef.name}
              </div>
              <span
                style={{
                  fontSize: 11,
                  fontWeight: 700,
                  padding: "2px 8px",
                  borderRadius: 99,
                  background: selDef.camp === "mal" ? "#7f1d1d" : "#1e3a8a",
                  color: "#fff",
                }}
              >
                {selDef.camp === "mal" ? "Camp du Mal" : "Camp du Bien"}
              </span>
            </div>
            <div style={{ fontSize: 12.5, color: "#fde68a", fontWeight: 600, marginBottom: 4 }}>
              {selDef.traitName}
            </div>
            <div style={{ fontSize: 12, color: "#e5dccb", lineHeight: 1.4, marginBottom: 8 }}>
              {selDef.traitDesc}
            </div>
            <div style={{ fontSize: 12, color: "#cbd5e1", lineHeight: 1.5 }}>
              <div>
                <strong>👑 Héros :</strong> {selHero.name} ({selHero.title}) —{" "}
                {HERO_SKILLS[selHero.startingSkills[0]].name}, {HERO_SKILLS[selHero.startingSkills[1]].name}
              </div>
              <div>
                <strong>⚔️ Unité unique :</strong> {UNITS[selDef.uniqueUnit].icon} {UNITS[selDef.uniqueUnit].name}
              </div>
              <div>
                <strong>🏛️ Bâtiment unique :</strong> {BUILDINGS[selDef.uniqueBuilding].icon}{" "}
                {BUILDINGS[selDef.uniqueBuilding].name}
              </div>
              <div>
                <strong>📜 Quête :</strong> {FACTION_QUESTS[pickedCiv].title}
              </div>
            </div>
          </div>

          <button
            onClick={() => startNewGame(pickedCiv)}
            style={{
              width: "100%",
              padding: "14px",
              borderRadius: 12,
              border: "none",
              background: "linear-gradient(135deg, #d97706, #b45309)",
              color: "#fff",
              fontWeight: 800,
              fontSize: 16,
              cursor: "pointer",
              boxShadow: "0 4px 16px rgba(217,119,6,0.35)",
            }}
          >
            ⚔️ Lancer la partie avec {selDef.name}
          </button>

          <div style={{ textAlign: "center", fontSize: 11, color: "#8c7f6d", marginTop: 12 }}>
            Projet de fan à usage personnel • Carte 20 régions • Factions mineures • Sauvegarde auto
          </div>
        </div>
      </div>
    );
  }

  // ==================== IN-GAME SCREEN ====================
  const humanCiv = state.civs[state.humanCivId];
  const humanRegions = state.regions.filter((r) => r.ownerCivId === state.humanCivId);
  const humanCities = state.cities.filter((c) => c.civId === state.humanCivId);
  const currentTech = humanCiv.researching ? TECHS[humanCiv.researching] : null;
  const hero = humanCiv.hero;
  const selectedTile = selectedHex ? state.tiles[selectedHex.row]?.[selectedHex.col] : null;
  const selectedRegion = selectedTile && selectedTile.regionId >= 0 ? state.regions[selectedTile.regionId] : null;
  const cityOnSelectedUnit = selectedUnit
    ? state.cities.find((c) => c.col === selectedUnit.col && c.row === selectedUnit.row && c.civId === state.humanCivId)
    : null;
  const adjacentMinorRegion = selectedUnit?.isHero
    ? state.regions.find((r) => canHeroPacifyMinor(state, state.humanCivId, r.id))
    : null;

  return (
    <div style={{ width: "100%", height: "100%", position: "relative", overflow: "hidden", background: "#12100e" }}>
      {/* TOP HUD BAR */}
      <div
        style={{
          position: "absolute",
          top: 0,
          left: 0,
          right: 0,
          zIndex: 20,
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 4,
          padding: "6px 8px",
          background: "rgba(20, 16, 12, 0.94)",
          borderBottom: "1px solid rgba(212,175,55,0.3)",
          fontSize: 12,
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "nowrap", overflow: "hidden" }}>
          <span style={{ fontWeight: 800, color: "#fde68a", whiteSpace: "nowrap" }}>T{state.turn}</span>
          <span style={{ color: "#facc15", whiteSpace: "nowrap" }}>
            🪙{humanCiv.gold}
            <small style={{ opacity: 0.75 }}>({humanCiv.goldPerTurn >= 0 ? "+" : ""}{humanCiv.goldPerTurn})</small>
          </span>
          <span
            onClick={() => setModal("tech")}
            style={{ color: "#38bdf8", whiteSpace: "nowrap", cursor: "pointer" }}
          >
            🔬+{humanCiv.sciencePerTurn}
          </span>
          <span style={{ color: "#a7f3d0", whiteSpace: "nowrap" }}>🗺️{humanRegions.length}</span>
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: 5, flexShrink: 0 }}>
          <button
            onClick={() => setModal("hero")}
            style={{
              ...hudBtnStyle,
              borderColor: hero.skillPoints > 0 ? "#facc15" : "rgba(255,255,255,0.2)",
              color: hero.skillPoints > 0 ? "#fef08a" : "#f3ead8",
            }}
            title="Fiche Héros"
          >
            {hero.icon}
            {hero.skillPoints > 0 ? "★" : ""}
          </button>
          <button onClick={() => setModal("quest")} style={hudBtnStyle} title="Quête de faction">
            📜{humanCiv.quest.completed ? "✓" : `${humanCiv.quest.currentStep}/3`}
          </button>
          <button onClick={() => setModal("menu")} style={{ ...hudBtnStyle, fontWeight: 800 }} title="Menu">
            ☰
          </button>
        </div>
      </div>

      {/* FULL-SCREEN MAP */}
      <div style={{ position: "absolute", top: 38, bottom: 72, left: 0, right: 0 }}>
        <MapCanvas
          state={state}
          selectedUnitId={selectedUnitId}
          selectedHex={selectedHex}
          reachableHexes={reachableHexes}
          attackableHexes={attackableHexes}
          centerTarget={centerTarget}
          zoomDelta={zoomDelta}
          onSelectHex={handleSelectHex}
        />

        {/* Floating Zoom / Center Controls */}
        <div
          style={{
            position: "absolute",
            right: 8,
            top: 10,
            display: "flex",
            flexDirection: "column",
            gap: 6,
            zIndex: 10,
          }}
        >
          <button onClick={() => setZoomDelta({ delta: 0.22, seq: Date.now() })} style={floatBtnStyle}>
            +
          </button>
          <button onClick={() => setZoomDelta({ delta: -0.22, seq: Date.now() })} style={floatBtnStyle}>
            −
          </button>
          <button
            onClick={() => {
              const target = humanCities[0] ?? state.units.find((u) => u.civId === state.humanCivId);
              if (target) setCenterTarget({ col: target.col, row: target.row, seq: Date.now() });
            }}
            style={floatBtnStyle}
            title="Centrer"
          >
            🎯
          </button>
        </div>

        {/* Toast notification */}
        {toast && (
          <div
            style={{
              position: "absolute",
              top: 10,
              left: "50%",
              transform: "translateX(-50%)",
              background: "rgba(15, 13, 10, 0.94)",
              border: "1px solid #d4af37",
              color: "#fef3c7",
              padding: "6px 12px",
              borderRadius: 99,
              fontSize: 12,
              fontWeight: 600,
              zIndex: 30,
              maxWidth: "88%",
              textAlign: "center",
            }}
          >
            {toast}
          </div>
        )}
      </div>

      {/* BOTTOM ACTION BAR */}
      <div
        style={{
          position: "absolute",
          bottom: 0,
          left: 0,
          right: 0,
          height: 72,
          zIndex: 20,
          background: "rgba(20, 16, 12, 0.96)",
          borderTop: "1px solid rgba(212,175,55,0.3)",
          padding: "6px 8px",
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
        }}
      >
        {/* Contextual unit/tile info row */}
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 6, fontSize: 11.5 }}>
          {selectedUnit ? (
            <div style={{ display: "flex", alignItems: "center", gap: 6, overflow: "hidden", whiteSpace: "nowrap" }}>
              <strong style={{ color: "#fde68a" }}>
                {selectedUnit.isHero ? `${hero.icon} ${hero.name} (Niv.${hero.level})` : `${UNITS[selectedUnit.kind].icon} ${UNITS[selectedUnit.kind].name}`}
              </strong>
              <span>❤️{selectedUnit.hp}/{selectedUnit.maxHp}</span>
              <span>👟{selectedUnit.movesLeft}</span>
              {!selectedUnit.isHero && selectedUnit.xp > 0 && (
                <span style={{ color: "#fbbf24" }}>⭐{selectedUnit.xp}XP (+{getXpAttackBonus(selectedUnit.xp)})</span>
              )}
            </div>
          ) : selectedRegion ? (
            <div style={{ color: "#cbd5e1", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
              🗺️ <strong>{selectedRegion.name}</strong> •{" "}
              {selectedRegion.ownerCivId ? CIVS[selectedRegion.ownerCivId].name : "Région libre"}
              {selectedTile ? ` (${TERRAIN_INFO[selectedTile.terrain].name})` : ""}
            </div>
          ) : (
            <div style={{ color: "#9ca3af", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
              {currentTech
                ? `🔬 ${currentTech.name} (${humanCiv.researchProgress}/${currentTech.cost})`
                : "Touchez une unité ou une ville"}
            </div>
          )}
        </div>

        {/* Action buttons row */}
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 6 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 5, overflowX: "auto", flex: 1 }}>
            {selectedUnit?.kind === "settler" && (
              <button
                onClick={() => {
                  const chk = canFoundCity(state, selectedUnit);
                  if (!chk.ok) {
                    showToast(chk.reason ?? "Impossible ici.");
                    return;
                  }
                  const c = foundCity(state, selectedUnit.id);
                  if (c) {
                    setSelectedUnitId(null);
                    setSelectedCityId(c.id);
                    showToast(`🏰 ${c.name} fondée !`);
                    refresh();
                  }
                }}
                style={{ ...actionBtnStyle, background: "#15803d", color: "#fff" }}
              >
                🏰 Fonder ville
              </button>
            )}

            {selectedUnit?.kind === "worker" && (
              <>
                {(["farm", "mine", "camp", "road"] as ImprovementType[]).map((imp) => {
                  const chk = canBuildImprovement(state, selectedUnit, imp);
                  if (!chk.ok) return null;
                  const label = imp === "farm" ? "🌾 Ferme" : imp === "mine" ? "⛏️ Mine" : imp === "camp" ? "🏕️ Camp" : "🛣️ Route";
                  return (
                    <button
                      key={imp}
                      onClick={() => {
                        if (buildImprovement(state, selectedUnit.id, imp)) {
                          showToast(`${label} construit !`);
                          refresh();
                        }
                      }}
                      style={{ ...actionBtnStyle, background: "#0369a1", color: "#fff" }}
                    >
                      {label}
                    </button>
                  );
                })}
                {state.cities.some((c) => c.col === selectedUnit.col && c.row === selectedUnit.row) && (
                  <span style={{ fontSize: 10.5, color: "#fca5a5", whiteSpace: "nowrap" }}>
                    Hors ville uniquement
                  </span>
                )}
              </>
            )}

            {selectedUnit && !UNITS[selectedUnit.kind].isCivilian && (
              <button
                onClick={() => {
                  selectedUnit.fortified = true;
                  selectedUnit.movesLeft = 0;
                  showToast("Unité fortifiée (+25% DEF).");
                  refresh();
                }}
                style={actionBtnStyle}
              >
                🛡️ Fortifier
              </button>
            )}

            {cityOnSelectedUnit && (
              <button
                onClick={() => {
                  setSelectedCityId(cityOnSelectedUnit.id);
                  setModal("city");
                }}
                style={{ ...actionBtnStyle, background: "#7c2d12", color: "#fef3c7" }}
              >
                🏛️ {cityOnSelectedUnit.name}
              </button>
            )}

            {adjacentMinorRegion && adjacentMinorRegion.minorFactionId && (
              <button
                onClick={() => {
                  if (pacifyMinorByHero(state, state.humanCivId, adjacentMinorRegion.id)) {
                    showToast(`✨ ${MINOR_FACTIONS[adjacentMinorRegion.minorFactionId!].name} assimilé (+20 XP) !`);
                    refresh();
                  }
                }}
                style={{ ...actionBtnStyle, background: "#b45309", color: "#fff" }}
              >
                🤝 Pacifier {MINOR_FACTIONS[adjacentMinorRegion.minorFactionId].name}
              </button>
            )}

            {!selectedUnit && (
              <button onClick={cycleNextUnit} style={actionBtnStyle}>
                ⏭️ Unité suivante
              </button>
            )}
          </div>

          <button
            onClick={handleEndTurn}
            style={{
              padding: "7px 12px",
              borderRadius: 8,
              border: "none",
              background: "linear-gradient(135deg, #d97706, #b45309)",
              color: "#fff",
              fontWeight: 800,
              fontSize: 12.5,
              cursor: "pointer",
              whiteSpace: "nowrap",
              flexShrink: 0,
            }}
          >
            Fin tour ▶
          </button>
        </div>
      </div>

      {/* ==================== MODALS ==================== */}

      {/* 1. MENU MODAL */}
      {modal === "menu" && (
        <Modal title="☰ Menu" onClose={() => setModal(null)}>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8, marginBottom: 12 }}>
            <MenuCard icon="👑" label="Héros" sub={`Niv.${hero.level}${hero.skillPoints > 0 ? " ★" : ""}`} onClick={() => setModal("hero")} />
            <MenuCard icon="📜" label="Quête" sub={humanCiv.quest.completed ? "Terminée" : `Étape ${humanCiv.quest.currentStep + 1}/3`} onClick={() => setModal("quest")} />
            <MenuCard icon="🔬" label="Savoir" sub={`${humanCiv.techs.length}/15 techs`} onClick={() => setModal("tech")} />
            <MenuCard icon="🤝" label="Diplomatie" sub="Camps & Guerres" onClick={() => setModal("diplomacy")} />
            <MenuCard icon="🏕️" label="Factions mineures" sub={`${humanCiv.assimilatedMinors.length}/5 assimilées`} onClick={() => setModal("minors")} />
            <MenuCard icon="🏆" label="Scores" sub={`${humanCiv.score} pts`} onClick={() => setModal("scores")} />
            <MenuCard icon="📖" label="Règles" sub="Guide complet" onClick={() => setModal("rules")} />
            <MenuCard icon="🗒️" label="Journal" sub={`${state.logs.length} événements`} onClick={() => setModal("logs")} />
          </div>
          <button
            onClick={quitToMenu}
            style={{
              width: "100%",
              padding: "11px",
              borderRadius: 10,
              border: "1px solid rgba(239,68,68,0.5)",
              background: "rgba(127,29,29,0.45)",
              color: "#fecaca",
              fontWeight: 700,
              fontSize: 13.5,
              cursor: "pointer",
            }}
          >
            🚪 Quitter vers le menu principal (sauvegarde auto)
          </button>
        </Modal>
      )}

      {/* 2. HERO MODAL */}
      {modal === "hero" && (
        <Modal title={`${hero.icon} ${hero.name} — Niv. ${hero.level}`} onClose={() => setModal(null)}>
          <div style={{ fontSize: 12, color: "#fde68a", marginBottom: 8 }}>{hero.title}</div>
          {(() => {
            const hs = getHeroStats(humanCiv);
            const nextXp = hero.level < 5 ? HERO_XP_THRESHOLDS[hero.level] : hero.xp;
            return (
              <>
                <div style={{ display: "grid", gridTemplateColumns: "repeat(4, 1fr)", gap: 6, marginBottom: 10, textAlign: "center" }}>
                  <StatPill label="ATT" val={String(hs.att)} />
                  <StatPill label="DEF" val={String(hs.def)} />
                  <StatPill label="PV" val={`${hero.hp}/${hs.maxHp}`} />
                  <StatPill label="PM" val={String(hs.moves)} />
                </div>
                <div style={{ fontSize: 12, color: "#cbd5e1", marginBottom: 10 }}>
                  XP : <strong>{hero.xp}</strong> / {nextXp} • Points de compétence :{" "}
                  <strong style={{ color: "#facc15" }}>{hero.skillPoints}</strong>
                </div>

                {/* Status / Governor assignment */}
                <div style={{ padding: 10, borderRadius: 10, background: "rgba(255,255,255,0.05)", marginBottom: 12 }}>
                  <div style={{ fontSize: 12, fontWeight: 700, marginBottom: 6 }}>Rôle actuel</div>
                  {hero.woundedTurns > 0 ? (
                    <div style={{ color: "#fca5a5", fontSize: 12.5 }}>
                      🩹 Blessé — revient dans votre capitale dans <strong>{hero.woundedTurns} tour(s)</strong>.
                    </div>
                  ) : hero.governorCityId ? (
                    <div>
                      <div style={{ fontSize: 12.5, color: "#86efac", marginBottom: 8 }}>
                        🏛️ Gouverneur de{" "}
                        <strong>{state.cities.find((c) => c.id === hero.governorCityId)?.name ?? "ville"}</strong> (+2 XP/tour + bonus de ville)
                      </div>
                      <button
                        onClick={() => {
                          if (recallHeroToMap(state, state.humanCivId)) {
                            showToast(`${hero.name} revient sur la carte !`);
                            refresh();
                          }
                        }}
                        style={{ ...actionBtnStyle, background: "#2563eb", color: "#fff", width: "100%" }}
                      >
                        ⚔️ Rappeler sur la carte (Mener une armée)
                      </button>
                    </div>
                  ) : (
                    <div>
                      <div style={{ fontSize: 12.5, color: "#93c5fd", marginBottom: 8 }}>
                        ⚔️ Sur la carte — donne ses bonus d&apos;armée aux unités proches.
                      </div>
                      {humanCities.length > 0 && (
                        <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                          {humanCities.map((c) => (
                            <button
                              key={c.id}
                              onClick={() => {
                                if (assignHeroGovernor(state, state.humanCivId, c.id)) {
                                  showToast(`${hero.name} gouverne ${c.name} !`);
                                  refresh();
                                }
                              }}
                              style={{ ...actionBtnStyle, background: "#1e3a8a", color: "#fff" }}
                            >
                              🏛️ Gouverner {c.name}
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </div>

                {/* Signature Skills */}
                <div style={{ fontSize: 12, fontWeight: 700, color: "#fde68a", marginBottom: 6 }}>
                  Compétences uniques de civilisation
                </div>
                <div style={{ display: "flex", flexDirection: "column", gap: 6, marginBottom: 12 }}>
                  {HERO_TEMPLATES[state.humanCivId].startingSkills.map((skId) => (
                    <div key={skId} style={{ padding: 8, borderRadius: 8, background: "rgba(212,175,55,0.12)", border: "1px solid rgba(212,175,55,0.35)" }}>
                      <div style={{ fontWeight: 700, fontSize: 12.5 }}>✨ {HERO_SKILLS[skId].name}</div>
                      <div style={{ fontSize: 11.5, color: "#d6ccc2" }}>{HERO_SKILLS[skId].description}</div>
                    </div>
                  ))}
                </div>

                {/* Level-up Skill Tree (Levels 2..5) */}
                <div style={{ fontSize: 12, fontWeight: 700, color: "#fde68a", marginBottom: 6 }}>
                  Arbre de compétences (choix 1 sur 2 par niveau)
                </div>
                {[2, 3, 4, 5].map((lvl) => {
                  const pair = HERO_LEVEL_CHOICES[lvl];
                  const unlocked = hero.level >= lvl;
                  const chosen = pair.find((id) => hero.skills.includes(id));
                  return (
                    <div key={lvl} style={{ marginBottom: 8 }}>
                      <div style={{ fontSize: 11, color: unlocked ? "#86efac" : "#9ca3af", marginBottom: 4 }}>
                        Niveau {lvl} {chosen ? "✓ Choisi" : unlocked && hero.skillPoints > 0 ? "★ Disponible !" : "(Verrouillé)"}
                      </div>
                      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 6 }}>
                        {pair.map((skId) => {
                          const sk = HERO_SKILLS[skId];
                          const isPicked = hero.skills.includes(skId);
                          const canPick = unlocked && !chosen && hero.skillPoints > 0;
                          return (
                            <button
                              key={skId}
                              disabled={!canPick}
                              onClick={() => {
                                if (chooseHeroSkill(state, state.humanCivId, skId)) {
                                  showToast(`Compétence apprise : ${sk.name}`);
                                  refresh();
                                }
                              }}
                              style={{
                                textAlign: "left",
                                padding: 8,
                                borderRadius: 8,
                                border: isPicked
                                  ? "1.5px solid #22c55e"
                                  : canPick
                                  ? "1.5px solid #facc15"
                                  : "1px solid rgba(255,255,255,0.12)",
                                background: isPicked
                                  ? "rgba(34,197,94,0.18)"
                                  : canPick
                                  ? "rgba(250,204,21,0.15)"
                                  : "rgba(255,255,255,0.03)",
                                color: "#f8fafc",
                                opacity: unlocked || isPicked ? 1 : 0.5,
                                cursor: canPick ? "pointer" : "default",
                              }}
                            >
                              <div style={{ fontWeight: 700, fontSize: 11.5 }}>
                                {sk.branch === "warlord" ? "⚔️" : "🏛️"} {sk.name}
                              </div>
                              <div style={{ fontSize: 10.5, color: "#cbd5e1", marginTop: 2 }}>{sk.description}</div>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  );
                })}
              </>
            );
          })()}
        </Modal>
      )}

      {/* 3. QUEST MODAL */}
      {modal === "quest" && (
        <Modal title={`📜 ${FACTION_QUESTS[state.humanCivId].title}`} onClose={() => setModal(null)}>
          <p style={{ fontSize: 12.5, color: "#d6ccc2", marginTop: 0 }}>{FACTION_QUESTS[state.humanCivId].lore}</p>
          <div style={{ display: "flex", flexDirection: "column", gap: 8, marginBottom: 12 }}>
            {FACTION_QUESTS[state.humanCivId].steps.map((st, idx) => {
              const done = humanCiv.quest.currentStep > idx || humanCiv.quest.completed;
              const active = humanCiv.quest.currentStep === idx && !humanCiv.quest.completed;
              return (
                <div
                  key={st.id}
                  style={{
                    padding: 10,
                    borderRadius: 10,
                    border: done ? "1px solid #22c55e" : active ? "1px solid #facc15" : "1px solid rgba(255,255,255,0.12)",
                    background: done ? "rgba(34,197,94,0.12)" : active ? "rgba(250,204,21,0.1)" : "rgba(255,255,255,0.03)",
                  }}
                >
                  <div style={{ fontWeight: 700, fontSize: 13 }}>
                    {done ? "✅" : active ? "🔸" : "🔒"} Étape {idx + 1} : {st.title}
                  </div>
                  <div style={{ fontSize: 12, color: "#cbd5e1", marginTop: 3 }}>{st.desc}</div>
                </div>
              );
            })}
          </div>
          <div style={{ padding: 10, borderRadius: 10, background: "rgba(212,175,55,0.14)", border: "1px solid #d4af37" }}>
            <div style={{ fontSize: 12, fontWeight: 700, color: "#fef08a" }}>🏆 Récompense finale</div>
            <div style={{ fontSize: 12, color: "#f3ead8", marginTop: 3 }}>
              {FACTION_QUESTS[state.humanCivId].rewardDesc}
            </div>
          </div>
        </Modal>
      )}

      {/* 4. CITY MODAL */}
      {modal === "city" && selectedCity && (
        <Modal
          title={`${selectedCity.isCapital ? "🏰" : "🏘️"} ${selectedCity.name} (Pop. ${selectedCity.population})`}
          onClose={() => setModal(null)}
        >
          {(() => {
            const y = getCityYields(state, selectedCity);
            const avail = getAvailableProduction(state, selectedCity);
            const regName = state.regions[selectedCity.regionId]?.name ?? "";
            const isGovHere = hero.governorCityId === selectedCity.id;
            const garrison = state.units.find((u) => u.col === selectedCity.col && u.row === selectedCity.row && u.civId === state.humanCivId);

            return (
              <>
                <div style={{ fontSize: 11.5, color: "#a7f3d0", marginBottom: 8 }}>
                  Région contrôlée : <strong>{regName}</strong> • PV : {selectedCity.hp}/{selectedCity.maxHp}
                </div>
                <div style={{ display: "grid", gridTemplateColumns: "repeat(4, 1fr)", gap: 6, marginBottom: 10, textAlign: "center" }}>
                  <StatPill label="🌾 Nourr" val={`+${y.food}`} />
                  <StatPill label="⚒️ Prod" val={`+${y.prod}`} />
                  <StatPill label="🪙 Or" val={`+${y.gold}`} />
                  <StatPill label="🔬 Sci" val={`+${y.science}`} />
                </div>

                {/* Quick actions: Garrison & Governor */}
                <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 10 }}>
                  {garrison && (
                    <button
                      onClick={() => {
                        setSelectedUnitId(garrison.id);
                        setModal(null);
                      }}
                      style={{ ...actionBtnStyle, background: "#0369a1", color: "#fff" }}
                    >
                      ⚔️ Sélectionner {garrison.isHero ? hero.name : UNITS[garrison.kind].name}
                    </button>
                  )}
                  {hero.woundedTurns === 0 && !isGovHere && (
                    <button
                      onClick={() => {
                        if (assignHeroGovernor(state, state.humanCivId, selectedCity.id)) {
                          showToast(`${hero.name} nommé gouverneur !`);
                          refresh();
                        }
                      }}
                      style={{ ...actionBtnStyle, background: "#7c2d12", color: "#fef3c7" }}
                    >
                      👑 Nommer {hero.name} gouverneur
                    </button>
                  )}
                  {isGovHere && (
                    <button
                      onClick={() => {
                        if (recallHeroToMap(state, state.humanCivId)) {
                          showToast(`${hero.name} rappelé sur la carte.`);
                          refresh();
                        }
                      }}
                      style={{ ...actionBtnStyle, background: "#1e3a8a", color: "#fff" }}
                    >
                      👑 Gouverneur actif • Rappeler
                    </button>
                  )}
                </div>

                {/* Current production */}
                <div style={{ padding: 9, borderRadius: 8, background: "rgba(255,255,255,0.06)", marginBottom: 10 }}>
                  <div style={{ fontSize: 12, fontWeight: 700 }}>
                    En cours :{" "}
                    {selectedCity.producing
                      ? selectedCity.producing.type === "unit"
                        ? UNITS[selectedCity.producing.id as UnitKind].name
                        : BUILDINGS[selectedCity.producing.id as keyof typeof BUILDINGS].name
                      : "Rien"}
                  </div>
                  {selectedCity.producing && (
                    <div style={{ fontSize: 11.5, color: "#fde68a", marginTop: 2 }}>
                      Avancement : {selectedCity.prodStored} / {getProductionCost(state, state.humanCivId, selectedCity.producing)} ⚒️
                    </div>
                  )}
                </div>

                {/* Production picker */}
                <div style={{ fontSize: 12, fontWeight: 700, marginBottom: 6 }}>Choisir la production (ou acheter à l&apos;Or)</div>
                <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                  {avail.map((item) => {
                    const cost = getProductionCost(state, state.humanCivId, item);
                    const goldCost = Math.round(cost * 2.2);
                    const isUnit = item.type === "unit";
                    const name = isUnit
                      ? `${UNITS[item.id as UnitKind].icon} ${UNITS[item.id as UnitKind].name}`
                      : `${BUILDINGS[item.id as keyof typeof BUILDINGS].icon} ${BUILDINGS[item.id as keyof typeof BUILDINGS].name}`;
                    const desc = isUnit
                      ? `ATT ${UNITS[item.id as UnitKind].att} / DEF ${UNITS[item.id as UnitKind].def} / PM ${UNITS[item.id as UnitKind].moves}`
                      : BUILDINGS[item.id as keyof typeof BUILDINGS].desc;
                    const active = selectedCity.producing?.type === item.type && selectedCity.producing?.id === item.id;

                    return (
                      <div
                        key={`${item.type}-${item.id}`}
                        style={{
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "space-between",
                          gap: 6,
                          padding: "8px 9px",
                          borderRadius: 8,
                          border: active ? "1.5px solid #facc15" : "1px solid rgba(255,255,255,0.12)",
                          background: active ? "rgba(250,204,21,0.1)" : "rgba(255,255,255,0.03)",
                        }}
                      >
                        <div
                          onClick={() => {
                            selectedCity.producing = item;
                            refresh();
                          }}
                          style={{ flex: 1, cursor: "pointer" }}
                        >
                          <div style={{ fontWeight: 700, fontSize: 12.5 }}>
                            {name} <span style={{ color: "#fde68a", fontWeight: 600 }}>({cost}⚒️)</span>
                          </div>
                          <div style={{ fontSize: 11, color: "#cbd5e1" }}>{desc}</div>
                        </div>
                        <button
                          disabled={humanCiv.gold < goldCost}
                          onClick={() => {
                            if (buyProductionItem(state, selectedCity.id, item)) {
                              showToast(`Acheté : ${name}`);
                              refresh();
                            }
                          }}
                          style={{
                            padding: "5px 8px",
                            borderRadius: 6,
                            border: "none",
                            background: humanCiv.gold >= goldCost ? "#ca8a04" : "#374151",
                            color: "#fff",
                            fontSize: 11,
                            fontWeight: 700,
                            cursor: humanCiv.gold >= goldCost ? "pointer" : "default",
                            whiteSpace: "nowrap",
                          }}
                        >
                          🪙{goldCost}
                        </button>
                      </div>
                    );
                  })}
                </div>
              </>
            );
          })()}
        </Modal>
      )}

      {/* 5. TECH TREE MODAL */}
      {modal === "tech" && (
        <Modal title={`🔬 Savoir & Technologies (${humanCiv.techs.length}/15)`} onClose={() => setModal(null)}>
          {(() => {
            const avail = getAvailableTechs(humanCiv);
            const branches: { key: "agriculture" | "war" | "lore" | "forge"; label: string }[] = [
              { key: "agriculture", label: "🌾 Agriculture" },
              { key: "war", label: "⚔️ Guerre" },
              { key: "lore", label: "📜 Savoir" },
              { key: "forge", label: "⛏️ Forge" },
            ];
            return branches.map((b) => (
              <div key={b.key} style={{ marginBottom: 12 }}>
                <div style={{ fontSize: 12, fontWeight: 700, color: "#fde68a", marginBottom: 6 }}>{b.label}</div>
                <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                  {(Object.keys(TECHS) as TechId[])
                    .filter((id) => TECHS[id].branch === b.key)
                    .map((id) => {
                      const td = TECHS[id];
                      const done = humanCiv.techs.includes(id);
                      const isCur = humanCiv.researching === id;
                      const canResearch = avail.includes(id);
                      return (
                        <button
                          key={id}
                          disabled={!canResearch}
                          onClick={() => {
                            humanCiv.researching = id;
                            refresh();
                          }}
                          style={{
                            textAlign: "left",
                            padding: "8px 10px",
                            borderRadius: 8,
                            border: done
                              ? "1px solid #22c55e"
                              : isCur
                              ? "1.5px solid #38bdf8"
                              : "1px solid rgba(255,255,255,0.12)",
                            background: done
                              ? "rgba(34,197,94,0.14)"
                              : isCur
                              ? "rgba(56,189,248,0.16)"
                              : "rgba(255,255,255,0.03)",
                            color: "#f8fafc",
                            opacity: done || canResearch ? 1 : 0.5,
                            cursor: canResearch ? "pointer" : "default",
                          }}
                        >
                          <div style={{ display: "flex", justifyContent: "space-between", fontWeight: 700, fontSize: 12.5 }}>
                            <span>
                              {done ? "✅" : isCur ? "🔬" : canResearch ? "○" : "🔒"} {td.icon} {td.name}
                            </span>
                            <span style={{ color: "#7dd3fc" }}>
                              {done ? "Acquis" : isCur ? `${humanCiv.researchProgress}/${td.cost}` : `${td.cost} 🔬`}
                            </span>
                          </div>
                          <div style={{ fontSize: 11, color: "#cbd5e1", marginTop: 2 }}>{td.desc}</div>
                          {!done && !canResearch && td.prereqs.length > 0 && (
                            <div style={{ fontSize: 10.5, color: "#fca5a5", marginTop: 2 }}>
                              Requiert : {td.prereqs.map((p) => TECHS[p].name).join(", ")}
                            </div>
                          )}
                        </button>
                      );
                    })}
                </div>
              </div>
            ));
          })()}
        </Modal>
      )}

      {/* 6. DIPLOMACY MODAL */}
      {modal === "diplomacy" && (
        <Modal title="🤝 Diplomatie des Camps" onClose={() => setModal(null)}>
          <div style={{ fontSize: 12, color: "#cbd5e1", marginBottom: 10 }}>
            La guerre entre camps est possible mais pas obligatoire. Vous pouvez aussi déclarer la guerre à un peuple de votre propre camp pour le dominer !
          </div>
          {(["bien", "mal"] as const).map((camp) => (
            <div key={camp} style={{ marginBottom: 12 }}>
              <div style={{ fontSize: 12, fontWeight: 700, color: camp === "mal" ? "#f87171" : "#60a5fa", marginBottom: 6 }}>
                {camp === "mal" ? "🔥 Forces du Mal" : "🛡️ Forces du Bien"}
              </div>
              <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                {CIV_IDS.filter((id) => id !== state.humanCivId && CIVS[id].camp === camp).map((otherId) => {
                  const oc = CIVS[otherId];
                  const alive = state.civs[otherId].alive;
                  const status = state.diplomacy[state.humanCivId][otherId];
                  const sameCamp = oc.camp === humanCiv.camp;
                  return (
                    <div
                      key={otherId}
                      style={{
                        padding: "9px 10px",
                        borderRadius: 8,
                        background: "rgba(255,255,255,0.04)",
                        border: "1px solid rgba(255,255,255,0.12)",
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "space-between",
                        gap: 6,
                      }}
                    >
                      <div>
                        <div style={{ fontWeight: 700, fontSize: 13 }}>
                          {oc.icon} {oc.name} {!alive && "(Éliminé)"}
                        </div>
                        <div style={{ fontSize: 11, color: status === "war" ? "#f87171" : status === "allied" ? "#4ade80" : "#fde68a" }}>
                          Statut : {status === "war" ? "⚔️ En guerre" : status === "allied" ? "🤝 Allié" : "🕊️ Paix"}
                        </div>
                      </div>
                      {alive && (
                        <div style={{ display: "flex", gap: 5 }}>
                          {status !== "war" ? (
                            <button
                              onClick={() => {
                                setDiplomacy(state, state.humanCivId, otherId, "war");
                                refresh();
                              }}
                              style={{ ...actionBtnStyle, background: "#b91c1c", color: "#fff" }}
                            >
                              ⚔️ Guerre
                            </button>
                          ) : (
                            <button
                              onClick={() => {
                                setDiplomacy(state, state.humanCivId, otherId, "neutral");
                                refresh();
                              }}
                              style={{ ...actionBtnStyle, background: "#15803d", color: "#fff" }}
                            >
                              🕊️ Paix
                            </button>
                          )}
                          {sameCamp && status === "neutral" && (
                            <button
                              onClick={() => {
                                setDiplomacy(state, state.humanCivId, otherId, "allied");
                                refresh();
                              }}
                              style={{ ...actionBtnStyle, background: "#1d4ed8", color: "#fff" }}
                            >
                              🤝 Allier
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          ))}
        </Modal>
      )}

      {/* 7. MINOR FACTIONS MODAL */}
      {modal === "minors" && (
        <Modal title="🏕️ Factions Mineures" onClose={() => setModal(null)}>
          <div style={{ fontSize: 12, color: "#cbd5e1", marginBottom: 10 }}>
            Pacifiez une faction mineure par l&apos;Or, avec votre Héros adjacent (gratuit + 20 XP), ou par les armes pour gagner son bonus permanent et son unité spéciale.
          </div>
          <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            {state.regions
              .filter((r) => r.minorFactionId !== null)
              .map((reg) => {
                const mf = MINOR_FACTIONS[reg.minorFactionId!];
                const pacifiedBy = reg.minorPacifiedBy;
                const heroReady = canHeroPacifyMinor(state, state.humanCivId, reg.id);
                return (
                  <div
                    key={reg.id}
                    style={{
                      padding: 10,
                      borderRadius: 10,
                      border: pacifiedBy === state.humanCivId ? "1px solid #22c55e" : "1px solid rgba(255,255,255,0.14)",
                      background: "rgba(255,255,255,0.04)",
                    }}
                  >
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                      <strong style={{ fontSize: 13.5 }}>
                        {mf.icon} {mf.name}
                      </strong>
                      <span style={{ fontSize: 11, color: "#fde68a" }}>{reg.name}</span>
                    </div>
                    <div style={{ fontSize: 11.5, color: "#86efac", marginTop: 3 }}>Bonus : {mf.bonusDesc}</div>
                    <div style={{ fontSize: 11.5, color: "#cbd5e1" }}>
                      Unité spéciale : {UNITS[mf.specialUnit].icon} {UNITS[mf.specialUnit].name} (ATT {UNITS[mf.specialUnit].att} / DEF {UNITS[mf.specialUnit].def})
                    </div>
                    <div style={{ marginTop: 8, display: "flex", gap: 6, flexWrap: "wrap" }}>
                      {pacifiedBy ? (
                        <span style={{ fontSize: 11.5, fontWeight: 700, color: CIVS[pacifiedBy].accentColor }}>
                          ✓ Assimilée par {CIVS[pacifiedBy].name}
                        </span>
                      ) : (
                        <>
                          <button
                            disabled={humanCiv.gold < mf.bribeCost}
                            onClick={() => {
                              if (pacifyMinorByGold(state, state.humanCivId, reg.id)) {
                                showToast(`${mf.name} assimilée !`);
                                refresh();
                              }
                            }}
                            style={{
                              ...actionBtnStyle,
                              background: humanCiv.gold >= mf.bribeCost ? "#ca8a04" : "#374151",
                              color: "#fff",
                            }}
                          >
                            🪙 Pacifier ({mf.bribeCost} Or)
                          </button>
                          {heroReady && (
                            <button
                              onClick={() => {
                                if (pacifyMinorByHero(state, state.humanCivId, reg.id)) {
                                  showToast(`Mission réussie ! ${mf.name} assimilée (+20 XP)`);
                                  refresh();
                                }
                              }}
                              style={{ ...actionBtnStyle, background: "#15803d", color: "#fff" }}
                            >
                              👑 Mission du Héros (Gratuit)
                            </button>
                          )}
                          {reg.minorVillageHex && (
                            <button
                              onClick={() => {
                                setCenterTarget({ col: reg.minorVillageHex!.col, row: reg.minorVillageHex!.row, seq: Date.now() });
                                setModal(null);
                              }}
                              style={actionBtnStyle}
                            >
                              🎯 Voir
                            </button>
                          )}
                        </>
                      )}
                    </div>
                  </div>
                );
              })}
          </div>
        </Modal>
      )}

      {/* 8. SCORES MODAL */}
      {modal === "scores" && (
        <Modal title="🏆 Classement en temps réel" onClose={() => setModal(null)}>
          {(() => {
            const sorted = [...CIV_IDS].sort((a, b) => state.civs[b].score - state.civs[a].score);
            const bienScore = CIV_IDS.filter((id) => CIVS[id].camp === "bien").reduce((s, id) => s + state.civs[id].score, 0);
            const malScore = CIV_IDS.filter((id) => CIVS[id].camp === "mal").reduce((s, id) => s + state.civs[id].score, 0);
            return (
              <>
                <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8, marginBottom: 12 }}>
                  <div style={{ padding: 8, borderRadius: 8, background: "rgba(37,99,235,0.18)", textAlign: "center" }}>
                    <div style={{ fontSize: 11, color: "#93c5fd" }}>Forces du Bien</div>
                    <div style={{ fontSize: 16, fontWeight: 800 }}>{bienScore} pts</div>
                  </div>
                  <div style={{ padding: 8, borderRadius: 8, background: "rgba(220,38,38,0.18)", textAlign: "center" }}>
                    <div style={{ fontSize: 11, color: "#fca5a5" }}>Forces du Mal</div>
                    <div style={{ fontSize: 16, fontWeight: 800 }}>{malScore} pts</div>
                  </div>
                </div>
                <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                  {sorted.map((id, i) => {
                    const c = state.civs[id];
                    const def = CIVS[id];
                    const regs = state.regions.filter((r) => r.ownerCivId === id).length;
                    return (
                      <div
                        key={id}
                        style={{
                          display: "flex",
                          justifyContent: "space-between",
                          alignItems: "center",
                          padding: "7px 9px",
                          borderRadius: 8,
                          background: id === state.humanCivId ? "rgba(250,204,21,0.16)" : "rgba(255,255,255,0.04)",
                          opacity: c.alive ? 1 : 0.45,
                        }}
                      >
                        <div style={{ fontSize: 12.5 }}>
                          <strong>#{i + 1}</strong> {def.icon} {def.name}{" "}
                          <small style={{ color: "#9ca3af" }}>({regs} rég.)</small>
                        </div>
                        <strong style={{ color: "#fde68a", fontSize: 13 }}>{c.score} pts</strong>
                      </div>
                    );
                  })}
                </div>
              </>
            );
          })()}
        </Modal>
      )}

      {/* 9. RULES MODAL */}
      {modal === "rules" && (
        <Modal title="📖 Règles — Terres du Milieu" onClose={() => setModal(null)}>
          <div style={{ fontSize: 12.5, lineHeight: 1.55, color: "#e5dccb", display: "flex", flexDirection: "column", gap: 10 }}>
            <div>
              <strong style={{ color: "#fde68a" }}>1. Deux Camps asymétriques (6 vs 2)</strong>
              <div>
                <strong>Forces du Bien (6)</strong> : Rohan, Gondor, Fondcombe, Lothlórien, Nains, Comté (1 Colon + 1 Héros).
                <br />
                <strong>Forces du Mal (2)</strong> : <strong>Mordor</strong> (4 Colons, 2 Orques, 1 Ouvrier, unités -22%, entretien -45%, +2 Prod/ville, Terres Désolées exploitables) et <strong>Hommes du Sud</strong> (2 Colons, 1 Guerrier, 1 Ouvrier, unités -25%, +35% Or, Désert fertile). Les deux camps démarrent éloignés géographiquement pour s&apos;affronter plus tard.
              </div>
            </div>
            <div>
              <strong style={{ color: "#fde68a" }}>2. Régions (Endless Legend)</strong>
              <div>
                La carte est découpée en <strong>20 régions nommées</strong>. On ne peut fonder <strong>qu&apos;une seule ville par région</strong> : dès qu&apos;elle est fondée, elle contrôle automatiquement la région entière !
              </div>
            </div>
            <div>
              <strong style={{ color: "#fde68a" }}>3. Héros unique &amp; Arbre de compétences</strong>
              <div>
                Chaque civilisation commence avec son <strong>Héros nommé</strong> (2 compétences uniques). Il gagne de l&apos;XP et choisit 1 compétence sur 2 à chaque niveau (2 à 5). Vous pouvez l&apos;utiliser pour <strong>mener une armée</strong> (bonus aux alliés proches) ou le nommer <strong>Gouverneur d&apos;une ville</strong> (bonus économiques). S&apos;il tombe à 0 PV, il est seulement <strong>blessé</strong> et revient dans votre capitale après 4 tours !
              </div>
            </div>
            <div>
              <strong style={{ color: "#fde68a" }}>4. Factions mineures</strong>
              <div>
                5 peuples neutres (Beornides, Hommes des Bois, Dunlendings, Orques des Montagnes, Orientaux) occupent certaines régions. Pacifiez-les par l&apos;Or, en amenant votre Héros à côté (gratuit + 20 XP), ou par les armes pour obtenir leur bonus permanent et leur unité spéciale.
              </div>
            </div>
            <div>
              <strong style={{ color: "#fde68a" }}>5. Quête de faction</strong>
              <div>
                Chaque civilisation possède une quête en 3 étapes (icône 📜) offrant une récompense majeure.
              </div>
            </div>
            <div>
              <strong style={{ color: "#fde68a" }}>6. Diplomatie &amp; Victoire</strong>
              <div>
                Votre camp commence allié ; le camp adverse commence en paix (guerre libre, non obligatoire). Vous pouvez même attaquer votre propre camp pour le dominer avant d&apos;affronter l&apos;autre ! Victoire par <strong>Domination totale</strong>, <strong>Alliance de camp</strong> (camp adverse éliminé) ou <strong>Score au tour 200</strong>.
              </div>
            </div>
          </div>
        </Modal>
      )}

      {/* 10. LOGS MODAL */}
      {modal === "logs" && (
        <Modal title="🗒️ Journal de campagne" onClose={() => setModal(null)}>
          <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            {state.logs.map((l, idx) => (
              <div key={idx} style={{ fontSize: 12, padding: "6px 8px", borderRadius: 6, background: "rgba(255,255,255,0.04)" }}>
                <strong style={{ color: "#fde68a" }}>T{l.turn}</strong> — {l.text}
              </div>
            ))}
          </div>
        </Modal>
      )}

      {/* 11. COMBAT PREVIEW MODAL */}
      {combatPreview && (
        <Modal title="⚔️ Aperçu du combat" onClose={() => setCombatPreview(null)}>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8, marginBottom: 10 }}>
            <div style={{ padding: 8, borderRadius: 8, background: "rgba(34,197,94,0.12)", textAlign: "center" }}>
              <div style={{ fontWeight: 700, fontSize: 13 }}>{combatPreview.attackerName}</div>
              <div style={{ fontSize: 18, fontWeight: 800, color: "#86efac" }}>⚔️ {combatPreview.attackerEffStr}</div>
              <div style={{ fontSize: 11, color: "#fca5a5" }}>Dégâts subis : ~{combatPreview.estDmgToAttacker}</div>
            </div>
            <div style={{ padding: 8, borderRadius: 8, background: "rgba(239,68,68,0.12)", textAlign: "center" }}>
              <div style={{ fontWeight: 700, fontSize: 13 }}>{combatPreview.defenderName}</div>
              <div style={{ fontSize: 18, fontWeight: 800, color: "#fca5a5" }}>🛡️ {combatPreview.defenderEffStr}</div>
              <div style={{ fontSize: 11, color: "#86efac" }}>Dégâts infligés : ~{combatPreview.estDmgToDefender}</div>
            </div>
          </div>
          <div style={{ textAlign: "center", fontSize: 13, fontWeight: 700, color: "#fde68a", marginBottom: 8 }}>
            Chances de victoire : {combatPreview.winChance}% {combatPreview.isRanged ? "(Attaque à distance — sans riposte)" : ""}
          </div>
          {(combatPreview.attackerBonuses.length > 0 || combatPreview.defenderBonuses.length > 0) && (
            <div style={{ fontSize: 11, color: "#cbd5e1", marginBottom: 12 }}>
              {combatPreview.attackerBonuses.length > 0 && (
                <div>Bonus attaquant : {combatPreview.attackerBonuses.join(" • ")}</div>
              )}
              {combatPreview.defenderBonuses.length > 0 && (
                <div>Bonus défenseur : {combatPreview.defenderBonuses.join(" • ")}</div>
              )}
            </div>
          )}
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
            <button
              onClick={() => setCombatPreview(null)}
              style={{ ...actionBtnStyle, padding: "10px", background: "#374151", color: "#fff" }}
            >
              Annuler
            </button>
            <button
              onClick={() => {
                executeCombat(state, combatPreview.attackerId, combatPreview.targetCol, combatPreview.targetRow);
                setCombatPreview(null);
                refresh();
              }}
              style={{ ...actionBtnStyle, padding: "10px", background: "#dc2626", color: "#fff", fontWeight: 800 }}
            >
              ⚔️ Attaquer
            </button>
          </div>
        </Modal>
      )}

      {/* 12. VICTORY MODAL */}
      {state.victory && (
        <Modal title="🏆 Fin de la partie" onClose={() => setModal(null)}>
          <div style={{ textAlign: "center", marginBottom: 12 }}>
            <div style={{ fontSize: 20, fontWeight: 800, color: "#fef08a", marginBottom: 6 }}>
              {CIVS[state.victory.winnerCivId].icon} {CIVS[state.victory.winnerCivId].name}
            </div>
            <div style={{ fontSize: 13, color: "#e5dccb" }}>{state.victory.summary}</div>
          </div>
          <button
            onClick={quitToMenu}
            style={{
              width: "100%",
              padding: "12px",
              borderRadius: 10,
              border: "none",
              background: "#d97706",
              color: "#fff",
              fontWeight: 800,
              cursor: "pointer",
            }}
          >
            Retour au menu principal
          </button>
        </Modal>
      )}
    </div>
  );
};

const Modal: React.FC<{ title: string; onClose: () => void; children: React.ReactNode }> = ({
  title,
  onClose,
  children,
}) => (
  <div
    onClick={onClose}
    style={{
      position: "fixed",
      inset: 0,
      zIndex: 50,
      background: "rgba(0,0,0,0.68)",
      display: "flex",
      alignItems: "center",
      justifyContent: "center",
      padding: 12,
    }}
  >
    <div
      onClick={(e) => e.stopPropagation()}
      style={{
        width: "100%",
        maxWidth: 460,
        maxHeight: "86vh",
        overflowY: "auto",
        background: "#1b1611",
        border: "1px solid rgba(212,175,55,0.45)",
        borderRadius: 14,
        padding: 14,
        color: "#f3ead8",
        boxShadow: "0 12px 36px rgba(0,0,0,0.6)",
      }}
    >
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 10 }}>
        <h3 style={{ margin: 0, fontSize: 16, fontWeight: 800, color: "#fef3c7" }}>{title}</h3>
        <button
          onClick={onClose}
          style={{
            border: "none",
            background: "rgba(255,255,255,0.1)",
            color: "#f3ead8",
            borderRadius: 8,
            padding: "4px 9px",
            fontWeight: 700,
            cursor: "pointer",
          }}
        >
          ✕
        </button>
      </div>
      {children}
    </div>
  </div>
);

const MenuCard: React.FC<{ icon: string; label: string; sub: string; onClick: () => void }> = ({
  icon,
  label,
  sub,
  onClick,
}) => (
  <button
    onClick={onClick}
    style={{
      textAlign: "left",
      padding: "10px",
      borderRadius: 10,
      border: "1px solid rgba(255,255,255,0.12)",
      background: "rgba(255,255,255,0.05)",
      color: "#f3ead8",
      cursor: "pointer",
    }}
  >
    <div style={{ fontSize: 15, fontWeight: 700 }}>
      {icon} {label}
    </div>
    <div style={{ fontSize: 11, color: "#cbd5e1", marginTop: 2 }}>{sub}</div>
  </button>
);

const StatPill: React.FC<{ label: string; val: string }> = ({ label, val }) => (
  <div style={{ padding: "6px 4px", borderRadius: 8, background: "rgba(255,255,255,0.06)" }}>
    <div style={{ fontSize: 10, color: "#cbd5e1" }}>{label}</div>
    <div style={{ fontSize: 13.5, fontWeight: 800, color: "#fef3c7" }}>{val}</div>
  </div>
);

const hudBtnStyle: React.CSSProperties = {
  padding: "4px 7px",
  borderRadius: 7,
  border: "1px solid rgba(255,255,255,0.2)",
  background: "rgba(255,255,255,0.07)",
  color: "#f3ead8",
  fontSize: 12,
  cursor: "pointer",
};

const floatBtnStyle: React.CSSProperties = {
  width: 34,
  height: 34,
  borderRadius: 9,
  border: "1px solid rgba(212,175,55,0.4)",
  background: "rgba(20,16,12,0.88)",
  color: "#fef3c7",
  fontSize: 16,
  fontWeight: 700,
  cursor: "pointer",
};

const actionBtnStyle: React.CSSProperties = {
  padding: "6px 9px",
  borderRadius: 7,
  border: "1px solid rgba(255,255,255,0.18)",
  background: "rgba(255,255,255,0.08)",
  color: "#f3ead8",
  fontSize: 11.5,
  fontWeight: 700,
  cursor: "pointer",
  whiteSpace: "nowrap",
};

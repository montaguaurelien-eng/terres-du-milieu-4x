import { CIV_IDS, CIVS } from "../src/data.ts";
import { createGame, runAllAiTurn } from "../src/engine.ts";
import type { CivId } from "../src/types.ts";

const NUM_GAMES = 6;
const MAX_TURNS = 150;

let bienWins = 0;
let malWins = 0;
let bienTotalScore = 0;
let malTotalScore = 0;
let bienTotalRegions = 0;
let malTotalRegions = 0;
let totalQuestsCompleted = 0;
let totalMinorsAssimilated = 0;

for (let g = 0; g < NUM_GAMES; g++) {
  const seed = 3019 + g * 137;
  const state = createGame("gondor", seed);
  state.maxTurns = MAX_TURNS;

  for (let t = 0; t < MAX_TURNS; t++) {
    if (state.victory) break;
    runAllAiTurn(state);
  }

  const bienScore = CIV_IDS.filter((id) => CIVS[id].camp === "bien").reduce((s, id) => s + state.civs[id].score, 0);
  const malScore = CIV_IDS.filter((id) => CIVS[id].camp === "mal").reduce((s, id) => s + state.civs[id].score, 0);
  const bienRegs = state.regions.filter((r) => r.ownerCivId && CIVS[r.ownerCivId].camp === "bien").length;
  const malRegs = state.regions.filter((r) => r.ownerCivId && CIVS[r.ownerCivId].camp === "mal").length;

  bienTotalScore += bienScore;
  malTotalScore += malScore;
  bienTotalRegions += bienRegs;
  malTotalRegions += malRegs;

  const winnerCamp = state.victory ? state.victory.camp : malScore >= bienScore ? "mal" : "bien";
  if (winnerCamp === "mal") malWins++;
  else bienWins++;

  const questsDone = CIV_IDS.filter((id) => state.civs[id].quest.completed).length;
  const minorsDone = state.regions.filter((r) => r.minorPacifiedBy !== null).length;
  totalQuestsCompleted += questsDone;
  totalMinorsAssimilated += minorsDone;

  const topCiv = [...CIV_IDS].sort((a, b) => state.civs[b].score - state.civs[a].score)[0];
  console.log(
    `Game ${g + 1} (seed ${seed}, turn ${state.turn}): Winner=${winnerCamp.toUpperCase()} (${state.victory?.type ?? "score"}) | Top=${CIVS[topCiv].name} (${state.civs[topCiv].score}pts) | Bien ${bienScore}pts/${bienRegs}reg vs Mal ${malScore}pts/${malRegs}reg | Quests=${questsDone}/8 | Minors=${minorsDone}/5`
  );
}

console.log("\n=== BALANCE SUMMARY (" + NUM_GAMES + " games x " + MAX_TURNS + " turns) ===");
console.log(`Bien wins: ${bienWins}/${NUM_GAMES} | Mal wins: ${malWins}/${NUM_GAMES}`);
console.log(`Avg Bien score: ${Math.round(bienTotalScore / NUM_GAMES)} (avg ${(bienTotalRegions / NUM_GAMES).toFixed(1)} regions)`);
console.log(`Avg Mal score:  ${Math.round(malTotalScore / NUM_GAMES)} (avg ${(malTotalRegions / NUM_GAMES).toFixed(1)} regions)`);
console.log(`Avg Quests completed: ${(totalQuestsCompleted / NUM_GAMES).toFixed(1)}/8 | Avg Minors assimilated: ${(totalMinorsAssimilated / NUM_GAMES).toFixed(1)}/5`);

import type { Incident, World } from "./world.ts";

export type Scenario = "clean" | Incident;
export type RepairStage = "idle" | "reproducing" | "patching" | "verifying" | "ready";
export type Pose = [number, number, number];

export interface GameState extends World {
  scenario: Scenario;
  incident: Incident | null;
  repairStage: RepairStage;
  repaired: boolean;
  recovery: Incident | null;
  actionLog: string[];
}

export interface Checkpoint {
  version: 1;
  build: string;
  seed: number;
  state: GameState;
  position: Pose;
  facing: number;
  recoveryJob?: string;
}

export const checkpointSlot = "city-unmoors-save";
export const verifiedCheckpointSlot = "city-unmoors-verified-save";

export function regionAt(x: number) {
  return x < -13 ? "market" : x >= 15 ? "tower" : "quay";
}

const incidents = ["crossing", "power", "custody"];
const choices = {
  scenario: ["clean", ...incidents],
  incident: [null, ...incidents],
  recovery: [null, ...incidents],
  repairStage: ["idle", "reproducing", "patching", "verifying", "ready"],
  holder: ["player", "courier", "cage", "tower"],
  cell: ["charged", "spent", "tower"],
  gangway: ["open", "raised"],
  skiff: ["away", "docked", "departed"],
  towerPower: ["off", "cell", "sign"],
  receipt: ["none", "valid", "mismatch"],
  clerk: ["on", "off"],
};

export function readCheckpoint(input: unknown): Checkpoint | null {
  if (!input || typeof input !== "object") return null;
  const save = input as Partial<Checkpoint>;
  if (save.version !== undefined && save.version !== 1) return null;
  if (!save.state || typeof save.state !== "object") return null;
  const state = { ...save.state, recovery: save.state.recovery ?? null };
  for (const key of Object.keys(choices) as (keyof typeof choices)[]) {
    if (!(choices[key] as readonly unknown[]).includes(state[key])) return null;
  }
  if ([state.repaired, state.broadcast, state.signLit].some(value => typeof value !== "boolean")) return null;
  if (!Array.isArray(state.actionLog) || state.actionLog.some(action => typeof action !== "string")) return null;
  const position = save.position;
  if (!Array.isArray(position) || position.length !== 3 || !position.every(Number.isFinite)) return null;
  if (position[0] < -38 || position[0] > 27 || Math.abs(position[1]) > 10 || Math.abs(position[2]) > 12) return null;
  const facing = save.facing ?? 0;
  if (!Number.isFinite(facing)) return null;
  const recoveryJob = typeof save.recoveryJob === "string" && /^[a-f0-9-]{36}$/.test(save.recoveryJob)
    ? save.recoveryJob : undefined;
  return {
    version: 1,
    build: typeof save.build === "string" ? save.build : "HARBOR-0.1",
    seed: Number.isSafeInteger(save.seed) ? save.seed! : 6,
    state,
    position,
    facing,
    ...(recoveryJob ? { recoveryJob } : {}),
  };
}

export function checkpointDigest(checkpoint: Checkpoint) {
  const { state, position, facing, build, seed, version } = checkpoint;
  const canonicalState = Object.entries(state).sort(([left], [right]) => left < right ? -1 : left > right ? 1 : 0);
  const text = JSON.stringify([version, build, seed, canonicalState, position, facing]);
  let digest = 2166136261;
  for (let index = 0; index < text.length; index++) {
    digest = Math.imul(digest ^ text.charCodeAt(index), 16777619);
  }
  return (digest >>> 0).toString(16).padStart(8, "0");
}

export function prepareCandidateCheckpoint(
  checkpoint: Checkpoint,
  policy: { incident: Incident; checkpoint: string },
  phase: "recovery" | "restriction",
): Checkpoint | null {
  if (checkpointDigest(checkpoint) !== policy.checkpoint ||
      checkpoint.state.incident !== policy.incident || checkpoint.state.recovery) return null;
  return {
    ...checkpoint,
    state: {
      ...checkpoint.state,
      receipt: phase === "restriction" && policy.incident === "custody" ? "mismatch" : checkpoint.state.receipt,
      recovery: policy.incident,
      repaired: true,
      repairStage: "ready",
    },
  };
}

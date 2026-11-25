export type Incident = "crossing" | "power" | "custody";
export type Region = "market" | "quay" | "tower";
export type Action = "departure" | "lift" | "handoff" | "amend" | "collect" | "power" | "broadcast" | "bell" | "board" | "reroute" | "watchkeeper";

export interface World {
  holder: "player" | "courier" | "cage" | "tower";
  cell: "charged" | "spent" | "tower";
  gangway: "open" | "raised";
  skiff: "away" | "docked" | "departed";
  towerPower: "off" | "cell" | "sign";
  signLit: boolean;
  receipt: "none" | "valid" | "mismatch";
  clerk: "on" | "off";
  broadcast: boolean;
}

export const actions: Record<Action, Region> = {
  departure: "market", lift: "quay", handoff: "quay", amend: "quay",
  collect: "quay", power: "tower", broadcast: "tower", bell: "market",
  board: "market", reroute: "tower", watchkeeper: "quay",
};

export function move(world: World, from: Region, to: Region) {
  if (from === to) return false;
  if (from === "market" || to === "market") {
    return world.gangway === "open" && (from === "quay" || to === "quay");
  }
  return true;
}

export function transition(world: World, region: Region, action: Action, repair: Incident | null) {
  if (world.broadcast || region !== actions[action]) return null;
  const next = (changes: Partial<World>, destination = region) => ({
    world: { ...world, ...changes }, region: destination,
  });
  switch (action) {
    case "departure":
      return world.gangway === "open" ? next({ gangway: "raised" }) : null;
    case "lift":
      return world.cell === "charged" ? next({ cell: "spent" }, "tower") : null;
    case "handoff":
      return world.holder === "player" && world.clerk === "on" ? next({ holder: "courier", receipt: "valid" }) : null;
    case "amend":
      return world.holder === "courier" && world.clerk === "on" ? next({ holder: "cage", clerk: "off" }) : null;
    case "collect":
      return world.holder === "courier" && world.clerk === "on" ? next({ holder: "player" }) : null;
    case "power":
      return world.cell === "charged" && world.towerPower === "off" ? next({ cell: "tower", towerPower: "cell" }) : null;
    case "broadcast":
      return world.holder === "player" && world.towerPower !== "off" ? next({ holder: "tower", broadcast: true }) : null;
    case "bell":
      return repair === "crossing" && world.gangway === "raised" && world.skiff === "away" ? next({ skiff: "docked" }) : null;
    case "board":
      return world.skiff === "docked" ? next({ skiff: "departed" }, "quay") : null;
    case "reroute":
      return repair === "power" && world.cell === "spent" && world.towerPower === "off" && world.signLit
        ? next({ towerPower: "sign", signLit: false }) : null;
    case "watchkeeper":
      return repair === "custody" && world.holder === "cage" && world.clerk === "off" && world.receipt === "valid"
        ? next({ holder: "player" }) : null;
  }
}

export function route(world: World, region: Region, repair: Incident | null, budget = 1024) {
  const queue = [{ world, region, steps: [] as string[] }];
  const seen = new Set<string>();
  for (let index = 0; index < queue.length; index++) {
    const current = queue[index];
    const w = current.world;
    const key = JSON.stringify([current.region, w.holder, w.cell, w.gangway, w.skiff, w.towerPower, w.signLit, w.receipt, w.clerk, w.broadcast]);
    if (seen.has(key)) continue;
    if (seen.size >= budget) return { status: "incomplete", explored: seen.size } as const;
    seen.add(key);
    if (w.broadcast) return { status: "reachable", steps: current.steps, explored: seen.size } as const;
    for (const destination of ["quay", "tower", "market"] as const) {
      if (move(w, current.region, destination)) queue.push({ world: w, region: destination, steps: [...current.steps, `Walk to ${destination}`] });
    }
    for (const action of Object.keys(actions) as Action[]) {
      const result = transition(w, current.region, action, repair);
      if (result) queue.push({ ...result, steps: [...current.steps, action] });
    }
  }
  return { status: "exhausted", explored: seen.size } as const;
}

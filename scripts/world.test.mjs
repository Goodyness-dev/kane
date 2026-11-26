import assert from "node:assert/strict";
import test from "node:test";
import { move, route, transition } from "../src/world.ts";
import { checkpointDigest, prepareCandidateCheckpoint, readCheckpoint } from "../src/checkpoint.ts";
import { baselineReplay } from "./kane-check.mjs";
import { classifyKaneOutcome } from "./kane-outcome.mjs";
import { candidatePrompt, codexInfrastructureFailure, verifyCandidate } from "./repair-candidate.mjs";
import { verificationPlan } from "./verification-plan.mjs";
import { walkingRoute } from "../src/navigation.ts";
import { harborFloor, towerStair, towerWall } from "../src/tower-geometry.ts";
import { hasPassingEvidence, verifiedJobKey, verifiedJobStore } from "./verified-jobs.mjs";
import { candidateAttemptsExhausted, candidateBudgetKey, claimCandidateAttempt, releaseCandidateAttempt } from "./candidate-attempts.mjs";
import { jobJournal } from "./job-journal.mjs";
import { archivePlan } from "./archive-evidence.mjs";
import { randomUUID } from "node:crypto";
import { buildRecoveredSave } from "./recovery-ticket.mjs";
import { freshLedger, loadLedger, orders, updateLedger } from "../src/tide-ledger.ts";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

test("tides let the player investigate in any order and carry one shipment", () => {
  let ledger=freshLedger();
  assert.deepEqual(orders(ledger),["ice","shade"]);
  assert.equal(updateLedger(ledger,{type:"choose",id:"shade",stop:"promenade"}),null);
  ledger=updateLedger(ledger,{type:"hear",id:"shade",stop:"promenade"});
  ledger=updateLedger(ledger,{type:"hear",id:"ice",stop:"market"});
  ledger=updateLedger(ledger,{type:"choose",id:"shade",stop:"promenade"});
  assert.equal(updateLedger(ledger,{type:"choose",id:"ice",stop:"market"}),null);
  assert.equal(updateLedger(ledger,{type:"collect",id:"shade",stop:"promenade"}),null);
  ledger=updateLedger(ledger,{type:"collect",id:"shade",stop:"market"});
  assert.deepEqual(loadLedger({getItem:()=>JSON.stringify(ledger)}),ledger);
  ledger=updateLedger(ledger,{type:"deliver",id:"shade",stop:"promenade"});
  assert.equal(updateLedger(ledger,{type:"deliver",id:"shade",stop:"promenade"}),null);
  ledger=updateLedger(ledger,{type:"close"});
  assert.equal(ledger.tide,2);
  assert.equal(ledger.history[0].delivered,"shade");
  assert.equal(orders(ledger)[0],"ice");
});

test("dispatch can release a stalled village shipment and move on",()=>{
  const ledger=updateLedger(freshLedger(),{type:"release"});
  assert.equal(ledger.tide,2);
  assert.equal(ledger.history[0].delivered,null);
  assert.equal(ledger.stage,"open");
});

const initial = {
  holder: "player", cell: "charged", gangway: "open", skiff: "away",
  towerPower: "off", signLit: true, receipt: "none", clerk: "on", broadcast: false,
};

test("Kane separates an observed regression from an unresolved assertion and missing evidence", () => {
  const run = { exitCode: 1, stderr: "", evidence: ["sealed.evidence"], buildStayedPinned: true, phase: "restriction" };
  const terminal = { status: "failed", summary: "check FAILED: cell indicator — expected: CELL SPENT | observed: CELL CHARGED" };
  assert.deepEqual(classifyKaneOutcome({ ...run, terminal }).diagnostic,
    { phase: "restriction", check: "cell indicator", expected: "CELL SPENT", observed: "CELL CHARGED" });
  assert.equal(classifyKaneOutcome({ ...run, terminal }).status, "assertion-rejected");
  const unresolved = { status: "failed", summary: terminal.summary.replace("CELL CHARGED", "{{cell_indicator}}") };
  assert.deepEqual(classifyKaneOutcome({ ...run, terminal: unresolved }),
    { status: "infrastructure-error", failure: "unreliable-observation", diagnostic: { phase: "restriction", check: "cell indicator", expected: "CELL SPENT", observed: null }, transient: true });
  assert.equal(classifyKaneOutcome({ ...run, terminal, evidence: [] }).failure, "missing-evidence");
  assert.equal(classifyKaneOutcome({ ...run, terminal: null }).failure, "missing-terminal");
  assert.equal(classifyKaneOutcome({ ...run, terminal: null, stderr: "Token refresh failed" }).failure, "kane-authentication");
});

test("a terminal recovery keeps the original save and requires all three Kane passes", () => {
  const { world } = transition(initial, "quay", "lift", null);
  const original = { version: 1, build: "HARBOR-0.1", seed: 6, position: [20, 2.76, -7], facing: 1.25,
    state: { ...world, scenario: "clean", incident: "power", repairStage: "idle", repaired: false,
      recovery: null, actionLog: ["Power cargo lift with cell"] } };
  const job = { status: "candidate-verified", digest: checkpointDigest(original), candidate: { incident: "power" },
    checks: ["recovery", "restriction", "clean"].map(phase => ({ phase, status: "verified", evidence: ["sealed.evidence"] })) };
  const clone = structuredClone(original);
  const save = buildRecoveredSave(job, original);
  assert.deepEqual(original, clone);
  assert.deepEqual(save.position, original.position);
  assert.equal(save.state.cell, "spent");
  assert.equal(save.state.recovery, "power");
  assert.throws(() => buildRecoveredSave({ ...job, status: "verifying-candidate" }, original));
  assert.throws(() => buildRecoveredSave({ ...job, checks: job.checks.slice(0, 2) }, original));
  assert.throws(() => buildRecoveredSave(job, { ...original, facing: 0 }));
});

test("a Codex service limit releases only the run's own candidate reservation", async t => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "harbor-released-attempt-"));
  t.after(() => rm(directory, { recursive: true }));
  const key = "a".repeat(64);
  assert.equal(codexInfrastructureFailure("ERROR: You’ve hit your usage limit."), "codex-usage-limit");
  assert.equal(codexInfrastructureFailure("Unexpected model response."), null);
  assert.equal(await claimCandidateAttempt(directory, key, "first-run"), 1);
  await assert.rejects(() => releaseCandidateAttempt(directory, key, 1, "another-run"));
  await releaseCandidateAttempt(directory, key, 1, "first-run");
  assert.equal(await claimCandidateAttempt(directory, key, "retry-run"), 1);
});

test("an evidence archive requires the approved baseline and three distinct candidate runs", () => {
  const job = { id: randomUUID(), run: randomUUID(), status: "candidate-verified", digest: "37ab7df0",
    build: "a".repeat(64), candidateBuild: "b".repeat(64), attempt: 1,
    checks: ["recovery", "restriction", "clean"].map(phase => ({
      phase, run: randomUUID(), status: "verified", evidence: [randomUUID() + ".evidence"],
    })),
  };
  assert.deepEqual(archivePlan(job).map(item => [item.phase, item.build]),
    [["baseline",job.build],["recovery",job.candidateBuild],["restriction",job.candidateBuild],["clean",job.candidateBuild]]);
  assert.throws(() => archivePlan({ ...job, status: "verifying-candidate" }));
  assert.throws(() => archivePlan({ ...job, run: job.checks[0].run }));
  assert.throws(() => archivePlan({ ...job, checks:job.checks.slice(0,2) }));
});

test("a restarted worker reports interrupted stages and preserves final decisions", async t => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "harbor-journal-"));
  t.after(() => rm(directory, { recursive: true }));
  const id = "b637a83e-f0f8-4234-9bcf-6b5061c9deaf";
  const pending = { id, digest: "ce938b1e", status: "reproducing" };
  const journal = jobJournal(directory);
  await journal.record(pending);
  await journal.record({ ...pending, status: "verifying-candidate", phase: "restriction" });
  const restarted = jobJournal(directory);
  const recovered = await restarted.recover(id);
  assert.equal(recovered.status, "interrupted");
  assert.equal(recovered.interruptedStage, "verifying-candidate");
  assert.equal(recovered.digest, pending.digest);
  assert.equal(recovered.phase, "restriction");
  await journal.record({ ...pending, status: "infrastructure-error", failure: "kane-authentication" });
  assert.equal((await restarted.recover(id)).failure, "kane-authentication");
});

test("the two-candidate budget survives restarts and does not reset when the player moves", async t => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "harbor-attempts-"));
  t.after(() => rm(directory, { recursive: true }));
  const checkpoint = { version: 1, seed: 6, state: { ...initial, actionLog: ["Spend cell"] }, position: [20, .2, -5] };
  const key = candidateBudgetKey(checkpoint, "build-a");
  assert.equal(candidateBudgetKey({ ...checkpoint, position: [19, .2, -5] }, "build-a"), key);
  const claimed = await Promise.all(["first", "second", "third"].map(run => claimCandidateAttempt(directory, key, run)));
  assert.deepEqual(claimed.filter(Boolean).sort(), [1, 2]);
  assert.equal(await candidateAttemptsExhausted(directory, key), true);
  assert.equal(await claimCandidateAttempt(directory, key, "after-restart"), null);
  assert.equal(await candidateAttemptsExhausted(directory, candidateBudgetKey(checkpoint, "build-b")), false);
});

test("verified jobs persist by exact checkpoint and bundle with all three evidence packs", async t => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "harbor-verified-"));
  t.after(() => rm(directory, { recursive: true }));
  const checkpoint = { state: initial, position: [20, 0.2, -5] };
  const key = verifiedJobKey(checkpoint, "build-a");
  assert.notEqual(key, verifiedJobKey(checkpoint, "build-b"));
  assert.notEqual(key, verifiedJobKey({ ...checkpoint, position: [19, 0.2, -5] }, "build-a"));
  const phases = ["recovery", "restriction", "clean"];
  const checks = phases.map(phase => ({ phase, status: "verified", evidence: [phase + ".evidence"] }));
  const verified = { status: "candidate-verified", checks };
  assert.ok(hasPassingEvidence(verified));
  const store = verifiedJobStore(directory);
  await assert.rejects(() => store.put(key, { ...verified, checks: checks.slice(0, 2) }));
  await store.put(key, verified);
  assert.deepEqual(await verifiedJobStore(directory).get(key), verified);
  assert.equal(await verifiedJobStore(directory).get(verifiedJobKey(checkpoint, "build-b")), null);
});

test("checkpoint restores pose and mission state and keeps a stable digest", () => {
  const state = { ...initial, scenario: "clean", incident: null, recovery: null,
    repairStage: "idle", repaired: false, actionLog: ["Shift opened"] };
  const checkpoint = { version: 1, build: "HARBOR-0.1", seed: 6, position: [1, 0.2, 3], facing: 0.8, state };
  const restored = readCheckpoint(JSON.parse(JSON.stringify(checkpoint)));
  assert.deepEqual(restored, checkpoint);
  assert.equal(checkpointDigest(restored), checkpointDigest(checkpoint));
  assert.notEqual(checkpointDigest({ ...checkpoint, facing: 0 }), checkpointDigest(checkpoint));
  assert.equal(readCheckpoint({ ...checkpoint, position: [NaN, 0, 0] }), null);
  assert.equal(readCheckpoint({ ...checkpoint, version: 2 }), null);
});

function act(world, region, action, repair = null) {
  const result = transition(world, region, action, repair);
  assert.ok(result, `${action} should be legal in ${region}`);
  return result.world;
}

test("fresh shift is winnable and a bounded search reports incomplete", () => {
  assert.equal(route(initial, "quay", null).status, "reachable");
  assert.equal(route(initial, "quay", null, 1).status, "incomplete");
  assert.equal(transition(initial, "quay", "broadcast", null), null);
  const powered = act(initial, "tower", "power");
  assert.equal(act(powered, "tower", "broadcast").broadcast, true);
});

test("landmark navigation uses the gangway and cannot walk off a departed market", () => {
  assert.deepEqual(walkingRoute(initial, [-3, 7], "Market departure gate"), [[-3, 1], [-15, 1], [-20, 7]]);
  const stranded = act(initial, "market", "departure");
  assert.equal(walkingRoute(stranded, [-28, 7], "Signal tower radio desk"), null);
  assert.deepEqual(walkingRoute(stranded, [-28, 7], "Freight bell"), [[-26, -7]]);
});

test("the clean path ascends the exterior stair to the radio deck", () => {
  const route = walkingRoute(initial, [-3, 7], "Signal tower radio desk");
  assert.deepEqual(route.slice(-3), [[towerStair.x, 1.8], [towerStair.x, -6.75], [19, -7]]);
  assert.equal(harborFloor(towerStair.x, 1.8), .2);
  assert.equal(harborFloor(19, -7), .2 + towerStair.rise);
  for (let z = 1.8; z > -6.2; z -= .2) {
    assert.equal(towerWall(towerStair.x, z), false);
    assert.ok(harborFloor(towerStair.x, z - .2) - harborFloor(towerStair.x, z) < .36);
  }
  assert.equal(towerWall(20, -4), true);
  assert.equal(towerWall(19, -7), false);
});

test("departing the market strands the player until a single skiff returns", () => {
  const stranded = act(initial, "market", "departure");
  assert.equal(move(stranded, "market", "quay"), false);
  assert.equal(route(stranded, "market", null).status, "exhausted");
  assert.equal(route(stranded, "market", "crossing").status, "reachable");
  const docked = act(stranded, "market", "bell", "crossing");
  assert.equal(transition(docked, "market", "bell", "crossing"), null);
  const crossed = act(docked, "market", "board", "crossing");
  assert.equal(crossed.gangway, "raised");
  assert.equal(crossed.skiff, "departed");
});

test("lift consumption survives a snapshot round trip and sign power is exclusive", () => {
  const stranded = JSON.parse(JSON.stringify(act(initial, "quay", "lift")));
  assert.equal(route(stranded, "tower", null).status, "exhausted");
  assert.equal(route(stranded, "tower", "power").status, "reachable");
  const rerouted = act(stranded, "tower", "reroute", "power");
  assert.equal(rerouted.signLit, false);
  assert.equal(rerouted.cell, "spent");
  assert.equal(rerouted.towerPower, "sign");
  assert.equal(transition(rerouted, "tower", "power", "power"), null);
});

test("Kane replay preserves the reported checkpoint and rejects a winnable state", () => {
  const state = { ...act(initial, "quay", "lift"), scenario: "clean", incident: "power",
    recovery: null, repairStage: "idle", repaired: false, actionLog: ["Power cargo lift with cell"] };
  const checkpoint = { version: 1, build: "HARBOR-0.1", seed: 6, position: [20, 0.2, -5], facing: 1.25, state };
  const replay = baselineReplay(checkpoint);
  const url = new URL(replay.url);
  assert.equal(url.origin, "http://127.0.0.1:4173");
  assert.deepEqual(JSON.parse(new URLSearchParams(url.hash.slice(1)).get("replay")), checkpoint);
  assert.equal(replay.digest, checkpointDigest(checkpoint));
  assert.throws(() => baselineReplay({ ...checkpoint, state: { ...state, cell: "charged" } }));
});

test("candidate generation requires evidence bound to the original checkpoint", () => {
  const state = { ...act(initial, "quay", "lift"), scenario: "clean", incident: "power",
    recovery: null, repairStage: "idle", repaired: false, actionLog: ["Power cargo lift with cell"] };
  const checkpoint = { version: 1, build: "HARBOR-0.1", seed: 6, position: [20, 0.2, -5], facing: 1.25, state };
  const baseline = { status: "blocker-observed", checkpointDigest: checkpointDigest(checkpoint),
    build: "test-build", evidence: ["test-only.evidence"], objective: "Confirm tower cannot broadcast" };
  assert.match(candidatePrompt(checkpoint, baseline), /maintenance-switch/);
  assert.throws(() => candidatePrompt(checkpoint, { ...baseline, checkpointDigest: "wrong-checkpoint" }));
  assert.throws(() => candidatePrompt(checkpoint, { ...baseline, evidence: [] }));
  const valid = { incident: "power", interaction: "maintenance-switch", explanation: "Transfer the sign circuit to the radio.",
    source: 'export function recoveryFor(incident: string): string | null { return incident === "power" ? "reroute" : null; }' };
  const normalized = verifyCandidate(valid, checkpoint);
  assert.match(normalized.source, /return incident === "power" \? "reroute" : null/);
  const phases = verificationPlan(checkpoint, valid);
  assert.deepEqual(phases.map(phase => phase.name), ["recovery", "restriction", "clean"]);
  assert.ok(phases.every(phase => phase.originalDigest === checkpointDigest(checkpoint)));
  assert.equal(phases[0].checkpoint.state.recovery, null);
  assert.equal(phases[0].checkpoint.state.cell, "spent");
  const policy = { checkpoint: checkpointDigest(checkpoint), incident: "power" };
  assert.equal(prepareCandidateCheckpoint(phases[0].checkpoint, policy, "recovery").state.recovery, "power");
  assert.equal(prepareCandidateCheckpoint({ ...checkpoint, facing: 0 }, policy, "recovery"), null);
  assert.equal(phases[2].checkpoint, undefined);
  assert.equal(checkpoint.state.recovery, null);
  assert.throws(() => verifyCandidate({ ...valid, interaction: "freight-bell" }, checkpoint));
  assert.throws(() => verifyCandidate({ ...valid, cell: "charged" }, checkpoint));
  assert.throws(() => verifyCandidate({ ...valid, source: valid.source.replace('"reroute"', '"broadcast"') }, checkpoint));
  assert.throws(() => verifyCandidate({ ...valid, source: valid.source + " console.log('outside the repair');" }, checkpoint));
  assert.equal(checkpoint.state.cell, "spent");
  assert.equal(checkpoint.state.broadcast, false);
});

test("bonded return rejects a mismatched receipt and releases the recording once", () => {
  const dispatched = act(initial, "quay", "handoff");
  assert.equal(route(dispatched, "quay", null).status, "reachable");
  const stranded = act(dispatched, "quay", "amend");
  assert.equal(route(stranded, "quay", null).status, "exhausted");
  assert.equal(route(stranded, "quay", "custody").status, "reachable");
  const mismatch = { ...stranded, receipt: "mismatch" };
  assert.equal(transition(mismatch, "quay", "watchkeeper", "custody"), null);
  const released = act(stranded, "quay", "watchkeeper", "custody");
  assert.equal(released.holder, "player");
  assert.equal(transition(released, "quay", "watchkeeper", "custody"), null);
});

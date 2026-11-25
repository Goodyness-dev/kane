import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { parseArgs } from "node:util";
import { readCheckpoint } from "../src/checkpoint.ts";
import { baselineReplay } from "./kane-check.mjs";
import { gameId, jobIdPattern } from "./recovery-ticket.mjs";

const origin = "http://127.0.0.1:4173";
const worker = "http://127.0.0.1:8787";
const active = new Set(["reproducing", "proposing-repair", "verifying-candidate"]);
const help = `Softlock Recovery · supported web games

  npm run softlock -- games
  npm run softlock -- report --game city-unmoors --save <checkpoint.json> [--wait]
  npm run softlock -- status <job-id> [--wait]
  npm run softlock -- resume <job-id> [--output <recovery-ticket.json>]

Export your game checkpoint and import your verified recovery ticket at ${origin}/recovery.html.
Run npm run preview and npm run kane:service in separate terminals first.`;

async function fetchWorker(route, options = {}) {
  let response;
  try {
    response = await fetch(worker + route, {
      ...options, headers: { origin, ...options.headers }, signal: AbortSignal.timeout(15_000), redirect: "error",
    });
  } catch {
    throw new Error("Cannot reach the local worker. Start it with npm run kane:service.");
  }
  const result = await response.json();
  if (!response.ok) throw new Error(result.error ?? `Worker returned HTTP ${response.status}.`);
  return result;
}

function assertJobId(id) {
  if (!jobIdPattern.test(id ?? "")) throw new Error("Provide the job ID printed by report.");
}

function showJob(job) {
  console.log(`Job ${job.id ?? "(existing report)"} · checkpoint ${job.digest?.toUpperCase() ?? "unknown"}`);
  console.log(`Status: ${job.status}${job.phase ? ` · ${job.phase}` : ""}${job.failure ? ` · ${job.failure}` : ""}`);
  for (const check of job.checks ?? []) console.log(`  ${check.phase}: ${check.status}`);
  if (job.status === "candidate-verified") console.log(`Create your recovery ticket: npm run softlock -- resume ${job.id}`);
}

async function follow(job, wait) {
  const deadline = Date.now() + 20 * 60_000;
  let prior = "";
  while (true) {
    const progress = JSON.stringify([job.status, job.phase, job.attempt, job.checks?.length]);
    if (progress !== prior) showJob(job);
    if (!wait || !active.has(job.status)) {
      if (wait && job.status !== "candidate-verified") process.exitCode = 1;
      return;
    }
    if (Date.now() >= deadline) throw new Error(`Wait expired. Follow job ${job.id} with status.`);
    prior = progress;
    await new Promise(resolve => setTimeout(resolve, 3000));
    job = await fetchWorker("/jobs/" + job.id);
  }
}

export async function runSoftlock(argv) {
  const [command, ...args] = argv;
  if (!command || ["help", "--help", "-h"].includes(command)) { console.log(help); return; }
  if (command === "games" && !args.length) {
    console.log("city-unmoors · The City Unmoors · browser checkpoint adapter");
    return;
  }
  if (command === "report") {
    const { values } = parseArgs({ args, options: { game: { type: "string" }, save: { type: "string" }, wait: { type: "boolean" } } });
    if (values.game !== gameId || !values.save) throw new Error("Use report --game city-unmoors --save <checkpoint.json>.");
    const json = await readFile(values.save, "utf8");
    if (Buffer.byteLength(json) > 16_384) throw new Error("The checkpoint exceeds the worker's 16 KB limit.");
    const checkpoint = readCheckpoint(JSON.parse(json));
    baselineReplay(checkpoint);
    const job = await fetchWorker("/jobs", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(checkpoint) });
    await follow(job, values.wait);
    return;
  }
  if (command === "status" || command === "resume") {
    const { values, positionals } = parseArgs({ args, allowPositionals: true,
      options: command === "status" ? { wait: { type: "boolean" } } : { output: { type: "string" } } });
    if (positionals.length !== 1) throw new Error(`Use ${command} <job-id>.`);
    const id = positionals[0];
    assertJobId(id);
    const job = await fetchWorker("/jobs/" + id);
    if (command === "status") { await follow(job, values.wait); return; }
    if (job.status !== "candidate-verified") throw new Error(`Kane has not approved this repair (${job.status}).`);
    const output = path.resolve(values.output ?? `harbor-${id.slice(0, 8)}.recovery.json`);
    const ticket = { version: 1, game: gameId, job: id, checkpoint: job.digest };
    await writeFile(output, JSON.stringify(ticket, null, 2) + "\n", { flag: "wx" });
    console.log(`Recovery ticket: ${output}`);
    const recoveryUrl = new URL("/recovery.html", origin);
    recoveryUrl.search = new URLSearchParams({ job: id, checkpoint: job.digest }).toString();
    console.log(`Open the recovery link in the game's browser: ${recoveryUrl}`);
    return;
  }
  throw new Error("Unknown command. Run npm run softlock -- help.");
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(import.meta.filename)) {
  try { await runSoftlock(process.argv.slice(2)); }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}

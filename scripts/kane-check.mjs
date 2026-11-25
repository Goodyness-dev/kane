import { spawn } from "node:child_process";
import { access, mkdir, open, readdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { checkpointDigest, readCheckpoint, regionAt } from "../src/checkpoint.ts";
import { route } from "../src/world.ts";
import { verifiedJobKey } from "./verified-jobs.mjs";
import { classifyKaneOutcome } from "./kane-outcome.mjs";

export async function readableEvidence(sessionDirectory) {
  if (typeof sessionDirectory !== "string") return [];
  const directory = path.join(sessionDirectory, "evidence");
  const names = await readdir(directory).catch(() => []);
  const checked = await Promise.all(names.filter(name => name.endsWith(".evidence")).map(async name => {
    try {
      const handle = await open(path.join(directory, name), "r");
      try {
        const { size } = await handle.stat();
        if (size < 30 + 46 + 22) return null;
        const header = Buffer.alloc(4);
        const tail = Buffer.alloc(Math.min(size, 65_557));
        const tailOffset = size - tail.length;
        await handle.read(header, 0, header.length, 0);
        if (header.readUInt32LE() !== 0x04034b50) return null;
        await handle.read(tail, 0, tail.length, tailOffset);
        for (let index = tail.length - 22; index >= 0; index--) {
          if (tail.readUInt32LE(index) !== 0x06054b50 || index + 22 + tail.readUInt16LE(index + 20) !== tail.length) continue;
          const entries = tail.readUInt16LE(index + 10);
          const directorySize = tail.readUInt32LE(index + 12);
          const directoryOffset = tail.readUInt32LE(index + 16);
          if (!entries || directorySize < 46 || directoryOffset + directorySize > tailOffset + index) return null;
          await handle.read(header, 0, header.length, directoryOffset);
          return header.readUInt32LE() === 0x02014b50 ? name : null;
        }
        return null;
      } finally { await handle.close(); }
    } catch { return null; }
  }));
  return checked.filter(Boolean);
}

const startUrl = "http://127.0.0.1:4173/";
const checks = {
  crossing: {
    preset: "Incident 01 crossing",
    cause: "No legal crossing remains between the market raft and the fixed harbor",
    blocker: "Close the radio. Verify Walk to Signal tower radio desk is unavailable from the market. Click Walk to Freight bell, then verify that neither Ring freight bell nor Board the freight skiff is available.",
  },
  power: {
    preset: "Incident 02 power",
    cause: "every reachable tower power source is exhausted",
    blocker: "Close the radio. Click Walk to Signal tower radio desk and wait to reach Signal Tower. Verify CELL SPENT is visible and neither Install portable cell nor Insert recording and broadcast is available.",
  },
  custody: {
    preset: "Incident 03 custody",
    cause: "the release authority left duty",
    blocker: "Close the radio. Click Walk to Freight depot and wait to reach Bonded Freight Quay. Verify RECORDING 06 IN RETURN and CLAIM 7A-06 are visible. Verify neither Collect recording nor Present matching receipt is available.",
  },
};

export function baselineReplay(input) {
  const checkpoint = readCheckpoint(input);
  if (!checkpoint || !checkpoint.state.incident || checkpoint.state.recovery ||
      route(checkpoint.state, regionAt(checkpoint.position[0]), null).status !== "exhausted") {
    throw new Error("Expected a blocked checkpoint without an active recovery.");
  }
  const url = new URL(startUrl);
  url.hash = new URLSearchParams({ replay: JSON.stringify(checkpoint) }).toString();
  return { url: url.href, digest: checkpointDigest(checkpoint), incident: checkpoint.state.incident };
}

export async function previewBuildHash(baseUrl = startUrl) {
  const preview = await fetch(baseUrl, { signal: AbortSignal.timeout(5000), redirect: "error" });
  if (!preview.ok) throw new Error(`Preview returned HTTP ${preview.status}`);
  const html = await preview.text();
  const script = html.match(/<script[^>]+src="([^"]+)"/)?.[1];
  if (!script) throw new Error("The preview does not point to a production game bundle.");
  const bundleUrl = new URL(script, baseUrl);
  if (bundleUrl.origin !== new URL(baseUrl).origin) throw new Error("Expected a local game bundle.");
  const bundle = await fetch(bundleUrl, { signal: AbortSignal.timeout(5000), redirect: "error" });
  if (!bundle.ok) throw new Error(`Game bundle returned HTTP ${bundle.status}`);
  return createHash("sha256").update(Buffer.from(await bundle.arrayBuffer())).digest("hex");
}

export async function findPriorBaseline(checkpoint, build, root = ".kane-runs") {
  const key = verifiedJobKey(checkpoint, build);
  const entries = await readdir(root, { withFileTypes: true }).catch(error => {
    if (error.code === "ENOENT") return [];
    throw error;
  });
  for (const entry of entries) {
    if (!entry.isDirectory() || !/^[a-f0-9-]{36}$/.test(entry.name)) continue;
    const directory = path.resolve(root, entry.name);
    try {
      const result = JSON.parse(await readFile(path.join(directory, "result.json"), "utf8"));
      if (result.id !== entry.name || result.phase !== "baseline" || result.status !== "blocker-observed" ||
          result.build !== build || result.terminal?.status !== "passed" || result.exitCode !== 0 ||
          result.checkpointDigest !== checkpointDigest(checkpoint)) continue;
      const prior = readCheckpoint(JSON.parse(await readFile(path.join(directory, "checkpoint.json"), "utf8")));
      if (!prior || verifiedJobKey(prior, build) !== key) continue;
      const packs = await readableEvidence(result.terminal.session_dir);
      if (!result.evidence.some(name => name.endsWith(".evidence") && packs.includes(name))) continue;
      return { ...result, directory };
    } catch (error) {
      if (error.code !== "ENOENT" && !(error instanceof SyntaxError)) throw error;
    }
  }
  return null;
}

export async function runKaneCheck(incident, { executable = defaultExecutable(), checkpoint, onStarted, verification, expectedBuild } = {}) {
  if (!Object.hasOwn(checks, incident)) throw new Error("Choose crossing, power, or custody.");
  let replay = checkpoint ? baselineReplay(checkpoint) : null;
  const baseUrl = verification ? "http://127.0.0.1:4174/" : startUrl;
  if (verification?.checkpoint) {
    const url = new URL(baseUrl);
    url.hash = new URLSearchParams({ replay: JSON.stringify(verification.checkpoint), rehearsal: verification.name }).toString();
    replay = { url: url.href, incident, digest: verification.originalDigest };
  }
  if (replay && replay.incident !== incident) throw new Error("Checkpoint incident does not match the selected check.");
  const { preset, cause, blocker } = checks[incident];
  const setup = replay ? "Use the checkpoint already loaded. Do not change shifts." : `Click the ${preset} button.`;
  const digestCheck = replay ? ` Assert that STATE is ${replay.digest.toUpperCase()}.` : "";
  const objective = verification?.objective ??
    `${setup} Click Call Kane. Assert the visible radio shows DEAD END CONFIRMED and the explanation contains '${cause}'.${digestCheck} ${blocker} Do not enable a recovery.`;
  const build = await previewBuildHash(baseUrl);
  if (expectedBuild && build !== expectedBuild) {
    throw Object.assign(new Error("Game bundle changed between checks."), { failure: "build-changed" });
  }
  const id = randomUUID();
  const directory = path.resolve(".kane-runs", id);
  await mkdir(directory, { recursive: true });
  const runCheckpoint = verification?.checkpoint ?? checkpoint;
  if (runCheckpoint) await writeFile(path.join(directory, "checkpoint.json"), JSON.stringify(runCheckpoint, null, 2));
  await onStarted?.({ id, build, digest: replay?.digest ?? null });
  const argv = [...executable.args, "run", objective, "--url", replay?.url ?? baseUrl, "--agent",
    "--headless", "--timeout", "180", "--max-steps", verification ? "28" : "18", "--target", "desktop",
    "--chrome-profile", path.join(directory, "chrome")];
  const result = await launch(executable.command, argv).catch(error => ({
    exitCode: null, stdout: "", stderr: "Kane CLI launch failed: " + error.message,
  }));
  const terminal = result.stdout.split(/\r?\n/).flatMap(line => {
    try { return [JSON.parse(line)]; } catch { return []; }
  }).findLast(event => event?.type === "run_end") ?? null;
  const evidence = await readableEvidence(terminal?.session_dir);
  const buildStayedPinned = await previewBuildHash(baseUrl).then(hash => hash === build, () => false);
  const phase = verification?.name ?? "baseline";
  const outcome = classifyKaneOutcome({ terminal, stderr: result.stderr, exitCode: result.exitCode, evidence, buildStayedPinned, phase });
  const summary = {
    id, incident, build, checkpointDigest: verification?.originalDigest ?? replay?.digest ?? null,
    phase, objective, exitCode: result.exitCode, ...outcome, terminal, evidence,
  };
  await Promise.all([
    writeFile(path.join(directory, "result.json"), JSON.stringify(summary, null, 2)),
    writeFile(path.join(directory, "events.ndjson"), result.stdout),
    writeFile(path.join(directory, "stderr.log"), result.stderr),
  ]);
  return { ...summary, directory };
}

function defaultExecutable() {
  if (process.platform !== "win32") return { command: "kane-cli", args: [] };
  const entry = path.join(process.env.APPDATA ?? "", "npm", "node_modules", "@testmuai", "kane-cli", "bin", "kane-cli.cjs");
  return { command: process.execPath, args: [entry] };
}

async function launch(command, args) {
  if (command === process.execPath) await access(args[0]);
  const child = spawn(command, args, { windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
  let stdout = "";
  let stderr = "";
  child.stdout.setEncoding("utf8").on("data", chunk => { stdout += chunk; });
  child.stderr.setEncoding("utf8").on("data", chunk => { stderr += chunk; });
  return new Promise((resolve, reject) => {
    const watchdog = setTimeout(() => {
      stderr += "\nThe Kane CLI timed out before the host finished collecting evidence.\n";
      child.kill();
    }, 8 * 60_000);
    child.once("error", error => { clearTimeout(watchdog); reject(error); });
    child.once("close", exitCode => { clearTimeout(watchdog); resolve({ exitCode, stdout, stderr }); });
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(import.meta.filename)) {
  try {
    const result = await runKaneCheck(process.argv[2]);
    console.log(JSON.stringify({ status: result.status, failure: result.failure, directory: result.directory, evidence: result.evidence }));
    if (result.status !== "blocker-observed") process.exitCode = 1;
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  }
}

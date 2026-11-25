import { createHash } from "node:crypto";
import { copyFile, mkdir, readFile, realpath, writeFile } from "node:fs/promises";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import os from "node:os";
import path from "node:path";
import { hasPassingEvidence } from "./verified-jobs.mjs";

const runIdPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const hashPattern = /^[a-f0-9]{64}$/;
const execute = promisify(execFile);
const sha256 = data => createHash("sha256").update(data).digest("hex");

export function archivePlan(job) {
  if (job?.status !== "candidate-verified" || !hasPassingEvidence(job) ||
      !runIdPattern.test(job.id) || !runIdPattern.test(job.run) ||
      !hashPattern.test(job.build) || !hashPattern.test(job.candidateBuild) ||
      !/^[a-f0-9]{8}$/.test(job.digest) || ![1, 2].includes(job.attempt)) {
    throw new Error("An approved repair job with all three Kane passes is required.");
  }
  const runs = [
    { phase: "baseline", run: job.run, build: job.build, expected: "blocker-observed" },
    ...job.checks.map(check => ({ phase: check.phase, run: check.run, build: job.candidateBuild, expected: "verified" })),
  ];
  if (runs.some(run => !runIdPattern.test(run.run)) || new Set(runs.map(run => run.run)).size !== runs.length) {
    throw new Error("Every phase must reference a different Kane run.");
  }
  return runs;
}

async function loadVerifiedRun(runsDirectory, sessionDirectory, expected, digest) {
  const directory = path.join(runsDirectory, expected.run);
  const summary = JSON.parse(await readFile(path.join(directory, "result.json"), "utf8"));
  if (summary.id !== expected.run || summary.build !== expected.build || summary.phase !== expected.phase ||
      summary.status !== expected.expected || summary.checkpointDigest !== digest ||
      summary.exitCode !== 0 || summary.terminal?.status !== "passed" || !Array.isArray(summary.evidence)) {
    throw new Error(`The ${expected.phase} record does not match the approved job.`);
  }
  const session = await realpath(summary.terminal.session_dir);
  const id = path.relative(sessionDirectory, session);
  if (!runIdPattern.test(id)) throw new Error("Expected a TestMu AI session directory.");
  const evidence = [];
  for (const name of summary.evidence) {
    if (typeof name !== "string" || !name.endsWith(".evidence") || !runIdPattern.test(name.slice(0, -9))) continue;
    const pack = await realpath(path.join(session, "evidence", name));
    if (path.relative(session, pack) !== path.join("evidence", name)) throw new Error("Evidence pack must be inside the recorded session.");
    const data = await readFile(pack);
    if (data.subarray(0, 2).toString() !== "PK") throw new Error("The Kane evidence pack is not a sealed ZIP.");
    evidence.push({ name, pack, sha256: sha256(data), bytes: data.length });
  }
  if (!evidence.length) throw new Error(`No sealed pack found for ${expected.phase}.`);
  return { expected, summary, id, evidence };
}

export async function archiveEvidence(jobId) {
  if (!runIdPattern.test(jobId)) throw new Error("Provide a verified job UUID.");
  const runsDirectory = path.resolve(".kane-runs");
  const job = JSON.parse(await readFile(path.join(runsDirectory, "jobs", jobId + ".json"), "utf8"));
  if (job.id !== jobId) throw new Error("Job ID does not match its record.");
  const plan = archivePlan(job);
  const sessionDirectory = await realpath(path.resolve(os.homedir(), ".testmuai", "kaneai", "sessions"));
  const records = await Promise.all(plan.map(phase => loadVerifiedRun(runsDirectory, sessionDirectory, phase, job.digest)));
  const diff = await readFile(path.join(runsDirectory, job.run, "candidate", `attempt-${job.attempt}`, "source.diff"));
  const destination = path.join(runsDirectory, "archives", jobId);
  await mkdir(destination, { recursive: true });
  const files = ["manifest.json", "source.diff"];
  const manifest = { job: jobId, checkpoint: job.digest, incident: job.candidate?.incident,
    candidateBuild: job.candidateBuild, sourceDiffSha256: sha256(diff), runs: [] };
  for (const { expected, summary, id, evidence } of records) {
    const packs = [];
    for (const { name, pack, sha256, bytes } of evidence) {
      const file = `${expected.phase}-${name}`;
      await copyFile(pack, path.join(destination, file));
      files.push(file);
      packs.push({ file, sha256, bytes });
    }
    manifest.runs.push({ phase: expected.phase, run: expected.run, session: id, bundle: expected.build,
      objective: summary.objective, exitCode: summary.exitCode, result: summary.terminal.status,
      durationSeconds: summary.terminal.duration ?? null, packs });
  }
  await Promise.all([
    writeFile(path.join(destination, "manifest.json"), JSON.stringify(manifest, null, 2)),
    writeFile(path.join(destination, "source.diff"), diff),
  ]);
  const archive = destination + ".tar.gz";
  await execute("tar", ["-czf", archive, "-C", destination, ...files], { windowsHide: true });
  return { archive, manifest: path.join(destination, "manifest.json") };
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(import.meta.filename)) {
  try { console.log(await archiveEvidence(process.argv[2] ?? "")); }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}

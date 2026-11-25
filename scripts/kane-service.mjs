import { createServer } from "node:http";
import { randomUUID } from "node:crypto";
import { baselineReplay, findPriorBaseline, previewBuildHash, runKaneCheck } from "./kane-check.mjs";
import { proposeRepair } from "./repair-candidate.mjs";
import { verificationPlan } from "./verification-plan.mjs";
import { hasPassingEvidence, verifiedJobKey, verifiedJobStore } from "./verified-jobs.mjs";
import { readCheckpoint } from "../src/checkpoint.ts";
import { openCandidateBuild } from "./candidate-build.mjs";
import { candidateAttemptLimit, candidateAttemptsExhausted, candidateBudgetKey, claimCandidateAttempt, releaseCandidateAttempt } from "./candidate-attempts.mjs";
import { jobJournal } from "./job-journal.mjs";
import { buildRecoveredSave } from "./recovery-ticket.mjs";
import { readFile } from "node:fs/promises";

const origin = "http://127.0.0.1:4173";
const jobs = new Map();
const byCheckpoint = new Map();
const verifiedStore = verifiedJobStore(".kane-runs/verified");
const attemptDirectory = ".kane-runs/attempts";
const journal = jobJournal(".kane-runs/jobs");
let busy = false;

function reply(response, status, body) {
  response.writeHead(status, {
    "content-type": "application/json",
    "cache-control": "no-store",
    "access-control-allow-origin": origin,
    "access-control-allow-headers": "content-type",
    "access-control-allow-methods": "GET, POST, OPTIONS",
  });
  response.end(body === undefined ? undefined : JSON.stringify(body));
}

async function readBody(request) {
  const parts = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > 16_384) throw new Error("Checkpoint exceeds 16 KB.");
    parts.push(chunk);
  }
  return JSON.parse(Buffer.concat(parts).toString("utf8"));
}

async function checkCandidate(checkpoint, result, job) {
  let candidatePreview;
  job.status = "verifying-candidate";
  job.phase = "building";
  job.checks = [];
  job.failure = null;
  job.diagnostic = null;
  await journal.record(job);
  try {
    candidatePreview = await openCandidateBuild(checkpoint, job.candidate, result.directory, job.attempt);
    job.candidateBuild = await previewBuildHash(candidatePreview.url);
    for (const verification of verificationPlan(checkpoint, job.candidate)) {
      job.phase = verification.name;
      await journal.record(job);
      const options = { verification, expectedBuild: job.candidateBuild };
      let check = await runKaneCheck(job.candidate.incident, options);
      if (check.status === "infrastructure-error" && check.transient) {
        job.checks.push({ phase: verification.name, run: check.id, status: "retrying-infrastructure" });
        await journal.record(job);
        check = await runKaneCheck(job.candidate.incident, options);
        job.checks.pop();
      }
      job.checks.push({ phase: verification.name, run: check.id, status: check.status, evidence: check.evidence, diagnostic: check.diagnostic });
      job.failure = check.failure;
      job.diagnostic = check.diagnostic;
      await journal.record(job);
      if (check.status !== "verified") {
        return check.status === "infrastructure-error" || check.failure ? "infrastructure-error" : "candidate-unverified";
      }
    }
    return hasPassingEvidence(job) ? "candidate-verified" : "candidate-unverified";
  } catch (error) {
    job.failure = error.failure ?? (job.phase === "building" ? "candidate-build" : "worker-interrupted");
    console.error(`Candidate ${job.id} failed in ${job.phase}`, error);
    return "infrastructure-error";
  } finally {
    await candidatePreview?.close();
  }
}

async function repairCheckpoint(checkpoint, baseline, job, key, budgetKey, savedCandidate) {
  let previousFailure;
  for (let remaining = candidateAttemptLimit; remaining > 0; remaining--) {
    const attempt = savedCandidate?.attempt ?? await claimCandidateAttempt(attemptDirectory, budgetKey, baseline.id);
    if (attempt === null) return "candidate-attempts-exhausted";
    if (savedCandidate) {
      Object.assign(job, { attempt, candidate: savedCandidate.candidate });
      savedCandidate = null;
    } else {
      Object.assign(job, { status: "proposing-repair", attempt, candidate: null, candidateBuild: null, phase: null, checks: [] });
      await journal.record(job);
      try {
        job.candidate = await proposeRepair(checkpoint, baseline, attempt, previousFailure);
      } catch (error) {
        if (error.infrastructureFailure) {
          await releaseCandidateAttempt(attemptDirectory, budgetKey, attempt, baseline.id);
          job.failure = error.infrastructureFailure;
          return "infrastructure-error";
        }
        previousFailure = { phase: "proposal", check: "Valid scoped TypeScript recovery", expected: "A valid recovery policy", observed: "Codex did not return a valid proposal" };
        if (attempt === candidateAttemptLimit) return "candidate-attempts-exhausted";
        continue;
      }
    }
    const verdict = await checkCandidate(checkpoint, baseline, job);
    if (verdict === "candidate-verified") {
      await verifiedStore.put(key, { ...job, status: verdict });
      return verdict;
    }
    if (verdict === "infrastructure-error") return verdict;
    previousFailure = job.diagnostic ?? { phase: job.phase, check: verdict, expected: null, observed: null };
    if (attempt === candidateAttemptLimit) return "candidate-attempts-exhausted";
  }
  return "candidate-attempts-exhausted";
}

async function serve(request, response) {
  if (request.headers.origin !== origin || request.headers.host !== "127.0.0.1:8787") {
    return reply(response, 403, { error: "Only the local game preview can access the Kane worker." });
  }
  if (request.method === "OPTIONS") return reply(response, 204);
  if (request.method === "GET" && request.url === "/health") return reply(response, 200, { ready: true });
  const jobRoute = /^\/jobs\/([a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})(\/recovery)?$/.exec(request.url ?? "");
  const retryRoute = /^\/jobs\/([a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})\/retry$/.exec(request.url ?? "");
  const jobId = jobRoute?.[1];
  if (request.method === "GET" && jobId) {
    const job = jobs.get(jobId) ?? await journal.recover(jobId);
    if (job?.status === "candidate-verified" && job.build !== await previewBuildHash()) {
      if (jobRoute[2]) return reply(response, 409, { error: "The approval belongs to a different game build." });
      return reply(response, 200, { ...job, status: "outdated-build" });
    }
    if (jobRoute[2]) {
      if (!job || job.status !== "candidate-verified") return reply(response, 409, { error: "No verified recovery is available for this job." });
      if (!/^[a-f0-9-]{36}$/.test(job.run)) return reply(response, 409, { error: "The job has no valid baseline record." });
      const original = JSON.parse(await readFile(`.kane-runs/${job.run}/checkpoint.json`, "utf8"));
      return reply(response, 200, { checkpoint: job.digest, save: buildRecoveredSave(job, original) });
    }
    return job ? reply(response, 200, job) : reply(response, 404, { error: "Run not found." });
  }
  if (request.method !== "POST" || (request.url !== "/jobs" && !retryRoute)) {
    return reply(response, 404, { error: "Unknown worker route." });
  }
  if (request.headers["content-type"] !== "application/json") {
    return reply(response, 415, { error: "Expected a JSON checkpoint." });
  }
  let checkpoint;
  let replay;
  try {
    checkpoint = readCheckpoint(await readBody(request));
    replay = baselineReplay(checkpoint);
  } catch (error) {
    return reply(response, 400, { error: error.message });
  }
  const build = await previewBuildHash();
  const key = verifiedJobKey(checkpoint, build);
  const budgetKey = candidateBudgetKey(checkpoint, build);
  const prior = byCheckpoint.get(key) ?? await verifiedStore.get(key);
  if (prior && ["reproducing","proposing-repair","verifying-candidate","candidate-verified"].includes(prior.status)) {
    return reply(response, 200, prior);
  }
  if (busy) return reply(response, 409, { error: "Kane is already checking another shift." });
  const retry = retryRoute ? jobs.get(retryRoute[1]) ?? await journal.recover(retryRoute[1]) : prior;
  if (retryRoute && (!retry || retry.digest !== replay.digest)) {
    return reply(response, 409, { error: "The saved Kane report does not match this checkpoint." });
  }
  const savedCandidate = retry?.build === build && retry.candidate && Number.isInteger(retry.attempt)
    && ["infrastructure-error", "interrupted"].includes(retry.status) ? retry : null;
  if (!savedCandidate && await candidateAttemptsExhausted(attemptDirectory, budgetKey)) {
    return reply(response, 200, { digest: replay.digest, status: "candidate-attempts-exhausted", run: prior?.run });
  }
  if (busy) return reply(response, 409, { error: "Kane is already checking another shift." });
  if (jobs.size >= 100) {
    const oldest = jobs.keys().next().value;
    const forgotten = jobs.get(oldest);
    for (const [key, value] of byCheckpoint) if (value === forgotten) byCheckpoint.delete(key);
    jobs.delete(oldest);
  }
  const job = { id: randomUUID(), digest: replay.digest, build, status: "reproducing" };
  jobs.set(job.id, job);
  byCheckpoint.set(key, job);
  busy = true;
  try {
    await journal.record(job);
    reply(response, 202, job);
    const result = await findPriorBaseline(checkpoint, build) ?? await runKaneCheck(replay.incident, {
      checkpoint,
      expectedBuild: build,
      onStarted: async ({ id }) => {
        job.run = id;
        await journal.record(job);
      },
    });
    job.run = result.id;
    Object.assign(job, { status: result.status, baselineConfirmed: result.status === "blocker-observed", evidence: result.evidence, failure: result.failure, diagnostic: result.diagnostic });
    if (result.status === "blocker-observed") {
      job.status = await repairCheckpoint(checkpoint, result, job, key, budgetKey, savedCandidate?.run === result.id ? savedCandidate : null);
    }
  } catch (error) {
    job.status = "infrastructure-error";
    job.failure = error.failure ?? "worker-interrupted";
    console.error(`Kane job ${job.id} could not finish`, error);
    if (!response.headersSent) reply(response, 500, { error: "Could not save the repair job." });
  } finally {
    try { await journal.record(job); } finally { busy = false; }
  }
}

createServer((request, response) => {
  serve(request, response).catch(() => {
    if (!response.headersSent) reply(response, 500, { error: "Worker could not process the request." });
  });
}).listen(8787, "127.0.0.1", () => console.log("Kane worker listening on http://127.0.0.1:8787"));

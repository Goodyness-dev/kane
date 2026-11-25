import { access, mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { verifiedJobKey } from "./verified-jobs.mjs";

export const candidateAttemptLimit = 2;

export function candidateBudgetKey(checkpoint, build) {
  const { repairStage: _stage, ...state } = checkpoint.state;
  return verifiedJobKey({ version: checkpoint.version, seed: checkpoint.seed, state }, build);
}

export async function candidateAttemptsExhausted(directory, key) {
  try {
    await access(path.join(directory, key, `attempt-${candidateAttemptLimit}.json`));
    return true;
  } catch (error) {
    if (error.code === "ENOENT") return false;
    throw error;
  }
}

export async function claimCandidateAttempt(directory, key, run) {
  if (!/^[a-f0-9]{64}$/.test(key)) throw new Error("Invalid checkpoint key.");
  const incidentDirectory = path.join(directory, key);
  await mkdir(incidentDirectory, { recursive: true });
  for (let attempt = 1; attempt <= candidateAttemptLimit; attempt++) {
    try {
      await writeFile(path.join(incidentDirectory, `attempt-${attempt}.json`),
        JSON.stringify({ run, startedAt: new Date().toISOString() }), { flag: "wx" });
      return attempt;
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
    }
  }
  return null;
}

export async function releaseCandidateAttempt(directory, key, attempt, run) {
  if (!/^[a-f0-9]{64}$/.test(key) || ![1, 2].includes(attempt)) throw new Error("Invalid candidate reservation.");
  const file = path.join(directory, key, `attempt-${attempt}.json`);
  const record = JSON.parse(await readFile(file, "utf8"));
  if (record.run !== run) throw new Error("The reservation belongs to a different Kane run.");
  await rename(file, file.replace(/\.json$/, `.released-${randomUUID()}.json`));
}

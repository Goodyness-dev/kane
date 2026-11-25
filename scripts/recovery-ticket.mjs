import { checkpointDigest, prepareCandidateCheckpoint, readCheckpoint } from "../src/checkpoint.ts";
import { hasPassingEvidence } from "./verified-jobs.mjs";

export const gameId = "city-unmoors";
export const jobIdPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;

export function buildRecoveredSave(job, input) {
  const original = readCheckpoint(input);
  if (!original || job.status !== "candidate-verified" || !hasPassingEvidence(job) ||
      job.digest !== checkpointDigest(original) || job.candidate?.incident !== original.state.incident) {
    throw new Error("No Kane-verified repair matches the original save.");
  }
  const recovered = prepareCandidateCheckpoint(original, {
    incident: job.candidate.incident, checkpoint: job.digest,
  }, "recovery");
  if (!recovered) throw new Error("The approved checkpoint could not be resumed.");
  recovered.state.actionLog = [...original.state.actionLog, "Loaded Kane-verified recovery"];
  return recovered;
}

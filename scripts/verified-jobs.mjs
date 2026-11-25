import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";

const phases = ["recovery", "restriction", "clean"];

export function hasPassingEvidence(job) {
  return Array.isArray(job.checks) && job.checks.length === phases.length &&
    phases.every((phase, index) => {
      const check = job.checks[index];
      return check?.phase === phase && check.status === "verified" &&
        Array.isArray(check.evidence) && check.evidence.some(name => name.endsWith(".evidence"));
    });
}

export function verifiedJobKey(checkpoint, build) {
  const { state, ...metadata } = checkpoint;
  const ordered = record => Object.entries(record).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0);
  return createHash("sha256").update(JSON.stringify([build, ordered(metadata), ordered(state)])).digest("hex");
}

export function verifiedJobStore(directory) {
  function filename(key) {
    if (!/^[a-f0-9]{64}$/.test(key)) throw new Error("Invalid verified job key.");
    return path.join(directory, key + ".json");
  }
  return {
    async get(key) {
      try {
        const job = JSON.parse(await readFile(filename(key), "utf8"));
        return job.status === "candidate-verified" && hasPassingEvidence(job) ? job : null;
      } catch {
        return null;
      }
    },
    async put(key, job) {
      if (job.status !== "candidate-verified" || !hasPassingEvidence(job)) {
        throw new Error("Refusing to persist a candidate without all three passing checks.");
      }
      const final = filename(key);
      await mkdir(directory, { recursive: true });
      const temporary = final + "." + randomUUID() + ".tmp";
      await writeFile(temporary, JSON.stringify(job, null, 2), { flag: "wx" });
      await rename(temporary, final);
    },
  };
}

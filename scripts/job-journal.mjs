import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";

const active = new Set(["reproducing", "proposing-repair", "verifying-candidate"]);

export function jobJournal(directory) {
  function filename(id) {
    if (!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(id)) throw new Error("Invalid repair job ID.");
    return path.join(directory, id + ".json");
  }
  return {
    async record(job) {
      const body = JSON.stringify({ ...job, updatedAt: new Date().toISOString() });
      const final = filename(job.id);
      await mkdir(directory, { recursive: true });
      const temporary = final + "." + randomUUID() + ".tmp";
      await writeFile(temporary, body, { flag: "wx" });
      await rename(temporary, final);
    },
    async recover(id) {
      try {
        const record = JSON.parse(await readFile(filename(id), "utf8"));
        if (record.id !== id) return null;
        return active.has(record.status)
          ? { ...record, status: "interrupted", interruptedStage: record.status }
          : record;
      } catch (error) {
        if (error.code === "ENOENT" || error instanceof SyntaxError) return null;
        throw error;
      }
    },
  };
}

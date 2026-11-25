import { cp, mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { build, preview } from "vite";
import { checkpointDigest } from "../src/checkpoint.ts";
import { actionForCandidate, verifyCandidate } from "./repair-candidate.mjs";

export const candidateUrl = "http://127.0.0.1:4174/";

export async function openCandidateBuild(checkpoint, proposal, runDirectory, attempt) {
  const verified = verifyCandidate(proposal, checkpoint);
  const policy = { incident: verified.incident, action: actionForCandidate(verified.incident), checkpoint: checkpointDigest(checkpoint) };
  const root = path.resolve(runDirectory, "candidate", `attempt-${attempt}`, "game");
  await mkdir(root, { recursive: true });
  await Promise.all([
    cp("src", path.join(root, "src"), { recursive: true, errorOnExist: true }),
    cp("index.html", path.join(root, "index.html"), { errorOnExist: true }),
    cp("tsconfig.json", path.join(root, "tsconfig.json"), { errorOnExist: true }),
  ]);
  const candidateSource = path.join(root, "src", "recovery-policy.ts");
  const original = await readFile(candidateSource, "utf8");
  const before = original.trimEnd().split(/\r?\n/);
  const after = verified.source.trimEnd().split(/\r?\n/);
  const diff = [
    "--- a/src/recovery-policy.ts", "+++ b/src/recovery-policy.ts",
    `@@ -1,${before.length} +1,${after.length} @@`,
    ...before.map(line => "-" + line), ...after.map(line => "+" + line), "",
  ].join("\n");
  await Promise.all([
    writeFile(candidateSource, verified.source),
    writeFile(path.join(root, "..", "source.diff"), diff),
  ]);
  await build({
    root,
    configFile: false,
    define: { __HARBOR_CANDIDATE__: JSON.stringify(policy) },
    build: { outDir: "dist", emptyOutDir: false },
  });
  const server = await preview({
    root, configFile: false,
    preview: { host: "127.0.0.1", port: 4174, strictPort: true },
  });
  return { url: candidateUrl, close: () => server.close() };
}

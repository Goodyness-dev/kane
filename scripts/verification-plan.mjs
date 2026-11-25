import { checkpointDigest, readCheckpoint } from "../src/checkpoint.ts";
import { verifyCandidate } from "./repair-candidate.mjs";

const checks = {
  crossing: [
    "Click Walk to Freight bell. When the bell action appears, ring it and board the docked skiff. Click Walk to Signal tower radio desk. Install the portable cell, then broadcast.",
    "Click Walk to Freight bell and ring it once. Inspect the current browser controls and confirm Board the freight skiff is visible. Inspect the current controls again and confirm Ring freight bell is absent. Open the radio and assert the exact text GANGWAY RAISED · SKIFF DOCKED in Captured shift. Use observed browser values for assertions without placeholders.",
  ],
  power: [
    "Click Walk to Signal tower radio desk. When available, reroute the green sign circuit to the radio desk. Verify that the sign turns off and the radio desk powers up. Broadcast the recording.",
    "Click Walk to Signal tower radio desk, reroute the green sign circuit to the radio desk, and reload. Verify CELL SPENT and that the install-cell action remains unavailable. Open the radio and assert DESK SIGN in Captured shift.",
  ],
  custody: [
    "Click Walk to Freight depot. Present the matching claim to the night watchkeeper. Click Walk to Signal tower radio desk, install the portable cell, and broadcast.",
    "Click Walk to Freight depot. When you reach Bonded Freight Quay, verify the claim says 7A-11, the recording stays in return, and the matching claim action is unavailable.",
  ],
};

export function verificationPlan(input, candidate) {
  const checkpoint = readCheckpoint(input);
  const { incident } = verifyCandidate(candidate, checkpoint);
  const originalDigest = checkpointDigest(checkpoint);
  const prefix = "Use the visible walk buttons and wait for the local interactions to appear.";
  const completed = "Assert the mission says Shift complete.";
  return [
    { name: "recovery", checkpoint, originalDigest, objective: `${prefix} ${checks[incident][0]} ${completed}` },
    { name: "restriction", checkpoint, originalDigest, objective: `${prefix} ${checks[incident][1]}` },
    { name: "clean", originalDigest, objective: `${prefix} Click Fresh shift, then click Walk to Signal tower radio desk. Install the portable cell and broadcast. ${completed}` },
  ];
}

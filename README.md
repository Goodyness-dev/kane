# The City Unmoors

A third-person browser game about a floating harbor. One player decision can leave the mission alive but impossible to finish. The route solver diagnoses the dead end, TestMu Kane replays the checkpoint in Chrome, and Codex can draft a scoped recovery for Kane to verify before the player resumes.

## Judge walkthrough

1. Open the game and choose **Fresh shift**. Walk to the cargo lift and spend the portable cell there. Walk to the signal tower. The recording is still in hand, but the desk has no reachable power.
2. Select **Call Kane**. The radio shows the route diagnosis and checkpoint digest. Choose **Reproduce this shift with Kane** on the local production preview to run the actual checkpoint through the worker.
3. Open the live report details to match the digest, baseline run, and candidate hash. Review the recovery, restriction, and clean-shift verdicts. If Kane approves, resume the verified checkpoint in its separate save slot, reroute the green sign circuit, and broadcast.
4. Open **Recorded Kane evidence** for the player-created power run on checkpoint `52C777BD`, including Chrome screenshots and four run IDs. Crossing and custody are playable with built-in previews and still await complete live verification.

## Kane verification status

The [evidence index](public/kane-evidence.html) records four passing TestMu Kane checks in Chrome for checkpoint `52C777BD`. The baseline reproduced the blocked desk. The same candidate bundle passed the recovery, spent-cell restriction after reload, and clean-shift checks. The player then completed the delivery in a separate recovered save.

| Bundle | SHA-256 |
| --- | --- |
| Verified run baseline | `166ce1dc023fb3e4fde11ac0f50c3903aba79b7648bd0c487e420bc4b4cd4815` |
| Verified repair candidate | `0a87ae3986c957a2ed9c5a20ed63495afbaced54a9267ae8ef2ae0db992ac496` |
| Current local game build at comparison | `5f635b2eea064db8b321a1e12cbcd09d0f103fd90b615282d3697de153e261db` |

The archived approval applies to the recorded builds. A fresh Kane run on the current build was deferred to conserve TestMu credits. Crossing and custody still await complete live verification.

## Run locally

```powershell
npm install
npm run dev
```

The game includes four deterministic shifts: one clean route and three recoverable incidents. Use the buttons at the lower left to enter any incident directly for the hackathon demo.

Move freely with the arrow keys or WASD. Movement follows the camera, which you can turn by dragging with the right mouse button. Hold Shift to sprint. Use E to interact nearby and R for the Kane radio. Waypoints are optional shortcuts, and manual movement takes over when you press a direction key.

The coastal horizon is an original image generated for the game. The textured character models come from [Microsoft Rocketbox](https://github.com/microsoft/Microsoft-Rocketbox) with [glTF conversions by 927tanmay](https://github.com/927tanmay/react-ai-voice-avatar/tree/main/assets/avatars). The distributed models include the [Rocketbox MIT license](public/credits/rocketbox-license.txt).

## Local Kane baseline check

Serve the production build at `http://127.0.0.1:4173`, then run the baseline check in a second PowerShell window authenticated with Kane.

```powershell
npm run build
npm run preview
npm run kane:check -- power
```

Pass `crossing`, `power`, or `custody`. Each check opens a fresh browser profile, confirms the radio diagnosis, and writes the terminal event and evidence references under `.kane-runs`. This command checks the incident preset. The in-game recovery preview runs the route solver.

To report the exact shift you are playing, keep the production preview running and start `npm run kane:service` in another terminal. Open the radio on a blocked shift and select **Reproduce this shift with Kane**. Kane receives the current checkpoint and checks its state digest in an isolated browser. Recorded runs include the checkpoint in `.kane-runs`.

When Kane confirms a blocker and saves evidence for the matching checkpoint, the worker asks Codex to author a TypeScript recovery policy for that incident. The worker validates the source syntax and world restrictions, applies it to the isolated candidate, and records the source diff. The candidate preview runs on loopback port 4174 while Kane checks the recovery, its incident-specific restriction, and the clean route. All three must return passing evidence for that candidate bundle before the radio offers **Resume verified checkpoint**.

Each incident gets at most two candidate proposals for a game build. An observed assertion failure can inform the next proposal with the phase, check, expected value, and observed value. A transient verifier failure retries the same candidate once. The radio can retry a saved report using that candidate if the infrastructure problem persists. The worker stores the attempt count under `.kane-runs`, so a restart or walking to another spot does not reset it. **Resume verified checkpoint** opens a separate save slot and keeps the original shift available.

The radio reconnects to the saved report when reopened after a page reload. If the worker stopped while a check was running, **Retry saved report** reuses the reported checkpoint. Durable job records live in `.kane-runs/jobs`.

## Terminal softlock recovery

The CLI supports The City Unmoors. On Node.js 24, build the game with `npm run build`, then start `npm run preview` and `npm run kane:service` in separate terminals. The worker uses the local authenticated Kane and Codex installations.

1. In the local game at `http://127.0.0.1:4173/`, get stuck with a player choice. Open `http://127.0.0.1:4173/recovery.html` in the same browser and download the checkpoint.
2. Run `npm run softlock -- report --game city-unmoors --save <checkpoint.json> --wait`. The terminal prints the job ID and each verification stage. Use `npm run softlock -- status <job-id> --wait` to reconnect.
3. After Kane approval, run `npm run softlock -- resume <job-id>`. Open the printed link in the game's browser, or import the resulting ticket at the local recovery page. The worker checks that the job is approved for the current game build and the browser opens a separate save slot.

Use `npm run softlock -- games` to list supported games. The private hosted build can export a checkpoint; reports and verified imports use the local worker.

| Command | What it does |
| --- | --- |
| `npm run softlock -- games` | Lists the supported adapter, currently `city-unmoors`. |
| `npm run softlock -- report --game city-unmoors --save <checkpoint.json> [--wait]` | Validates an exported checkpoint and submits it to the local worker. The worker replays the exact save in Chrome and can ask Codex for an isolated recovery candidate. |
| `npm run softlock -- status <job-id> [--wait]` | Shows the job state and available check verdicts. Use it to reconnect after closing the terminal. |
| `npm run softlock -- resume <job-id> [--output <ticket.json>]` | Creates a recovery ticket and browser link after Kane approves. Load the link in the game's browser to open the recovered save. |

The command handles exported City Unmoors JSON checkpoints up to 16 KB. It has no adapter for arbitrary downloaded games, native executables, or other save formats, and it does not monitor a game in the background. The game models three supported dead ends. The worker rejects winnable saves and requires the local preview, authenticated CLIs, and a passing approval for the current build before it issues a ticket. The original save stays available when you resume.

Run `npm run kane:archive -- <verified-job-id>` after all checks pass. This creates a local archive with the baseline evidence, three candidate evidence packs, the Codex source diff, and a manifest linking the bundle hashes to the checkpoint. Keep this archive private because the original Kane packs can contain account metadata.

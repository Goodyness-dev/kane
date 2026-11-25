const compact = value => String(value ?? "").replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, 220);

export function assertionDiagnostic(terminal, phase) {
  if (terminal?.status !== "failed") return null;
  const summary = String(terminal.summary ?? "");
  const match = /check FAILED:\s*([^\r\n]+?)\s+[—–-]\s+expected:\s*(.*?)\s*\|\s*observed:\s*([^\r\n]+)/i.exec(summary);
  const reason = /^Checkpoint assertion failed:\s*["“]?(.+?)["”]?$/i.exec(String(terminal.reason ?? ""));
  if (!match && !reason) return null;
  return {
    phase,
    check: compact(match?.[1] ?? reason?.[1]),
    expected: compact(match?.[2] ?? reason?.[1]),
    observed: compact(match?.[3]) || null,
  };
}

export function classifyKaneOutcome({ terminal, stderr, exitCode, evidence, buildStayedPinned, phase }) {
  const detail = assertionDiagnostic(terminal, phase);
  let failure;
  if (!buildStayedPinned) failure = "build-changed";
  else if (/Token refresh failed|Run:\s*kane-cli login|not logged in/i.test(stderr)) failure = "kane-authentication";
  else if (/EPERM|EACCES/i.test(stderr)) failure = "local-permission";
  else if (/^Kane CLI launch failed:/m.test(stderr)) failure = "kane-executable";
  else if (/(?:Chrome|Chromium|browser).{0,60}(?:failed to start|not found|could not launch|disconnected|crashed)|failed to (?:start|launch).{0,40}(?:Chrome|Chromium|browser)/i.test(stderr + " " + (terminal?.reason ?? ""))) failure = "chrome-startup";
  else if (/timed out|timeout exceeded|deadline exceeded/i.test((terminal?.reason ?? "") + " " + stderr)) failure = "kane-timeout";
  else if (!terminal) failure = "missing-terminal";
  else if (!evidence.length) failure = "missing-evidence";
  else if (detail && (!detail.observed || /\{\{.+?\}\}/.test(detail.observed))) failure = "unreliable-observation";
  else if (terminal.status === "passed" && exitCode === 0) {
    return { status: phase === "baseline" ? "blocker-observed" : "verified", failure: null, diagnostic: null, transient: false };
  } else if (detail) {
    return { status: "assertion-rejected", failure: null, diagnostic: detail, transient: false };
  } else failure = "inconclusive-run";
  return {
    status: "infrastructure-error", failure, diagnostic: detail ? { ...detail, observed: null } : null,
    transient: ["chrome-startup", "kane-timeout", "missing-terminal", "unreliable-observation"].includes(failure),
  };
}

const normalSlot = "city-unmoors-save";
const recoveredSlot = "city-unmoors-verified-save";
const local = location.origin === "http://127.0.0.1:4173";
const message = document.querySelector("#message");
const form = document.querySelector("#import-recovery");
const fileInput = document.querySelector("#ticket");
const replace = document.querySelector("#replace");
const replaceOption = document.querySelector("#replace-option");
const submit = form.querySelector("button");
const download = document.querySelector("#export-save");
const params = new URLSearchParams(location.search);
const ticketFromUrl = params.has("job") && params.has("checkpoint")
  ? { version: 1, game: "city-unmoors", job: params.get("job"), checkpoint: params.get("checkpoint") }
  : null;
if (ticketFromUrl && local) {
  fileInput.required = false;
  document.querySelector("#ticket-help").textContent = "A recovery link is ready. Verify it to open the repaired save.";
}

if (!local) {
  message.textContent = "Run the local game at http://127.0.0.1:4173/recovery.html to connect to the Kane worker.";
  fileInput.disabled = true;
  submit.disabled = true;
}
try {
  if (localStorage.getItem(recoveredSlot)) replaceOption.hidden = false;
} catch {
  message.textContent = "Browser storage is unavailable.";
}

download.addEventListener("click", () => {
  try {
    const save = localStorage.getItem(normalSlot);
    if (!save) throw new Error("Open the game and save a shift in this browser first.");
    const data = JSON.parse(save);
    if (!data.state?.incident || data.state.recovery) throw new Error("The original slot has no unresolved softlock.");
    const url = URL.createObjectURL(new Blob([save], { type: "application/json" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = "city-unmoors-checkpoint.json";
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    message.textContent = "Checkpoint exported. Pass its path to the terminal command.";
  } catch (error) {
    message.textContent = error.message;
  }
});

form.addEventListener("submit", async event => {
  event.preventDefault();
  if (!local) return;
  submit.disabled = true;
  try {
    const file = fileInput.files[0];
    if ((!file && !ticketFromUrl) || file?.size > 2048) throw new Error("Choose a recovery ticket from the terminal.");
    const ticket = file ? JSON.parse(await file.text()) : ticketFromUrl;
    if (ticket?.version !== 1 || ticket.game !== "city-unmoors" ||
        !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(ticket.job ?? "") ||
        !/^[a-f0-9]{8}$/.test(ticket.checkpoint ?? "")) {
      throw new Error("This is not a valid City Unmoors recovery ticket.");
    }
    const response = await fetch("http://127.0.0.1:8787/jobs/" + ticket.job + "/recovery", {
      signal: AbortSignal.timeout(10_000), redirect: "error",
    }).catch(() => { throw new Error("Cannot reach the local Kane worker. Start it from the game folder."); });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error ?? "Kane has not approved this ticket.");
    if (result.checkpoint !== ticket.checkpoint || !result.save?.state?.repaired || !result.save.state.recovery) {
      throw new Error("The ticket does not match the worker's verified checkpoint.");
    }
    const existing = JSON.parse(localStorage.getItem(recoveredSlot) || "null");
    if (existing?.recoveryJob !== ticket.job) {
      if (existing && !replace.checked) {
        replaceOption.hidden = false;
        throw new Error("Confirm replacement of the previous recovered slot. Your original shift will be preserved.");
      }
      localStorage.setItem(recoveredSlot, JSON.stringify({ ...result.save, recoveryJob: ticket.job }));
    }
    location.assign("./?shift=verified");
  } catch (error) {
    message.textContent = error.message;
    submit.disabled = false;
  }
});

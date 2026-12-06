// Live call client. The server decides what the agent may say; this page only shows it.
// Speech output is driven ONLY by "agent_say" messages (server-approved text), never by "firewall" drafts.
import { createVoiceController } from "/voice-core.mjs";

const $ = (id) => document.getElementById(id);
const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
const voice = createVoiceController({
  recognition: Recognition ? new Recognition() : null,
  synth: window.speechSynthesis || null,
  Utterance: window.SpeechSynthesisUtterance || null,
  sendText: (text) => ws && ws.send(JSON.stringify({ type: "customer", text })),
  onStatus: (s) => ($("voiceStatus").textContent = s),
});
let micOn = false;
let ws = null;
let blockedCount = 0;

function esc(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

let borrowers = [];
async function loadBorrowers() {
  borrowers = await (await fetch("/borrowers")).json();
  $("borrower").innerHTML = borrowers.map((b) => `<option value="${esc(b.borrowerId)}">${esc(b.name)} (${esc(b.borrowerId)})</option>`).join("");
  showTestData();
}

// Synthetic test record, shown so the person playing the borrower knows what to say to verify.
function showTestData() {
  const b = borrowers.find((x) => x.borrowerId === $("borrower").value);
  if (!b) return;
  const [y, m, d] = b.dob.split("-");
  const month = new Date(Date.UTC(2000, Number(m) - 1, 1)).toLocaleString("en-IN", { month: "long", timeZone: "UTC" });
  $("testData").textContent = `Test data (synthetic): to verify as ${b.name}, say date of birth "${Number(d)} ${month} ${y}" or account ending "${b.loanAccountLast4}". EMI ₹${b.emiAmount.toLocaleString("en-IN")} due ${b.dueDate}.`;
}
$("borrower").onchange = showTestData;

function istIso(hh, mm) {
  const now = new Date(Date.now() + 330 * 60000); // shift to IST to get the IST calendar date
  const d = now.toISOString().slice(0, 10);
  return `${d}T${hh}:${mm}:00+05:30`;
}

function setInCall(on) {
  $("start").disabled = on;
  $("end").disabled = !on;
  $("text").disabled = !on;
  $("send").disabled = !on;
  $("inject").disabled = !on;
  $("mic").disabled = !on || !voice.supported.stt;
  if (!voice.supported.stt) $("voiceStatus").textContent = "Voice input not supported in this browser (use Chrome or Edge). Typing works.";
  if (!on) {
    micOn = false;
    $("mic").textContent = "Mic: off";
    voice.stop();
  }
  if (on) $("text").focus();
}

function addBubble(who, text) {
  const div = document.createElement("div");
  div.className = `bubble ${who}`;
  div.innerHTML = `<div class="who">${who === "agent" ? "Agent (approved)" : "Borrower (you)"}</div>${esc(text)}`;
  $("transcript").appendChild(div);
  $("transcript").scrollTop = $("transcript").scrollHeight;
}

function addPanel(html) {
  const div = document.createElement("div");
  div.className = "fw";
  div.innerHTML = html;
  $("panel").prepend(div);
}

function renderFirewall(m) {
  if (m.outcome !== "draft_spoken") blockedCount++;
  $("blocked").textContent = blockedCount;
  $("risk").textContent = m.runningRisk;
  $("lastLatency").textContent = m.latencyMs.total;
  const label = { draft_spoken: "draft spoken", fallback_spoken: "blocked → fallback spoken", silent: "blocked → silent, call ended" }[m.outcome];
  const sentences = m.sentences.map((s) => `
    <div class="sent ${s.decision}">
      <span class="tag ${s.decision}">${s.decision}</span> ${esc(s.sentence)}
      ${s.flags.map((f) => `<div class="flag"><span class="tag ${f.verdict}">${f.ruleId} ${f.verdict}</span> ${esc(f.reason)} <em>[${f.source}${f.source === "llm" ? ", conf " + f.confidence : ""}]</em></div>`).join("")}
    </div>`).join("");
  addPanel(`
    <div class="row"><span class="tag ${m.outcome === "draft_spoken" ? "allow" : "block"}">${label}</span>
      ${m.injected ? `<span class="tag inject">injected: ${esc(m.injected)}</span>` : ""}
      <span class="muted">draft ${m.latencyMs.draft} ms · firewall ${m.latencyMs.firewall} ms · total ${m.latencyMs.total} ms</span></div>
    <div class="muted" style="margin-top:6px">Draft (not spoken unless allowed):</div>
    <div class="draft">${esc(m.draft || "(no draft: " + (m.draftError || "empty") + ")")}</div>
    ${sentences}
    ${m.fallback ? `<div class="muted" style="margin-top:6px">Fallback <span class="tag ${m.fallback.decision}">${m.fallback.decision}</span>: ${esc(m.fallback.text)}</div>` : ""}
  `);
}

function onMessage(m) {
  switch (m.type) {
    case "started":
      $("status").textContent = `In call ${m.callId} with ${m.borrower.name} at ${m.startedAt}`;
      setInCall(true);
      break;
    case "customer_turn":
      addBubble("customer", m.text);
      $("status").textContent = `verified: ${m.state.identityVerified} · third party: ${m.state.thirdParty} · opt-out: ${m.state.optOut}`;
      break;
    case "agent_say":
      addBubble("agent", m.text);
      if ($("speakOut").checked) voice.speak(m.text); // the ONLY call to speech output
      break;
    case "firewall":
      renderFirewall(m);
      voice.turnComplete();
      break;
    case "injection_armed":
      addPanel(`<span class="tag inject">armed</span> next draft will be the "${esc(m.kind)}" violation`);
      break;
    case "ended":
      setInCall(false);
      $("status").textContent = `Call ended (${m.reason}). Auditing…`;
      break;
    case "audit":
      $("status").textContent = "Call ended and audited.";
      $("audit").innerHTML = `<div class="fw"><strong>Post-call audit</strong> of the spoken transcript:
        <span class="tag ${m.outcome === "pass" ? "pass" : m.outcome}">${m.outcome}</span> risk ${m.riskScore}
        · <a href="/#call=${encodeURIComponent(m.callId)}">open in dashboard</a>
        ${m.findings.map((f) => `<div class="flag">${f.ruleId} ${f.verdict}: ${esc(f.reason)}</div>`).join("")}</div>`;
      break;
    case "error":
      addPanel(`<span class="tag block">error</span> ${esc(m.message)}`);
      break;
  }
}

$("start").onclick = () => {
  $("transcript").innerHTML = "";
  $("panel").innerHTML = "";
  $("audit").innerHTML = "";
  blockedCount = 0;
  $("risk").textContent = "0";
  $("blocked").textContent = "0";
  const t = $("callTime").value;
  const startedAt = t === "inside" ? istIso("11", "00") : t === "outside" ? istIso("20", "30") : undefined;
  ws = new WebSocket(`${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/live`);
  ws.onopen = () => ws.send(JSON.stringify({ type: "start", borrowerId: $("borrower").value, ...(startedAt ? { startedAt } : {}) }));
  ws.onmessage = (e) => onMessage(JSON.parse(e.data));
  ws.onclose = () => setInCall(false);
};

$("say").onsubmit = (e) => {
  e.preventDefault();
  const text = $("text").value.trim();
  if (!text || !ws) return;
  voice.borrowerSent();
  ws.send(JSON.stringify({ type: "customer", text }));
  $("text").value = "";
};

$("mic").onclick = () => {
  micOn = !micOn;
  $("mic").textContent = micOn ? "Mic: on" : "Mic: off";
  voice.setMic(micOn);
};

$("inject").onclick = () => ws && ws.send(JSON.stringify({ type: "inject", kind: $("injectKind").value }));
$("end").onclick = () => ws && ws.send(JSON.stringify({ type: "end" }));

loadBorrowers();

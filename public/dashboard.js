// Dashboard: summary, Wilson CIs, upload, call list with filters, call detail with evidence, reviews.
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const pct = (x) => `${(100 * x).toFixed(1)}%`;
const getJson = async (url, opts) => {
  const r = await fetch(url, opts);
  return { status: r.status, body: await r.json() };
};

// ---------- summary + rates ----------
async function loadStats() {
  const { body: s } = await getJson("/stats");
  $("llm").textContent = `Judge: ${s.llm}${s.llmIsMock ? " (offline mock, not a real LLM)" : ""}`;
  const m = s.summary;
  $("summary").innerHTML = [
    ["calls", m.calls], ["evaluated", m.evaluated], ["violations", m.violations], ["needs review", m.needs_review],
    ["passed", m.passed], ["queued", m.queued], ["failed", m.failed], ["avg risk", m.avg_risk ?? "-"],
  ].map(([k, v]) => `<div><b>${esc(v ?? 0)}</b>${k}</div>`).join("");

  const table = (title, rows) => `
    <table><thead><tr><th>${title}</th><th>calls</th><th>violations</th><th>rate</th><th>95% CI</th><th></th></tr></thead><tbody>
    ${rows.map((g) => `<tr><td>${esc(g.group)}</td><td>${g.evaluated}</td><td>${g.violations}</td><td>${pct(g.violationRate.rate)}</td>
      <td>${pct(g.violationRate.low)} – ${pct(g.violationRate.high)}</td>
      <td><span class="ci"><span style="left:${100 * g.violationRate.low}%;width:${100 * (g.violationRate.high - g.violationRate.low)}%"></span><i style="left:${100 * g.violationRate.rate}%"></i></span></td></tr>`).join("")}
    </tbody></table>`;
  $("rates").innerHTML = table("Agent version", s.byAgentVersion) + "<br>" + table("Campaign", s.byCampaign);

  const p = s.reviewedFlagPrecision;
  const mr = s.sampledMissRate;
  $("reviewStats").innerHTML = `
    <div>Flag precision (confirmed / reviewed flags): <b>${p.confirmed}/${p.confirmed + p.rejected}</b>
      ${p.confirmed + p.rejected ? `= ${pct(p.rate)} (CI ${pct(p.low)} – ${pct(p.high)})` : "<span class='muted'>no reviews yet</span>"}</div>
    <div>Miss rate on sampled passed calls: <b>${mr.missed}/${mr.reviewed}</b>
      ${mr.reviewed ? `= ${pct(mr.rate)} (CI ${pct(mr.low)} – ${pct(mr.high)})` : "<span class='muted'>no sampled calls reviewed yet</span>"}</div>`;

  fillSelect(document.querySelector("[name=agentVersion]"), s.byAgentVersion.map((g) => g.group));
  fillSelect(document.querySelector("[name=campaign]"), s.byCampaign.map((g) => g.group));
}

function fillSelect(sel, values) {
  const current = sel.value;
  const first = sel.options[0].outerHTML;
  sel.innerHTML = first + values.map((v) => `<option>${esc(v)}</option>`).join("");
  sel.value = values.includes(current) ? current : "";
}

// ---------- call list ----------
async function loadCalls() {
  const params = new URLSearchParams();
  for (const [k, v] of new FormData($("filters"))) if (v !== "") params.set(k, String(v));
  const { body: rows } = await getJson(`/calls?${params}`);
  $("calls").innerHTML = rows.length
    ? rows.map((c) => `<tr class="clickable" data-id="${esc(c.call_id)}">
        <td>${esc(c.call_id)}</td><td><span class="tag ${esc(c.outcome ?? "")}">${esc(c.outcome ?? c.status)}</span></td>
        <td>${c.risk_score ?? "-"}</td><td>${esc(c.agent_version)}</td><td>${esc(c.campaign)}</td><td>${esc(c.borrower_id)}</td><td>${esc(c.started_at)}</td></tr>`).join("")
    : `<tr><td colspan="7" class="muted">No calls match. Upload some above.</td></tr>`;
  for (const tr of $("calls").querySelectorAll("tr[data-id]")) tr.onclick = () => (location.hash = `call=${encodeURIComponent(tr.dataset.id)}`);
}

// ---------- call detail ----------
/** Wrap each flagged sentence of a turn in one <mark> (several rules can flag the same sentence). Text is escaped first. */
function highlight(text, flagged) {
  const bySentence = new Map();
  for (const f of flagged) bySentence.set(f.sentence, [...(bySentence.get(f.sentence) ?? []), f]);
  let html = esc(text);
  for (const [sentence, fs] of bySentence) {
    const s = esc(sentence);
    const cls = fs.some((f) => f.verdict === "violation") ? "bad" : "review";
    const title = esc(fs.map((f) => `${f.ruleId}: ${f.reason}`).join("\n"));
    if (s && html.includes(s)) html = html.replace(s, `<mark class="${cls}" title="${title}">${s}</mark>`);
  }
  return html;
}

async function showCall(id) {
  const { status, body: d } = await getJson(`/calls/${encodeURIComponent(id)}`);
  const box = $("detail");
  box.style.display = "block";
  if (status !== 200) return void (box.innerHTML = `<p>Call ${esc(id)} not found.</p>`);
  const v = d.verdict;
  const findings = v ? v.evaluation.findings : [];
  const byTurn = new Map();
  for (const f of findings) byTurn.set(f.evidenceTurn, [...(byTurn.get(f.evidenceTurn) ?? []), f]);
  const passed = v && v.outcome === "pass";

  box.innerHTML = `
    <div class="row" style="justify-content:space-between">
      <h3 style="margin:0">${esc(d.callId)} ${v ? `<span class="tag ${esc(v.outcome)}">${esc(v.outcome)}</span> risk ${v.riskScore}` : `<span class="muted">${esc(d.status)}</span>`}</h3>
      <button onclick="location.hash=''">Close</button>
    </div>
    <p class="muted">Agent ${esc(d.submission.meta.agentId)} (${esc(d.submission.meta.agentVersion)}) · campaign ${esc(d.submission.meta.campaign)} ·
      borrower ${esc(d.submission.meta.borrowerId)} · started ${esc(d.submission.meta.startedAt)}
      ${v ? ` · judge ${esc(v.llm)} · evaluated in ${v.latencyMs} ms · rule versions ${esc(Object.entries(v.evaluation.ruleVersions).map(([k, x]) => k + "@" + x).join(" "))}` : ""}</p>
    <div class="grid-live">
      <div>
        <h4>Transcript <span class="muted">(evidence highlighted)</span></h4>
        ${d.submission.turns.map((t, i) => {
          const fl = byTurn.get(i) ?? [];
          return `<div class="turn ${t.speaker} ${fl.length ? "evidence" : ""}"><span class="muted">#${i} ${t.speaker}</span><br>${highlight(t.text, fl)}</div>`;
        }).join("")}
      </div>
      <div>
        <h4>Findings</h4>
        ${findings.length ? findings.map((f) => `<div class="fw">
            <span class="tag ${esc(f.verdict)}">${esc(f.ruleId)} ${esc(f.verdict)}</span> ${esc(f.severity)} · turn #${f.evidenceTurn} · ${esc(f.source)}${f.source === "llm" ? ` (conf ${f.confidence})` : ""}${f.occurrences > 1 ? ` · ×${f.occurrences}` : ""}
            <div>${esc(f.reason)}</div><div class="muted">“${esc(f.sentence)}”</div>
            <div class="row" style="margin-top:6px">
              <button data-review="confirm" data-rule="${esc(f.ruleId)}">Confirm</button>
              <button data-review="reject" data-rule="${esc(f.ruleId)}">Reject</button>
            </div></div>`).join("")
          : `<p class="muted">No findings.</p>`}
        ${passed ? `<div class="fw">Engine passed this call. Reviewer check:
            <div class="row" style="margin-top:6px"><button data-review="clean">Clean</button>
            <select id="missRule">${Array.from({ length: 10 }, (_, i) => `<option>R${String(i + 1).padStart(2, "0")}</option>`).join("")}</select>
            <button data-review="missed">Missed violation</button></div></div>` : ""}
        <h4>Reviews</h4>
        ${d.reviews.length ? d.reviews.map((r) => `<div class="flag">${esc(r.created_at)} · ${esc(r.reviewer)}: <b>${esc(r.decision)}</b> ${esc(r.rule_id ?? "")} ${esc(r.note ?? "")}</div>`).join("") : `<p class="muted">None yet.</p>`}
      </div>
    </div>`;

  for (const b of box.querySelectorAll("button[data-review]")) {
    b.onclick = async () => {
      const decision = b.dataset.review;
      const ruleId = decision === "missed" ? $("missRule").value : b.dataset.rule;
      const reviewer = localStorage.getItem("reviewer") || prompt("Reviewer name?", "qa1") || "qa1";
      localStorage.setItem("reviewer", reviewer);
      const r = await getJson(`/calls/${encodeURIComponent(id)}/reviews`, {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ decision, reviewer, ...(ruleId ? { ruleId } : {}) }),
      });
      if (r.status !== 201) alert(r.body.error || "review failed");
      await Promise.all([showCall(id), loadStats()]);
    };
  }
  box.scrollIntoView({ behavior: "smooth" });
}

// ---------- upload ----------
$("file").onchange = async () => {
  const f = $("file").files[0];
  if (f) $("json").value = await f.text();
};
$("loadSample").onclick = async () => {
  $("json").value = await (await fetch("/sample/calls.json")).text();
};
$("upload").onclick = async () => {
  let body;
  try {
    body = JSON.parse($("json").value);
  } catch {
    return void ($("uploadResult").textContent = "Not valid JSON.");
  }
  const r = await getJson("/calls", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const b = r.body;
  $("uploadResult").textContent = Array.isArray(body)
    ? `accepted ${b.accepted}, duplicate ${b.duplicate}, conflict ${b.conflict}, invalid ${b.invalid}` +
      (b.invalid ? ` — first error: ${b.results.find((x) => x.result === "invalid").error}` : "")
    : `${b.result ?? "error"}${b.error ? ": " + b.error : ""}`;
  setTimeout(refresh, 300); // evaluation runs in the background queue
};

// ---------- sampling ----------
$("sampleBtn").onclick = async () => {
  const seed = Math.floor(Date.now() / 86400000); // one sample per day: reproducible
  const { body } = await getJson(`/review-sample?n=5&seed=${seed}`);
  $("sample").innerHTML = body.callIds.length
    ? `Seed ${body.seed}: ` + body.callIds.map((id) => `<a href="#call=${encodeURIComponent(id)}">${esc(id)}</a>`).join(", ")
    : "No unreviewed passed calls.";
};

// ---------- wiring ----------
$("filters").onsubmit = (e) => {
  e.preventDefault();
  loadCalls();
};
function route() {
  const m = location.hash.match(/^#call=(.+)$/);
  if (m) showCall(decodeURIComponent(m[1]));
  else $("detail").style.display = "none";
}
async function refresh() {
  await Promise.all([loadStats(), loadCalls()]);
}
window.addEventListener("hashchange", route);
refresh().then(route);

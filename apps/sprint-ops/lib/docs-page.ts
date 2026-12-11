/**
 * GET /docs: Rewind's documentation site, one public page that links every feature to its code and
 * to the evidence run that checks it. Static HTML; no login, no script.
 */
const REPO = "https://github.com/Demiladepy/rewind";
const blob = (p: string) => `${REPO}/blob/main/${p}`;
const run = (d: string) => `${REPO}/tree/main/evidence/runs/${d}`;

interface Feature {
  name: string;
  what: string;
  code: string;
  evidence: [string, string][];
  where: string;
}

const CORE: Feature[] = [
  {
    name: "Journal before every write",
    what: "The before-state is read and an intent row is written before the external call; the live state is read back after it, so each change is recorded as verified or drifted.",
    code: "packages/eve-rewind/extension/lib/write.ts",
    evidence: [["real Linear, 5 writes", "20261204T092319Z-linear-bulk-undo"]],
    where: "Real Linear",
  },
  {
    name: "Exact undo",
    what: "Undo by turn, by entry, \"everything after step 3\" or \"since 3pm\". A bad 5-write turn, then undo: the workspace hash matches the one from before the turn.",
    code: "packages/eve-rewind/extension/lib/undo.ts",
    evidence: [["real Linear", "20261204T092319Z-linear-bulk-undo"], ["simulator", "20261204T092237Z-bulk-undo"]],
    where: "Real Linear",
  },
  {
    name: "People win conflicts",
    what: "If a teammate changed a field after the agent, undo stops and asks; their edit is kept and nothing is written to that issue.",
    code: "packages/eve-rewind/extension/lib/undo.ts",
    evidence: [["real Linear", "20261204T092319Z-linear-conflict"]],
    where: "Real Linear",
  },
  {
    name: "Crashes never duplicate a write",
    what: "The server is killed after Linear accepted a write, before anything was recorded. After restart Rewind checks the live state and answers from its journal: it landed, once.",
    code: "packages/eve-rewind/extension/lib/recover.ts",
    evidence: [["real Linear", "20261204T092319Z-linear-crash-recovery"], ["comment variant", "20261204T092319Z-linear-crash-comment"]],
    where: "Real Linear",
  },
  {
    name: "With and without Rewind",
    what: "The same turns with plain write tools: the plain agent cannot restore 4 of 5 changes, and after the same crash posts the comment twice. With Rewind: exact, and once.",
    code: "apps/plain-ops",
    evidence: [["undo twin", "20261204T092319Z-linear-twin-undo"], ["crash twin", "20261204T092319Z-linear-twin-crash"]],
    where: "Real Linear",
  },
  {
    name: "Real models",
    what: "gpt-5-mini and Claude Sonnet 5.5, 3 trials a side, on real Linear. With Rewind both knew the crashed comment had landed in 3 of 3 and undid a cleanup exactly with one call.",
    code: "scripts/evidence.ts",
    evidence: [["Claude undo", "20261208T102952Z-linear-model-undo"], ["Claude crash", "20261208T104023Z-linear-model-crash"], ["gpt-5-mini crash", "20261204T121154Z-linear-model-crash"]],
    where: "Real Linear",
  },
  {
    name: "One approval policy",
    what: "rewindPolicy(): reads run, undoable writes run up to a per-turn limit, irreversible actions (email) and tools without an adapter need a person. It can deny, never approve.",
    code: "packages/eve-rewind/src/policy.ts",
    evidence: [["harness evals", "20261204T092237Z-suite"]],
    where: "Unit tests + evals",
  },
];

const EXTENDED: Feature[] = [
  { name: "Life admin (everyday records)", what: "Calendar, inbox, budget sheet, files and notes through one adapter interface. \"Show me first\" plans every change on one card; Apply makes them; Undo puts them all back. Deletes go to a trash. In the demo as the Life admin tab.", code: "packages/eve-rewind/extension/lib/records.ts", evidence: [["model trial 3", "20261205T-life-model-trial3"]], where: "Simulator, live demo" },
  { name: "GitHub, Google, Notion, Vercel, SQL", what: "Adapters for a scratch GitHub repo, Google Calendar/Gmail/Sheets/Drive, a Notion database, Vercel env vars and project settings, and your own Postgres tables.", code: "packages/eve-rewind/extension/lib/github.ts", evidence: [["GitHub hosted", "20261205T-github-hosted-trial4"]], where: "Live accounts (see README)" },
  { name: "eve connections (OpenAPI, MCP)", what: "Writes through eve's OpenAPI and MCP connections are journalled just before eve sends them, so they can be undone too.", code: "packages/eve-rewind/extension/lib/connections.ts", evidence: [["OpenAPI hosted", "20261208T-openapi-github-hosted-trial2"], ["MCP hosted", "20261208T-mcp-connection-github-hosted-trial2"]], where: "Live GitHub" },
  { name: "Risk review with Jev", what: "A decision model reviews undoable writes past the limit and writes that notify people; caution goes to a person. Irreversible calls are never auto-cleared.", code: "packages/eve-rewind/extension/lib/review.ts", evidence: [["held-out set", "20261208T-jev-review-heldout-trial1"]], where: "Live (Jev)" },
  { name: "Traces", what: "Every journal row and every undo is an OpenTelemetry span under eve's own tool span, so Vercel Agent Runs shows them.", code: "packages/eve-rewind/extension/lib/trace.ts", evidence: [["trial 3, 6 of 6", "20261208T-trace-trial3"]], where: "Local OTel collector" },
  { name: "Undo window", what: "A daily Slack digest of what can still be undone, numbered; reply \"undo 2\" in the thread.", code: "packages/eve-rewind/extension/lib/window.ts", evidence: [["7 of 7", "20261208T-undo-window-trial1"]], where: "Stand-in Slack" },
  { name: "Undo notices", what: "After an undo, one Slack message and one email, from a durable outbox. A send whose answer was lost is found, not sent twice.", code: "packages/eve-rewind/extension/lib/notify.ts", evidence: [["trial 2, 11 of 11", "20261208T-undo-notice-trial2"]], where: "Stand-in Slack + email simulator" },
  { name: "Undo preferences (memory)", what: "\"Never touch ENG-1\", \"always ask before changing priority\": remembered across conversations and enforced by the policy, even when the model does not see the rule.", code: "packages/eve-rewind/src/preferences.ts", evidence: [["trial 3, 17 of 17", "20261208T-undo-preferences-trial3"], ["trial 1 (bug found)", "20261208T-undo-preferences-trial1"]], where: "Stand-in Slack" },
  { name: "Subagents and remote agents", what: "\"Undo everything the research subagent did\": its changes come back, the parent's stay. Works across deployments that share the journal.", code: "packages/eve-rewind/extension/lib/lineage.ts", evidence: [["subagent 12 of 12", "20261208T-subagent-undo-trial1"], ["remote agent 12 of 12", "20261208T-remote-agent-undo-trial1"]], where: "Local servers" },
  { name: "Preview", what: "\"Show me before you do it\": writes are planned, shown as one card of diffs, and applied (or discarded) together.", code: "packages/eve-rewind/extension/lib/plan.ts", evidence: [], where: "Unit tests" },
];

const CHANNELS: [string, string, string, [string, string][]][] = [
  ["Web demo", "/demo", "Chat with the live timeline beside it; approvals as buttons.", []],
  ["Slack", "/eve/v1/slack", "Mention the bot in a thread; \"undo that\" in the same thread.", [["hosted", "20261205T-slack-hosted"]]],
  ["Linear Agent Sessions", "/eve/v1/linear", "Delegate an issue to the agent; its steps show as Agent Activities; reply \"undo\".", [["12 of 12", "20261208T-linear-session-trial1"]]],
  ["GitHub comments", "/eve/v1/github", "\"@rewind-agent ...\" in an issue or PR; \"@rewind-agent undo\".", [["11 of 11", "20261208T-github-channel-trial1"]]],
  ["MCP (Claude Code, other clients)", "/eve/v1/mcp", "Use the agent, and its undo, as an MCP server.", [["hosted", "20261208T-mcp-hosted-trial1"]]],
  ["Timeline", "/eve/v1/rewind", "Every change, its class, its status, and what undid it.", []],
];

const EVE: [string, string][] = [
  ["Extensions", "Rewind ships as an eve extension: tools, a channel, hooks, schedules, a subagent and instructions."],
  ["Agent-level approval", "rewindPolicy() gates every call, including connection and subagent tools; it can deny with a reason."],
  ["Workflow tools and steps", "Undo is a durable workflow; every I/O happens in a step, so a restart resumes it."],
  ["Hooks", "call.settled audits tools Rewind cannot undo; child.opened records which agent made each change."],
  ["Memory", "Undo preferences are an eve memory provider; the agent declares the slot."],
  ["Schedules", "Expire stale previews, retry undo notices, post the daily undo window."],
  ["Channels", "Slack, Linear, GitHub, MCP, eve HTTP, plus the timeline and demo pages."],
  ["Subagents and remote agents", "An explainer subagent, a research subagent, and a remote partner agent."],
  ["Connections", "GitHub through OpenAPI and MCP connections, journalled before eve sends each write."],
  ["decide / AI Gateway / Agent Runs", "Jev review through eve's decide, models through AI Gateway, spans in Vercel Agent Runs."],
];

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const links = (ev: [string, string][]) => ev.map(([label, dir]) => `<a href="${run(dir)}">${esc(label)}</a>`).join(" · ");
const card = (f: Feature) => `
  <article class="card">
    <h3>${esc(f.name)}</h3>
    <p>${esc(f.what)}</p>
    <p class="meta"><a href="${blob(f.code)}"><code>${esc(f.code.split("/").slice(-2).join("/"))}</code></a>${f.evidence.length ? ` · evidence: ${links(f.evidence)}` : ""} · <span class="where">${esc(f.where)}</span></p>
  </article>`;

export const DOCS_HTML = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Rewind · docs</title>
<meta name="description" content="Rewind: agents make changes, Rewind makes them undoable. An eve extension.">
<style>
  :root { --text:#111; --muted:#666; --line:#e6e6e6; --bg:#fafafa; --panel:#fff; --accent:#0a66d8; }
  * { box-sizing:border-box; }
  body { margin:0; font:15px/1.6 -apple-system, BlinkMacSystemFont, "Segoe UI", Inter, sans-serif; color:var(--text); background:var(--bg); }
  a { color:var(--accent); text-decoration:none; } a:hover { text-decoration:underline; }
  code { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size:13px; }
  nav { position:sticky; top:0; background:rgba(250,250,250,.92); backdrop-filter:blur(6px); border-bottom:1px solid var(--line); z-index:2; }
  nav .in { max-width:1080px; margin:0 auto; padding:10px 24px; display:flex; gap:18px; align-items:center; flex-wrap:wrap; font-size:14px; }
  nav b { margin-right:auto; }
  main { max-width:1080px; margin:0 auto; padding:0 24px 80px; }
  .hero { padding:56px 0 28px; }
  .hero h1 { font-size:44px; line-height:1.1; margin:0 0 14px; letter-spacing:-0.02em; }
  .hero p { font-size:18px; color:var(--muted); max-width:760px; margin:0 0 22px; }
  .btns { display:flex; gap:10px; flex-wrap:wrap; }
  .btn { display:inline-block; padding:9px 16px; border-radius:10px; border:1px solid var(--line); background:var(--panel); color:var(--text); font-size:14px; }
  .btn.primary { background:var(--text); color:#fff; border-color:var(--text); }
  section { padding:36px 0 8px; border-top:1px solid var(--line); margin-top:28px; }
  h2 { font-size:26px; margin:0 0 6px; letter-spacing:-0.01em; }
  .lead { color:var(--muted); margin:0 0 20px; max-width:780px; }
  .grid { display:grid; grid-template-columns:repeat(auto-fill, minmax(320px, 1fr)); gap:14px; }
  .card { background:var(--panel); border:1px solid var(--line); border-radius:12px; padding:16px 18px; }
  .card h3 { margin:0 0 6px; font-size:16px; }
  .card p { margin:0 0 8px; font-size:14px; }
  .card .meta { color:var(--muted); font-size:13px; margin:0; }
  .where { white-space:nowrap; }
  table { width:100%; border-collapse:collapse; background:var(--panel); border:1px solid var(--line); border-radius:12px; overflow:hidden; font-size:14px; }
  th, td { text-align:left; padding:10px 14px; border-bottom:1px solid var(--line); vertical-align:top; }
  th { font-size:13px; color:var(--muted); font-weight:600; }
  tr:last-child td { border-bottom:0; }
  .flow { display:grid; grid-template-columns:repeat(4, 1fr); gap:10px; }
  .step { background:var(--panel); border:1px solid var(--line); border-radius:12px; padding:14px; font-size:14px; }
  .step b { display:block; margin-bottom:4px; }
  .step .n { color:var(--muted); font-size:12px; }
  pre { background:#111; color:#eee; border-radius:12px; padding:16px; overflow-x:auto; font-size:13px; }
  ul.limits li { margin:6px 0; }
  footer { color:var(--muted); font-size:13px; margin-top:40px; }
  @media (max-width: 760px) { .flow { grid-template-columns:1fr 1fr; } .hero h1 { font-size:32px; } }
</style>
</head>
<body>
<nav><div class="in">
  <b>Rewind</b>
  <a href="#try">Try it</a><a href="#how">How it works</a><a href="#core">Guarantees</a><a href="#more">Features</a><a href="#channels">Channels</a><a href="#eve">eve</a><a href="#evidence">Evidence</a><a href="#install">Install</a><a href="#status">Status</a><a href="#limits">Limits</a>
  <a href="${REPO}">GitHub</a>
</div></nav>
<main>
  <div class="hero">
    <h1>Agents make changes.<br>Rewind makes them undoable.</h1>
    <p>Rewind is an eve extension. It journals every write an agent makes before the write happens, undoes it exactly on request, refuses to overwrite a person's later edit, and after a crash tells the agent the truth about what landed, so a write is never repeated.</p>
    <div class="btns">
      <a class="btn primary" href="https://youtu.be/HBmQKfFmf0U">Watch the video (2:10)</a>
      <a class="btn" href="/demo">Open the live demo</a>
      <a class="btn" href="/eve/v1/rewind">Timeline</a>
      <a class="btn" href="${REPO}">Source on GitHub</a>
      <a class="btn" href="${blob("README.md")}">README</a>
    </div>
    <p style="font-size:13px;margin-top:16px">A community project for the eve Builder Challenge. Not made, endorsed or supported by Vercel or the eve team. The demo and timeline ask for the login given in the submission.</p>
  </div>

  <section id="try">
    <h2>Try it</h2>
    <p class="lead">The demo is the deployed agent: a chat on the left, Rewind's journal on the right. Two scenarios, one agent.</p>
    <div class="grid">
      <article class="card"><h3>Sprint board · real Linear</h3><p>"Cancel every stale issue and leave a one-line comment on each saying why." Status changes run; comments are held for a review, then a person. Press <b>↺ Undo</b>: statuses come back exactly, comments are deleted.</p><p class="meta"><a href="/demo">Open the demo</a> · <a href="https://youtu.be/HBmQKfFmf0U">watch the video (2:10)</a></p></article>
      <article class="card"><h3>Life admin · calendar &amp; inbox</h3><p>"Show me first: move my dentist to Thursday, archive the two newsletters, draft a reply to Ada." One plan card, <b>Apply all</b>, then <b>↺ Undo</b>: the dentist moves back, the newsletters return, the draft is deleted.</p><p class="meta"><a href="/demo">Open the demo</a> (Life admin tab) · <a href="https://youtu.be/gY6rA8Y9gTU">watch the video (1:41)</a></p></article>
      <article class="card"><h3>From your own agent</h3><p>Add Rewind to any eve agent from its registry (below), or talk to this one from Slack, Linear, GitHub comments or an MCP client such as Claude Code.</p><p class="meta"><a href="#install">Install</a> · <a href="#channels">Channels</a></p></article>
    </div>
  </section>

  <section id="how">
    <h2>How it works</h2>
    <p class="lead">Two lines to adopt it: mount the extension and set <code>approval: rewindPolicy()</code>. Every write then takes the same path.</p>
    <div class="flow">
      <div class="step"><span class="n">1</span><b>Read before</b>The current state of what the write will change.</div>
      <div class="step"><span class="n">2</span><b>Journal intent</b>A row in Postgres, before the external call.</div>
      <div class="step"><span class="n">3</span><b>Write</b>The call to Linear, Google, GitHub, a connection...</div>
      <div class="step"><span class="n">4</span><b>Read back</b>Recorded as verified, or drifted if it differs.</div>
    </div>
    <p class="lead" style="margin-top:16px">Undo walks the journal newest first and checks that each field still holds what the agent wrote. If a person changed it since, it asks. A retried or recovered call finds its own intent row and checks the live state instead of writing again.</p>
    <table>
      <tr><th>Class</th><th>Example</th><th>Policy</th><th>Undo</th></tr>
      <tr><td>Reversible</td><td>status, priority, labels, assignee</td><td>runs, up to the per-turn limit</td><td>restored exactly</td></tr>
      <tr><td>Compensable</td><td>comment, new issue</td><td>runs; reviewed when Jev is on</td><td>removed; people may have been notified</td></tr>
      <tr><td>Irreversible</td><td>email</td><td>a person approves</td><td>cannot be undone; shown as such</td></tr>
      <tr><td>Unknown</td><td>a tool Rewind has no adapter for</td><td>a person approves (fail closed)</td><td>recorded, not undoable</td></tr>
    </table>
  </section>

  <section id="core">
    <h2>The guarantees, checked against real Linear</h2>
    <p class="lead">Each card links the code and the saved run that checks it. <code>pnpm reverify</code> re-derives the claims of the main runs from the saved files with no model, database or network.</p>
    <div class="grid">${CORE.map(card).join("")}</div>
  </section>

  <section id="more">
    <h2>Beyond Linear</h2>
    <p class="lead">The same journal, undo and policy, applied to other systems and to more of eve. "Where" says what each was checked against.</p>
    <div class="grid">${EXTENDED.map(card).join("")}</div>
  </section>

  <section id="channels">
    <h2>Where you can talk to it</h2>
    <table>
      <tr><th>Channel</th><th>Route</th><th>What happens</th><th>Evidence</th></tr>
      ${CHANNELS.map(([n, r, w, ev]) => `<tr><td>${esc(n)}</td><td><code>${esc(r)}</code></td><td>${esc(w)}</td><td>${ev.length ? links(ev) : "-"}</td></tr>`).join("")}
    </table>
  </section>

  <section id="eve">
    <h2>What it uses from eve</h2>
    <table>
      <tr><th>eve feature</th><th>How Rewind uses it</th></tr>
      ${EVE.map(([a, b]) => `<tr><td>${esc(a)}</td><td>${esc(b)}</td></tr>`).join("")}
    </table>
  </section>

  <section id="evidence">
    <h2>Evidence</h2>
    <p class="lead">Every run is saved under <a href="${REPO}/tree/main/evidence/runs">evidence/runs</a>, failures included, each with a README that says what it shows and what it does not.</p>
    <table>
      <tr><th>Check</th><th>What it covers</th></tr>
      <tr><td><code>pnpm test</code></td><td>Unit and integration tests of the engine, policy, adapters, notices, preferences and lineage.</td></tr>
      <tr><td><code>pnpm eval</code></td><td>eve evals of the agent in a harness: journalling, approvals, bulk undo, conflicts, scopes, blast radius, fail-closed tools.</td></tr>
      <tr><td><code>pnpm reverify</code></td><td>Re-derives the claims of the real-Linear and simulator runs from the saved files.</td></tr>
      <tr><td><code>scripts/smoke-live.ts</code></td><td>20 checks against the deployed agent: pages, auth, webhook signatures, a write to real Linear read back from Linear's API, its undo, an email held for approval. <a href="${run("20261211T-smoke-live-trial2")}">20 of 20 on 2026-12-11</a>.</td></tr>
      <tr><td>Registry install</td><td>A new <code>eve init</code> project (eve 1.11.0) installs Rewind with <code>eve add</code>, builds, and undoes a write with a real model. <a href="${run("20261211T-registry-install-trial1")}">Trial 1</a>.</td></tr>
    </table>
  </section>

  <section id="install">
    <h2>Install</h2>
    <p class="lead">From Rewind's eve registry, served by this deployment. It installs the mount file and the package (0.1.0, served here too: it is not on npm).</p>
<pre>eve registry add @rewind=https://rewind-sprint-ops.vercel.app/r/{name}.json
eve add @rewind/rewind</pre>
    <p>Then add <code>approval: rewindPolicy()</code> to <code>defineAgent</code> in <code>agent/agent.ts</code> (from <code>@demilade/eve-rewind/policy</code>) and set <code>REWIND_DATABASE_URL</code> to a Postgres database. Without <code>LINEAR_API_KEY</code>, a Linear simulator is used, so it runs with no Linear account. The catalog: <a href="/r/registry.json"><code>/r/registry.json</code></a> · the item: <a href="/r/rewind.json"><code>/r/rewind.json</code></a>.</p>
    <p>By hand, the same two files:</p>
<pre>// agent/extensions/rewind.ts
import rewind from "@demilade/eve-rewind";
export default rewind({ journal: { databaseUrl: process.env.REWIND_DATABASE_URL! }, linear: { apiKey: process.env.LINEAR_API_KEY! } });

// agent/agent.ts
import { defineAgent } from "eve";
import { rewindPolicy } from "@demilade/eve-rewind/policy";
export default defineAgent({ model: "anthropic/claude-sonnet-5.5", approval: rewindPolicy() });</pre>
    <p>Rewind is not in eve's official registry: that takes an issue and a maintainer's agreement first. See the <a href="${blob("README.md")}#install">README</a> and the <a href="${blob("docs/deploy.md")}">deploy guide</a>.</p>
  </section>

  <section id="status">
    <h2>Project status</h2>
    <table>
      <tr><th>Part</th><th>State</th></tr>
      <tr><td>Journal, undo, conflicts, crash recovery, policy</td><td>Built; checked on real Linear, with scripted and real models</td></tr>
      <tr><td>Linear, records (life admin), GitHub, Google, Notion, Vercel, SQL adapters</td><td>Built; Linear and GitHub live, records on the simulator, Google, Notion and Vercel with live tests</td></tr>
      <tr><td>eve connections (OpenAPI, MCP), Jev review, traces</td><td>Built and checked</td></tr>
      <tr><td>Undo window, notices, preferences (memory), subagents and remote agents</td><td>Built; checked against stand-ins and local servers</td></tr>
      <tr><td>Channels: web, Slack, MCP</td><td>Live on the deployment</td></tr>
      <tr><td>Channels: Linear Agent Sessions, GitHub comments</td><td>Configured on the deployment; checked against stand-ins with signed webhooks</td></tr>
      <tr><td>Registry</td><td>Hosted here; installs into a new eve project</td></tr>
      <tr><td>Microsoft Teams, Vercel Board, npm, eve's official registry</td><td>Not done</td></tr>
    </table>
  </section>

  <section id="limits">
    <h2>Limits</h2>
    <ul class="limits">
      <li>Rewind restores state, not attention: people notified of a change were notified, and may be notified again by the undo.</li>
      <li>Only tools with a Rewind adapter are undoable. Everything else needs a person's approval first.</li>
      <li>Email cannot be recalled.</li>
      <li>Undo preferences match by text: a rule catches a write only when the call names what the rule names.</li>
      <li>A remote agent's changes can be undone from the parent only when both deployments journal into one database.</li>
      <li>Several features were checked against stand-ins (Slack, GitHub API, email simulator), not live workspaces; each card says which.</li>
    </ul>
  </section>

  <footer>MIT licensed · <a href="${REPO}">${REPO.replace("https://", "")}</a></footer>
</main>
</body>
</html>`;

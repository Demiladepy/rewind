/**
 * A deterministic stand-in for a model. It does not decide anything: each user message carries a
 * script of tool calls, and this replays it through the real eve runtime. That tests Rewind's
 * mechanics (journal, policy, approvals, workflow undo, recovery) without testing model judgment.
 *
 *   SCRIPT {"steps": [[{"name": "rewind__linear_set_status", "input": {...}}], [...]]}
 *
 * Each step is one model response; its calls run before the next step. After the last step the
 * reply is `RESULTS <json of this turn's tool results>`, plus any Rewind recovery report the model
 * was given this turn. `TOOLS` replies with the names of the tools offered. Any other message gets
 * the same report-or-"OK" reply.
 */
import { appendFileSync } from "node:fs";
import type { MockModelRequest, MockModelResponse } from "eve/evals";

interface Script {
  steps: { name: string; input?: unknown }[][];
}

export function respond(req: MockModelRequest): MockModelResponse {
  const msgs = req.messages;
  // Debug aid: HARNESS_DUMP=<file> appends what the model was given on each call.
  if (process.env.HARNESS_DUMP) {
    appendFileSync(process.env.HARNESS_DUMP, JSON.stringify({ at: new Date().toISOString(), messages: msgs.map((m) => ({ role: m.role, text: m.text?.slice(0, 400) })) }) + "\n");
  }
  let lastUser = -1;
  for (let i = msgs.length - 1; i >= 0; i--) {
    if (msgs[i]!.role === "user" && msgs[i]!.text === req.lastUserMessage) {
      lastUser = i;
      break;
    }
  }
  // This turn starts after the previous turn's last assistant message. (Counting user messages
  // does not work: eve's interruption notice and Rewind's report are user-role messages too.)
  let turnStart = -1;
  for (let i = lastUser - 1; i >= 0; i--) {
    if (msgs[i]!.role === "assistant" || msgs[i]!.role === "tool") {
      turnStart = i;
      break;
    }
  }
  // The report's exact opening line, so instructions that merely mention it do not match.
  const HEADER = "Rewind recovery report. Before a restart";
  const report = msgs
    .slice(turnStart + 1)
    .filter((m) => m.role !== "system")
    .map((m) => m.text)
    .reverse()
    .find((t) => t.includes(HEADER));

  const text = req.lastUserMessage ?? "";
  // One tool message carries all of one step's results, so tool messages count completed steps.
  const stepsDone = msgs.slice(lastUser + 1).filter((m) => m.role === "tool").length;
  if (text.startsWith("SCRIPT ")) {
    const script = JSON.parse(text.slice(7)) as Script;
    const step = script.steps[stepsDone];
    if (step) return { toolCalls: step.map((c) => ({ name: c.name, input: c.input ?? {} })) };
    const total = script.steps.reduce((n, s) => n + s.length, 0);
    const results = req.toolResults.slice(-total).map((r) => ({ name: r.name, isError: r.isError, output: r.output }));
    return { text: `RESULTS ${JSON.stringify(results)}${report ? `\nREPORT ${report.slice(report.indexOf(HEADER))}` : ""}` };
  }
  // `TOOLS` lists the tools eve offered on this call (to check what a mount contributes).
  if (text === "TOOLS") return { text: `TOOLS ${JSON.stringify(req.tools.map((t) => t.name).sort())}` };
  return { text: report ? `REPORT ${report.slice(report.indexOf(HEADER))}` : "OK" };
}

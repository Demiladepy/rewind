import { spawn } from "node:child_process";
import { Conversation } from "/home/user/rewind/scripts/lib.ts";
const dir = process.argv[2];
const child = spawn("npx", ["eve", "dev", "--no-ui", "--port", "3499"], { cwd: dir, env: process.env, stdio: ["ignore", "pipe", "pipe"], detached: true });
let log = "";
const url = await new Promise<string>((res, rej) => { const on = (b: Buffer) => { log += b; const m = log.match(/\[DEV\] ready at (\S+)/); if (m) res(m[1]!.replace(/\/$/, "")); }; child.stdout!.on("data", on); child.stderr!.on("data", on); child.on("exit", () => rej(new Error(log))); });
const results: string[] = [];
try {
  const c = new Conversation(url);
  const t1 = await c.send("Set ENG-3's priority to Low using your Rewind tools. Nothing else.", 240_000);
  console.log("turn 1:", t1.status, t1.reply.replace(/\n/g, " ").slice(0, 300));
  const t2 = await c.send("Undo that.", 240_000);
  console.log("turn 2:", t2.status, t2.reply.replace(/\n/g, " ").slice(0, 300));
  const names = new Map(t1.facts.concat(t2.facts).filter((f) => f.type === "call.requested").map((f) => [f.data.callId, f.data.capability?.name]));
  for (const f of t1.facts.concat(t2.facts)) if (f.type === "call.settled") console.log("  call", names.get(f.data.callId), f.data.outcome, JSON.stringify(f.data.output ?? {}).slice(0, 160));
} finally { try { process.kill(-child.pid!, "SIGTERM"); } catch {} }

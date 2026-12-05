// Runs one Rewind write in a separate process. The parent sets REWIND_FAULT so this process
// dies at a chosen point, exactly as a crashed or redeployed agent would.
import { connect } from "../extension/lib/db.ts";
import { OWNER } from "../extension/lib/deps.ts";
import { simulatorEmail, simulatorLinear } from "../extension/lib/simulator.ts";
import { createComment, sendEmail, writeIssueFields } from "../extension/lib/write.ts";

const [, , url, op, callJson, argJson] = process.argv;
const db = await connect(url!);
const deps = { db, linear: simulatorLinear(db), email: simulatorEmail(db), owner: OWNER , records: new Map()};
const call = JSON.parse(callJson!);
const arg = JSON.parse(argJson!);
if (op === "fields") await writeIssueFields(deps, call, arg);
else if (op === "comment") await createComment(deps, call, arg);
else if (op === "email") await sendEmail(deps, call, arg);
process.stdout.write("completed-without-fault\n");
process.exit(0);

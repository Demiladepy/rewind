import { test, after } from "node:test";
import assert from "node:assert/strict";
import { closeAll } from "../extension/lib/db.ts";
import { freshDeps } from "./helpers.ts";

after(() => closeAll());

test("search by label: case-insensitive, only issues that carry the label", async () => {
  const deps = await freshDeps();
  const ids = (await deps.linear.searchIssues({ teamKey: "ENG", label: "Stale" })).map((i) => i.identifier).sort();
  assert.deepEqual(ids, ["ENG-11", "ENG-4", "ENG-9"]);
  for (const i of await deps.linear.searchIssues({ label: "stale" })) assert.ok(i.labelNames.includes("stale"));
  assert.deepEqual(await deps.linear.searchIssues({ label: "no-such-label" }), []);
});

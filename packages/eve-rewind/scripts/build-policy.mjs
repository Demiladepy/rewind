// Compiles src/policy.ts (and the pure classifier it imports) into dist/policy/.
import { execFileSync } from "node:child_process";
import { cpSync, rmSync, writeFileSync } from "node:fs";
rmSync("dist/policy-build", { recursive: true, force: true });
execFileSync("npx", ["tsc", "-p", "tsconfig.policy.json"], { stdio: "inherit" });
rmSync("dist/policy", { recursive: true, force: true });
cpSync("dist/policy-build", "dist/policy", { recursive: true });
rmSync("dist/policy-build", { recursive: true, force: true });
writeFileSync("dist/policy/index.mjs", 'export * from "./src/policy.js";\n');
writeFileSync("dist/policy/index.d.ts", 'export * from "./src/policy.js";\n');

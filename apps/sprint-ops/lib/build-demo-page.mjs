// Writes lib/demo-page.ts from lib/demo-page.html, the readable source of the demo page.
//   node lib/build-demo-page.mjs
import { readFileSync, writeFileSync } from "node:fs";
const html = readFileSync(new URL("./demo-page.html", import.meta.url), "utf8");
const body = html.replace(/\\/g, "\\\\").replace(/`/g, "\\`").replace(/\$\{/g, "\\${");
writeFileSync(
  new URL("./demo-page.ts", import.meta.url),
  `/**\n * The hosted demo page (GET /demo): chat beside the Rewind journal, with a Sprint board and a\n * Life admin scenario. Generated from demo-page.html by build-demo-page.mjs: edit the HTML, then\n * run \`node lib/build-demo-page.mjs\`.\n */\nexport const DEMO_HTML = \`${body}\`;\n`,
);
console.log("wrote lib/demo-page.ts");

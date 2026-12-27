import { readFile } from "node:fs/promises";
import vm from "node:vm";

const files = [
  "../index.html",
  "../backend/room-reference.html",
  "../backend/league-ui.html",
  "../backend/social-ui.html",
];

let total = 0;
for (const file of files) {
  const html = await readFile(new URL(file, import.meta.url), "utf8");
  const scripts = [...html.matchAll(/<script\\b[^>]*>([\\s\\S]*?)<\\/script\\s*>/gi)];
  for (let i = 0; i < scripts.length; i++) {
    const source = scripts[i][1];
    if (!source.trim()) continue;
    try {
      new vm.Script(source, { filename: file + ":inline-script-" + (i + 1) });
      total++;
    } catch (error) {
      throw new Error(file + " inline script " + (i + 1) + " failed syntax validation: " + error.message);
    }
  }
}
if (!total) throw new Error("No inline scripts found");
console.log("Validated " + total + " inline script blocks across " + files.length + " served HTML files.");

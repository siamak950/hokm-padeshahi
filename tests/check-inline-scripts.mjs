import { readFile } from "node:fs/promises";
import vm from "node:vm";

const html = await readFile(new URL("../index.html", import.meta.url), "utf8");
const scripts = [...html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script\s*>/gi)];
if (!scripts.length) throw new Error("No inline scripts found in index.html");

for (let i = 0; i < scripts.length; i++) {
  const source = scripts[i][1];
  if (!source.trim()) continue;
  try {
    new vm.Script(source, { filename: "index.html:inline-script-" + (i + 1) });
  } catch (error) {
    throw new Error("Inline script " + (i + 1) + " failed syntax validation: " + error.message);
  }
}
console.log("Validated " + scripts.length + " inline script blocks.");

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
  let cursor = 0;
  let index = 0;
  while (true) {
    const open = html.indexOf("<script", cursor);
    if (open < 0) break;
    const start = html.indexOf(">", open);
    const end = html.toLowerCase().indexOf("</script", start + 1);
    if (start < 0 || end < 0) throw new Error(file + ": malformed script tag");
    const source = html.slice(start + 1, end);
    cursor = html.indexOf(">", end) + 1;
    index++;
    if (!source.trim()) continue;
    try {
      new vm.Script(source, { filename: file + ":inline-script-" + index });
      total++;
    } catch (error) {
      throw new Error(file + " inline script " + index + " failed syntax validation: " + error.message);
    }
  }
}
if (!total) throw new Error("No inline scripts found");
console.log("Validated " + total + " inline script blocks across " + files.length + " served HTML files.");

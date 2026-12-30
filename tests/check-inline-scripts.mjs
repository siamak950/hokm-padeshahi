import { readFile } from "node:fs/promises";
import vm from "node:vm";

const files = [
  "../index.html",
  "../backend/room-reference.html",
  "../backend/league-ui.html",
  "../backend/social-ui.html",
];
const sources = await Promise.all(files.map(file =>
  readFile(new URL(file, import.meta.url), "utf8")
));
const [index, room, league, social] = sources;
const combined = index.replace("</body>", room + league + social + "</body>");
if (combined === index) throw new Error("Could not assemble injected browser UI");

let total = 0;
let cursor = 0;
let indexInPage = 0;
while (true) {
  const open = combined.indexOf("<script", cursor);
  if (open < 0) break;
  const start = combined.indexOf(">", open);
  const end = combined.toLowerCase().indexOf("</script", start + 1);
  if (start < 0 || end < 0) throw new Error("Malformed script tag in assembled page");
  const source = combined.slice(start + 1, end);
  cursor = combined.indexOf(">", end) + 1;
  indexInPage++;
  if (!source.trim()) continue;
  try {
    new vm.Script(source, { filename: "assembled-page:inline-script-" + indexInPage });
    total++;
  } catch (error) {
    throw new Error("Assembled page inline script " + indexInPage + " failed syntax validation: " + error.message);
  }
}
if (!total) throw new Error("No inline scripts found");
console.log("Validated " + total + " inline script blocks after Node.js UI injection.");

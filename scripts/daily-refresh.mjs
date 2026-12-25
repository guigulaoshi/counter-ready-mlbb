import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

const rootDir = fileURLToPath(new URL("..", import.meta.url));
const dataPath = fileURLToPath(new URL("../app/data.ts", import.meta.url));
const matchupsPath = fileURLToPath(new URL("../app/matchups.generated.ts", import.meta.url));

function contentSignature(dataText, matchupsText) {
  const heroesPart = dataText.slice(dataText.indexOf("export const HEROES: Hero[] = "));
  const countersPart = matchupsText.slice(matchupsText.indexOf("export const COUNTERS_BY_ENEMY:"));
  const sourceUpdated = dataText.match(/sourceUpdatedAt: "([^"]*)"/)?.[1] ?? "";
  return createHash("sha256")
    .update(sourceUpdated)
    .update("\n")
    .update(heroesPart)
    .update("\n")
    .update(countersPart)
    .digest("hex");
}

function run(cmd, args) {
  execFileSync(cmd, args, { cwd: rootDir, stdio: "inherit" });
}

const prevData = await readFile(dataPath, "utf8");
const prevMatchups = await readFile(matchupsPath, "utf8");
const beforeSig = contentSignature(prevData, prevMatchups);

run("npm", ["run", "data:update-matchups"]);

const nextData = await readFile(dataPath, "utf8");
const nextMatchups = await readFile(matchupsPath, "utf8");
const afterSig = contentSignature(nextData, nextMatchups);

if (beforeSig === afterSig) {
  await writeFile(dataPath, prevData);
  await writeFile(matchupsPath, prevMatchups);
  console.log("No new MLBB matchup or statistics changes detected; kept existing snapshot.");
  process.exit(0);
}

console.log("Detected new MLBB data; rebuilding static site and running test suite...");
run("npm", ["test"]);
console.log("Daily MLBB data refresh complete.");

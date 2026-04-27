import "dotenv/config";
import { runBatch } from "./orchestrator/runner.js";
import { pool } from "./db/client.js";

function parseArgs() {
  const args = process.argv.slice(2);
  let sample = 0;
  let all = false;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--sample") sample = parseInt(args[++i], 10);
    else if (args[i] === "--all") all = true;
  }
  return { sample, all };
}

async function main() {
  const { sample, all } = parseArgs();
  const limit = all ? 100_000 : sample > 0 ? sample : 20;
  console.log(`starting run: limit=${limit}`);
  await runBatch(limit);
  await pool.end();
}

main().catch((e) => {
  console.error("fatal:", e);
  process.exit(1);
});

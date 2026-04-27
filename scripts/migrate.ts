import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { pool } from "../src/db/client.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const MIG_DIR = join(__dirname, "..", "migrations");

async function main() {
  const files = readdirSync(MIG_DIR).filter((f) => f.endsWith(".sql")).sort();
  for (const f of files) {
    const sql = readFileSync(join(MIG_DIR, f), "utf8");
    console.log(`→ ${f}`);
    await pool.query(sql);
  }
  console.log("migrations complete");
  await pool.end();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

import { writeFileSync, mkdirSync } from "node:fs";
import { generateDataset } from "./generate.js";

const seed = Number(process.argv[2] ?? 42);
const n = Number(process.argv[3] ?? 2000);
const ds = generateDataset(seed, n);
mkdirSync("data/eval", { recursive: true });
const path = `data/eval/synthetic-seed${seed}-n${n}.json`;
writeFileSync(path, JSON.stringify(ds, null, 1));
const violating = ds.calls.filter((c) => c.labels.length > 0).length;
console.log(`wrote ${path}: ${ds.calls.length} calls (${violating} with planted violations, ${ds.calls.length - violating} clean), ${ds.borrowers.length} borrowers`);

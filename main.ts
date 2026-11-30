// Token launch radar entrypoint.
//
// Reads the sealed DefiLlama snapshot, builds the board, and writes the
// entry to the output directory: board.json, the dashboard data, the
// dashboard itself, the screenshots, and the dossier. Running it twice
// writes the same bytes.
//
// Usage: node main.ts [--input <snapshot.json or directory>] [--output <dir>]
// The input defaults to /input and the output to /output, or to
// MAKEFUN_OUTPUT_DIR when that variable is set.

import { readdir, readFile, writeFile, mkdir, cp, stat } from "node:fs/promises";
import path from "node:path";
import { parseSnapshot, buildRadar, dataScript, boardIssue } from "./lib/model.ts";
import { buildDossier } from "./vendor/makefun-board.ts";

const FALLBACK_INPUT_DIR = "/input";
const FALLBACK_OUTPUT_DIR = "/output";
const SNAPSHOT_NAME = "snapshot.json";

type Options = { input: string; output: string };

function parseArgs(argv: string[]): Options {
  const options: Options = {
    input: FALLBACK_INPUT_DIR,
    output: process.env.MAKEFUN_OUTPUT_DIR ?? FALLBACK_OUTPUT_DIR,
  };
  for (let i = 2; i < argv.length; i += 1) {
    const arg = argv[i];
    if ((arg === "--input" || arg === "--output") && i + 1 < argv.length) {
      options[arg.slice(2) as "input" | "output"] = argv[i + 1];
      i += 1;
    } else if (arg.startsWith("--input=")) {
      options.input = arg.slice("--input=".length);
    } else if (arg.startsWith("--output=")) {
      options.output = arg.slice("--output=".length);
    } else if (arg === "--help" || arg === "-h") {
      console.log("Usage: node main.ts [--input <snapshot.json or directory>] [--output <dir>]");
      process.exit(0);
    } else {
      throw new Error(`unknown argument: ${arg}`);
    }
  }
  return options;
}

async function findSnapshot(input: string): Promise<string> {
  const info = await stat(input).catch(() => {
    throw new Error(`input not found: ${input}`);
  });
  if (info.isDirectory()) {
    const entries = await readdir(input);
    const candidate = entries.includes(SNAPSHOT_NAME) ? SNAPSHOT_NAME : entries.find((name) => name.endsWith(".json"));
    if (!candidate) throw new Error(`no snapshot found in ${input}`);
    return path.join(input, candidate);
  }
  return input;
}

async function copyDirectory(source: string, target: string): Promise<void> {
  await mkdir(target, { recursive: true });
  const entries = await readdir(source, { withFileTypes: true });
  for (const entry of entries) {
    const from = path.join(source, entry.name);
    const to = path.join(target, entry.name);
    if (entry.isDirectory()) {
      await copyDirectory(from, to);
    } else {
      await cp(from, to);
    }
  }
}

async function main(): Promise<void> {
  const options = parseArgs(process.argv);
  const snapshotPath = await findSnapshot(options.input);
  const snapshot = parseSnapshot(await readFile(snapshotPath, "utf8"));
  const radar = buildRadar(snapshot);
  const issue = boardIssue(radar);
  if (issue !== null) throw new Error(`board check failed: ${issue}`);

  await mkdir(options.output, { recursive: true });
  await writeFile(path.join(options.output, "board.json"), `${JSON.stringify(radar.rows, null, 2)}\n`);
  await writeFile(path.join(options.output, "data.js"), dataScript(radar));

  const here = path.dirname(new URL(import.meta.url).pathname);
  await copyDirectory(path.join(here, "dashboard"), path.join(options.output, "dashboard"));
  await copyDirectory(path.join(here, "screenshots"), path.join(options.output, "screenshots"));

  const dossier = await buildDossier(options.output, { text_max_bytes: 65536 });
  await writeFile(path.join(options.output, "dossier.json"), dossier);

  const watchlistRows = radar.rows.filter((row) => row.is_watchlist).length;
  console.log(
    `wrote ${radar.rows.length} rows (${watchlistRows} watchlist, ${radar.rows.length - watchlistRows} early) ` +
      `to ${options.output} (dossier ${dossier.length} bytes)`,
  );
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});

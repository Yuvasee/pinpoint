#!/usr/bin/env node
import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { createWranglerRunner, pullReports } from "./pull.ts";

const USAGE = `pinpoint pull --db <d1-name> [--account-id <id>] [--out <dir>] [--watch <sec>]
              [--on-new "<shell cmd>"] [--wrangler "npx wrangler"] [--config pinpoint.config.json] [--local] [--purge]

Fetches unfetched reports from a deployed D1 into <out>/<timestamp>-<slug>/ and marks them fetched.
--on-new runs once per new report; "{dir}" in it and $PINPOINT_DIR are the report's folder.
--purge, once a report's files are on disk at the sizes D1 has, deletes its files from D1 and
blanks its report_json; the report row (note, created_at, fetched_at) stays.
--local reads the local D1 of \`wrangler pages dev\` instead of the deployed one.
Flags override the config file (keys: db, accountId, out, watch, onNew, wrangler, purge).`;

interface Config {
  db?: string;
  accountId?: string;
  out?: string;
  watch?: number;
  onNew?: string;
  wrangler?: string;
  purge?: boolean;
}

async function main(argv: string[]): Promise<number> {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      db: { type: "string" },
      "account-id": { type: "string" },
      out: { type: "string" },
      watch: { type: "string" },
      "on-new": { type: "string" },
      wrangler: { type: "string" },
      config: { type: "string" },
      local: { type: "boolean" },
      purge: { type: "boolean" },
      help: { type: "boolean", short: "h" },
    },
  });
  if (values.help || positionals[0] !== "pull") {
    console.log(USAGE);
    return values.help ? 0 : 1;
  }
  const configPath = resolve(values.config ?? "pinpoint.config.json");
  const file: Config = existsSync(configPath) ? JSON.parse(readFileSync(configPath, "utf8")) : {};
  const db = values.db ?? file.db;
  if (!db) {
    console.error("pinpoint: --db is required (or db in the config file)");
    return 1;
  }
  const out = resolve(values.out ?? file.out ?? "pinpoint-reports");
  const watch = Number(values.watch ?? file.watch ?? 0);
  const onNew = values["on-new"] ?? file.onNew;
  const run = createWranglerRunner({
    db,
    accountId: values["account-id"] ?? file.accountId,
    wrangler: values.wrangler ?? file.wrangler,
    local: values.local,
  });

  for (;;) {
    try {
      const paths = await pullReports(run, out, { purge: values.purge ?? file.purge ?? false });
      for (const path of paths) {
        console.log(path);
        if (onNew) await runHook(onNew, path);
      }
    } catch (error) {
      console.error(`pinpoint: ${error instanceof Error ? error.message : String(error)}`);
      if (!watch) return 1;
    }
    if (!watch) return 0;
    await new Promise((r) => setTimeout(r, watch * 1000));
  }
}

function runHook(cmd: string, dir: string): Promise<void> {
  return new Promise((done) => {
    const child = spawn(cmd.replaceAll("{dir}", dir), {
      shell: true,
      stdio: "inherit",
      env: { ...process.env, PINPOINT_DIR: dir },
    });
    child.on("exit", (code) => {
      if (code) console.error(`pinpoint: --on-new exited with ${code} for ${dir}`);
      done();
    });
    child.on("error", (error) => {
      console.error(`pinpoint: --on-new failed: ${error.message}`);
      done();
    });
  });
}

process.exitCode = await main(process.argv.slice(2));

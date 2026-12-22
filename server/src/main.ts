// Lodestar server: the API for the app, plus the worker that turns stars into songs.
import { serve } from "@hono/node-server";
import { app } from "./api.ts";
import { recheckFiles, startBackups } from "./backups.ts";
import { config } from "./config.ts";
import { db } from "./db.ts";
import { log } from "./log.ts";
import { retryWaiting } from "./scrobble.ts";
import { startImportScanner } from "./imports.ts";
import { markInterruptedImports } from "./history.ts";
import { startWorker } from "./worker.ts";
import { startLevelling } from "./level.ts";

const server = serve({ fetch: app.fetch, port: config.port }, ({ port }) => {
  log.info(`Lodestar listening on ${port}`);
});
// After a restore, songs whose files have gone are found again. That comes first, so the worker
// and the scanner below see what's really there; if InfiniDysk is away, it's tried each minute.
if (!(await recheckFiles())) {
  const again = setInterval(() => void recheckFiles().then((done) => { if (done) clearInterval(again); }, (e) => log.warn(`After the restore: ${String(e)}`)), 60_000);
}
startWorker();
// A history import cut short by a restart is marked so; importing again picks up the rest.
markInterruptedImports();
// NZBs added straight to Lodestar's category in InfiniDysk are picked up every minute.
startImportScanner();
// Volume levelling measures starred songs without a ReplayGain tag, one at a time.
startLevelling();
// Scrobbles that a service couldn't take are tried again every five minutes.
setInterval(() => void retryWaiting().catch((e) => log.warn(`Scrobble retry: ${String(e)}`)), 5 * 60_000);

// A backup every night, checked as it's made.
startBackups();

function shutdown(signal: string) {
  log.info(`${signal}: stopping`);
  server.close();
  db.close();
  process.exit(0);
}
process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));

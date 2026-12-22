// Settings come from the environment (the stack's .env file). Secrets never live in the repo.
// InfiniDysk and Prowlarr can instead be set up in the browser (see connections.ts); these
// values are then only the fallback, so a fresh install needs no keys here at all.

function read(name: string, fallback?: string): string {
  const value = process.env[name]?.trim();
  if (value) return value;
  if (fallback !== undefined) return fallback;
  throw new Error(`${name} is not set`);
}

const url = (value: string) => value.replace(/\/+$/, "");

export const config = {
  port: Number(read("PORT", "3000")),
  dataDir: read("DATA_DIR", "/data"),
  // Where backups go (see backups.ts). Another disk is best; unset, they sit with the data.
  backupDir: read("BACKUP_DIR", `${read("DATA_DIR", "/data")}/backups`),
  // The app and any API caller send this as `Authorization: Bearer <token>` (or ?token=).
  // Optional: without it, only signed-in browsers and the app's own sessions get in.
  token: read("LODESTAR_TOKEN", ""),
  // The built website, served from the same address as the API.
  webDir: read("WEB_DIR", "public"),
  prowlarr: { url: url(read("PROWLARR_URL", "http://prowlarr:9696")), key: read("PROWLARR_API_KEY", "") },
  infinidysk: {
    url: url(read("INFINIDYSK_URL", "http://infinidysk:3000")),
    sabKey: read("INFINIDYSK_SAB_KEY", ""),
    apiKey: read("INFINIDYSK_API_KEY", ""),
    category: read("INFINIDYSK_CATEGORY", "lodestar"),
    // Where InfiniDysk's `/content/...` tree is mounted inside this container.
    mount: url(read("INFINIDYSK_MOUNT", "/mnt/infinidysk")),
  },
  // How many releases may be importing in InfiniDysk at once.
  maxActiveGrabs: Number(read("MAX_ACTIVE_GRABS", "2")),
};

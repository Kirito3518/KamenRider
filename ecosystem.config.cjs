/**
 * PM2 process file for KamanRiderPlay.
 *
 *   - kamanrider-web        : production Next.js (server.mjs) on port 3000
 *   - kamanrider-controller : published Controller.exe (dotnet)
 *
 * Controller options are read from `.env.local` and mapped to the Controller's
 * own environment-variable names (InternalUrl, AgentUrl, DatabasePath, ...).
 *
 * Setup: run `pm2-setup.bat` once (installs pm2, builds the web bundle,
 * publishes the Controller), then `pm2 start ecosystem.config.cjs`.
 */

const fs = require("node:fs");
const path = require("node:path");

const root = __dirname;

/** Minimal KEY=VALUE parser for .env.local (comments/blank lines skipped). */
function loadEnvFile(rel) {
  const values = {};
  let text = "";
  try {
    text = fs.readFileSync(path.join(root, rel), "utf8");
  } catch {
    return values;
  }
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const index = trimmed.indexOf("=");
    if (index <= 0) continue;
    values[trimmed.slice(0, index).trim()] = trimmed.slice(index + 1).trim();
  }
  return values;
}

const env = loadEnvFile(".env.local");

const controllerEnv = {
  InternalUrl: env.CONTROLLER_INTERNAL_URL || "http://127.0.0.1:5081",
  AgentUrl: env.CONTROLLER_AGENT_URL || "https://localhost:7443",
  DatabasePath: env.CONTROLLER_DATABASE_PATH || "data/controller.sqlite",
  ServiceCredential: env.CONTROLLER_SERVICE_CREDENTIAL || "",
  PublicIpEndpoint: env.CONTROLLER_PUBLIC_IP_ENDPOINT || "",
  SunshineCredentialKey: env.CONTROLLER_SUNSHINE_CREDENTIAL_KEY || "",
  WakeInterfaceAddress: env.CONTROLLER_WAKE_INTERFACE_ADDRESS || "",
  WakeBroadcastAddress: env.CONTROLLER_WAKE_BROADCAST_ADDRESS || "",
  // Development keeps the machine's dotnet dev certificate working for the
  // https Agent listener. On a production machine set ASPNETCORE_ENVIRONMENT
  // and the Kestrel certificate in .env.local (KESTREL_CERT_PATH/PASSWORD).
  ASPNETCORE_ENVIRONMENT: env.ASPNETCORE_ENVIRONMENT || "Development",
  DOTNET_ENVIRONMENT: env.DOTNET_ENVIRONMENT || "Development",
  "Kestrel__Certificates__Default__Path": env.KESTREL_CERT_PATH || "",
  "Kestrel__Certificates__Default__Password": env.KESTREL_CERT_PASSWORD || "",
};

module.exports = {
  apps: [
    {
      name: "kamanrider-web",
      cwd: root,
      script: "server.mjs",
      interpreter: "node",
      env: {
        NODE_ENV: "production",
        PORT: env.PORT || "3000",
        HOSTNAME_BIND: env.HOSTNAME_BIND || "0.0.0.0",
        VNC_PROXY_TARGET:
          env.VNC_PROXY_TARGET || "https://127.0.0.1:7443",
      },
      max_memory_restart: "512M",
      autorestart: true,
    },
    {
      name: "kamanrider-controller",
      cwd: root,
      script: "services/Controller/bin/pm2/Controller.exe",
      interpreter: "none",
      env: controllerEnv,
      max_memory_restart: "512M",
      kill_timeout: 8000,
      autorestart: true,
    },
  ],
};

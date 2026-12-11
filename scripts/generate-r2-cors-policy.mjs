import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { createR2CorsPolicy } from "./lib/r2-cors-policy.mjs";

export function generateR2CorsPolicy(appUrl = process.env.QUADRICS_APP_URL, { allowLocalhost = false } = {}) {
  if ((!appUrl || !appUrl.trim()) && allowLocalhost) appUrl = "http://localhost:3000";
  if (typeof appUrl !== "string" || !appUrl.trim()) throw new Error("Set QUADRICS_APP_URL to the HTTPS application origin.");
  return createR2CorsPolicy(appUrl.trim(), { allowLocalhost });
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    const args = process.argv.slice(2);
    if (args.length > 1 || (args.length === 1 && args[0] !== "--local")) {
      throw new Error("Usage: node scripts/generate-r2-cors-policy.mjs [--local]");
    }
    process.stdout.write(`${JSON.stringify(generateR2CorsPolicy(process.env.QUADRICS_APP_URL, {
      allowLocalhost: args[0] === "--local",
    }), null, 2)}\n`);
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : "Could not generate the R2 CORS policy."}\n`);
    process.exitCode = 1;
  }
}

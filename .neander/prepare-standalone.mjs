import { cp } from "node:fs/promises";
import { build } from "esbuild";

await cp("public", ".next/standalone/public", { recursive: true });
await cp(".next/static", ".next/standalone/.next/static", { recursive: true });
// Worker entry points run outside Next's server bundle and file tracing.
await build({
  entryPoints: ["server/docx-worker.mjs"],
  outfile: ".next/standalone/server/docx-worker.cjs",
  bundle: true,
  platform: "node",
  target: "node24",
});

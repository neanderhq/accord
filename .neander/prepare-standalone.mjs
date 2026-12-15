import { cp } from "node:fs/promises";
import { build } from "esbuild";

await cp("public", ".next/standalone/public", { recursive: true });
await cp(".next/static", ".next/standalone/.next/static", { recursive: true });
// Node loads this entry from the standalone root at runtime.
await build({
  entryPoints: ["server/docx-worker.mjs"],
  outfile: ".next/standalone/docx-worker.cjs",
  bundle: true,
  platform: "node",
  format: "cjs",
  target: "node24",
});

import { cp } from "node:fs/promises";
import { build } from "esbuild";

await cp("public", ".next/standalone/public", { recursive: true });
await cp(".next/static", ".next/standalone/.next/static", { recursive: true });
// The certificate is written in the interface font (server/text-font.ts).
const fonts = "node_modules/@fontsource/inter/files";
await cp(fonts, `.next/standalone/${fonts}`, { recursive: true, dereference: true, filter: path => !path.includes("inter-") || /-(400|600)-normal\.woff$/.test(path) });
await build({
  entryPoints: ["server/docx-worker.mjs"],
  outfile: ".next/standalone/docx-worker.cjs",
  bundle: true,
  platform: "node",
  format: "cjs",
  target: "node24",
});

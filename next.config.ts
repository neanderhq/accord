import type { NextConfig } from "next";
const config: NextConfig = {
  output: "standalone",
  // The pages hold no data, so one that was opened before needs no request to open again. Their data is always asked for.
  experimental: { staleTimes: { dynamic: 3600, static: 3600 } },
  outputFileTracingRoot: process.cwd(),
  serverExternalPackages: ["@aws-sdk/client-scheduler"],
};
export default config;

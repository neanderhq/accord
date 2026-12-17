import { GoogleAuth } from "google-auth-library";
import { createRequire } from "node:module";
import { authConfiguration } from "./auth";
import { fail } from "./errors";

const google = new GoogleAuth();
const requireRuntime = createRequire("/run/secrets/package.json");
const publisherPath = "/cloud/auth/first-publisher";

function publisherUnavailable(): never {
  fail(503, "PUBLISHER_UNAVAILABLE", "The verified publisher is temporarily unavailable.");
}

export async function publisherEmail() {
  const address = process.env.NEANDER_AUTH_FIRST_PUBLISHER_URL;
  const url = address && URL.parse(address);
  if (!url) fail(503, "PUBLISHER_UNAVAILABLE", "Publish in Neander before setting up your company.");
  const mode = process.env.NEANDER_AUTH_CREDENTIAL_MODE;
  if (mode !== undefined && mode !== "google-id-token" && mode !== "app-pass") publisherUnavailable();

  const localEmulator = mode === undefined && url.protocol === "http:" && ["127.0.0.1", "localhost"].includes(url.hostname)
    && Boolean(authConfiguration().emulatorUrl);
  if ((!localEmulator && url.protocol !== "https:") || url.pathname !== publisherPath
    || url.username || url.password || url.search || url.hash) {
    publisherUnavailable();
  }
  if (mode === "app-pass" && (url.origin !== process.env.NEANDER_PUBLISHED_RUNTIME_URL
    || address !== `${url.origin}${publisherPath}`)) publisherUnavailable();

  let response: Response;
  try {
    if (mode === "app-pass") {
      const adapter = requireRuntime("./publisher.cjs") as { requestFirstPublisher(): Promise<Response> };
      response = await adapter.requestFirstPublisher();
    } else {
      const token = localEmulator ? null : await (await google.getIdTokenClient(url.href)).idTokenProvider.fetchIdToken(url.href);
      if (!localEmulator && !token) publisherUnavailable();
      response = await fetch(url, {
        method: "POST", headers: token ? { authorization: `Bearer ${token}` } : undefined,
        redirect: "error", cache: "no-store", signal: AbortSignal.timeout(8000),
      });
    }
  } catch {
    publisherUnavailable();
  }
  if (response?.status === 409) fail(409, "PUBLISHER_REQUIRED", "The original publisher needs to verify their account in Neander.");
  if (!response?.ok || typeof response.json !== "function") publisherUnavailable();
  const value: unknown = await response.json().catch(publisherUnavailable);
  if (typeof value !== "object" || value === null || !("email" in value)
    || typeof value.email !== "string" || !value.email.trim()) publisherUnavailable();
  return value.email;
}

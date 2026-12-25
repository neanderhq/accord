import { createRequire } from "node:module";
import { authConfiguration } from "./auth";
import { fail } from "./errors";

const requireRuntime = createRequire("/run/secrets/package.json");
const publisherPath = "/cloud/auth/first-publisher";

function publisherUnavailable(): never {
  fail(503, "PUBLISHER_UNAVAILABLE", "The verified publisher is temporarily unavailable.");
}

async function previewOwnerEmail() {
  const path = process.env.NEANDER_PREVIEW_ACCOUNT_LINK_HELPER;
  if (!path) fail(503, "PUBLISHER_UNAVAILABLE", "Publish or open a managed Preview in Neander before setting up your company.");
  let email: unknown;
  try {
    const { requestPreviewOwner } = requireRuntime(path) as { requestPreviewOwner(): Promise<string | null> };
    email = await requestPreviewOwner();
  } catch {
    publisherUnavailable();
  }
  if (email === null) fail(403, "PUBLISHER_MISMATCH", "Only the project owner can set up the company in Preview.");
  if (typeof email !== "string" || !email.trim()) publisherUnavailable();
  return email;
}

export async function publisherEmail() {
  const address = process.env.NEANDER_AUTH_FIRST_PUBLISHER_URL;
  if (address === undefined) return previewOwnerEmail();
  const url = URL.parse(address);
  if (!url || url.pathname !== publisherPath || url.username || url.password || url.search || url.hash) {
    publisherUnavailable();
  }
  const mode = process.env.NEANDER_AUTH_CREDENTIAL_MODE;
  const runtimeOrigin = process.env.NEANDER_PUBLISHED_RUNTIME_URL;
  const localEmulator = mode === undefined && runtimeOrigin === undefined
    && url.protocol === "http:" && ["127.0.0.1", "localhost"].includes(url.hostname)
    && Boolean(authConfiguration().emulatorUrl);
  if (!localEmulator && (mode !== "app-pass" || url.protocol !== "https:"
    || url.origin !== runtimeOrigin || address !== `${url.origin}${publisherPath}`)) {
    publisherUnavailable();
  }

  let response: Response;
  try {
    if (localEmulator) {
      response = await fetch(url, {
        method: "POST", redirect: "error", cache: "no-store", signal: AbortSignal.timeout(8000),
      });
    } else {
      const { requestFirstPublisher } = requireRuntime("./publisher.cjs") as { requestFirstPublisher(): Promise<Response> };
      response = await requestFirstPublisher();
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

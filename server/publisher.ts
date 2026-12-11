import { GoogleAuth } from "google-auth-library";
import { authConfiguration } from "./auth";
import { fail } from "./errors";

const google = new GoogleAuth();

export async function publisherEmail() {
  const address = process.env.NEANDER_AUTH_FIRST_PUBLISHER_URL;
  const url = address && URL.parse(address);
  if (!url) fail(503, "PUBLISHER_UNAVAILABLE", "Publish in Neander before setting up your company.");
  const local = url.protocol === "http:" && ["127.0.0.1", "localhost"].includes(url.hostname)
    && Boolean(authConfiguration().emulatorUrl);
  if ((!local && url.protocol !== "https:") || url.pathname !== "/cloud/auth/first-publisher"
    || url.username || url.password || url.search || url.hash) {
    fail(503, "PUBLISHER_UNAVAILABLE", "The verified publisher is temporarily unavailable.");
  }
  let response: Response;
  try {
    const token = local ? null : await (await google.getIdTokenClient(url.href)).idTokenProvider.fetchIdToken(url.href);
    response = await fetch(url, {
      method: "POST", headers: token ? { authorization: `Bearer ${token}` } : undefined,
      redirect: "error", cache: "no-store", signal: AbortSignal.timeout(8000),
    });
  } catch {
    fail(503, "PUBLISHER_UNAVAILABLE", "The verified publisher is temporarily unavailable.");
  }
  if (response.status === 409) fail(409, "PUBLISHER_REQUIRED", "The original publisher needs to verify their account in Neander.");
  if (!response.ok) fail(503, "PUBLISHER_UNAVAILABLE", "The verified publisher is temporarily unavailable.");
  const value = await response.json();
  if (typeof value?.email !== "string") fail(503, "PUBLISHER_UNAVAILABLE", "The verified publisher is temporarily unavailable.");
  return value.email as string;
}

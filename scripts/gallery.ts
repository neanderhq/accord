import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdir, readdir, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { once } from "node:events";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { parseArgs } from "node:util";
import { chromium, type Locator, type Page } from "playwright";
import {
  agreementPath, agreementTitle, archivedTitle, completionPath, completionTitle, equipmentTitle,
  galleryDate, installGalleryFixtures, publicationPath, roster, signer, signingPath, verificationPath,
} from "./gallery-fixtures";

const viewport = { width: 1600, height: 1050 };
const outputDirectory = ".neander/screenshots";
const { values: { verify, export: exportDirectory } } = parseArgs({
  options: { verify: { type: "boolean" }, export: { type: "string" } },
});

async function withApp<T>(render: (origin: string) => Promise<T>) {
  const runtime = ".next/standalone";
  const runtimeFiles = await readdir(runtime);
  const environmentFiles = [".env", ".env.local", ".env.production", ".env.production.local"];
  assert.ok(!environmentFiles.some(name => runtimeFiles.includes(name)),
    "Build the gallery from a clean checkout without local environment files");
  const listener = createServer();
  listener.listen(0, "127.0.0.1");
  await once(listener, "listening");
  const address = listener.address();
  assert.ok(address && typeof address !== "string");
  await new Promise<void>((resolve, reject) => listener.close(error => error ? reject(error) : resolve()));
  const port = String(address.port);
  const origin = `http://127.0.0.1:${port}`;
  const app = spawn(process.execPath, [join(runtime, "server.js")], {
    env: { NODE_ENV: "production", NEXT_TELEMETRY_DISABLED: "1", HOSTNAME: "127.0.0.1", PORT: port, TZ: "UTC" },
    stdio: ["ignore", "inherit", "inherit"],
  });
  let exited = false;
  const stopped = new Promise<void>(resolve => {
    app.once("close", () => { exited = true; resolve(); });
  });
  const terminate = () => { app.kill(); };
  process.once("SIGINT", terminate);
  process.once("SIGTERM", terminate);
  try {
    await once(app, "spawn");
    for (let attempt = 0; attempt < 100; attempt++) {
      assert.ok(!exited, "Accord exited before the gallery could open");
      const response = await fetch(`${origin}/api/health`, { signal: AbortSignal.timeout(500) }).catch(() => null);
      if (response?.ok) {
        await response.body?.cancel();
        return await render(origin);
      }
      await delay(200);
    }
    throw new Error("Accord did not become ready for gallery capture");
  } finally {
    terminate();
    await Promise.race([stopped, delay(5000, undefined, { ref: false })]);
    if (!exited) app.kill("SIGKILL");
    await stopped;
    process.removeListener("SIGINT", terminate);
    process.removeListener("SIGTERM", terminate);
  }
}

async function requirePdf(page: Page, shown = '.pdf-frame[aria-busy="false"]') {
  // Match the production verifier's canvas and visible document-content checks.
  await page.waitForFunction(shown => {
    const frame = document.querySelector(shown);
    const canvas = frame?.querySelector("canvas");
    if (!canvas || canvas.width <= 500 || canvas.height <= 500 || frame?.querySelector('[role="alert"]')) return false;
    const pixels = canvas.getContext("2d")!.getImageData(0, 0, canvas.width, Math.floor(canvas.height / 2)).data;
    let ink = 0;
    for (let index = 0; index < pixels.length; index += 16) {
      if (pixels[index] < 230 && pixels[index + 1] < 230 && pixels[index + 2] < 230 && pixels[index + 3] > 0) ink++;
    }
    return ink > 10;
  }, shown);
}

async function captureGallery(origin: string) {
  const browser = await chromium.launch({
    // Repainting only what changed rounds a few corner pixels differently from run to run.
    args: ["--force-color-profile=srgb", "--font-render-hinting=none", "--disable-partial-raster"],
  });
  try {
    const context = await browser.newContext({
      baseURL: origin, viewport, deviceScaleFactor: 1, locale: "en-US", timezoneId: "UTC",
      colorScheme: "light", reducedMotion: "reduce", acceptDownloads: true, serviceWorkers: "block",
    });
    const failures = await installGalleryFixtures(context, origin);
    await context.addInitScript(() => {
      let state = 1;
      Math.random = () => {
        state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
        return state / 2 ** 32;
      };
    });
    const page = await context.newPage();
    page.setDefaultTimeout(15_000);
    await page.clock.setFixedTime(new Date(galleryDate));
    page.on("pageerror", () => failures.push("Uncaught browser error"));
    page.on("response", response => {
      if (response.status() < 400) return;
      const { pathname } = new URL(response.url());
      failures.push(`${response.request().method()} ${pathname} ${response.status()}`);
    });
    // Let Chromium decode the shot in memory without touching the output directory.
    let shot: Buffer | undefined;
    await page.route(`${origin}/__gallery/capture.png`, route =>
      route.fulfill({ contentType: "image/png", body: shot }));

    const images = new Map<string, { bytes: Buffer; pixels: string }>();
    async function open(path: string) {
      assert.equal((await page.goto(path))?.status(), 200, `Could not open ${path}`);
    }
    async function capture(name: string, content: Locator) {
      await page.mouse.move(0, 0);
      await page.locator(':is(main[aria-busy="true"], .workspace-loading, .content-loading, .pdf-loading):visible')
        .first().waitFor({ state: "hidden" });
      await page.evaluate(async () => {
        const inter = await document.fonts.load('400 16px "Inter"');
        if (!inter.length) throw new Error("The bundled Inter font did not load");
        await document.fonts.ready;
        const visibleImages = [...document.images].filter(image => {
          const { top, bottom, width, height } = image.getBoundingClientRect();
          return width > 0 && height > 0 && top < innerHeight && bottom > 0;
        });
        await Promise.all(visibleImages.map(image => image.decode()));
        // Let font-sensitive layouts finish their ResizeObserver and animation-frame updates.
        await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
        const inputs = [...document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>("input, textarea")];
        if (inputs.some(input => input.type === "password" && input.value)) throw new Error("Gallery contains a password");
        const text = [document.body.innerText, ...inputs.map(input => input.value)].join("\n");
        const addresses = text.match(/[\w.+-]+@[\w.-]+\.[a-z]{2,}/gi) ?? [];
        if (addresses.some(address => !address.toLowerCase().endsWith(".test"))) {
          throw new Error("Gallery contains a non-fictional email domain");
        }
        const date = text.match(/\b\d{1,2}\/\d{1,2}\/\d{4}\b/);
        if (date) throw new Error(`Gallery writes a date the old way: ${date[0]}`);
      });
      const bounds = await content.boundingBox();
      assert.ok(bounds && bounds.y >= 0 && bounds.y + bounds.height <= viewport.height,
        `${name} content must be fully in the viewport`);
      assert.notEqual(new URL(page.url()).pathname, "/login");
      assert.equal(await page.locator("main").getByRole("alert").count(), 0, `${name} has an alert`);
      assert.deepEqual(failures, [], `${name} had failed browser requests or errors`);
      const bytes = await page.screenshot({ animations: "disabled", caret: "hide", scale: "css" });
      shot = bytes;
      const { width, height, pixels } = await page.evaluate(async () => {
        const response = await fetch("/__gallery/capture.png", { cache: "no-store" });
        const bitmap = await createImageBitmap(await response.blob());
        const { width, height } = bitmap;
        const canvas = new OffscreenCanvas(width, height);
        const context = canvas.getContext("2d")!;
        context.drawImage(bitmap, 0, 0);
        bitmap.close();
        const rgba = context.getImageData(0, 0, width, height).data;
        const pixels = await crypto.subtle.digest("SHA-256", rgba);
        return { width, height, pixels: Array.from(new Uint8Array(pixels), value => value.toString(16).padStart(2, "0")).join("") };
      });
      assert.deepEqual({ width, height }, viewport, `${name} dimensions`);
      assert.ok(!images.has(name), `Repeated gallery filename: ${name}`);
      assert.ok([...images.values()].every(image => image.pixels !== pixels), `Duplicate gallery pixels: ${name}`);
      images.set(name, { bytes, pixels });
    }

    await open("/");
    await page.getByText("Northstar Studio", { exact: true }).waitFor();
    const table = page.getByRole("table", { name: "Envelopes" });
    await table.getByRole("link", { name: agreementTitle, exact: false }).first().waitFor();
    await capture("cover", table.getByRole("link", { name: completionTitle, exact: false }).first());

    await open("/settings/templates");
    await page.getByLabel("Single-signer template").selectOption({ label: equipmentTitle });
    await page.getByLabel("Roster CSV", { exact: true }).fill(roster);
    await page.getByRole("button", { name: "Preview roster" }).click();
    await page.getByText("2 rows reviewed. Ready to confirm.").waitFor();
    const preview = page.getByRole("region", { name: "Roster preview" });
    assert.deepEqual(await preview.getByRole("listitem").allTextContents(), [
      "Row 2 Rowan Lee · rowan.lee@client.test", "Row 3 Jordan Vale · jordan.vale@client.test",
    ]);
    await page.getByText("Bulk send", { exact: true }).evaluate(element => {
      element.scrollIntoView({ block: "start" });
      window.scrollBy(0, -72);
    });
    assert.ok(await preview.getByRole("button", { name: "Confirm bulk send" }).isEnabled());
    await capture("bulk-send", preview);

    await open(completionPath);
    await page.getByRole("heading", { name: completionTitle }).waitFor();
    await page.getByText("Equipment checkout-signed.pdf", { exact: true }).waitFor();
    const [download] = await Promise.all([
      page.waitForEvent("download"),
      page.getByRole("button", { name: "Verify bytes & download" }).click(),
    ]);
    assert.equal(download.suggestedFilename(), "Equipment checkout-signed.pdf");
    assert.equal(await download.failure(), null);
    const verifiedDownload = page.getByText("Downloaded bytes match this SHA-256 digest.");
    await verifiedDownload.waitFor();
    await capture("completion-copy", verifiedDownload);

    await open(publicationPath);
    await page.getByRole("heading", { name: equipmentTitle }).waitFor();
    await page.getByLabel("Full name").fill(signer.name);
    await page.getByLabel("Email address").fill(signer.email);
    const requestVerification = page.getByRole("button", { name: "Request verification email" });
    assert.ok(await requestVerification.isEnabled());
    await capture("public-signing-link", requestVerification);
    await requestVerification.click();
    await page.getByText("Verification queued in this test workspace. Email delivery is off.").waitFor();
    await open(verificationPath);
    await page.getByRole("button", { name: "Continue to signing" }).click();
    await page.waitForURL(signingPath);
    await page.getByRole("heading", { name: equipmentTitle }).waitFor();
    const consent = page.getByRole("checkbox", { name: "I agree to use electronic records and signatures" });
    await consent.waitFor();
    await requirePdf(page, ".document-page[data-drawn]");
    await capture("public-signing-document", consent);

    await open(agreementPath);
    await page.getByRole("button", { name: "Remove Services agreement.pdf" }).waitFor();
    await page.getByRole("button", { name: "Continue", exact: true }).click();
    const agreementHeading = page.getByRole("heading", { name: agreementTitle });
    await agreementHeading.waitFor();
    await page.locator(".place-desk").getByRole("region", { name: "Services agreement.pdf" }).waitFor();
    await requirePdf(page, ".document-page[data-drawn]");
    await capture("agreement", agreementHeading);

    await open("/");
    await page.getByRole("combobox", { name: "Show", exact: true }).click();
    await page.getByRole("option", { name: "Archived envelopes", exact: true }).click();
    const archivedRow = table.getByRole("link", { name: archivedTitle, exact: false }).first();
    await archivedRow.waitFor();
    assert.equal(await table.getByRole("row").count(), 2);
    await capture("archived", archivedRow);

    return images;
  } finally {
    await browser.close();
  }
}

async function main() {
  const images = await withApp(captureGallery);
  if (verify) {
    const replay = await withApp(captureGallery);
    const pixels = (run: typeof images) => Array.from(run, ([name, image]) => [name, image.pixels]);
    assert.deepEqual(pixels(replay), pixels(images), "Gallery pixels or order changed between clean app and browser sessions");
    console.log(`Verified ${images.size} distinct 1600 × 1050 captures across two runs`);
    if (!exportDirectory) return;
  }
  const directory = exportDirectory ?? outputDirectory;
  await mkdir(directory, { recursive: true });
  for (const [name, { bytes }] of images) {
    await writeFile(join(directory, `${name}.png`), bytes);
    console.log(`Captured ${name}.png`);
  }
  if (exportDirectory) {
    const filenames = Array.from(images.keys(), name => `${name}.png`);
    await writeFile(join(exportDirectory, "capture-order.json"), JSON.stringify(filenames) + "\n");
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });

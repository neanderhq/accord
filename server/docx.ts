import { dirname, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { Worker } from "node:worker_threads";
import { DOCX_NOTICE } from "../lib/model";
import { AppError, fail } from "./errors";

export { DOCX_NOTICE };

const MAX_DOCX_BYTES = 8 * 1024 * 1024;
const MAX_CONCURRENT_CONVERSIONS = 2;
const CONVERSION_DEADLINE_MS = 3000;

function invalidDocx() {
  return new AppError(400, "DOCX_INVALID", "DOCX cannot be safely converted. Use Western European characters, accept tracked changes and keep the document within 50 pages, or export a PDF from Word.");
}

function conversionUnavailable() {
  return new AppError(503, "DOCX_UNAVAILABLE", "Document conversion is temporarily unavailable.");
}

function startDocxWorker(bytes: Buffer) {
  // The production build packages the worker beside the standalone server.js.
  const entry = process.env.NODE_ENV === "production"
    ? resolve(dirname(process.argv[1]), "docx-worker.cjs")
    : resolve("server/docx-worker.mjs");
  const entryURL = pathToFileURL(entry);
  return new Worker(entryURL, {
    workerData: bytes,
    execArgv: [],
    resourceLimits: { maxOldGenerationSizeMb: 128, maxYoungGenerationSizeMb: 16, stackSizeMb: 4 },
  });
}

export function createDocxConverter(startWorker = startDocxWorker, deadlineMs = CONVERSION_DEADLINE_MS) {
  let active = 0;
  return async function convert(bytes: Buffer) {
    if (bytes.length > MAX_DOCX_BYTES || bytes.subarray(0, 4).toString("hex") !== "504b0304") {
      fail(400, "DOCX_INVALID", "Upload a valid DOCX up to 8 MB.");
    }
    if (active >= MAX_CONCURRENT_CONVERSIONS) {
      fail(503, "DOCX_BUSY", "Document conversion is busy. Try again shortly.");
    }

    active++;
    let worker: Worker | undefined;
    let deadline: ReturnType<typeof setTimeout> | undefined;
    try {
      try {
        worker = startWorker(bytes);
      } catch {
        throw conversionUnavailable();
      }
      const running = worker;
      const pdf = await new Promise<Uint8Array>((resolvePdf, reject) => {
        deadline = setTimeout(() => reject(invalidDocx()), deadlineMs);
        running.once("message", (result: Uint8Array | null) => {
          if (result === null) reject(invalidDocx());
          else resolvePdf(result);
        });
        running.once("error", (error: Error & { code?: string }) => {
          reject(error.code === "ERR_WORKER_OUT_OF_MEMORY" ? invalidDocx() : conversionUnavailable());
        });
        running.once("exit", () => reject(conversionUnavailable()));
      });
      return { bytes: Buffer.from(pdf.buffer, pdf.byteOffset, pdf.byteLength), converter: "bounded-docx-layout-v3", notice: DOCX_NOTICE };
    } finally {
      clearTimeout(deadline);
      try {
        await worker?.terminate();
      } finally {
        active--;
      }
    }
  };
}

export const convertDocx = createDocxConverter();

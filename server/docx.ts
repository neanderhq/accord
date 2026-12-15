import { dirname, resolve } from "node:path";
import type { Worker } from "node:worker_threads";
import { DOCX_NOTICE } from "../lib/model";
import { AppError, fail } from "./errors";

export { DOCX_NOTICE };

const MAX_DOCX_BYTES = 8 * 1024 * 1024;
const MAX_CONCURRENT_CONVERSIONS = 2;
const CONVERSION_DEADLINE_MS = 3000;

const invalidDocx = () => new AppError(400, "DOCX_INVALID", "DOCX cannot be safely converted. Use Western European characters, accept tracked changes and keep the document within 50 pages, or export a PDF from Word.");
const unavailable = () => new AppError(503, "DOCX_UNAVAILABLE", "Document conversion is temporarily unavailable.");

function workerEntry() {
  // The standalone build places the worker beside server.js.
  return process.env.NODE_ENV === "production"
    ? resolve(dirname(process.argv[1] ?? "."), "docx-worker.cjs")
    : resolve("server/docx-worker.mjs");
}

export function createDocxConverter(entry: () => string | URL = workerEntry, deadlineMs = CONVERSION_DEADLINE_MS) {
  let active = 0;

  return async (bytes: Buffer) => {
    if (bytes.length > MAX_DOCX_BYTES || bytes.subarray(0, 4).toString("hex") !== "504b0304") {
      fail(400, "DOCX_INVALID", "Upload a valid DOCX up to 8 MB.");
    }
    if (active >= MAX_CONCURRENT_CONVERSIONS) {
      fail(503, "DOCX_BUSY", "Document conversion is busy. Try again shortly.");
    }

    active++;
    try {
      let worker: Worker;
      try {
        // Resolve the constructor in Node so Turbopack leaves the separately built worker alone.
        const threads = process.getBuiltinModule("node:worker_threads") as typeof import("node:worker_threads");
        worker = new threads.Worker(entry(), {
          workerData: bytes,
          execArgv: [],
          resourceLimits: { maxOldGenerationSizeMb: 128, maxYoungGenerationSizeMb: 16, stackSizeMb: 4 },
        });
      } catch {
        throw unavailable();
      }

      let timeout: ReturnType<typeof setTimeout> | undefined;
      try {
        const pdf = await new Promise<Uint8Array>((done, reject) => {
          timeout = setTimeout(() => reject(invalidDocx()), deadlineMs);
          worker.once("message", (result: Uint8Array | null) => {
            if (result === null) reject(invalidDocx());
            else done(result);
          });
          worker.once("error", (error: NodeJS.ErrnoException) => {
            reject(error.code === "ERR_WORKER_OUT_OF_MEMORY" ? invalidDocx() : unavailable());
          });
          worker.once("exit", () => reject(unavailable()));
        });
        return { bytes: Buffer.from(pdf.buffer, pdf.byteOffset, pdf.byteLength), converter: "bounded-docx-layout-v3", notice: DOCX_NOTICE };
      } finally {
        clearTimeout(timeout);
        await worker.terminate();
      }
    } finally {
      active--;
    }
  };
}

export const convertDocx = createDocxConverter();

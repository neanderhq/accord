import { join } from "node:path";
import { Worker } from "node:worker_threads";
import { DOCX_NOTICE } from "../lib/model";
import { fail } from "./errors";

export { DOCX_NOTICE };

const MAX_CONVERSION_MS = 3_000;

function startDocxWorker(bytes: Uint8Array<ArrayBuffer>) {
  const entry = process.env.NODE_ENV === "production" ? "docx-worker.cjs" : "docx-worker.mjs";
  return new Worker(join(process.cwd(), "server", entry), {
    workerData: bytes,
    transferList: [bytes.buffer],
    env: {},
    execArgv: [],
  });
}

export function createDocxConverter(startWorker = startDocxWorker) {
  // Keep one slot per server process and reject excess conversions without queuing uploads.
  let busy = false;
  return async function convertDocx(bytes: Buffer) {
    if (bytes.length > 8 * 1024 * 1024 || bytes.subarray(0, 4).toString("hex") !== "504b0304") {
      fail(400, "DOCX_INVALID", "Upload a valid DOCX up to 8 MB.");
    }
    if (busy) fail(503, "DOCX_BUSY", "Another DOCX is being converted. Try again shortly.");
    busy = true;
    const deadline = performance.now() + MAX_CONVERSION_MS;
    let worker: Worker | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      // Copy only the upload into a transferable buffer. The original is saved with the PDF.
      const running = worker = startWorker(new Uint8Array(bytes));
      const pdf = await new Promise<Uint8Array>((resolve, reject) => {
        const timeout = () => reject(new Error("DOCX conversion deadline exceeded"));
        timer = setTimeout(timeout, Math.max(0, deadline - performance.now()));
        running.once("message", (result: Uint8Array | null) => {
          if (performance.now() >= deadline) timeout();
          else if (!result) reject(new Error("DOCX conversion failed"));
          else resolve(result);
        });
        running.once("error", reject);
        running.once("exit", () => reject(new Error("DOCX conversion worker exited")));
      });
      return { bytes: Buffer.from(pdf), converter: "bounded-docx-layout-v3", notice: DOCX_NOTICE };
    } catch {
      fail(400, "DOCX_INVALID", "DOCX cannot be safely converted. It must use Western European characters and have no unresolved tracked changes; otherwise export a PDF from Word. Expanded file limit 32 MB; maximum 50 pages.");
    } finally {
      clearTimeout(timer);
      // Release capacity only after the previous worker has stopped.
      await worker?.terminate();
      busy = false;
    }
  };
}

export const convertDocx = createDocxConverter();

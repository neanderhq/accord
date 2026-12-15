import { parentPort, workerData } from "node:worker_threads";
import { renderDocx } from "./docx-render.ts";

renderDocx(Buffer.from(workerData.buffer, workerData.byteOffset, workerData.byteLength)).then(
  pdf => parentPort.postMessage(pdf),
  () => parentPort.postMessage(null),
);

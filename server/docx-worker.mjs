import { parentPort, workerData } from "node:worker_threads";
import { renderDocx } from "./docx-render.ts";

renderDocx(workerData).then(
  pdf => parentPort.postMessage(pdf, [pdf.buffer]),
  () => parentPort.postMessage(null),
);

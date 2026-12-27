import { guardHistory } from "./lib/history-guard";

// Next.js runs this file before the page starts, and so before it takes its own copies of these functions.
guardHistory();

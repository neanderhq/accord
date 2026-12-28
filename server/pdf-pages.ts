import { PDFArray, PDFDocument, PDFName, PDFNull, PDFNumber, PDFPage, PDFRawStream, PDFStream } from "pdf-lib";
import type { Geometry } from "../lib/model";
import { PdfRefused } from "./pdf-safety";
import { pageRefs, type Unpacker } from "./pdf-read";

const key = (name: string) => PDFName.of(name);
const MAX_PAGES = 50;
const SPACE = new Set([0, 9, 10, 12, 13, 32]), END = new Set([...SPACE, ...[..."()<>[]{}/%"].map(character => character.charCodeAt(0))]);

const operators = new Set("w J j M d ri i gs q Q cm m l c v y h re S s f F f* B B* b b* n W W* BT ET Tc Tw Tz TL Tf Tr Ts Td TD Tm T* Tj TJ ' \" d0 d1 CS cs SC SCN sc scn G g RG rg K k sh BI ID EI Do MP DP BMC BDC EMC BX EX true false null".split(" "));
const MAX_OPEN = 10_000;

// What a page leaves open at its end, and where it closes something it never opened. Viewers
// ignore the second. Both would move or hide what is drawn on top of the page afterwards.
function loose(bytes: Uint8Array) {
  let strays = 0, states = 0, marked = 0, writing = false, at = 0;
  while (at < bytes.length) {
    const byte = bytes[at];
    if (byte === 37) { while (at < bytes.length && bytes[at] !== 10 && bytes[at] !== 13) at++; continue; }
    if (byte === 40) { for (let level = 1; level && ++at < bytes.length;) { if (bytes[at] === 92) at++; else if (bytes[at] === 40) level++; else if (bytes[at] === 41) level--; } at++; continue; }
    if (byte === 60 && bytes[at + 1] !== 60) { while (at < bytes.length && bytes[at] !== 62) at++; at++; continue; }
    if (byte === 60) { at += 2; continue; }
    const start = at++;
    if (END.has(byte) && byte !== 47) continue;
    while (at < bytes.length && !END.has(bytes[at])) at++;
    if (byte === 47) continue;
    // Viewers split words that run together, such as 0Q, in different ways.
    const word = String.fromCharCode(...bytes.subarray(start, Math.min(at, start + 40)));
    if (!operators.has(word)) { if (/^[+\-.\d]+$/.test(word)) continue; throw new PdfRefused("damaged"); }
    switch (word) {
      case "q": states++; break;
      // Blank it out, as if it were not there.
      case "Q": if (states) states--; else { bytes[start] = 32; strays++; } break;
      case "BMC": case "BDC": marked++; break;
      case "EMC": if (marked) marked--; break;
      case "BT": writing = true; break;
      case "ET": writing = false; break;
      // The data of an inline image is not text: go to the end that stands on its own.
      case "ID": for (at++; at < bytes.length; at++) if (bytes[at] === 69 && bytes[at + 1] === 73 && SPACE.has(bytes[at - 1]) && (at + 2 >= bytes.length || SPACE.has(bytes[at + 2])) && bytes.subarray(at + 2, at + 12).every(next => next < 127 && (next > 31 || SPACE.has(next)))) { at += 2; break; }
    }
    if (Math.max(strays, states, marked) > MAX_OPEN) throw new PdfRefused("complex");
  }
  return { strays, close: `${writing ? "\nET" : ""}${"\nEMC".repeat(marked)}${"\nQ".repeat(states)}` };
}

function tidyContent(page: PDFPage, unpacker: Unpacker) {
  const { context } = page.doc, value = page.node.lookup(key("Contents"));
  if (value === undefined || value === PDFNull) return false;
  const streams = value instanceof PDFArray ? value.asArray().map((_, i) => value.lookup(i)) : [value], parts: Uint8Array[] = [];
  for (const stream of streams) {
    if (!(stream instanceof PDFRawStream)) throw new PdfRefused("damaged");
    parts.push(unpacker.unpack(stream.dict, stream.contents), Buffer.from("\n"));
  }
  const content = Buffer.concat(parts), { strays, close } = loose(content);
  if (!strays && !close) return false;
  page.node.set(key("Contents"), context.register(context.flateStream(Buffer.concat([content, Buffer.from(close)]))));
  return true;
}

function corners(page: PDFPage, name: "MediaBox" | "CropBox") {
  const value = page.node.getInheritableAttribute(key(name)), list = page.doc.context.lookup(value);
  if (list === undefined || list === PDFNull) return undefined;
  if (!(list instanceof PDFArray) || list.size() !== 4) throw new PdfRefused("geometry");
  const [a, b, c, d] = list.asArray().map((_, i) => { const item = list.lookup(i); if (!(item instanceof PDFNumber)) throw new PdfRefused("geometry"); return item.asNumber(); });
  const sorted = [Math.min(a, c), Math.min(b, d), Math.max(a, c), Math.max(b, d)];
  return { sorted, tidy: [a, b, c, d].every((side, i) => side === sorted[i]) };
}

/** Checks the pages and gives their visible area the way viewers work it out. */
export function tidyPages(pdf: PDFDocument, unpacker: Unpacker) {
  pageRefs(pdf, MAX_PAGES);
  let changed = false;
  const geometry = pdf.getPages().map((page): Geometry => {
    const media = corners(page, "MediaBox"), crop = corners(page, "CropBox"), unit = page.node.lookup(key("UserUnit"));
    if (!media || (unit !== undefined && !(unit instanceof PDFNumber && unit.asNumber() === 1))) throw new PdfRefused("geometry");
    const [left, bottom, right, top] = (crop ?? media).sorted.map((side, i) => i < 2 ? Math.max(side, media.sorted[i]) : Math.min(side, media.sorted[i]));
    const area = { x: left, y: bottom, width: right - left, height: top - bottom }, rotation = ((page.getRotation().angle % 360) + 360) % 360;
    if (![0, 90, 180, 270].includes(rotation) || !Object.values(area).every(Number.isFinite) || area.width < 72 || area.height < 72 || area.width > 2000 || area.height > 2000) throw new PdfRefused("geometry");
    if (!media.tidy || (crop && (!crop.tidy || [left, bottom, right, top].some((side, i) => side !== crop.sorted[i])))) {
      const [x, y, endX, endY] = media.sorted;
      page.node.set(key("MediaBox"), pdf.context.obj([x, y, endX, endY]));
      page.node.set(key("CropBox"), pdf.context.obj([left, bottom, right, top]));
      changed = true;
    }
    if (tidyContent(page, unpacker)) changed = true;
    return { ...area, rotation };
  });
  if (!geometry.length) throw new PdfRefused("damaged");
  return { changed, geometry };
}

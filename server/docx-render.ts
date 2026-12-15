import { unzipSync } from "fflate";
import { XMLParser } from "fast-xml-parser";
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from "pdf-lib";

// Bounded DOCX -> PDF conversion. Keeps paragraphs, headings, bulleted and numbered lists, tables
// (bordered cells with the document's column widths, horizontal merges) and explicit page breaks,
// with Western European (WinAnsi / Latin-1) characters. Images, character formatting, fonts, colours,
// headers/footers, footnotes, columns and exact Word pagination are not reproduced (see DOCX_NOTICE).
type Para = { kind: "p"; text: string; heading: boolean; prefix: string; level: number };
type Cell = { text: string; span: number };
type Block = Para | { kind: "break" } | { kind: "table"; widths: number[]; rows: Cell[][] };
const MAX_LIST_COUNTER = 100_000;
const MAX_TEXT = 200_000;
const MAX_COLUMNS = 63;
const MAX_LAYOUT_ITEMS = 10_000;
const MAX_XML_BYTES = 4 * 1024 * 1024;

function boundedInteger(value: unknown, min: number, max: number, fallback: number) {
  if (value === undefined) return fallback;
  const text = String(value).trim();
  const number = Number(text);
  if (!/^[+-]?\d+$/.test(text) || !Number.isSafeInteger(number) || number < min || number > max) {
    throw new Error("Invalid DOCX integer");
  }
  return number;
}

const ENTITIES: Record<string, string> = { "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"', "&apos;": "'" };
const TYPOGRAPHY: Record<string, string> = { "‘": "'", "’": "'", "“": '"', "”": '"', "–": "-", "—": "-", "…": "...", " ": " " };
const clean = (v: string) => v.replace(/&(amp|lt|gt|quot|apos);/g, m => ENTITIES[m]).replace(/[‘’“”–—… ]/g, m => TYPOGRAPHY[m]);
const attr = (n: any, name: string) => n?.[":@"]?.[`@_${name}`];
const children = (n: any, key: string): any[] => (Array.isArray(n?.[key]) ? n[key] : []);
const first = (ns: any[], key: string) => ns.find(x => x?.[key] !== undefined);
// Keep text exactly as written: no trimming (spaces between runs matter) and no number parsing.
const ordered = () => new XMLParser({ preserveOrder: true, ignoreAttributes: false, processEntities: false, trimValues: false, parseTagValue: false });

// ---- List numbering (numbering.xml + styles.xml) ----
type Level = { fmt: string; text: string; start: number };
function roman(n: number) {
  let result = "";
  for (const [value, symbol] of [[1000, "m"], [900, "cm"], [500, "d"], [400, "cd"], [100, "c"], [90, "xc"], [50, "l"], [40, "xl"], [10, "x"], [9, "ix"], [5, "v"], [4, "iv"], [1, "i"]] as const) {
    result += symbol.repeat(Math.floor(n / value));
    n %= value;
  }
  return result;
}
const letters = (n: number) => { let r = ""; while (n > 0) { n--; r = String.fromCharCode(97 + (n % 26)) + r; n = Math.floor(n / 26); } return r; };
function formatNumber(fmt: string, n: number) {
  switch (fmt) {
    case "lowerLetter": return letters(n);
    case "upperLetter": return letters(n).toUpperCase();
    case "lowerRoman": return roman(n);
    case "upperRoman": return roman(n).toUpperCase();
    case "decimalZero": return String(n).padStart(2, "0");
    default: return String(n);
  }
}
function numbering(numXml?: string, stylesXml?: string) {
  const P = new XMLParser({ ignoreAttributes: false, processEntities: false, parseTagValue: false, isArray: n => ["w:abstractNum", "w:num", "w:lvl", "w:style", "w:lvlOverride"].includes(n) });
  const val = (n: any) => n?.["@_w:val"];
  const abstract = new Map<string, Map<number, Level>>(), nums = new Map<string, { abs: string; start: Map<number, number> }>();
  const N = numXml ? P.parse(numXml)?.["w:numbering"] ?? {} : {};
  for (const a of N["w:abstractNum"] ?? []) {
    const lv = new Map<number, Level>();
    for (const l of a["w:lvl"] ?? []) {
      const level = boundedInteger(l["@_w:ilvl"], 0, 8, 0);
      const start = boundedInteger(val(l["w:start"]), 0, MAX_LIST_COUNTER, 1) || 1;
      const text = String(val(l["w:lvlText"]) ?? "");
      if (text.length > 256) throw new Error("DOCX list pattern limit");
      lv.set(level, { fmt: String(val(l["w:numFmt"]) ?? "decimal"), text, start });
    }
    abstract.set(String(a["@_w:abstractNumId"]), lv);
  }
  for (const n of N["w:num"] ?? []) {
    const start = new Map<number, number>();
    for (const o of n["w:lvlOverride"] ?? []) {
      const value = val(o["w:startOverride"]);
      if (value !== undefined) start.set(boundedInteger(o["@_w:ilvl"], 0, 8, 0), boundedInteger(value, 0, MAX_LIST_COUNTER, 1) || 1);
    }
    nums.set(String(n["@_w:numId"]), { abs: String(val(n["w:abstractNumId"])), start });
  }
  const styles = new Map<string, { basedOn?: string; numId?: string; ilvl?: number }>();
  for (const s of (stylesXml ? P.parse(stylesXml)?.["w:styles"]?.["w:style"] : undefined) ?? []) {
    const np = s["w:pPr"]?.["w:numPr"];
    const level = val(np?.["w:ilvl"]);
    styles.set(String(s["@_w:styleId"]), { basedOn: val(s["w:basedOn"]), numId: val(np?.["w:numId"]), ilvl: level === undefined ? undefined : boundedInteger(level, 0, 8, 0) });
  }
  const counters = new Map<string, number[]>();
  // Returns the list marker for a paragraph and advances that list's counters.
  return function marker(pPr: any[], style: string): { prefix: string; level: number } {
    const np = first(pPr, "w:numPr")?.["w:numPr"] ?? [];
    let numId = attr(first(np, "w:numId"), "w:val") as string | undefined, ilvl = attr(first(np, "w:ilvl"), "w:val") as string | undefined;
    for (let s = styles.get(style), guard = 0; !numId && s && guard < 10; s = s.basedOn ? styles.get(s.basedOn) : undefined, guard++) { numId = s.numId; if (ilvl === undefined && s.ilvl !== undefined) ilvl = String(s.ilvl); }
    if (!numId || numId === "0") return { prefix: "", level: 0 };
    const num = nums.get(String(numId)), levels = num ? abstract.get(num.abs) : undefined;
    const level = boundedInteger(ilvl, 0, 8, 0);
    if (!levels) return { prefix: "", level };
    const startOf = (l: number) => num!.start.get(l) ?? levels.get(l)?.start ?? 1;
    const c = counters.get(String(numId)) ?? Array.from({ length: 9 }, (_, l) => startOf(l) - 1);
    if (++c[level] > MAX_LIST_COUNTER) throw new Error("DOCX list counter limit");
    for (let l = level + 1; l < 9; l++) c[l] = startOf(l) - 1;
    counters.set(String(numId), c);
    const lv = levels.get(level) ?? { fmt: "decimal", text: `%${level + 1}.`, start: 1 };
    if (lv.fmt === "bullet") return { prefix: "•", level };
    if (lv.fmt === "none") return { prefix: "", level };
    const prefix = lv.text.replace(/%([1-9])/g, (_, d) => { const l = Number(d) - 1; return formatNumber(levels.get(l)?.fmt ?? "decimal", Math.max(1, c[l])); });
    return { prefix: clean(prefix).trim(), level };
  };
}

function parse(xml: string, numXml?: string, stylesXml?: string): Block[] {
  const nodes = ordered().parse(xml);
  const marker = numbering(numXml, stylesXml);
  const blocks: Block[] = [];
  let textLength = 0, layoutItems = 0;
  function addLayoutItems(count: number) {
    layoutItems += count;
    if (layoutItems > MAX_LAYOUT_ITEMS) throw new Error("DOCX layout limit");
  }
  // Run text: only <w:t> carries text (XML whitespace between elements is ignored); "\f" marks a page break.
  function textOf(ns: any[], inT = false): string {
    let out = "";
    for (const n of ns) for (const [k, v] of Object.entries(n)) {
      if (k === ":@" || k === "w:pPr" || k === "w:rPr" || k === "w:instrText" || k === "w:delText") continue;
      if (k === "#text") { if (inT) out += String(v); }
      else if (k === "w:tab") out += "    ";
      else if (k === "w:noBreakHyphen") out += "-";
      else if (k === "w:br" || k === "w:cr") out += attr(n, "w:type") === "page" ? "\f" : "\n";
      else if (Array.isArray(v)) out += textOf(v, k === "w:t" || inT);
    }
    return out;
  }
  function para(p: any[]) {
    addLayoutItems(1);
    const pPr = first(p, "w:pPr")?.["w:pPr"] ?? [];
    const style = String(attr(first(pPr, "w:pStyle"), "w:val") ?? "");
    const list = marker(pPr, style);
    const text = clean(textOf(p));
    textLength += list.prefix.length + text.length;
    if (textLength > MAX_TEXT) throw new Error("DOCX text limit");
    return { pPr, heading: /^(Heading|Title)/i.test(style), ...list, text };
  }
  function paragraph(p: any[], target: Block[]) {
    const { pPr, heading, prefix, level, text } = para(p);
    if (pPr.some((x: any) => x["w:pageBreakBefore"] !== undefined)) target.push({ kind: "break" });
    text.split("\f").forEach((t, i) => {
      if (i > 0) target.push({ kind: "break" });
      if (t.trim() || i === 0) target.push({ kind: "p", text: t, heading, prefix: i === 0 ? prefix : "", level });
    });
    if (pPr.some((x: any) => x["w:sectPr"] !== undefined)) target.push({ kind: "break" });
  }
  function cellText(tc: any[]): string {
    const lines: string[] = [];
    (function walk(ns: any[]) { for (const n of ns) for (const [k, v] of Object.entries(n)) if (Array.isArray(v)) { if (k === "w:p") { const q = para(v); lines.push(((q.prefix ? `${q.prefix} ` : "") + q.text).replace(/\f/g, "\n")); } else if (k !== "w:tcPr") walk(v); } })(tc);
    return lines.join("\n");
  }
  function table(tbl: any[]) {
    const grid = first(tbl, "w:tblGrid")?.["w:tblGrid"] ?? [];
    const columns = grid.filter((x: any) => x["w:gridCol"] !== undefined);
    if (columns.length > MAX_COLUMNS) throw new Error("DOCX table column limit");
    const widths = columns.map((x: any) => {
      const width = Number(attr(x, "w:w"));
      return Number.isSafeInteger(width) && width > 0 ? width : 1;
    });
    const rows: Cell[][] = [];
    const rowWidths: number[] = [];
    let cols = 1;
    addLayoutItems(1);
    for (const tr of tbl) {
      if (!tr["w:tr"]) continue;
      addLayoutItems(1);
      let rowWidth = 0;
      const row: Cell[] = [];
      for (const tc of children(tr, "w:tr")) {
        if (!tc["w:tc"]) continue;
        const tcPr = first(tc["w:tc"], "w:tcPr")?.["w:tcPr"] ?? [];
        const span = boundedInteger(attr(first(tcPr, "w:gridSpan"), "w:val"), 1, MAX_COLUMNS, 1);
        rowWidth += span;
        if (rowWidth > MAX_COLUMNS) throw new Error("DOCX table column limit");
        addLayoutItems(1);
        row.push({ text: cellText(tc["w:tc"]), span });
      }
      rows.push(row);
      rowWidths.push(rowWidth);
      cols = Math.max(cols, rowWidth);
    }
    rows.forEach((row, index) => {
      const padding = cols - rowWidths[index];
      addLayoutItems(padding);
      for (let i = 0; i < padding; i++) row.push({ text: "", span: 1 });
    });
    blocks.push({ kind: "table", widths: widths.length === cols ? widths : Array(cols).fill(1), rows });
  }
  (function walk(ns: any[]) {
    for (const n of ns) for (const [k, v] of Object.entries(n)) {
      if (!Array.isArray(v)) continue;
      if (k === "w:p") paragraph(v, blocks);
      else if (k === "w:tbl") table(v);
      else if (k !== "w:sectPr") walk(v);
    }
  })(nodes);
  while (blocks.length && blocks[blocks.length - 1].kind === "break") blocks.pop();
  return blocks;
}

export async function renderDocx(bytes: Uint8Array) {
  let total = 0, entries = 0;
  const wanted = new Set(["word/document.xml", "[Content_Types].xml", "word/numbering.xml", "word/styles.xml"]);
  const selected = new Set<string>();
  const files = unzipSync(bytes, { filter: entry => {
    total += entry.originalSize;
    if (++entries > 2048 || entry.originalSize > 16 * 1024 * 1024 || total > 32 * 1024 * 1024) {
      throw new Error("Expanded DOCX exceeds limit");
    }
    if (!wanted.has(entry.name)) return false;
    if (entry.originalSize > MAX_XML_BYTES) throw new Error("DOCX XML part limit");
    if (selected.has(entry.name)) throw new Error("Duplicate DOCX part");
    selected.add(entry.name);
    return true;
  } });
  if (!files["word/document.xml"] || !files["[Content_Types].xml"]) throw new Error("Missing DOCX parts");
  const readXml = (name: string) => {
    const file = files[name];
    if (!file) return undefined;
    if (file.byteLength > MAX_XML_BYTES) throw new Error("DOCX XML part limit");
    const xml = Buffer.from(file.buffer, file.byteOffset, file.byteLength).toString();
    if (/<!DOCTYPE|<!ENTITY/i.test(xml)) throw new Error("Unsafe XML");
    return xml;
  };
  const xml = readXml("word/document.xml")!;
  if (/w:altChunk|w:object|w:del[\s>]/i.test(xml)) throw new Error("Active content or unresolved tracked deletion unsupported");
  const blocks = parse(xml, readXml("word/numbering.xml"), readXml("word/styles.xml"));
  const allText = blocks.map(b => b.kind === "p" ? `${b.prefix} ${b.text}` : b.kind === "table" ? b.rows.flat().map(c => c.text).join(" ") : "").join("\n");
  if (!allText.trim() || allText.length > MAX_TEXT) throw new Error("Empty or oversized text");

  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica), bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  // Western European (WinAnsi) characters only; other scripts are refused rather than dropped.
  font.encodeText(allText.replace(/[\t\n\r\f]/g, " "));
  const W = 595.28, H = 841.89, M = 48, TOP = H - 52, BOTTOM = 50, CW = W - 2 * M;
  let page: PDFPage = pdf.addPage([W, H]), y = TOP, fresh = true;
  const newPage = () => { if (pdf.getPageCount() >= 50) throw new Error("Page limit"); page = pdf.addPage([W, H]); y = TOP; fresh = true; };
  const wrap = (text: string, f: PDFFont, size: number, width: number) => {
    const out: string[] = [];
    for (const part of text.split("\n")) {
      let cur = "";
      for (const word of part.split(/\s+/).filter(Boolean)) {
        if (f.widthOfTextAtSize(word, size) > width) throw new Error("Word too long for conversion");
        const next = cur ? `${cur} ${word}` : word;
        if (f.widthOfTextAtSize(next, size) > width) { out.push(cur); cur = word; } else cur = next;
      }
      out.push(cur);
    }
    return out;
  };
  for (const b of blocks) {
    if (b.kind === "break") { if (!fresh) newPage(); continue; }
    if (b.kind === "p") {
      const size = b.heading ? 14 : 11, lh = b.heading ? 19 : 16, f = b.heading ? bold : font;
      const indent = b.prefix ? 18 * b.level : 0, gap = b.prefix ? Math.max(14, f.widthOfTextAtSize(b.prefix, size) + 6) : 0;
      wrap(b.text, f, size, CW - indent - gap).forEach((l, i) => {
        if (y - lh < BOTTOM) newPage();
        if (i === 0 && b.prefix) page.drawText(b.prefix, { x: M + indent, y: y - size, size, font: f });
        if (l) page.drawText(l, { x: M + indent + gap, y: y - size, size, font: f });
        y -= lh; fresh = false;
      });
      y -= 6;
      continue;
    }
    const sum = b.widths.reduce((a, v) => a + v, 0), colW = b.widths.map(v => (v / sum) * CW), pad = 4, size = 10, lh = 13;
    for (const row of b.rows) {
      let col = 0;
      const cells = row.map(c => { const w = colW.slice(col, col + c.span).reduce((a, v) => a + v, 0); col += c.span; return { w, lines: wrap(c.text, font, size, Math.max(12, w - 2 * pad)) }; });
      const h = Math.max(1, ...cells.map(c => c.lines.length)) * lh + 2 * pad;
      if (h > TOP - BOTTOM) throw new Error("Table row taller than a page");
      if (y - h < BOTTOM) newPage();
      let x = M;
      for (const c of cells) {
        page.drawRectangle({ x, y: y - h, width: c.w, height: h, borderColor: rgb(0.55, 0.55, 0.55), borderWidth: 0.6 });
        c.lines.forEach((l, j) => l && page.drawText(l, { x: x + pad, y: y - pad - size - j * lh + 1, size, font }));
        x += c.w;
      }
      y -= h; fresh = false;
    }
    y -= 10;
  }
  return pdf.save();
}

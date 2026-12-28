import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { inflateSync } from "node:zlib";
import { beginText, endText, PDFHexString, setFillingColor, setFontAndSize, setTextMatrix, showText, type Color, type PDFDocument, type PDFName, type PDFPage, type PDFRef } from "pdf-lib";

// The interface font, so that names in Latin, Greek and Cyrillic letters print as people write them.
// The build copies the files next to the server (.neander/prepare-standalone.mjs).
const alphabets = ["latin", "latin-ext", "vietnamese", "greek", "greek-ext", "cyrillic", "cyrillic-ext"];
const read = (weight: Weight) => Promise.all(alphabets.map(alphabet =>
  readFile(join(/*turbopackIgnore: true*/ process.cwd(), "node_modules/@fontsource/inter/files", `inter-${alphabet}-${weight}-normal.woff`))));
export type Weight = 400 | 600;
type Face = { bytes: Buffer; glyphs: Map<number, number>; widths: number[]; box: number[]; ascent: number; descent: number };

/** A web font as the plain font file that a PDF holds, with what is needed to write with it. */
function openFace(woff: Buffer): Face {
  if (woff.toString("latin1", 0, 4) !== "wOFF") throw new Error("Unexpected font file");
  const count = woff.readUInt16BE(12), tables: { tag: string; checksum: number; data: Uint8Array }[] = [];
  for (let i = 0; i < count; i++) {
    const at = 44 + i * 20, start = woff.readUInt32BE(at + 4), packed = woff.readUInt32BE(at + 8), size = woff.readUInt32BE(at + 12);
    const raw = woff.subarray(start, start + packed);
    tables.push({ tag: woff.toString("latin1", at, at + 4), checksum: woff.readUInt32BE(at + 16), data: packed < size ? inflateSync(raw) : raw });
  }
  const power = Math.floor(Math.log2(count)), header = Buffer.alloc(12 + 16 * count), parts: Uint8Array[] = [header];
  header.writeUInt32BE(woff.readUInt32BE(4), 0); header.writeUInt16BE(count, 4);
  header.writeUInt16BE(16 * 2 ** power, 6); header.writeUInt16BE(power, 8); header.writeUInt16BE(16 * (count - 2 ** power), 10);
  let offset = header.length;
  tables.forEach(({ tag, checksum, data }, i) => {
    const at = 12 + i * 16, padding = Buffer.alloc((4 - data.length % 4) % 4);
    header.write(tag, at, "latin1"); header.writeUInt32BE(checksum, at + 4); header.writeUInt32BE(offset, at + 8); header.writeUInt32BE(data.length, at + 12);
    parts.push(data, padding); offset += data.length + padding.length;
  });
  const table = (tag: string) => { const found = tables.find(t => t.tag === tag); if (!found) throw new Error(`Font table ${tag} is missing`); return Buffer.from(found.data); };
  const head = table("head"), hhea = table("hhea"), hmtx = table("hmtx"), scale = 1000 / head.readUInt16BE(18), metrics = hhea.readUInt16BE(34);
  const widths = Array.from({ length: table("maxp").readUInt16BE(4) }, (_, glyph) => Math.round(hmtx.readUInt16BE(4 * Math.min(glyph, metrics - 1)) * scale));
  return {
    bytes: Buffer.concat(parts), glyphs: characters(table("cmap")), widths,
    box: [36, 38, 40, 42].map(at => Math.round(head.readInt16BE(at) * scale)),
    ascent: Math.round(hhea.readInt16BE(4) * scale), descent: Math.round(hhea.readInt16BE(6) * scale),
  };
}
/** Which glyph shows which character, from the font's table of segments. */
function characters(cmap: Buffer) {
  const glyphs = new Map<number, number>();
  for (let i = 0; i < cmap.readUInt16BE(2); i++) {
    const t = cmap.readUInt32BE(8 + i * 8);
    if (cmap.readUInt16BE(t) !== 4) continue;
    const half = cmap.readUInt16BE(t + 6), ends = t + 14, starts = ends + half + 2, deltas = starts + half, ranges = deltas + half;
    for (let s = 0; s < half; s += 2) {
      const range = cmap.readUInt16BE(ranges + s), start = cmap.readUInt16BE(starts + s), delta = cmap.readUInt16BE(deltas + s);
      for (let code = start; code <= cmap.readUInt16BE(ends + s) && code < 0xffff; code++) {
        const glyph = range ? cmap.readUInt16BE(ranges + s + range + 2 * (code - start)) : code;
        if (glyph || !range) { const id = (glyph + delta) & 0xffff; if (id) glyphs.set(code, id); }
      }
    }
  }
  return glyphs;
}

const opened: Partial<Record<Weight, Promise<Face[]>>> = {};
const faces = (weight: Weight) => opened[weight] ??= read(weight).then(all => all.map(openFace)).catch(error => { delete opened[weight]; throw error; });
const MISSING = "?";
type Run = { face: number; glyphs: number[]; width: number };

/** Writes text in the interface font. A character the font doesn’t have becomes a question mark, and `complete` tells. */
export async function textFont(pdf: PDFDocument, weight: Weight) {
  const all = await faces(weight), refs = new Map<number, PDFRef>(), used = new Map<number, Map<number, string>>();
  let complete = true;
  function runs(text: string): Run[] {
    const result: Run[] = [];
    for (const character of text.normalize("NFC")) {
      let shown = character, face = all.findIndex(f => f.glyphs.has(shown.codePointAt(0)!));
      if (face < 0) { shown = MISSING; face = 0; complete = false; }
      const glyph = all[face].glyphs.get(shown.codePointAt(0)!)!, last = result.at(-1);
      const seen = used.get(face) ?? new Map<number, string>(); used.set(face, seen.set(glyph, shown));
      if (last?.face === face) { last.glyphs.push(glyph); last.width += all[face].widths[glyph]; }
      else result.push({ face, glyphs: [glyph], width: all[face].widths[glyph] });
    }
    return result;
  }
  const hex = (value: number) => value.toString(16).padStart(4, "0");
  return {
    width: (text: string, size: number) => runs(text).reduce((sum, run) => sum + run.width, 0) * size / 1000,
    draw(page: PDFPage, text: string, { x, y, size, color }: { x: number; y: number; size: number; color: Color }) {
      for (const run of runs(text)) {
        const ref = refs.get(run.face) ?? pdf.context.nextRef(); refs.set(run.face, ref);
        const key: PDFName = page.node.newFontDictionary("Inter", ref);
        page.pushOperators(beginText(), setFillingColor(color), setFontAndSize(key, size), setTextMatrix(1, 0, 0, 1, x, y), showText(PDFHexString.of(run.glyphs.map(hex).join(""))), endText());
        x += run.width * size / 1000;
      }
    },
    complete: () => complete,
    /** Adds the fonts that were used. The text stays selectable and searchable. */
    finish() {
      const { context } = pdf;
      for (const [index, ref] of refs) {
        const face = all[index], name = `Inter-${weight}-${index}`, glyphs = [...used.get(index)!].sort(([a], [b]) => a - b);
        const unicode = (text: string) => Buffer.from(text, "utf16le").swap16().toString("hex"), blocks: string[] = [];
        for (let i = 0; i < glyphs.length; i += 100) { const part = glyphs.slice(i, i + 100); blocks.push(`${part.length} beginbfchar\n${part.map(([glyph, text]) => `<${hex(glyph)}> <${unicode(text)}>`).join("\n")}\nendbfchar`); }
        const toUnicode = `/CIDInit /ProcSet findresource begin\n12 dict begin\nbegincmap\n/CMapType 2 def\n/CMapName /${name} def\n1 begincodespacerange\n<0000> <ffff>\nendcodespacerange\n${blocks.join("\n")}\nendcmap\nCMapName currentdict /CMap defineresource pop\nend\nend`;
        const descriptor = context.register(context.obj({
          Type: "FontDescriptor", FontName: name, Flags: 4, FontBBox: face.box, ItalicAngle: 0, Ascent: face.ascent, Descent: face.descent, CapHeight: 727, StemV: weight === 600 ? 120 : 80,
          FontFile2: context.register(context.flateStream(face.bytes, { Length1: face.bytes.length })),
        }));
        const descendant = context.register(context.obj({
          Type: "Font", Subtype: "CIDFontType2", BaseFont: name, CIDToGIDMap: "Identity", DW: 0, FontDescriptor: descriptor,
          CIDSystemInfo: context.obj({ Registry: PDFHexString.of(Buffer.from("Adobe").toString("hex")), Ordering: PDFHexString.of(Buffer.from("Identity").toString("hex")), Supplement: 0 }),
          W: glyphs.flatMap(([glyph]) => [glyph, [face.widths[glyph]]]),
        }));
        context.assign(ref, context.obj({ Type: "Font", Subtype: "Type0", BaseFont: name, Encoding: "Identity-H", DescendantFonts: [descendant], ToUnicode: context.register(context.flateStream(toUnicode)) }));
      }
    },
  };
}
export type TextFont = Awaited<ReturnType<typeof textFont>>;

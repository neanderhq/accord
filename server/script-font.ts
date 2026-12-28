import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { beginText, endText, PDFHexString, popGraphicsState, pushGraphicsState, rgb, setCharacterSpacing, setFillingColor, setFontAndSize, setTextMatrix, setWordSpacing, showText, type PDFDocument, type PDFPage, type PDFRef } from "pdf-lib";
import { FIRST_CODE, SCRIPT_FONT, scriptCode, scriptWidths, type ScriptLine } from "../lib/script-font";

let file: Promise<Buffer> | undefined;
/** Adds the signature font to a PDF as it is, so the signed text stays selectable and searchable. */
export async function embedScript(pdf: PDFDocument): Promise<PDFRef> {
  file ??= readFile(join(process.cwd(), "public", SCRIPT_FONT)).catch(error => { file = undefined; throw error; });
  const bytes = await file, { context } = pdf, name = "MrDeHaviland-Regular";
  const descriptor = context.register(context.obj({
    Type: "FontDescriptor", FontName: name, Flags: 32, FontBBox: [-306, -442, 1174, 891], ItalicAngle: 0,
    Ascent: 875, Descent: -442, CapHeight: 731, StemV: 50,
    FontFile2: context.register(context.flateStream(bytes, { Length1: bytes.length })),
  }));
  return context.register(context.obj({
    Type: "Font", Subtype: "TrueType", BaseFont: name, Encoding: "WinAnsiEncoding",
    FirstChar: FIRST_CODE, LastChar: 255, Widths: scriptWidths, FontDescriptor: descriptor,
  }));
}
/** Writes one line at its lower left, turned with the page. */
export function drawScript(page: PDFPage, font: PDFRef, { text, size, word, letter }: ScriptLine, at: { x: number; y: number }, rotation: number) {
  const key = page.node.newFontDictionary("Script", font), angle = rotation * Math.PI / 180, cos = Math.cos(angle), sin = Math.sin(angle);
  const codes = [...text].map(character => scriptCode(character).toString(16).padStart(2, "0")).join("");
  page.pushOperators(
    pushGraphicsState(), beginText(), setFillingColor(rgb(.08, .14, .23)), setFontAndSize(key, size), setCharacterSpacing(letter),
    setWordSpacing(word), setTextMatrix(cos, sin, -sin, cos, at.x, at.y),
    showText(PDFHexString.of(codes)), endText(), popGraphicsState(),
  );
}

import { PDFArray, PDFButton, PDFCheckBox, PDFDict, PDFDocument, PDFDropdown, PDFFont, PDFName, PDFNumber, PDFObject, PDFOperator, PDFOperatorNames, PDFOptionList, PDFPage, PDFRadioGroup, PDFRef, PDFStream, PDFTextField, StandardFonts, concatTransformationMatrix, drawObject, popGraphicsState, pushGraphicsState } from "pdf-lib";
import { PdfRefused, plainLink, text } from "./pdf-safety";

const key = (name: string) => PDFName.of(name);
const HIDDEN = 2, NO_VIEW = 32;
// More than any real document needs, and little enough to draw within a moment.
const MAX_MARKS = 5000, MAX_TEXT = 2000, MAX_STYLE = 500, MAX_SIDE = 10_000;
type Rect = { x: number; y: number; width: number; height: number };
type Drawing = { content: string; blend?: "Multiply"; font?: PDFFont; opacity?: number };

function numbers(value: unknown) {
  if (!(value instanceof PDFArray)) return undefined;
  const list = value.asArray().map((_, i) => value.lookup(i));
  return list.every(item => item instanceof PDFNumber) ? list.map(item => (item as PDFNumber).asNumber()) : undefined;
}
function box(value: unknown): Rect | undefined {
  const list = numbers(value);
  if (list?.length !== 4 || !list.every(Number.isFinite)) return undefined;
  const [a, b, c, d] = list;
  return { x: Math.min(a, c), y: Math.min(b, d), width: Math.abs(c - a), height: Math.abs(d - b) };
}
const number = (value: unknown, otherwise: number) => value instanceof PDFNumber ? value.asNumber() : otherwise;
const n = (value: number) => String(Math.round(value * 1000) / 1000);
const points = (list: number[]) => list.map(n).join(" ");

// Form fields inherit entries from the fields above them.
function inherited(dict: PDFDict, name: string) {
  const seen = new Set<PDFObject>();
  for (let at: PDFObject | undefined = dict; at instanceof PDFDict && !seen.has(at); at = at.lookup(key("Parent"))) {
    seen.add(at);
    const value = at.lookup(key(name));
    if (value !== undefined) return value;
  }
  return undefined;
}

function color(value: unknown, use: "fill" | "stroke") {
  const list = numbers(value), operator = { 1: "g", 3: "rg", 4: "k" }[list?.length ?? 0];
  return operator ? `${points(list!)} ${use === "stroke" ? operator.toUpperCase() : operator} ` : undefined;
}
function border(annotation: PDFDict, otherwise: number) {
  const style = annotation.lookup(key("BS")), list = annotation.lookup(key("Border"));
  let width = otherwise, dash: number[] | undefined;
  if (style instanceof PDFDict) {
    width = number(style.lookup(key("W")), 1);
    if (style.lookup(key("S")) === key("D")) dash = numbers(style.lookup(key("D"))) ?? [3];
  } else if (list instanceof PDFArray && list.size() >= 3) {
    width = number(list.lookup(2), 1);
    if (list.size() > 3) dash = numbers(list.lookup(3));
  }
  return { width, set: `${n(width)} w ${dash?.some(part => part > 0) ? `[${points(dash)}] 0 d ` : ""}` };
}
const frame = ({ x, y, width, height }: Rect, line: number) => `${points([x + line / 2, y + line / 2, Math.max(0, width - line), Math.max(0, height - line)])} re `;
function ellipse({ x, y, width, height }: Rect, line: number) {
  const rx = Math.max(0, width - line) / 2, ry = Math.max(0, height - line) / 2, cx = x + width / 2, cy = y + height / 2, k = .5523;
  return `${points([cx + rx, cy])} m ${points([cx + rx, cy + ry * k, cx + rx * k, cy + ry, cx, cy + ry])} c ${points([cx - rx * k, cy + ry, cx - rx, cy + ry * k, cx - rx, cy])} c ${points([cx - rx, cy - ry * k, cx - rx * k, cy - ry, cx, cy - ry])} c ${points([cx + rx * k, cy - ry, cx + rx, cy - ry * k, cx + rx, cy])} c h `;
}
function path(list: number[], close = false) {
  let line = "";
  for (let i = 0; i + 1 < list.length; i += 2) line += `${points([list[i], list[i + 1]])} ${i ? "l" : "m"} `;
  return line + (close ? "h " : "");
}

function boxOf(widget: PDFDict, rect: Rect): Drawing | undefined {
  const look = widget.lookup(key("MK")), line = border(widget, 1);
  if (!(look instanceof PDFDict)) return undefined;
  const fill = color(look.lookup(key("BG")), "fill"), edge = line.width > 0 && color(look.lookup(key("BC")), "stroke");
  const content = (fill ? `${fill}${frame(rect, 0)}f ` : "") + (edge ? `${edge}${line.set}${frame(rect, line.width)}S ` : "");
  return content ? { content } : undefined;
}

async function freeText(annotation: PDFDict, rect: Rect, font: () => Promise<PDFFont>): Promise<Drawing> {
  const look = text(annotation.lookup(key("DA"))) ?? "", helvetica = await font(), line = border(annotation, 1);
  if (look.length > MAX_STYLE) throw new PdfRefused("complex");
  const size = Number(/([\d.]+)\s+Tf/.exec(look)?.[1]) || 12, ink = /(?:[\d.]+\s+){1,4}(?:g|rg|k)\b/.exec(look)?.[0] ?? "0 g";
  const align = number(annotation.lookup(key("Q")), 0), inset = line.width + 2, width = rect.width - inset * 2;
  const rows: string[] = [], words = text(annotation.lookup(key("Contents"))) ?? "";
  if (words.length > MAX_TEXT) throw new PdfRefused("complex");
  if (!words.trim() && annotation.has(key("RC"))) throw new PdfRefused("marks");
  for (const paragraph of words.split(/\r\n|\r|\n/)) {
    let row = "";
    for (const word of paragraph.split(" ")) {
      const longer = row ? `${row} ${word}` : word;
      if (row && helvetica.widthOfTextAtSize(longer, size) > width) { rows.push(row); row = word; } else row = longer;
    }
    rows.push(row);
  }
  // Letters this font does not have, or text cut off by its box, would change what the note says.
  if (rows.some(row => helvetica.widthOfTextAtSize(row, size) > width + 1) || rows.length * size * 1.2 > rect.height - inset * 2 + size) throw new PdfRefused("marks");
  const fill = color(annotation.lookup(key("C")), "fill");
  let content = (fill ? `${fill}${frame(rect, 0)}f ` : "") + (line.width > 0 ? `0 G ${line.set}${frame(rect, line.width)}S ` : "");
  rows.forEach((row, i) => {
    const left = rect.x + inset + (align ? (width - helvetica.widthOfTextAtSize(row, size)) / (align === 1 ? 2 : 1) : 0);
    content += `BT ${ink} /F ${n(size)} Tf ${points([left, rect.y + rect.height - inset - size - i * size * 1.2])} Td ${helvetica.encodeText(row).toString()} Tj ET `;
  });
  return { content, font: helvetica };
}

// Programs normally store how a comment looks. For the few that leave it to the viewer, draw
// what viewers draw; refuse the file when that is not certain.
async function draw(annotation: PDFDict, subtype: string, rect: Rect, font: () => Promise<PDFFont>): Promise<Drawing | undefined> {
  const get = (name: string) => annotation.lookup(key(name)), line = border(annotation, 1);
  const stroke = color(get("C"), "stroke"), fill = color(get("C"), "fill"), inside = color(get("IC"), "fill");
  const paint = inside ? stroke && line.width > 0 ? "B " : "f " : stroke && line.width > 0 ? "S " : "";
  const styled = (shape: string): Drawing | undefined => paint ? { content: `${stroke ?? ""}${inside ?? ""}${line.set}${shape}${paint}` } : undefined;
  if (Math.max(rect.width, rect.height) > MAX_SIDE) throw new PdfRefused("marks");
  if (subtype === "Widget") {
    const value = inherited(annotation, "V"), on = get("AS") ?? value;
    const empty = inherited(annotation, "FT") === key("Btn") ? !(on instanceof PDFName) || on === key("Off") : value === undefined || text(value) === "";
    if (!empty) throw new PdfRefused("marks");
    return boxOf(annotation, rect);
  }
  if (["Highlight", "Underline", "StrikeOut", "Squiggly"].includes(subtype)) {
    const { x, y, width, height } = rect, list = numbers(get("QuadPoints")) ?? [x, y + height, x + width, y + height, x, y, x + width, y];
    let shape = "";
    for (let i = 0; i + 7 < list.length; i += 8) {
      const [ax, ay, bx, by, cx, cy, dx, dy] = list.slice(i, i + 8), size = Math.hypot(ax - cx, ay - cy);
      if (subtype === "Highlight") { shape += path([ax, ay, bx, by, dx, dy, cx, cy], true); continue; }
      const up = subtype === "StrikeOut" ? .5 : .08, from = [cx + (ax - cx) * up, cy + (ay - cy) * up], to = [dx + (bx - dx) * up, dy + (by - dy) * up];
      if (subtype !== "Squiggly") { shape += path([...from, ...to]); continue; }
      if (Math.abs(to[0] - from[0]) + Math.abs(to[1] - from[1]) > MAX_SIDE) throw new PdfRefused("marks");
      const steps = Math.max(2, Math.round(Math.hypot(to[0] - from[0], to[1] - from[1]) / Math.max(size / 8, 1))), wave: number[] = [];
      for (let step = 0; step <= steps; step++) { const lift = step % 2 ? .08 : 0; wave.push(from[0] + (to[0] - from[0]) * step / steps + (ax - cx) * lift, from[1] + (to[1] - from[1]) * step / steps + (ay - cy) * lift); }
      shape += path(wave);
    }
    if (subtype === "Highlight") return fill ? { content: `${fill}${shape}f `, blend: "Multiply" } : undefined;
    return stroke ? { content: `${stroke}1 w ${shape}S ` } : undefined;
  }
  const ends = get("LE"), effect = get("BE");
  const special = (ends instanceof PDFArray ? ends.asArray() : [ends]).some(end => end instanceof PDFName && end !== key("None"));
  if (special || (effect instanceof PDFDict && effect.lookup(key("S")) === key("C"))) throw new PdfRefused("marks");
  if (subtype === "Square" || subtype === "Circle") {
    const [left, bottom, right, top] = numbers(get("RD")) ?? [0, 0, 0, 0];
    const area = { x: rect.x + left, y: rect.y + bottom, width: rect.width - left - right, height: rect.height - bottom - top };
    return styled(subtype === "Square" ? frame(area, line.width) : ellipse(area, line.width));
  }
  if (subtype === "Line" || subtype === "PolyLine") {
    const list = numbers(get(subtype === "Line" ? "L" : "Vertices"));
    if (list) return stroke && line.width > 0 ? { content: `${stroke}${line.set}${path(list)}S ` } : undefined;
  }
  if (subtype === "Polygon") { const list = numbers(get("Vertices")); if (list) return styled(path(list, true)); }
  if (subtype === "Ink") {
    const strokes = get("InkList");
    if (strokes instanceof PDFArray) return { content: `${stroke ?? "0 G "}${line.set}1 J 1 j ${strokes.asArray().map((_, i) => path(numbers(strokes.lookup(i)) ?? [])).join("")}S ` };
  }
  if (subtype === "FreeText") return freeText(annotation, rect, font);
  if (subtype === "Text") {
    // The usual note icon, in the note's color, at the top left of its place.
    const x = rect.x, y = rect.y + rect.height - 18;
    return { content: `${fill ?? "1 0.85 0.3 rg "}0.35 G 0.8 w ${points([x + .5, y + .5, 17, 17])} re B 0.35 G ${[5, 9, 13].map(up => path([x + 4, y + up, x + 14, y + up])).join("")}S ` };
  }
  throw new PdfRefused("marks");
}

function countFields(form: PDFDict) {
  const seen = new Set<PDFObject>(), queue = [form.lookup(key("Fields"))];
  for (let list = queue.pop(); list; list = queue.pop()) {
    if (!(list instanceof PDFArray)) continue;
    for (let i = 0; i < list.size(); i++) {
      const field = list.lookup(i);
      if (!(field instanceof PDFDict)) continue;
      // A box listed twice would be counted again for everything above it.
      if (seen.has(field)) throw new PdfRefused("damaged");
      seen.add(field); queue.push(field.lookup(key("Kids")));
      if (seen.size > MAX_MARKS) throw new PdfRefused("complex");
    }
  }
}
// A choice can store a short code and show a label. Draw the label.
function showLabel(field: PDFDropdown | PDFOptionList) {
  const choices = field.acroField.getOptions(), labels = new Map(choices.map(({ value, display }) => [value.decodeText(), display]));
  const chosen = field.acroField.getValues(), coded = chosen.some(value => { const label = labels.get(value.decodeText()); return label && label.decodeText() !== value.decodeText(); });
  if (!coded) return;
  if (field instanceof PDFOptionList || chosen.length !== 1) throw new PdfRefused("marks");
  field.acroField.dict.set(key("V"), labels.get(chosen[0].decodeText())!);
}

// Fields whose look is missing or marked as out of date get the look of their value.
async function drawFields(pdf: PDFDocument, font: () => Promise<PDFFont>) {
  const form = pdf.catalog.lookup(key("AcroForm"));
  if (!(form instanceof PDFDict) || !(form.lookup(key("Fields")) instanceof PDFArray)) return;
  countFields(form);
  const outdated = form.lookup(key("NeedAppearances"))?.toString() === "true";
  let letters = 0;
  for (const field of pdf.getForm().getFields()) {
    const written = field instanceof PDFTextField || field instanceof PDFDropdown || field instanceof PDFOptionList;
    const missing = field.acroField.getWidgets().some(widget => {
      const look = widget.dict.lookup(key("AP")), normal = look instanceof PDFDict ? look.lookup(key("N")) : undefined;
      return !(normal instanceof PDFStream || normal instanceof PDFDict);
    });
    if (!missing && !(outdated && written)) continue;
    letters += field instanceof PDFTextField ? field.getText()?.length ?? 0 : field instanceof PDFDropdown || field instanceof PDFOptionList ? field.getOptions().join("").length : 0;
    if (letters > MAX_TEXT * 10 || (field instanceof PDFTextField && (field.getText()?.length ?? 0) > MAX_TEXT)) throw new PdfRefused("complex");
    const styles = [form, field.acroField.dict, ...field.acroField.getWidgets().map(widget => widget.dict)].map(dict => text(inherited(dict, "DA")) ?? "");
    if (styles.some(style => style.length > MAX_STYLE)) throw new PdfRefused("complex");
    if (field instanceof PDFDropdown || field instanceof PDFOptionList) showLabel(field);
    if (field instanceof PDFTextField && field.isPassword() && field.getText()) throw new PdfRefused("marks");
    if (written || field instanceof PDFButton || field instanceof PDFCheckBox || field instanceof PDFRadioGroup) field.defaultUpdateAppearances(await font());
  }
}

function lookOf(annotation: PDFDict): { ref?: PDFRef; none?: boolean } {
  const looks = annotation.lookup(key("AP"));
  if (!(looks instanceof PDFDict)) return {};
  let normal = looks.get(key("N")), value = annotation.context.lookup(normal);
  if (value instanceof PDFDict) {
    const stated = annotation.lookup(key("AS")), chosen = inherited(annotation, "V");
    const state = stated instanceof PDFName ? stated : annotation.lookup(key("Subtype")) === key("Widget") && chosen instanceof PDFName && value.has(chosen) ? chosen : key("Off");
    normal = value.get(state);
    value = annotation.context.lookup(normal);
    if (!(value instanceof PDFStream)) return { none: true };
  }
  return value instanceof PDFStream && normal instanceof PDFRef ? { ref: normal } : {};
}

// The rule every viewer follows to put an appearance into its rectangle (ISO 32000, 12.5.5).
function place(page: PDFPage, ref: PDFRef, rect: Rect, annotation: PDFDict) {
  const stream = page.doc.context.lookup(ref, PDFStream), area = box(stream.dict.lookup(key("BBox")));
  const [a, b, c, d, e, f] = numbers(stream.dict.lookup(key("Matrix"))) ?? [1, 0, 0, 1, 0, 0];
  if (!area) throw new PdfRefused("marks");
  const corners = [[area.x, area.y], [area.x + area.width, area.y], [area.x, area.y + area.height], [area.x + area.width, area.y + area.height]].map(([x, y]) => [a * x + c * y + e, b * x + d * y + f]);
  const xs = corners.map(([x]) => x), ys = corners.map(([, y]) => y), left = Math.min(...xs), bottom = Math.min(...ys), width = Math.max(...xs) - left, height = Math.max(...ys) - bottom;
  if (!width || !height || !rect.width || !rect.height) return;
  stream.dict.set(key("Type"), key("XObject")); stream.dict.set(key("Subtype"), key("Form"));
  const sx = rect.width / width, sy = rect.height / height;
  onPage(page, annotation, concatTransformationMatrix(sx, 0, 0, sy, rect.x - left * sx, rect.y - bottom * sy), drawObject(page.node.newXObject("Mark", ref)));
}
// A comment can belong to a layer that is switched off. It stays in that layer.
function onPage(page: PDFPage, annotation: PDFDict, ...operators: PDFOperator[]) {
  const layer = annotation.get(key("OC")), { context } = page.doc, begin: PDFOperator[] = [], end: PDFOperator[] = [];
  if (layer && context.lookup(layer) instanceof PDFDict) {
    const { Resources } = page.node.normalizedEntries(), known = Resources.lookup(key("Properties"));
    const list = known instanceof PDFDict ? known : context.obj({}) as PDFDict, name = key(`MarkLayer${list.keys().length}`);
    if (known !== list) Resources.set(key("Properties"), list);
    list.set(name, layer);
    begin.push(PDFOperator.of(PDFOperatorNames.BeginMarkedContentSequence, [key("OC"), name])); end.push(PDFOperator.of(PDFOperatorNames.EndMarkedContent));
  }
  page.pushOperators(...begin, pushGraphicsState(), ...operators, popGraphicsState(), ...end);
}
function paint(page: PDFPage, drawing: Drawing, annotation: PDFDict) {
  const { context } = page.doc, { x, y, width, height } = page.getMediaBox(), opacity = number(annotation.lookup(key("CA")), 1);
  const ref = context.register(context.flateStream(`/G gs ${drawing.content}`, {
    Type: "XObject", Subtype: "Form", BBox: [x, y, x + width, y + height],
    Resources: { ExtGState: { G: { Type: "ExtGState", CA: opacity, ca: opacity, BM: drawing.blend ?? "Normal" } }, ...(drawing.font ? { Font: { F: drawing.font.ref } } : {}) },
  }));
  onPage(page, annotation, drawObject(page.node.newXObject("Mark", ref)));
}
// Older forms keep the fonts of their boxes in one shared list instead of in each box.
function shareFonts(annotation: PDFDict, ref: PDFRef, shared: PDFDict | undefined) {
  const { dict } = annotation.context.lookup(ref, PDFStream);
  if (!shared) return;
  const own = dict.lookup(key("Resources"));
  if (!(own instanceof PDFDict)) { dict.set(key("Resources"), shared); return; }
  const fonts = own.lookup(key("Font")), all = shared.lookup(key("Font"));
  if (!(all instanceof PDFDict)) return;
  if (!(fonts instanceof PDFDict)) { own.set(key("Font"), all); return; }
  for (const [name, value] of all.entries()) if (!fonts.has(name)) fonts.set(name, value);
}

/** Makes form boxes and comments part of the page, exactly as a viewer shows them, and keeps plain links. */
export async function fixMarks(pdf: PDFDocument) {
  const { context } = pdf, gone = new Set<PDFRef>();
  let changed = false, marks = false, notes = false, removed = false, embedded: Promise<PDFFont> | undefined, count = 0;
  const font = () => embedded ??= pdf.embedFont(StandardFonts.Helvetica);
  await drawFields(pdf, font);
  const form = pdf.catalog.lookup(key("AcroForm")), resources = form instanceof PDFDict ? form.lookup(key("DR")) : undefined;
  const shared = resources instanceof PDFDict ? resources : undefined;
  for (const page of pdf.getPages()) {
    const list = page.node.lookupMaybe(key("Annots"), PDFArray);
    if (!list?.size()) continue;
    const links: PDFObject[] = [];
    let same = true;
    if ((count += list.size()) > MAX_MARKS) throw new PdfRefused("complex");
    for (const item of list.asArray()) {
      const annotation = context.lookup(item), subtype = annotation instanceof PDFDict ? annotation.lookup(key("Subtype")) : undefined;
      if (!(annotation instanceof PDFDict) || !(subtype instanceof PDFName)) { same = false; continue; }
      const kind = subtype.decodeText(), rect = box(annotation.lookup(key("Rect"))), hidden = number(annotation.lookup(key("F")), 0) & (HIDDEN | NO_VIEW);
      if (kind === "Link") {
        // Viewers agree on a frame that the file asks for, and disagree when it says nothing:
        // draw the first, and leave no frame in the second case.
        const line = border(annotation, 1), ink = annotation.has(key("C")) ? color(annotation.lookup(key("C")), "stroke") : "0 G ";
        const stated = annotation.has(key("Border")) || annotation.has(key("BS")), look = lookOf(annotation), framed = line.width > 0 && !!ink;
        if (!hidden && rect && look.ref) place(page, look.ref, rect, annotation);
        else if (!hidden && rect && framed && stated) paint(page, { content: `${ink}${line.set}${frame(rect, line.width)}S ` }, annotation);
        const next = plainLink(annotation, !!look.ref || framed);
        removed ||= next.removed;
        if (next.changed) same = false;
        if (!next.link) { if (item instanceof PDFRef) gone.add(item); continue; }
        if (next.changed && item instanceof PDFRef) { context.assign(item, next.link); links.push(item); }
        else links.push(next.changed ? next.link : item);
        continue;
      }
      same = false;
      if (item instanceof PDFRef) gone.add(item);
      if (!["Widget", "FreeText"].includes(kind) && ["Contents", "RC"].some(name => { const words = annotation.lookup(key(name)); return words instanceof PDFStream || text(words)?.trim(); })) notes = true;
      if (kind === "Popup") continue;
      if (hidden || !rect) continue;
      const look = lookOf(annotation);
      if (look.none) { marks = true; continue; }
      if (look.ref) {
        if (kind === "Widget") shareFonts(annotation, look.ref, shared);
        place(page, look.ref, rect, annotation);
      } else if (rect.width && rect.height) {
        const drawing = await draw(annotation, kind, rect, font);
        if (drawing) paint(page, drawing, annotation);
      }
      marks = true;
    }
    if (same) continue;
    changed = true;
    if (links.length) page.node.set(key("Annots"), context.obj(links)); else page.node.delete(key("Annots"));
  }
  for (const ref of gone) context.delete(ref);
  await pdf.flush();
  return { changed, marks, notes, removed };
}

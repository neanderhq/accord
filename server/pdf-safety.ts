import { PDFArray, PDFContext, PDFDict, PDFDocument, PDFHexString, PDFName, PDFNull, PDFObject, PDFRawStream, PDFRef, PDFStream, PDFString } from "pdf-lib";

export type Refusal = "password" | "signed" | "xfa" | "script" | "action" | "files" | "size" | "pages" | "geometry" | "marks" | "complex" | "damaged";
export class PdfRefused extends Error {
  constructor(public readonly reason: Refusal) { super(reason); }
}

const key = (name: string) => PDFName.of(name);
const names = (...list: string[]) => new Set(list.map(key));
const isName = (value: unknown, set: Set<PDFName>) => value instanceof PDFName && set.has(value);

// Every action type in the PDF specification. Other dictionaries also use /S, for example
// transparency groups and structure elements, so /S alone does not make an action.
const actions = names("GoTo", "GoToR", "GoToE", "GoToDp", "Launch", "Thread", "URI", "Sound", "Movie", "Hide", "Named", "SubmitForm", "ResetForm", "ImportData", "JavaScript", "SetOCGState", "Rendition", "Trans", "GoTo3DView", "RichMediaExecute");
const mediaActions = names("Sound", "Movie", "Rendition", "RichMediaExecute");
const mediaAnnotations = names("FileAttachment", "Sound", "Movie", "Screen", "3D", "RichMedia");

export function text(value: unknown) {
  if (!(value instanceof PDFString || value instanceof PDFHexString)) return undefined;
  try { return value.decodeText(); } catch { return value.asString(); }
}
function emptyTree(value: unknown) {
  if (!(value instanceof PDFDict)) return value === undefined || value === PDFNull;
  return ["Names", "Kids"].every(name => {
    const list = value.lookup(key(name));
    return list === undefined || (list instanceof PDFArray && list.size() === 0);
  });
}
const startsAction = (value: unknown) => value instanceof PDFDict && isName(value.lookup(key("S")), actions);

function reasons(dict: PDFDict, found: Set<Refusal>) {
  const get = (name: string) => dict.lookup(key(name));
  const kind = get("S"), script = get("JS"), subtype = get("Subtype"), structure = get("Type") === key("StructElem") || (!dict.has(key("Type")) && dict.has(key("P")) && dict.has(key("K")));
  if (kind === key("JavaScript") || text(script) !== undefined || script instanceof PDFStream || !emptyTree(get("JavaScript"))) found.add("script");
  if (/^(javascript|vbscript|data):/i.test((text(get("URI")) ?? "").replace(/[\0-\x20]/g, ""))) found.add("script");
  if (kind === key("Launch") || kind === key("ImportData")) found.add("action");
  // A destination only says which page to show first. Anything else here runs without a click.
  const open = get("OpenAction");
  if (open instanceof PDFDict && open.lookup(key("S")) !== key("GoTo")) found.add("action");
  const automatic = get("AA");
  if (automatic instanceof PDFDict && automatic.keys().some(name => startsAction(automatic.lookup(name)))) found.add("action");
  if (!structure && isName(kind, mediaActions)) found.add("files");
  if (isName(subtype, mediaAnnotations) && dict.has(key("Rect"))) found.add("files");
  const files = get("EF");
  if (get("Type") === key("EmbeddedFile") || !emptyTree(get("EmbeddedFiles")) || get("Collection") instanceof PDFDict) found.add("files");
  if (files instanceof PDFDict && files.values().some(value => dict.context.lookup(value) instanceof PDFStream)) found.add("files");
  const xfa = get("XFA");
  if (xfa !== undefined && xfa !== PDFNull) found.add("xfa");
  const signature = get("FT") === key("Sig") && get("V");
  if (get("ByteRange") instanceof PDFArray || get("Type") === key("DocTimeStamp") || (signature && signature !== PDFNull)) found.add("signed");
}

// A stream can take its content from another file, and a drawing can stand for a page of one.
const outside = (dict: PDFDict) => dict.lookup(key("F")) !== undefined || dict.lookup(key("Ref")) instanceof PDFDict;

function visit(start: PDFObject[], see: (value: PDFObject) => void) {
  const seen = new Set<PDFObject>(), queue = start;
  for (let value = queue.pop(); value; value = queue.pop()) {
    if (seen.has(value)) continue;
    seen.add(value); see(value);
    const dict = value instanceof PDFStream ? value.dict : value;
    if (dict instanceof PDFDict) queue.push(...dict.values());
    else if (dict instanceof PDFArray) for (const item of dict.asArray()) queue.push(item);
  }
}

// Looks at every object in the file, used or not, including those inside compressed object
// streams, other objects and stream dictionaries.
export function refuseUnsafe(context: PDFContext) {
  const found = new Set<Refusal>();
  visit(context.enumerateIndirectObjects().map(([, value]) => value), value => {
    if (value instanceof PDFDict) reasons(value, found);
    else if (value instanceof PDFStream) { reasons(value.dict, found); if (outside(value.dict)) found.add("files"); }
  });
  for (const reason of ["signed", "xfa", "script", "action", "files"] as const) if (found.has(reason)) throw new PdfRefused(reason);
}

// Page text that is not packed could be mistaken for objects by viewers that repair files.
export function packStreams(context: PDFContext) {
  for (const [ref, value] of context.enumerateIndirectObjects()) {
    const filter = value instanceof PDFRawStream ? value.dict.lookup(key("Filter")) : undefined;
    if (!(value instanceof PDFRawStream) || !(filter === undefined || (filter instanceof PDFArray && !filter.size()))) continue;
    const packed = context.flateStream(value.contents);
    for (const [name, entry] of value.dict.entries()) if (!["Length", "Filter", "DecodeParms"].map(key).includes(name)) packed.dict.set(name, entry);
    context.assign(ref, packed);
  }
}

// Removed objects would otherwise still be written to the prepared copy.
export function dropUnused(context: PDFContext) {
  const used = new Set<PDFRef>(), start: PDFObject[] = [];
  for (const value of Object.values(context.trailerInfo)) if (value instanceof PDFObject) start.push(value);
  for (let next = start; next.length;) {
    const refs: PDFRef[] = [];
    visit(next, value => { if (value instanceof PDFRef && !used.has(value)) { used.add(value); refs.push(value); } });
    next = refs.flatMap(ref => context.lookup(ref) ?? []);
  }
  for (const [ref] of context.enumerateIndirectObjects()) if (!used.has(ref)) context.delete(ref);
}

const actionKeys = names("Type", "S", "URI", "IsMap", "D", "SD");
// The only two actions a prepared document may carry: open a web or mail address, or go to a
// place in this document. Returns undefined for everything else.
function plainAction(action: PDFDict) {
  const kind = action.lookup(key("S")), address = text(action.lookup(key("URI")));
  const allowed = kind === key("GoTo") || (kind === key("URI") && address !== undefined && /^(https?:\/\/|mailto:|tel:|www\.)[^\0-\x1f]*$/i.test(address));
  if (!allowed) return undefined;
  if (action.keys().every(name => actionKeys.has(name))) return action;
  const plain = action.context.obj({}) as PDFDict;
  for (const name of actionKeys) { const value = action.get(name); if (value) plain.set(name, value); }
  return plain;
}

const linkKeys = names("Type", "Subtype", "Rect", "QuadPoints", "Border", "BS", "C", "A", "Dest", "F", "StructParent", "Contents", "H", "P", "NM", "M", "Lang", "OC");
export type Cleaned = { link?: PDFDict; changed: boolean; removed: boolean };
export function plainLink(link: PDFDict, framed: boolean): Cleaned {
  const action = link.lookup(key("A")), kept = action instanceof PDFDict ? plainAction(action) : undefined;
  const removed = action instanceof PDFDict && !kept;
  if (!kept && !link.has(key("Dest"))) return { changed: true, removed };
  if (!framed && kept === (action ?? undefined) && link.keys().every(name => linkKeys.has(name))) return { link, changed: false, removed };
  const plain = link.context.obj({}) as PDFDict;
  for (const name of linkKeys) { const value = link.get(name); if (value) plain.set(name, value); }
  for (const name of ["A", "BS", "C"]) plain.delete(key(name));
  plain.set(key("Border"), link.context.obj([0, 0, 0]));
  if (kept) plain.set(key("A"), kept === action ? link.get(key("A"))! : kept);
  return { link: plain, changed: true, removed };
}

// Takes everything from the document level that could act by itself. Form boxes and comments
// are handled with the pages.
export function cleanDocument(pdf: PDFDocument) {
  const { catalog, context } = pdf;
  let changed = false, removed = false;
  const drop = (dict: PDFDict, name: string) => { if (dict.delete(key(name))) changed = true; };
  if (catalog.lookup(key("OpenAction")) instanceof PDFDict) drop(catalog, "OpenAction");
  for (const name of ["AA", "AcroForm", "Collection", "Perms", "NeedsRendering", "Requirements", "URI"]) drop(catalog, name);
  const tree = catalog.lookup(key("Names"));
  if (tree instanceof PDFDict) for (const name of tree.keys()) if (name !== key("Dests")) { tree.delete(name); changed = true; }
  for (const page of pdf.getPages()) drop(page.node, "AA");
  const seen = new Set<PDFObject>(), queue = [catalog.lookup(key("Outlines"))];
  for (let item = queue.pop(); item || queue.length; item = queue.pop()) {
    if (!(item instanceof PDFDict) || seen.has(item)) continue;
    seen.add(item);
    drop(item, "AA");
    const action = item.lookup(key("A")), kept = action instanceof PDFDict ? plainAction(action) : undefined;
    if (item.has(key("A")) && kept !== action) {
      changed = true;
      if (kept) item.set(key("A"), kept); else { item.delete(key("A")); removed = true; }
    }
    queue.push(context.lookup(item.get(key("First"))), context.lookup(item.get(key("Next"))));
  }
  return { changed, removed };
}

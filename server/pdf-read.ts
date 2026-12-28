import { constants, inflateRawSync } from "node:zlib";
import { PDFArray, PDFBool, PDFCatalog, PDFContext, PDFDict, PDFDocument, PDFHeader, PDFHexString, PDFName, PDFNull, PDFNumber, PDFObject, PDFPageLeaf, PDFPageTree, PDFRawStream, PDFRef, PDFStream, PDFString } from "pdf-lib";
import { PdfRefused } from "./pdf-safety";

// pdf-lib reads a file from front to back; viewers follow the index at its end. A file can be
// made so that the two find different objects. This reader follows the index like a viewer, so
// what is checked and signed is what people see. Anything a viewer would have to guess is refused.
const MAX_UNPACKED = 64 * 1024 * 1024, MAX_OBJECTS = 300_000, MAX_VALUES = 3_000_000, MAX_DEPTH = 200;
const key = (name: string) => PDFName.of(name);
const damaged = () => new PdfRefused("damaged");
const SPACE = new Set([0, 9, 10, 12, 13, 32]), DELIMITER = new Set([..."()<>[]{}/%"].map(character => character.charCodeAt(0)));
const regular = (byte: number | undefined) => byte !== undefined && !SPACE.has(byte) && !DELIMITER.has(byte);

/** Unpacks streams, with one limit for the whole file: a few kilobytes can unpack to gigabytes. */
export class Unpacker {
  private left = MAX_UNPACKED;
  unpack(dict: PDFDict, data: Uint8Array) {
    const list = (name: string) => { const value = dict.lookup(key(name)); return value instanceof PDFArray ? value.asArray().map((_, i) => value.lookup(i)) : value === undefined || value === PDFNull ? [] : [value]; };
    const filters = list("Filter"), settings = list("DecodeParms");
    if (filters.length > 4) throw damaged();
    let bytes: Uint8Array = data;
    filters.forEach((filter, i) => {
      const name = filter instanceof PDFName ? filter.decodeText() : "";
      if (name === "FlateDecode" || name === "Fl") bytes = this.inflate(bytes);
      else if (name === "ASCII85Decode" || name === "A85") bytes = ascii85(bytes, this.left);
      else if (name === "RunLengthDecode" || name === "RL") bytes = runLength(bytes, this.left);
      else if (name === "LZWDecode" || name === "LZW") bytes = lzw(bytes, this.left, settings[i]);
      else if (name === "ASCIIHexDecode" || name === "AHx") { const digits = latin(bytes).split(">")[0].replace(/[^0-9a-f]/gi, ""); bytes = Buffer.from(digits.length % 2 ? `${digits}0` : digits, "hex"); }
      else throw damaged();
      const setting = settings[i];
      if (setting instanceof PDFDict) bytes = unpredict(bytes, setting);
      this.left -= bytes.length;
      if (this.left < 0) throw new PdfRefused("complex");
    });
    return bytes;
  }
  private inflate(bytes: Uint8Array) {
    try { return inflateRawSync(bytes.subarray(2), { maxOutputLength: Math.max(1, this.left), finishFlush: constants.Z_SYNC_FLUSH }); }
    catch (error) { throw (error as NodeJS.ErrnoException).code === "ERR_BUFFER_TOO_LARGE" ? new PdfRefused("complex") : damaged(); }
  }
}
const latin = (bytes: Uint8Array) => Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString("latin1");
/** Collects bytes up to a limit. */
class Output {
  private bytes = Buffer.alloc(4096);
  length = 0;
  constructor(private readonly limit: number) {}
  add(byte: number) {
    if (this.length === this.bytes.length) {
      if (this.length >= this.limit) throw new PdfRefused("complex");
      this.bytes = Buffer.concat([this.bytes], this.length * 2);
    }
    this.bytes[this.length++] = byte;
  }
  at(place: number) { return this.bytes[place]; }
  done() { return this.bytes.subarray(0, this.length); }
}
function ascii85(bytes: Uint8Array, limit: number) {
  const out = new Output(limit);
  let value = 0, digits = 0;
  const flush = (count: number) => { for (let i = 0; i < count; i++) out.add(Math.floor(value / 256 ** (3 - i)) & 255); value = 0; digits = 0; };
  for (const byte of bytes) {
    if (byte === 126) break;
    if (SPACE.has(byte)) continue;
    if (byte === 122 && !digits) { flush(4); continue; }
    if (byte < 33 || byte > 117) throw damaged();
    value = value * 85 + byte - 33;
    if (++digits === 5) flush(4);
  }
  if (digits > 1) { const count = digits - 1; for (; digits < 5; digits++) value = value * 85 + 84; flush(count); }
  return out.done();
}
function runLength(bytes: Uint8Array, limit: number) {
  const out = new Output(limit);
  for (let at = 0; at < bytes.length && bytes[at] !== 128;) {
    const count = bytes[at++];
    if (count < 128) for (const end = Math.min(bytes.length, at + count + 1); at < end; at++) out.add(bytes[at]);
    else if (at < bytes.length) { for (let i = 0; i < 257 - count; i++) out.add(bytes[at]); at++; }
  }
  return out.done();
}
function lzw(bytes: Uint8Array, limit: number, setting: PDFObject | undefined) {
  const out = new Output(limit), change = setting instanceof PDFDict ? setting.lookup(key("EarlyChange")) : undefined, early = change instanceof PDFNumber ? change.asNumber() : 1;
  // Every entry is the output of an earlier step and the byte after it.
  const starts = new Uint32Array(4097), lengths = new Uint32Array(4097);
  let size = 258, width = 9, held = 0, bits = 0, last: { start: number; length: number } | undefined;
  for (const byte of bytes) {
    held = (held << 8 | byte) & 0xffffff; bits += 8;
    if (bits < width) continue;
    bits -= width;
    const code = held >> bits & (1 << width) - 1;
    if (code === 257) break;
    if (code === 256) { size = 258; width = 9; last = undefined; continue; }
    const start = out.length;
    if (code < 256) out.add(code);
    else {
      if (!last || code > size || (code === size && size >= 4096)) throw damaged();
      const from = code === size ? last.start : starts[code], length = code === size ? last.length + 1 : lengths[code];
      for (let i = 0; i < length; i++) out.add(out.at(from + i));
    }
    if (last && size < 4096) { starts[size] = last.start; lengths[size] = last.length + 1; size++; }
    last = { start, length: out.length - start };
    width = size + early >= 2048 ? 12 : size + early >= 1024 ? 11 : size + early >= 512 ? 10 : 9;
  }
  return out.done();
}
function unpredict(bytes: Uint8Array, setting: PDFDict) {
  const read = (name: string, otherwise: number) => { const value = setting.lookup(key(name)); return value instanceof PDFNumber ? value.asNumber() : otherwise; };
  const predictor = read("Predictor", 1), size = read("Colors", 1) * read("BitsPerComponent", 8) / 8, width = read("Columns", 1) * size;
  if (predictor <= 1) return bytes;
  if (predictor < 10 || !Number.isInteger(size) || !Number.isInteger(width) || size < 1 || width < 1 || width > 1e6) throw damaged();
  const rows = Math.ceil(bytes.length / (width + 1)), out = new Uint8Array(rows * width);
  for (let row = 0; row < rows; row++) {
    const kind = bytes[row * (width + 1)], start = row * width;
    if (kind > 4) throw damaged();
    for (let i = 0; i < width; i++) {
      const left = i >= size ? out[start + i - size] : 0, up = row ? out[start + i - width] : 0, corner = row && i >= size ? out[start + i - width - size] : 0;
      const guess = left + up - corner, [a, b, c] = [left, up, corner].map(value => Math.abs(guess - value));
      out[start + i] = (bytes[row * (width + 1) + 1 + i] ?? 0) + [0, left, up, (left + up) >> 1, a <= b && a <= c ? left : b <= c ? up : corner][kind];
    }
  }
  return out;
}

class Parser {
  /** False once something is written in a way that readers could take differently. */
  plain = true;
  constructor(readonly bytes: Uint8Array, readonly context: PDFContext, public at = 0, private readonly length?: (ref: PDFRef) => number | undefined, private readonly budget = { values: MAX_VALUES }) {}
  skip() {
    for (; this.at < this.bytes.length; this.at++) {
      if (this.bytes[this.at] === 37) { this.plain = false; while (this.at + 1 < this.bytes.length && this.bytes[this.at + 1] !== 10 && this.bytes[this.at + 1] !== 13) this.at++; }
      else if (!SPACE.has(this.bytes[this.at])) return;
    }
  }
  word() {
    this.skip();
    const start = this.at;
    while (regular(this.bytes[this.at])) this.at++;
    return latin(this.bytes.subarray(start, this.at));
  }
  /** Reads the word if it comes next, and otherwise stays in place. */
  next(expected: string) {
    const start = this.at;
    if (this.word() === expected) return true;
    this.at = start;
    return false;
  }
  integer() {
    const word = this.word();
    if (!/^\d{1,10}$/.test(word)) throw damaged();
    return Number(word);
  }
  header(num?: number, gen?: number) {
    this.skip();
    const start = this.at, found = this.integer(), version = this.integer();
    if (!/^\d+ \d+ obj/.test(latin(this.bytes.subarray(start, start + 24)))) this.plain = false;
    if (this.word() !== "obj" || (num !== undefined && (found !== num || version !== gen))) throw damaged();
    return found;
  }
  value(depth = 0): PDFObject {
    if (depth > MAX_DEPTH) throw damaged();
    if (--this.budget.values < 0) throw new PdfRefused("complex");
    this.skip();
    const byte = this.bytes[this.at];
    if (byte === 47) return this.name();
    if (byte === 40) return this.string();
    if (byte === 91) return this.list(depth);
    if (byte === 60) return this.bytes[this.at + 1] === 60 ? this.dict(depth) : this.hex();
    const word = this.word();
    if (word === "true" || word === "false") return word === "true" ? PDFBool.True : PDFBool.False;
    if (word === "null") return PDFNull;
    if (/^\d{1,25}$/.test(word)) {
      const after = this.at, gen = this.word();
      // macOS can write a page number far beyond any file. There is nothing there.
      if (/^\d{1,5}$/.test(gen) && this.word() === "R") return word.length > 10 ? PDFNull : PDFRef.of(Number(word), Number(gen));
      this.at = after;
    }
    if (word.length > 64) throw damaged();
    // Viewers skip a doubled sign and a dash inside a number.
    const number = /^([+-]?)-?(\d*\.?[\d-]*)$/.exec(word);
    if (!number || !/\d/.test(number[2])) throw damaged();
    if (!/^[+-]?(?:\d+\.?\d*|\.\d+)$/.test(word)) this.plain = false;
    const amount = Number(number[2].replace(/-/g, ""));
    if (!Number.isFinite(amount)) throw damaged();
    return PDFNumber.of(word.startsWith("-") ? -amount : amount);
  }
  private name() {
    this.at++;
    const start = this.at;
    while (regular(this.bytes[this.at])) this.at++;
    // pdf-lib only understands escapes in capital letters.
    return PDFName.of(latin(this.bytes.subarray(start, this.at)).replace(/#[0-9a-f]{2}/gi, escape => escape.toUpperCase()));
  }
  private string() {
    const start = ++this.at;
    for (let level = 1; this.at < this.bytes.length; this.at++) {
      const byte = this.bytes[this.at];
      if (byte === 92) this.at++;
      else if (byte === 40) level++;
      else if (byte === 41 && --level === 0) return PDFString.of(latin(this.bytes.subarray(start, this.at++)));
    }
    throw damaged();
  }
  private hex() {
    const start = ++this.at;
    while (this.at < this.bytes.length && this.bytes[this.at] !== 62) this.at++;
    const digits = latin(this.bytes.subarray(start, this.at++)).replace(/[\0\t\n\f\r ]/g, "");
    if (this.at > this.bytes.length || /[^0-9a-f]/i.test(digits)) throw damaged();
    return PDFHexString.of(digits);
  }
  private list(depth: number) {
    this.at++;
    const list = PDFArray.withContext(this.context);
    for (this.skip(); this.bytes[this.at] !== 93; this.skip()) list.push(this.value(depth + 1));
    this.at++;
    return list;
  }
  dict(depth = 0): PDFDict {
    this.skip();
    if (this.bytes[this.at] !== 60 || this.bytes[this.at + 1] !== 60) throw damaged();
    this.at += 2;
    const map = new Map<PDFName, PDFObject>();
    for (this.skip(); this.bytes[this.at] !== 62; this.skip()) {
      if (this.bytes[this.at] !== 47) throw damaged();
      const name = this.name();
      if (map.has(name)) this.plain = false;
      map.set(name, this.value(depth + 1));
    }
    if (this.bytes[this.at + 1] !== 62) throw damaged();
    this.at += 2;
    const type = map.get(key("Type")), kind = type === key("Catalog") ? PDFCatalog : type === key("Pages") ? PDFPageTree : type === key("Page") ? PDFPageLeaf : PDFDict;
    return kind.fromMapWithContext(map, this.context);
  }
  /** An object of its own, which may be a stream. `tidy` is false where a viewer has to repair. */
  object(): { value: PDFObject; tidy: boolean } {
    const value = this.value();
    if (value instanceof PDFRef) throw damaged();
    let tidy = true;
    if (value instanceof PDFDict && this.next("stream")) {
      while (this.bytes[this.at] === 32 || this.bytes[this.at] === 9) this.at++;
      if (this.bytes[this.at] === 13) this.at += this.bytes[this.at + 1] === 10 ? 2 : 1; else if (this.bytes[this.at] === 10) this.at++; else throw damaged();
      // Short names are for images inside a page. Elsewhere /F names another file.
      const short = value.get(key("F"));
      if (value.has(key("DP")) || short instanceof PDFName || short instanceof PDFArray || short instanceof PDFRef) throw damaged();
      const start = this.at, stated = value.get(key("Length")), length = stated instanceof PDFRef ? this.length?.(stated) : stated instanceof PDFNumber ? stated.asNumber() : undefined;
      let end = length !== undefined && Number.isInteger(length) && length >= 0 ? start + length : this.bytes.length + 1;
      const ends = () => { this.at = end; while (SPACE.has(this.bytes[this.at])) this.at++; return latin(this.bytes.subarray(this.at, this.at + 9)) === "endstream"; };
      if (end > this.bytes.length || !ends()) {
        tidy = false;
        end = Buffer.from(this.bytes.buffer, this.bytes.byteOffset, this.bytes.byteLength).indexOf("endstream", start, "latin1");
        if (end < 0) throw damaged();
        this.at = end;
      }
      this.at += 9;
      return { value: PDFRawStream.of(value, this.bytes.slice(start, end)), tidy: this.next("endobj") && tidy };
    }
    return { value, tidy: this.next("endobj") };
  }
}

const indexKeys = new Set(["Root", "Info", "ID", "Encrypt", "W", "Index", "Length", "Filter", "DecodeParms", "Extends"].map(key));
/** False when an index carries anything of its own besides simple values. */
const onlyIndex = (dict: PDFDict) => dict.entries().every(([name, value]) => indexKeys.has(name) || !(value instanceof PDFDict || value instanceof PDFArray || value instanceof PDFRef));

/** True when none of these entries sends the reader to another object. */
function direct(dict: PDFDict, names: string[]) {
  const look = names.map(name => dict.get(key(name)));
  for (let value = look.pop(); value || look.length; value = look.pop()) {
    if (value instanceof PDFRef) return false;
    if (value instanceof PDFDict) look.push(...value.values()); else if (value instanceof PDFArray) look.push(...value.asArray());
  }
  return true;
}

type Entry = { kind: "free" } | { kind: "plain"; offset: number; gen: number } | { kind: "packed"; holder: number; index: number };
type Span = [start: number, end: number];

export type PdfReading = {
  pdf: PDFDocument;
  /** False when the file holds more than a viewer reads, such as earlier versions of a page. */
  exact: boolean;
  unpacker: Unpacker;
};
export function readPdf(upload: Uint8Array): PdfReading {
  const begins = Buffer.from(upload.buffer, upload.byteOffset, Math.min(upload.length, 1024)).indexOf("%PDF-", 0, "latin1");
  if (begins < 0) throw damaged();
  const bytes = upload.subarray(begins), source = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength), version = /^%PDF-(\d)\.(\d)/.exec(source.toString("latin1", 0, 8));
  if (!version) throw damaged();
  const context = PDFContext.create(), unpacker = new Unpacker(), entries = new Map<number, Entry>(), spans: Span[] = [], budget = { values: MAX_VALUES };
  let exact = begins === 0;
  context.header = PDFHeader.forVersion(Number(version[1]), Number(version[2]));

  // The index: tables and streams, the newest first. The first entry for a number counts.
  const tail = source.lastIndexOf("startxref");
  if (tail < 0) throw damaged();
  const start = /^startxref[\0\t\n\f\r ]+(\d{1,10})(?!\S)/.exec(source.toString("latin1", tail, tail + 64));
  if (!start) throw damaged();
  const first = Number(start[1]), queue = [first], visited = new Set<number>();
  let trailer: PDFDict | undefined;
  const enter = (num: number, entry: Entry) => {
    if (!entries.has(num)) entries.set(num, entry);
    if (entries.size > MAX_OBJECTS) throw new PdfRefused("complex");
  };
  const numberIn = (dict: PDFDict, name: string) => { const value = dict.get(key(name)); if (value === undefined) return undefined; if (!(value instanceof PDFNumber) || !Number.isInteger(value.asNumber()) || value.asNumber() < 0) throw damaged(); return value.asNumber(); };
  for (let offset = queue.shift(); offset !== undefined; offset = queue.shift()) {
    if (visited.has(offset)) continue;
    visited.add(offset);
    if (offset >= bytes.length || visited.size > 1000) throw damaged();
    const parser = new Parser(bytes, context, offset, undefined, budget);
    parser.skip();
    const start = parser.at;
    let dict: PDFDict;
    if (parser.next("xref")) {
      while (!parser.next("trailer")) {
        let from = parser.integer();
        const count = parser.integer();
        for (let i = 0; i < count; i++) {
          const place = parser.integer(), gen = parser.integer(), kind = parser.word();
          if (!/^\d{10} \d{5} [nf]$/.test(source.toString("latin1", parser.at - 18, parser.at))) parser.plain = false;
          if (kind !== "n" && kind !== "f") throw damaged();
          // Some programs number the first, unused entry 1 instead of 0. Viewers allow for that.
          if (i === 0 && kind === "f" && from === 1) from = 0;
          enter(from + i, kind === "f" || !place ? { kind: "free" } : { kind: "plain", offset: place, gen });
        }
      }
      dict = parser.dict();
      const also = numberIn(dict, "XRefStm");
      if (also !== undefined) queue.push(also);
      spans.push([start, parser.at]);
    } else {
      parser.header();
      const { value, tidy } = parser.object();
      if (!(value instanceof PDFRawStream)) throw damaged();
      dict = value.dict; exact &&= tidy;
      if (!direct(dict, ["Type", "Filter", "DecodeParms", "W", "Index", "Size", "Prev"])) throw damaged();
      const data = unpacker.unpack(dict, value.contents), widths = dict.get(key("W")), index = dict.get(key("Index"));
      const list = (array: unknown) => array instanceof PDFArray ? array.asArray().map(item => { if (!(item instanceof PDFNumber) || !Number.isInteger(item.asNumber()) || item.asNumber() < 0) throw damaged(); return item.asNumber(); }) : undefined;
      const [a, b, c] = list(widths) ?? [], ranges = list(index) ?? [0, numberIn(dict, "Size") ?? 0], row = a + b + c;
      if (!(row > 0) || Math.max(a, c) > 4 || b > 7 || ranges.length % 2) throw damaged();
      const field = (from: number, width: number) => { let value = 0; for (let i = 0; i < width; i++) value = value * 256 + data[from + i]; return value; };
      let at = 0;
      for (let r = 0; r < ranges.length; r += 2) for (let i = 0; i < ranges[r + 1]; i++, at += row) {
        if (at + row > data.length) throw damaged();
        const kind = a ? field(at, a) : 1, second = field(at + a, b), third = field(at + a + b, c);
        if (kind > 2) throw damaged();
        enter(ranges[r] + i, kind === 0 || !second ? { kind: "free" } : kind === 1 ? { kind: "plain", offset: second, gen: third } : { kind: "packed", holder: second, index: third });
      }
      spans.push([start, parser.at]);
    }
    if (!parser.plain || !onlyIndex(dict)) exact = false;
    if (dict.has(key("Encrypt"))) throw new PdfRefused("password");
    trailer ??= dict;
    const previous = numberIn(dict, "Prev");
    if (previous) queue.push(previous); else if (previous === 0) exact = false;
  }
  if (!trailer || (entries.get(0) ?? { kind: "free" }).kind !== "free") throw damaged();

  // The objects themselves.
  const values = new Map<number, PDFObject>(), loading = new Set<number>(), broken = new Set<number>(), holders = new Map<number, { nums: number[]; offsets: number[]; data: Uint8Array }>();
  const refOf = (num: number) => { const entry = entries.get(num); return PDFRef.of(num, entry?.kind === "plain" ? entry.gen : 0); };
  const load = (num: number): PDFObject | undefined => {
    const entry = entries.get(num), known = values.get(num);
    if (known || !entry || entry.kind === "free") return known;
    if (loading.has(num)) throw damaged();
    loading.add(num);
    let value: PDFObject;
    if (entry.kind === "plain") {
      const parser = new Parser(bytes, context, entry.offset, length, budget);
      parser.skip();
      const start = parser.at;
      parser.header(num, entry.gen);
      const object = parser.object();
      value = object.value;
      if (!object.tidy || !parser.plain) exact = false;
      spans.push([start, parser.at]);
    } else {
      if (entries.get(entry.holder)?.kind !== "plain") throw damaged();
      let holder = holders.get(entry.holder);
      if (!holder) {
        const stream = load(entry.holder);
        if (!(stream instanceof PDFRawStream)) throw damaged();
        if (stream.dict.get(key("Type")) !== key("ObjStm") || !direct(stream.dict, ["Filter", "DecodeParms", "N", "First"])) throw damaged();
        const count = numberIn(stream.dict, "N") ?? -1, from = numberIn(stream.dict, "First") ?? -1, data = unpacker.unpack(stream.dict, stream.contents), list = new Parser(data, context);
        if (count < 0 || from < 0 || count > MAX_OBJECTS) throw damaged();
        holder = { nums: [], offsets: [], data };
        for (let i = 0; i < count; i++) { holder.nums.push(list.integer()); holder.offsets.push(from + list.integer()); }
        if (holder.offsets.some((offset, i) => offset > data.length || (i > 0 && offset <= holder!.offsets[i - 1]))) throw damaged();
        if (!list.plain || !data.subarray(list.at, holder.offsets[0]).every(byte => SPACE.has(byte))) exact = false;
        // Something in here that the index does not mention is an earlier version, or hidden.
        if (holder.nums.some((inside, i) => { const other = entries.get(inside); return other?.kind !== "packed" || other.holder !== entry.holder || other.index !== i; })) exact = false;
        holders.set(entry.holder, holder);
      }
      const { data, nums, offsets } = holder;
      if (nums[entry.index] !== num) throw damaged();
      const parser = new Parser(data, context, offsets[entry.index], undefined, budget);
      value = parser.value();
      if (value instanceof PDFRef) throw damaged();
      // Viewers stop where the next object starts.
      const next = offsets[entry.index + 1] ?? data.length;
      if (parser.at > next) throw damaged();
      const end = parser.at;
      if (!parser.plain || !data.subarray(end, next).every(byte => SPACE.has(byte))) exact = false;
    }
    loading.delete(num);
    values.set(num, value);
    return value;
  };
  function length(ref: PDFRef) { const value = refOf(ref.objectNumber) === ref ? load(ref.objectNumber) : undefined; return value instanceof PDFNumber ? value.asNumber() : undefined; }
  for (const num of entries.keys()) {
    try { const value = load(num); if (value) context.assign(refOf(num), value); }
    catch (error) { if (!(error instanceof PdfRefused) || error.reason !== "damaged") throw error; broken.add(num); }
  }

  // The containers of packed objects and the index itself are how the file was written, not
  // part of the document. Any that no viewer opens were not looked into.
  for (const [num, value] of values) {
    const entry = entries.get(num), type = value instanceof PDFRawStream && value.dict.lookup(key("Type"));
    if (holders.has(num) || (entry?.kind === "plain" && visited.has(entry.offset))) {
      context.delete(refOf(num));
      if (!(value instanceof PDFRawStream) || !onlyIndex(value.dict)) exact = false;
    } else if (type === key("ObjStm") || type === key("XRef")) exact = false;
  }

  // An index can name objects that are not there. That only matters when the document uses them.
  for (const name of ["Root", "Info", "ID"] as const) { const value = trailer.get(key(name)); if (value) context.trailerInfo[name] = value; }
  const seen = new Set<PDFObject>(), look = Object.values(context.trailerInfo) as PDFObject[];
  for (let value = look.pop(); value; value = look.pop()) {
    if (seen.has(value)) continue;
    seen.add(value);
    if (value instanceof PDFRef) {
      const entry = entries.get(value.objectNumber);
      if (broken.has(value.objectNumber) || (entry && entry.kind !== "free" && refOf(value.objectNumber) !== value)) throw damaged();
      const target = context.lookup(value);
      if (target) look.push(target);
    } else {
      const inside = value instanceof PDFStream ? value.dict : value;
      if (inside instanceof PDFDict) for (const item of inside.values()) look.push(item);
      else if (inside instanceof PDFArray) for (const item of inside.asArray()) look.push(item);
    }
  }
  if (broken.size) exact = false;
  if (!(context.lookup(context.trailerInfo.Root) instanceof PDFCatalog)) throw damaged();
  const Document = PDFDocument as unknown as new (context: PDFContext, ignoreEncryption: boolean, updateMetadata: boolean) => PDFDocument;
  const pdf = new Document(context, false, false);
  if (fastView(bytes, source, context, first)) exact = false;
  return { pdf, exact: exact && covered(bytes, source, spans), unpacker };
}

// Files made for viewing while they load say at the start where the index is and which page is
// first. Viewers believe that. The prepared copy is written without it.
function fastView(bytes: Uint8Array, source: Buffer, context: PDFContext, first: number) {
  let start: PDFDict;
  try { const parser = new Parser(bytes, context); parser.header(); start = parser.dict(); } catch { return false; }
  if (!start.has(key("Linearized"))) return false;
  const length = start.lookup(key("L"));
  if (!(length instanceof PDFNumber) || length.asNumber() !== bytes.length) return true;
  let at = source.indexOf("endobj", 0, "latin1") + 6;
  while (SPACE.has(bytes[at])) at++;
  const index = new Parser(bytes, context, first);
  index.skip();
  if (index.at !== at) throw damaged();
  return true;
}

// True when objects and index together make up the whole file, and nothing in it could be taken
// for another object by a viewer that repairs files.
function covered(bytes: Uint8Array, source: Buffer, spans: Span[]) {
  // An index that is itself an object was noted twice.
  const parts = [...new Map(spans)].sort((a, b) => a[0] - b[0]);
  let at = /^%PDF-\d\.\d[\r\n]+(?:%[^\r\n]{0,40}[\r\n]+)?/.exec(source.toString("latin1", 0, 80))?.[0].length ?? 0;
  const between = (end: number) => end - at < 1000 && /^(?:[\0\t\n\f\r ]|startxref\s+\d+\s+%%EOF(?!\S))*$/.test(source.toString("latin1", at, end));
  for (const [start, end] of parts) {
    if (start < at || !between(start)) return false;
    at = end;
  }
  const count = (pattern: RegExp) => { let found = 0; for (const _ of source.toString("latin1").matchAll(pattern)) found++; return found; };
  const tables = parts.filter(([start]) => bytes[start] === 120).length;
  return at < bytes.length && between(bytes.length) && count(/\d\s+obj(?![a-z])/g) === parts.length - tables && count(/trailer/g) === tables;
}

/** The pages in the order viewers show them. Refuses page lists that viewers read differently. */
export function pageRefs(pdf: PDFDocument, limit = Infinity) {
  const { context, catalog } = pdf, pages: PDFRef[] = [], seen = new Set<PDFObject>();
  const visit = (ref: PDFObject | undefined, parent: PDFDict | undefined, depth: number) => {
    const node = context.lookup(ref);
    if (!(ref instanceof PDFRef) || !(node instanceof PDFPageLeaf || node instanceof PDFPageTree) || seen.has(node) || depth > 50 || node.lookup(key("Parent")) !== parent) throw damaged();
    seen.add(node);
    if (node instanceof PDFPageLeaf) { if (node.has(key("Kids"))) throw damaged(); pages.push(ref); if (pages.length > limit) throw new PdfRefused("pages"); return; }
    const kids = node.lookup(key("Kids")), before = pages.length;
    if (!(kids instanceof PDFArray) || seen.size > 10_000) throw damaged();
    for (const kid of kids.asArray()) visit(kid, node, depth + 1);
    const count = node.lookup(key("Count"));
    if (!(count instanceof PDFNumber) || count.asNumber() !== pages.length - before) throw damaged();
  };
  visit(catalog.get(key("Pages")), undefined, 0);
  return pages;
}

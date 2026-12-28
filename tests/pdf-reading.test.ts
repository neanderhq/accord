import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { deflateSync } from "node:zlib";
import { flatten, preparePdf } from "../server/pdf";
import type { Field } from "../lib/model";
import { paintedPages, pdfTextItems } from "./helpers/signing-pdf";

// Files written by hand, because no ordinary program makes them. What a viewer shows for the
// upload, for the prepared file and for the signed file has to be the same.
type Objects = Record<number, string>;
const stream = (content: string, entries = "") => `<< /Length ${content.length} ${entries}>>\nstream\n${content}\nendstream`;
const says = (words: string) => `BT /F1 18 Tf 60 700 Td (${words}) Tj ET`;
const basic = (change: Objects = {}, { catalog = "", page = "", content = says("Price 100") } = {}): Objects => ({
  1: `<< /Type /Catalog /Pages 2 0 R ${catalog}>>`, 2: "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
  3: `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 800] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> ${page}>>`,
  4: stream(content), 5: "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>", ...change,
});
function written(objects: Objects, { extra = "", places = (_body: string): Record<number, number> => ({}), last = "" } = {}) {
  const at: Record<number, number> = {};
  let body = "%PDF-1.7\n%\xe2\xe3\xcf\xd3\n";
  for (const [number, value] of Object.entries(objects)) { at[Number(number)] = body.length; body += `${number} 0 obj\n${value}\nendobj\n`; }
  body += extra; Object.assign(at, places(body));
  const count = Math.max(...Object.keys(at).map(Number)) + 1;
  const rows = Array.from({ length: count - 1 }, (_, i) => at[i + 1] === undefined ? "0000000000 00000 f \n" : `${String(at[i + 1]).padStart(10, "0")} 00000 n \n`);
  return Buffer.from(`${body}xref\n0 ${count}\n0000000000 65535 f \n${rows.join("")}trailer\n<< /Size ${count} /Root 1 0 R >>\n${last}startxref\n${body.length}\n%%EOF\n`, "latin1");
}
const words = async (bytes: Uint8Array) => (await pdfTextItems(bytes)).map(item => item.text).join(" ");
const refused = (bytes: Uint8Array, reason: RegExp) => assert.rejects(preparePdf(bytes, "File.pdf"), (error: Error) => reason.test(error.message));
const damaged = /is damaged or not a PDF/, script = /contains a script/, tooMuch = /too much on its pages/;
async function same(bytes: Buffer, unchanged?: boolean) {
  const prepared = await preparePdf(bytes), signed = await flatten(prepared.bytes, [], {}), [a, b, c] = await Promise.all([bytes, prepared.bytes, signed].map(paintedPages));
  if (unchanged !== undefined) assert.equal(prepared.converter === "", unchanged);
  for (const [i, page] of a.entries()) for (const other of [b[i], c[i]]) assert.ok(Buffer.from(page.data).equals(Buffer.from(other.data)), "every version looks the same");
  assert.equal(b.length, a.length); assert.equal(c.length, a.length);
  return { prepared, signed };
}
const compressed = (content: Uint8Array | string, entries = "") => { const data = deflateSync(content).toString("latin1"); return `<< /Length ${data.length} /Filter /FlateDecode ${entries}>>\nstream\n${data}\nendstream`; };

test("the signed file has the content the viewer shows, not another version inside the same file", async () => {
  const other = { 6: "<< /Type /Catalog /Pages 7 0 R >>", 7: "<< /Type /Pages /Kids [8 0 R] /Count 1 >>", 8: "<< /Type /Page /Parent 7 0 R /MediaBox [0 0 600 800] /Contents 9 0 R /Resources << /Font << /F1 5 0 R >> >> >>", 9: stream(says("Price 999999")) };
  for (const file of [
    written(basic(other), { last: "trailer\n<< /Size 10 /Root 6 0 R >>\n" }),
    written(basic(), { extra: `4 0 obj\n${stream(says("Price 999999"))}\nendobj\n` }),
  ]) {
    const { prepared, signed } = await same(file, false);
    assert.equal(await words(file), "Price 100"); assert.equal(await words(signed), "Price 100");
    assert.ok(!prepared.bytes.includes("999999"), "the other version is not passed on");
  }
  const content = `${says("Price 100")}\n/Span << /T (\nendstream\n) >> BDC EMC\n${says("plus 5000 monthly")}`;
  const { signed } = await same(written(basic({ 4: `<< /Length 6 0 R >>\nstream\n${content}\nendstream`, 6: String(content.length) })), true);
  assert.equal(await words(signed), "Price 100 plus 5000 monthly");
});
test("a script is found where only a viewer that follows the index would find it", async () => {
  const hidden = "<< /Type /Catalog /Pages 2 0 R /OpenAction << /S /JavaScript /JS (app.alert\\(1\\)) >> >>";
  for (const header of ["1 0 obj", "1%x\n0 obj", "1\0 0 obj", "1          0 obj"]) {
    const content = `${says("Price 100")}\n%\n${header}\n${hidden}\nendobj\n`;
    await refused(written(basic({}, { content }), { places: body => ({ 1: body.indexOf(content) + content.indexOf(header) }) }), script);
  }
  await refused(written(basic({}, { catalog: "/#4fpenAction << /S /#4aavaScript /#4aS (app.alert\\(1\\)) >> " })), script);
  await refused(written(basic({ 6: "<< /Type /Annot /Subtype /Link /Rect [0 0 9 9] /A << /S /#4caunch /F (x.exe) >> >>" }, { page: "/A#6enots [6 0 R] " })), /opens another program/);
  await refused(written(basic({ 6: "7 0 R", 7: "<< /S /JavaScript /JS (1) >>" }, { catalog: "/OpenAction 6 0 R " })), /damaged|script/);
  // The second of two equal entries counts; the first must not stay in the file.
  const twice = await preparePdf(written(basic({}, { catalog: "/OpenAction << /S /JavaScript /JS (app.alert\\(1\\)) >> /OpenAction [3 0 R /Fit] " })));
  assert.ok(!twice.bytes.includes("JavaScript")); assert.notEqual(twice.converter, "");
  // Packed objects that nothing refers to.
  const unused = await preparePdf(written(basic({ 6: compressed("9 0 << /S /JavaScript /JS (1) >>", "/Type /ObjStm /N 1 /First 4 ") })));
  assert.notEqual(unused.converter, ""); assert.ok(!unused.bytes.includes("ObjStm") || !unused.bytes.includes(deflateSync("9 0 << /S /JavaScript /JS (1) >>")));
  const index = await preparePdf(Buffer.from(written(basic()).toString("latin1").replace("/Root 1 0 R", "/Root 1 0 R /Any << /S /JavaScript /JS (1) >>"), "latin1"));
  assert.notEqual(index.converter, ""); assert.ok(!index.bytes.includes("JavaScript"));
  await refused(written(basic({ 6: stream("x", "/F (other.pdf) ") })), /other files/);
});
test("every page the viewer shows is checked, and page lists it could read differently are refused", async () => {
  const pages = "<< /Type /Pages /Kids [6 0 R 3 0 R] /Count 2 >>", hidden = "/Parent 2 0 R /MediaBox [0 0 600 800] /Annots [<< /Subtype /Link /Rect [0 0 9 9] /A << /S /SubmitForm /F (https://example.com) >> >>] >>";
  for (const type of ["", "/Type 8 0 R "]) await refused(written(basic({ 2: pages, 6: `<< ${type}${hidden}`, 8: "/Page" })), damaged);
  await refused(written(basic({ 2: "<< /Type /Pages /Kids [3 0 R] /Count 5 >>" })), damaged);
  await refused(written(basic({ 2: "<< /Type /Pages /Kids [3 0 R 3 0 R] /Count 2 >>" })), damaged);
});
test("small files that unpack or branch into something huge are answered at once", async () => {
  const branches = (count: number, end: string, node: (next: string) => string, first: Objects) => { const objects = { ...first }; for (let i = 0; i < count; i++) objects[10 + i] = i === count - 1 ? end : node(`${11 + i} 0 R`); return objects; };
  const mark = (entries: string, page = "/Annots [6 0 R] ") => written(basic({ 6: `<< /Type /Annot ${entries} >>`, 7: stream("0 0 9 9 re f", "/Type /XObject /Subtype /Form /BBox [0 0 9 9] ") }, { page }));
  const files: [string, Buffer, RegExp][] = [
    ["fields", written(branches(30, "<< /FT /Tx /T (x) >>", next => `<< /T (a) /Kids [${next} ${next}] >>`, basic({}, { catalog: "/AcroForm << /Fields [10 0 R] >> " }))), damaged],
    ["pages", written(branches(34, "<< /Type /Pages /Kids [] /Count 0 >>", next => `<< /Type /Pages /Count 0 /Kids [${next} ${next}] >>`, basic({ 2: "<< /Type /Pages /Kids [10 0 R] /Count 0 >>" }))), damaged],
    ["page content", written(basic({ 4: compressed(Buffer.alloc(150_000_000, " ")) })), tooMuch],
    ["wave", mark("/Subtype /Squiggly /C [1 0 0] /Rect [0 0 20000000 8]"), /can’t be shown exactly/],
    ["note", mark(`/Subtype /FreeText /DA (0 g /Helv 12 Tf) /Rect [0 0 9000 9000] /Contents (${"a ".repeat(60_000)})`), tooMuch],
    ["marks", mark("/Subtype /Stamp /Rect [60 500 260 540] /AP << /N 7 0 R >>", `/Annots [${"6 0 R ".repeat(50_000)}] `), tooMuch],
    ["page states", written(basic({ 4: compressed(Buffer.alloc(60_000_000, "Q ")) })), tooMuch],
    ["page letters", written(basic({ 4: `<< /Length ${deflateSync(Buffer.alloc(20_000_000, "z")).length} /Filter [/FlateDecode /ASCII85Decode] >>\nstream\n${deflateSync(Buffer.alloc(20_000_000, "z")).toString("latin1")}\nendstream` })), tooMuch],
    ["long number", written(basic({ 6: `[${"1".repeat(400_000)}x]` }, { page: "/Extra 6 0 R " })), damaged],
    ["long note style", mark(`/Subtype /FreeText /DA (${"1".repeat(400_000)}) /Rect [0 0 90 90] /Contents (a)`), tooMuch],
    ["long field style", written(basic({ 6: `<< /Type /Annot /Subtype /Widget /FT /Tx /T (a) /V (b) /Rect [0 0 90 90] /DA (/${"1".repeat(400_000)}) >>` }, { catalog: "/AcroForm << /Fields [6 0 R] >> ", page: "/Annots [6 0 R] " })), tooMuch],
    ["nesting", written(basic({ 6: "[".repeat(100_000) }, { page: "/Extra 6 0 R " })), damaged],
  ];
  for (const [name, file, reason] of files) { const start = performance.now(); await refused(file, reason); assert.ok(performance.now() - start < 5000, `${name}: ${Math.round(performance.now() - start)} ms`); }
  const entries = compressed("abc", "/Type /XRef /Size 1000000000 /W [1 1 1] /Root 1 0 R "), text = written(basic({ 6: entries })).toString("latin1");
  await refused(Buffer.from(text.replace(/startxref\n\d+/, `startxref\n${text.indexOf("6 0 obj")}`), "latin1"), damaged);
});
test("what a page leaves open does not move, shrink or hide a signature", async () => {
  const field: Field = { id: randomUUID(), documentId: randomUUID(), recipientId: randomUUID(), type: "name", page: 0, x: 60, y: 60, width: 160, height: 24, required: true };
  const place = async (content: string, catalog = "", more: Objects = {}) => {
    const { prepared } = await same(written(basic(more, { content, catalog })));
    return (await pdfTextItems(await flatten(prepared.bytes, [field], { [field.id]: "Avery Morgan" }))).find(item => item.text === "Avery Morgan");
  };
  const usual = await place(`q 0.5 0 0 0.5 0 0 cm ${says("Price 100")} Q`);
  assert.ok(usual);
  for (const content of [`Q 0.5 0 0 0.5 0 0 cm ${says("Price 100")}`, `q 0.5 0 0 0.5 0 0 cm ${says("Price 100")}`, `q q 2 0 0 2 0 0 cm /Q << /T (Q \\) Q) /U <51> >> BDC EMC % Q\n${says("a")} Q`]) assert.deepEqual(await place(content), usual);
});
test("marks keep their layer, their label and their tick", async () => {
  const mark = (entries: string, more: Objects = {}, catalog = "") => written(basic({ 6: `<< /Type /Annot /Rect [60 500 260 540] ${entries} >>`, ...more }, { catalog, page: "/Annots [6 0 R] " }));
  const look = { 7: stream("1 1 0 rg 0 0 200 40 re f", "/Type /XObject /Subtype /Form /BBox [0 0 200 40] ") }, form = "/AcroForm << /Fields [6 0 R] /NeedAppearances true /DA (/Helv 12 Tf 0 g) /DR << /Font << /Helv 5 0 R >> >> >> ";
  const layer = { 8: "<< /Type /OCG /Name (Draft) >>" }, off = "/OCProperties << /OCGs [8 0 R] /D << /OFF [8 0 R] >> >> ";
  await same(mark("/Subtype /Square /C [1 0 0] /OC 8 0 R", layer, off));
  await same(mark("/Subtype /Stamp /OC 8 0 R /AP << /N 7 0 R >>", { ...layer, ...look }, off));
  await same(mark("/Subtype /Link /A << /S /URI /URI (https://example.com) >> /OC 8 0 R /AP << /N 7 0 R >>", { ...layer, ...look }, off));
  await same(written(basic({ 6: "<< /Type /Annot /Subtype /Stamp /Rect [60 500 260 540] /OC 8 0 R /AP << /N 7 0 R >> >>", 9: "<< /Type /Annot /Subtype /Stamp /Rect [60 300 260 340] /AP << /N 7 0 R >> >>", ...layer, ...look }, { catalog: off, page: "/Annots [6 0 R 9 0 R] " })));
  await same(mark("/Subtype /Widget /FT /Btn /T (c) /V /Yes /AP << /N << /Yes 7 0 R >> >>", look, form.replace("/NeedAppearances true ", "")));
  const choice = await preparePdf(mark("/Subtype /Widget /FT /Ch /Ff 131072 /T (c) /V (US) /Opt [[(US) (United States)]] /DA (/Helv 12 Tf 0 g)", {}, form));
  assert.equal(await words(choice.bytes), "Price 100 United States");
  for (const note of ["/Subtype /Stamp /RC (<p>Check this</p>)", "/Subtype /Popup /Contents (Check this)"]) assert.match((await preparePdf(mark(`${note} /AP << /N 7 0 R >>`, look))).converter, /\+notes/);
});
// A file with an index stream and one packed object.
function packed(content: string, { offsets = "6 0 ", entries = "", index = "/Index [0 9] ", tail = "" } = {}) {
  const objects: Objects = { ...basic({}, { catalog: "/OpenAction 6 0 R " }), 7: stream(offsets + content, `/Type /ObjStm /N ${offsets.trim().split(" ").length / 2} /First ${offsets.length} ${entries}`) }, at: Record<number, number> = {};
  let body = "%PDF-1.7\n";
  for (const [number, value] of Object.entries(objects)) { at[Number(number)] = body.length; body += `${number} 0 obj\n${value}\nendobj\n`; }
  const row = (kind: number, second: number, third = 0) => String.fromCharCode(kind, second >> 8, second & 255, third), rows = [0, 1, 2, 3, 4, 5, 6, 7, 8].map(i => i === 6 ? row(2, 7) : i ? row(1, at[i] ?? body.length) : row(0, 0));
  return Buffer.from(`${body}8 0 obj\n${stream(rows.join(""), `/Type /XRef /Size 9 /W [1 2 1] /Root 1 0 R ${index}`)}\nendobj\nstartxref${tail}\n${body.length}\n%%EOF\n`, "latin1");
}
test("a file stays as it is only when it is written plainly; anything a viewer could read in another way is refused or left behind", async () => {
  assert.equal((await preparePdf(packed("[3 0 R /Fit]"))).converter, "");
  const code = "<< /S /JavaScript /JS (app.alert\\(1\\)) >>", hex = `${Buffer.from(code).toString("hex")}>`;
  await refused(packed(code), script);
  for (const file of [
    packed(hex, { entries: "/Filter [] /F /ASCIIHexDecode " }), packed("[3 0 R /Fit]", { index: "/Index 5 0 R " }), packed("[3 0 R /Fit]", { tail: " %c" }), packed("1500 ", { offsets: "6 0 9 3 " }),
  ]) await refused(file, damaged);
  const text = written(basic()).toString("latin1");
  for (const file of [packed(`[3 0 R /Fit] ${code}`), written(basic(), { extra: `% ${code}\n` }), Buffer.from(text.replace("/Root", "/Prev 0 /Root"), "latin1"), written(basic({}, { catalog: "/Linearized 1 /L 9 " }))]) {
    const prepared = await preparePdf(file);
    assert.notEqual(prepared.converter, ""); assert.ok(!prepared.bytes.includes("JavaScript")); assert.equal(await words(prepared.bytes), "Price 100");
  }
  // Objects written out in the text of a page could be taken for real ones when a viewer repairs a file.
  const repaired = await preparePdf(written(basic({}, { content: `/Span << /T (\nendobj\n1 0 obj\n${code.replace(/[()]/g, "")}\n) >> BDC EMC ${says("Price 100")}` })));
  assert.notEqual(repaired.converter, ""); assert.ok(!repaired.bytes.includes("JavaScript")); assert.equal(await words(repaired.bytes), "Price 100");
  // Words that run together are split differently by viewers, which can move a signature.
  for (const content of ["0Q 0.5 0 0 0.5 0 0 cm", "qq 2 0 0 2 0 0 cm"]) await refused(written(basic({}, { content: `${says("Price 100")} ${content}` })), damaged);
});
test("a tagged office document of several pages that opens on its first page is accepted as it is", async () => {
  // Written the way a word processor writes it: a layout attribute called A on every paragraph and
  // table cell, a start page called OpenAction, lengths kept apart, words close together.
  const pages = 4, parts = 6, objects: string[] = [], add = (value: string) => objects.push(value), kids: number[] = [], tags: string[] = [];
  const root = pages * 3 + 1, catalog = root + 4, tree = root + 3, table = catalog + 1;
  for (let page = 0; page < pages; page++) {
    let content = "0.1 w\nq 0 0.028 595.275 841.861 re\nW* n\n";
    for (let part = 0; part < parts; part++) {
      const cell = part > 3;
      content += `/${cell ? "TD" : "P"}<</MCID ${part}>>BDC\nq 0 0 0 rg\nBT\n56.8 ${770 - part * 40}.989 Td /F1 12 Tf[<${Buffer.from(`Clause ${page * parts + part + 1}`).toString("hex").toUpperCase()}>-2<2E>]TJ\nET\nQ\nEMC\n`;
      tags.push(`<</Type/StructElem\n/S/${cell ? "TD" : "Standard"}\n/P ${table} 0 R\n/Pg ${page * 3 + 3} 0 R\n/A${cell ? "[<</O/Layout/BBox[56 60 300 90]\n/Placement/Block>>\n<</O/Table/ColSpan 1>>]" : "<</O/Layout/SpaceAfter 14.15\n/TextAlign/Justify>>"}\n/K[${part} ]\n>>`);
    }
    const data = deflateSync(`${content}Q `).toString("latin1");
    add(`<</Length ${page * 3 + 2} 0 R/Filter/FlateDecode>>\nstream\n${data}\nendstream`); add(String(data.length));
    add(`<</Type/Page/Parent ${root} 0 R/Resources ${root + 1} 0 R/MediaBox[0 0 595.303937007874 841.889763779528]/StructParents ${page}\n/Tabs/S\n/Group<</S/Transparency/CS/DeviceRGB/I true>>/Contents ${page * 3 + 1} 0 R>>`); kids.push(page * 3 + 3);
  }
  add(`<</Type/Pages\n/Resources ${root + 1} 0 R\n/Kids[ ${kids.map(kid => `${kid} 0 R`).join(" ")} ]\n/Count ${pages}>>`);
  add(`<</Font ${root + 2} 0 R\n/ProcSet[/PDF/Text]\n>>`); add("<</F1<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>\n>>");
  add(`<</Type/StructTreeRoot\n/ParentTree<</Nums[\n${kids.map((_, page) => `${page} [ ${Array.from({ length: parts }, (_, part) => `${table + 1 + page * parts + part} 0 R`).join(" ")} ]`).join("\n")}\n]>>\n/K[ ${table} 0 R ]\n>>`);
  add(`<</Type/Catalog/Pages ${root} 0 R\n/OpenAction[3 0 R /XYZ null null 0]\n/StructTreeRoot ${tree} 0 R\n/Lang(en-GB)\n/MarkInfo<</Marked true>>\n/ViewerPreferences<</DisplayDocTitle true>>\n>>`);
  add(`<</Type/StructElem\n/S/Document\n/P ${tree} 0 R\n/K[ ${tags.map((_, i) => `${table + 1 + i} 0 R`).join(" ")} ]\n>>`); tags.forEach(add);
  let body = "%PDF-1.7\n%\xe4\xfc\xf6\xdf\n"; const at = objects.map((value, i) => { const place = body.length; body += `${i + 1} 0 obj\n${value}\nendobj\n\n`; return place; }), id = "0123456789ABCDEF".repeat(2);
  const file = Buffer.from(`${body}xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${at.map(place => `${String(place).padStart(10, "0")} 00000 n \n`).join("")}trailer\n<</Size ${objects.length + 1}/Root ${catalog} 0 R\n/ID [ <${id}>\n<${id}> ]\n/DocChecksum /${id}\n>>\nstartxref\n${body.length}\n%%EOF\n`, "latin1");
  const { signed } = await same(file, true);
  assert.equal(await words(signed), "Clause 1. Clause 2. Clause 3. Clause 4. Clause 5. Clause 6."); assert.equal((await paintedPages(signed)).length, pages);
  // The same file with one of the attributes or the start page replaced by something that acts.
  const text = file.toString("latin1"), swap = (from: string, to: string) => { assert.ok(to.length <= from.length); return Buffer.from(text.replace(from, to.padEnd(from.length)), "latin1"); };
  await refused(swap("/OpenAction[3 0 R /XYZ null null 0]", "/OpenAction<</S/JavaScript/JS(1)>>"), script);
  await refused(swap("/A<</O/Layout/SpaceAfter 14.15\n/TextAlign/Justify>>", "/A<</S/JavaScript/JS(app.alert)>>"), script);
});
test("page text in every usual compression is accepted", async () => {
  const content = says("Price 100"), run = [...content.match(/.{1,100}/g)!].map(part => String.fromCharCode(part.length - 1) + part).join("") + "\x80";
  // Nine bits for each byte, with a fresh start before the codes grow longer.
  let bits = ""; [...content].forEach((letter, i) => { if (i % 200 === 0) bits += (256).toString(2).padStart(9, "0"); bits += letter.charCodeAt(0).toString(2).padStart(9, "0"); }); bits += (257).toString(2).padStart(9, "0");
  const lzw = bits.padEnd(Math.ceil(bits.length / 8) * 8, "0").match(/.{8}/g)!.map(byte => String.fromCharCode(parseInt(byte, 2))).join("");
  const long = `${says("Price 100")}\n`.repeat(40), known = new Map<string, number>(Array.from({ length: 256 }, (_, i) => [String.fromCharCode(i), i]));
  let packedBits = (256).toString(2).padStart(9, "0"), next = 258, width = 9, held = "";
  const put = (code: number) => { packedBits += code.toString(2).padStart(width, "0"); };
  for (const letter of long) { if (known.has(held + letter)) { held += letter; continue; } put(known.get(held)!); known.set(held + letter, next++); if (next >= 1 << width) width++; held = letter; }
  put(known.get(held)!); put(257);
  const growing = packedBits.padEnd(Math.ceil(packedBits.length / 8) * 8, "0").match(/.{8}/g)!.map(byte => String.fromCharCode(parseInt(byte, 2))).join("");
  for (const [filter, data, text] of [["RunLengthDecode", run, "Price 100"], ["ASCIIHexDecode", `${Buffer.from(content).toString("hex")}>`, "Price 100"], ["LZWDecode", lzw, "Price 100"], ["LZWDecode", growing, undefined]] as const) {
    const { signed } = await same(written(basic({ 4: stream(data, `/Filter /${filter} `) })), true);
    if (text) assert.equal(await words(signed), text); else assert.equal((await pdfTextItems(signed)).length, 40);
  }
});
test("harmless differences are accepted: a default unit, boxes in another order, a blank first line", async () => {
  const boxes = (entries: string) => written(basic({ 3: `<< /Type /Page /Parent 2 0 R /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> ${entries} >>` }));
  assert.equal((await preparePdf(boxes("/MediaBox [0 0 600 800] /UserUnit 1"))).converter, "");
  for (const entries of ["/MediaBox [600 800 0 0]", "/MediaBox [0 0 600 800] /CropBox [0 0 600.01 800]"]) assert.deepEqual((await same(boxes(entries), false)).prepared.geometry, [{ x: 0, y: 0, width: 600, height: 800, rotation: 0 }]);
  assert.equal(await words((await preparePdf(Buffer.concat([Buffer.from("\n"), written(basic())]))).bytes), "Price 100");
  await same(written(basic({ 6: "<< /S /Sound /P 7 0 R /Pg 18446744073386459286 0 R /K [0] >>", 7: "<< /Type /StructTreeRoot /K [6 0 R] >>" }, { catalog: "/StructTreeRoot 7 0 R " })), true);
});

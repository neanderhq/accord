import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { PDFArray, PDFDict, PDFDocument, PDFHexString, PDFName, PDFObject, PDFPage, PDFRawStream, PDFRef, PDFStream, PDFString, StandardFonts, decodePDFRawStream, degrees, rgb } from "pdf-lib";
import { MAX_BYTES, flatten, inspectPdf, preparePdf, syntheticPdf } from "../server/pdf";
import { hash } from "../server/crypto";
import { fromDocx, pdfNotice, type Field } from "../lib/model";
import { MAX_FILE_NAME, checkFileName } from "../lib/file-name";
import { file as fileResponse } from "../server/http";
import { ApiError } from "../lib/client-api";
import { MAX_UPLOAD, uploadEach, uploadNotice, type UploadResult } from "../lib/uploads";
import { UploadResults } from "../components/upload-results";
import { paintedPages } from "./helpers/signing-pdf";

const fixture = (name: string) => readFileSync(new URL(`fixtures/pdf/${name}.pdf`, import.meta.url));
const n = (name: string) => PDFName.of(name), s = (value: string) => PDFString.of(value);
type Literal = Parameters<PDFDocument["context"]["obj"]>[0];
async function made(change: (pdf: PDFDocument, page: PDFPage, obj: (value: unknown) => PDFObject) => unknown, options: { useObjectStreams?: boolean } = {}) {
  const pdf = await PDFDocument.create(), page = pdf.addPage([600, 800]);
  page.drawText("Sample agreement", { x: 60, y: 700, font: await pdf.embedFont(StandardFonts.Helvetica) });
  await change(pdf, page, value => pdf.context.obj(value as Literal));
  return Buffer.from(await pdf.save({ updateFieldAppearances: false, ...options }));
}
const annotated = (...annotations: object[]) => made((pdf, page, obj) => page.node.set(n("Annots"), obj(annotations.map(item => pdf.context.register(obj({ Type: "Annot", Rect: [60, 600, 260, 640], ...item }))))));
const link = (action: object) => annotated({ Subtype: "Link", Border: [0, 0, 0], A: action });
const web = { S: "URI", URI: s("https://example.com/terms") };

// Everything a file holds, including unused objects, stream dictionaries and stream contents.
async function everything(bytes: Uint8Array) {
  const pdf = await PDFDocument.load(bytes, { updateMetadata: false }), parts = [Buffer.from(bytes).toString("latin1")];
  for (const [, value] of pdf.context.enumerateIndirectObjects()) {
    parts.push((value instanceof PDFStream ? value.dict : value).toString());
    if (value instanceof PDFRawStream && !/Image|FontFile|Length1|Length3/.test(value.dict.toString())) try { parts.push(Buffer.from(decodePDFRawStream(value).decode()).toString("latin1")); } catch { /* not text */ }
  }
  return parts.join("\n");
}
// Writes a new index after the text of a file was changed.
function reindexed(text: string, root = /\/Root (\d+ 0 R)/.exec(text)![1]) {
  const body = text.slice(0, text.lastIndexOf("\nxref") + 1 || undefined), at: number[] = [];
  for (const header of body.matchAll(/^(\d+) 0 obj/gm)) at[Number(header[1])] = header.index;
  const rows = Array.from({ length: at.length - 1 }, (_, i) => at[i + 1] === undefined ? "0000000000 00000 f \n" : `${String(at[i + 1]).padStart(10, "0")} 00000 n \n`);
  return Buffer.from(`${body}xref\n0 ${at.length}\n0000000000 65535 f \n${rows.join("")}trailer\n<< /Root ${root} /Size ${at.length} >>\nstartxref\n${body.length}\n%%EOF\n`, "latin1");
}
const signature = (page = 0): Field => ({ id: randomUUID(), documentId: randomUUID(), recipientId: randomUUID(), type: "signature", page, x: 60, y: 60, width: 160, height: 40, required: true });
// Prepares, signs, and checks that neither file has anything that can act.
async function signed(bytes: Buffer) {
  const copy = Buffer.from(bytes), prepared = await preparePdf(bytes, "File.pdf"), field = signature();
  assert.deepEqual(bytes, copy, "the uploaded bytes stay as they are");
  assert.equal(prepared.sha256, hash(prepared.bytes)); assert.equal(prepared.size, prepared.bytes.length);
  if (!prepared.converter) assert.deepEqual(prepared.bytes, bytes);
  const out = await flatten(prepared.bytes, [field], { [field.id]: "Avery Morgan" });
  for (const file of [prepared.bytes, out]) {
    assert.doesNotMatch(await everything(file), /\/(JavaScript|JS|Launch|OpenAction|AA|AcroForm|XFA|EmbeddedFiles?|SubmitForm|GoToR|Widget|NeedAppearances)\b(?!-)/);
    const pdf = await PDFDocument.load(file);
    for (const page of pdf.getPages()) for (const item of page.node.Annots()?.asArray() ?? []) assert.equal(pdf.context.lookup(item, PDFDict).get(n("Subtype")), n("Link"));
  }
  assert.equal((await preparePdf(out)).converter, "", "the signed file needs no further change");
  return { ...prepared, out };
}
async function refused(bytes: Uint8Array | Promise<Uint8Array>, reason: RegExp) {
  await assert.rejects(preparePdf(await bytes, "Müller & Co.pdf"), (error: Error & { code?: string }) => {
    assert.equal(error.code, "PDF_INVALID"); assert.match(error.message, reason); assert.ok(error.message.startsWith("“Müller & Co.pdf” "), error.message); return true;
  });
}
const same = (a: Awaited<ReturnType<typeof paintedPages>>, b: typeof a, below = Infinity) => {
  assert.equal(a.length, b.length);
  a.forEach((page, index) => {
    assert.deepEqual([page.width, page.height], [b[index].width, b[index].height]);
    let different = 0;
    for (let i = 0; i < page.data.length; i += 4) if (Math.floor(i / 4 / page.width) < below && Math.abs(page.data[i] - b[index].data[i]) + Math.abs(page.data[i + 1] - b[index].data[i + 1]) + Math.abs(page.data[i + 2] - b[index].data[i + 2]) > 30) different++;
    assert.equal(different, 0, `page ${index + 1} looks different`);
  });
};

test("a browser PDF with web, mail and page links and a tagged table is accepted unchanged", async () => {
  const bytes = fixture("browser-links-and-table"), result = await signed(bytes);
  assert.equal(result.converter, ""); assert.equal(pdfNotice(result.converter), null);
  const out = await PDFDocument.load(result.out), links = out.getPage(0).node.Annots()!;
  assert.equal(links.size(), 3); assert.match(await everything(result.out), /https:\/\/example\.com\/terms[^]*mailto:team@example\.com|mailto:team@example\.com[^]*https:\/\/example\.com\/terms/);
  assert.match(await everything(bytes), /\/A\s*\[?\s*<<\s*\/O\s*\/Table/);
});
test("macOS links keep working and get no frame in any viewer", async () => {
  const bytes = fixture("macos-links"), result = await signed(bytes), out = await PDFDocument.load(result.out);
  assert.equal(pdfNotice(result.converter), null);
  const links = out.getPage(0).node.Annots()!.asArray().map(item => out.context.lookup(item, PDFDict));
  assert.equal(links.length, 3);
  for (const item of links) assert.deepEqual(item.lookup(n("Border"), PDFArray).toString(), "[ 0 0 0 ]");
  assert.equal(links.filter(item => item.has(n("A"))).length, 2); assert.equal(links.filter(item => item.has(n("Dest"))).length, 1);
  same(await paintedPages(bytes), await paintedPages(result.bytes));
});
test("form boxes and comments from macOS look the same before, in the prepared copy and in the signed file", async () => {
  for (const [name, notes] of [["macos-form", false], ["macos-comments", true]] as const) {
    const bytes = fixture(name), result = await signed(bytes), before = await paintedPages(bytes), prepared = await paintedPages(result.bytes);
    same(before, prepared); same(prepared, await paintedPages(result.out), 680);
    assert.match(pdfNotice(result.converter)!, /^Form entries and comments are now part of the page/);
    assert.equal(/pop-up notes/.test(pdfNotice(result.converter)!), notes);
    assert.doesNotMatch(await everything(result.out), /Check this price|Reviewer/, "text of a pop-up note is not left hidden in the file");
  }
});
test("a filled form keeps its look on every rotation, with a cropped page, and also when the look was never stored", async () => {
  for (const rotation of [0, 90, 180, 270]) for (const stored of [true, false]) {
    const bytes = await made(async (pdf, page) => {
      page.setRotation(degrees(rotation)); page.setCropBox(20, 30, 560, 740);
      const form = pdf.getForm(), name = form.createTextField("name"), empty = form.createTextField("empty"), check = form.createCheckBox("yes"), radio = form.createRadioGroup("pay"), city = form.createDropdown("city"), turned = form.createTextField("turned");
      name.setText("Avery Müller"); name.addToPage(page, { x: 60, y: 600, width: 200, height: 28, borderWidth: 1, borderColor: rgb(0, 0, 1) });
      empty.addToPage(page, { x: 60, y: 550, width: 200, height: 28, borderWidth: 2, borderColor: rgb(1, 0, 0) });
      check.addToPage(page, { x: 300, y: 600, width: 20, height: 20 }); check.check();
      radio.addOptionToPage("card", page, { x: 340, y: 600, width: 20, height: 20 }); radio.select("card");
      city.addOptions(["Paris", "Berlin"]); city.select("Berlin"); city.addToPage(page, { x: 60, y: 500, width: 200, height: 24 });
      turned.setText("Turned"); turned.addToPage(page, { x: 300, y: 400, width: 30, height: 100, rotate: degrees(90) });
      form.updateFieldAppearances();
    });
    let upload = bytes;
    if (!stored) {
      const pdf = await PDFDocument.load(bytes);
      pdf.catalog.lookup(n("AcroForm"), PDFDict).set(n("NeedAppearances"), pdf.context.obj(true));
      for (const item of pdf.getPage(0).node.Annots()!.asArray()) { const box = pdf.context.lookup(item, PDFDict); if (!box.has(n("AS"))) box.delete(n("AP")); }
      upload = Buffer.from(await pdf.save({ updateFieldAppearances: false }));
    }
    const result = await signed(upload);
    same(await paintedPages(bytes), await paintedPages(result.bytes));
    assert.equal(result.geometry[0].rotation, rotation);
  }
});
test("comments without a stored look are drawn, and hidden ones stay hidden", async () => {
  const blank = await annotated(), looks = await paintedPages(blank);
  const boxed = { Rect: [60, 600, 260, 640], C: [1, 0, 0] };
  const kinds: object[] = [{ Subtype: "Highlight" }, { Subtype: "Underline" }, { Subtype: "StrikeOut" }, { Subtype: "Squiggly" }, { Subtype: "Square" }, { Subtype: "Circle" }, { Subtype: "Line", L: [60, 600, 260, 640] }, { Subtype: "Polygon", Vertices: [60, 600, 260, 600, 160, 640] }, { Subtype: "Ink", InkList: [[60, 600, 160, 640, 260, 600]] }, { Subtype: "FreeText", Contents: s("Within 14 days"), DA: s("0 g /Helv 12 Tf") }, { Subtype: "Text", Contents: s("Check") }];
  for (const kind of kinds) {
    const result = await signed(await annotated({ ...boxed, ...kind })), painted = await paintedPages(result.bytes);
    assert.notDeepEqual(painted[0].data, looks[0].data, `${JSON.stringify(kind)} is visible`);
    for (const flag of [2, 32]) same(looks, await paintedPages((await signed(await annotated({ ...boxed, ...kind, F: flag }))).bytes));
  }
  for (const kind of [{ Subtype: "Stamp" }, { Subtype: "FreeText", Contents: PDFHexString.fromText("日本語") }, { Subtype: "Widget", FT: "Tx", V: s("Lost value") }]) await refused(annotated(kind), /can’t be shown exactly as it is/);
});
test("letters named A, AA or JS are only names: fonts and table attributes are accepted", async () => {
  const bytes = await made(async (pdf, page, obj) => {
    const font = await pdf.embedFont(StandardFonts.Courier);
    page.node.set(n("Resources"), obj({ Font: { A: font.ref, AA: font.ref, JS: font.ref }, ExtGState: { AA: { Type: "ExtGState", ca: 1 } } }));
    page.node.set(n("Group"), obj({ S: "Transparency", CS: "DeviceRGB" }));
    pdf.catalog.set(n("StructTreeRoot"), obj({ Type: "StructTreeRoot", K: [{ Type: "StructElem", S: "TD", A: { O: "Table", RowSpan: 2 } }, { Type: "StructElem", S: "Sound", A: [{ O: "Layout" }, 0] }] }));
  });
  assert.equal((await preparePdf(bytes)).converter, "");
});
test("a start page is kept as a destination, and removed quietly when it is written as an action", async () => {
  const start = (value: (page: PDFRef) => unknown) => made((pdf, page, obj) => pdf.catalog.set(n("OpenAction"), obj(value(page.ref))));
  const bytes = await start(page => [page, "Fit"]);
  assert.equal((await preparePdf(bytes)).converter, "");
  const result = await signed(await start(page => ({ S: "GoTo", D: [page, "Fit"] })));
  assert.notEqual(result.converter, ""); assert.equal(pdfNotice(result.converter), null);
});
test("links that open files are switched off and the sender is told; buttons become pictures", async () => {
  for (const action of [{ S: "GoToR", F: s("other.pdf"), D: [0, "Fit"] }, { S: "URI", URI: s("file:///etc/hosts") }, { S: "Named", N: "Print" }]) assert.match(pdfNotice((await signed(await link(action))).converter)!, /other kinds of links were switched off/);
  const kept = await signed(await link({ ...web, Next: { S: "GoToR", F: s("other.pdf") } }));
  assert.match(await everything(kept.out), /example\.com\/terms/); assert.doesNotMatch(await everything(kept.out), /other\.pdf/);
  const button = await signed(await made((pdf, page, obj) => {
    pdf.getForm().createButton("send").addToPage("Send", page, { x: 60, y: 500, width: 100, height: 24 });
    pdf.context.lookup(page.node.Annots()!.get(0), PDFDict).set(n("A"), obj({ S: "SubmitForm", F: s("https://example.com/collect") }));
  }));
  assert.doesNotMatch(await everything(button.out), /collect/);
});
test("scripts are refused wherever they hide", async () => {
  const js = { S: "JavaScript", JS: s("app.alert(1)") }, script = /contains a script/;
  await refused(made((pdf, page, obj) => pdf.catalog.set(n("OpenAction"), obj(js))), script);
  await refused(made((pdf, page, obj) => pdf.catalog.set(n("Names"), obj({ JavaScript: { Kids: [{ Names: [s("x"), js] }] } }))), script);
  await refused(made((pdf, page, obj) => page.node.set(n("AA"), obj({ O: js }))), script);
  await refused(link({ ...web, Next: [web, { ...web, Next: js }] }), script);
  await refused(link({ S: "URI", URI: s("java\nscript:alert(1)") }), script);
  await refused(link({ S: "URI", URI: PDFHexString.fromText(" JavaScript:alert(1)") }), script);
  await refused(annotated({ Subtype: "Widget", FT: "Tx", T: s("price"), AA: { K: js } }), script);
  await refused(annotated({ Subtype: "Widget", FT: "Tx", Parent: { T: s("top"), Kids: [], AA: { C: js } } }), script);
  await refused(made(pdf => { pdf.context.register(pdf.context.stream("x", { Hidden: { Deep: [js] } })); }), script);
  await refused(made((pdf, page, obj) => { pdf.context.register(obj({ Unused: [[{ JS: pdf.context.register(pdf.context.stream("app.alert(1)")) }]] })); }), script);
  const plain = await made((pdf, page, obj) => pdf.catalog.set(n("OpenAction"), obj(js)), { useObjectStreams: false });
  for (const [action, code, start] of [["J#61v#61Script", "J#53", "OpenAction"], ["#4aavaScript", "#4a#53", "#4fpenAction"]]) {
    const spelled = reindexed(plain.toString("latin1").replace("/S /JavaScript", `/S /${action}`).replace("/JS (", `/${code} (`).replace("/OpenAction", `/${start}`));
    assert.ok(!spelled.includes("/JavaScript")); await refused(spelled, script);
  }
  const packed = await made((pdf, page, obj) => { pdf.context.register(obj(js)); });
  assert.ok(!packed.includes("JavaScript"), "the script sits in a compressed object stream"); await refused(packed, script);
});
test("a script in an earlier version of the file never reaches the signer", async () => {
  const js = "app.alert(1)", base = await made((pdf, page, obj) => { pdf.catalog.set(n("OpenAction"), pdf.context.register(obj({ S: "JavaScript", JS: s(js) }))); }, { useObjectStreams: false });
  const at = /(\d+) 0 obj\s*<<\s*\/S \/JavaScript/.exec(base.toString("latin1"))![1], root = /\/Root (\d+ 0 R)/.exec(base.toString("latin1"))![1];
  const change = `\n${at} 0 obj\n[]\nendobj\n`, before = /startxref\s+(\d+)/.exec(base.toString("latin1"))![1];
  const update = Buffer.concat([base, Buffer.from(`${change}xref\n${at} 1\n${String(base.length + 1).padStart(10, "0")} 00000 n \ntrailer\n<< /Root ${root} /Size 99 /Prev ${before} >>\nstartxref\n${base.length + change.length}\n%%EOF`)]);
  const result = await preparePdf(update);
  assert.ok(update.includes(js)); assert.notEqual(result.converter, ""); assert.doesNotMatch(await everything(result.bytes), /alert|JavaScript/);
});
test("automatic actions, other programs, attached files, XFA and signatures each get their own answer", async () => {
  const action = /starts by itself or opens another program/, files = /other files, sound or video/;
  await refused(link({ S: "Launch", F: s("setup.exe") }), action);
  await refused(annotated({ Subtype: "Widget", FT: "Btn", A: { S: "GoTo", D: s("x"), Next: { S: "Launch", Win: { F: s("cmd.exe") } } } }), action);
  await refused(made((pdf, page, obj) => { pdf.context.register(obj({ Any: { S: "ImportData", F: s("x.fdf") } })); }), action);
  await refused(made((pdf, page, obj) => page.node.set(n("AA"), obj({ O: web }))), action);
  await refused(made((pdf, page, obj) => pdf.catalog.set(n("OpenAction"), obj(web))), action);
  await refused(made(pdf => pdf.attach(Buffer.from("hello"), "notes.txt")), files);
  await refused(made((pdf, page, obj) => { pdf.context.register(obj({ Deep: [{ F: s("x"), EF: { F: pdf.context.register(pdf.context.stream("x")) } }] })); }), files);
  for (const kind of ["FileAttachment", "RichMedia", "Screen", "Movie", "Sound", "3D"]) await refused(annotated({ Subtype: kind }), files);
  await refused(made((pdf, page, obj) => pdf.catalog.set(n("AcroForm"), obj({ Fields: [], XFA: pdf.context.register(pdf.context.stream("<xdp/>")) }))), /XFA form/);
  const sealed = { Type: "Sig", Filter: "Adobe.PPKLite", ByteRange: [0, 1, 2, 3], Contents: PDFHexString.of("00") };
  await refused(annotated({ Subtype: "Widget", FT: "Sig", V: sealed }), /already has a digital signature. Adding signatures here would break it/);
  assert.notEqual((await signed(await annotated({ Subtype: "Widget", FT: "Sig", T: s("Sign here"), MK: { BC: [0, 0, 0] } }))).converter, "", "an unused signature box is an ordinary form box");
});
test("password, size, page count, page size and damage each get their own answer", async () => {
  await refused(fixture("macos-password"), /protected with a password/);
  await refused(Buffer.concat([Buffer.from("%PDF-1.7\n"), Buffer.alloc(MAX_BYTES)]), /larger than 8 MB/);
  await refused(made(pdf => { for (let i = 0; i < 50; i++) pdf.addPage(); }), /more than 50 pages/);
  await refused(made((pdf, page) => page.setSize(3000, 3000)), /page size/);
  await refused(Buffer.from("not a PDF, only its name says so"), /damaged or not a PDF/);
  const cut = await syntheticPdf("Cut"); await refused(cut.subarray(0, 400), /damaged or not a PDF/);
  const loop = await made((pdf, page, obj) => { const a = pdf.context.nextRef(), b = pdf.context.nextRef(); pdf.context.assign(a, obj({ Title: s("a"), Next: b })); pdf.context.assign(b, obj({ Title: s("b"), Next: a })); pdf.catalog.set(n("Outlines"), obj({ First: a })); });
  assert.equal((await inspectPdf(loop)).size, loop.length, "a circle of bookmarks does not hang");
  await assert.rejects(inspectPdf(Buffer.from("no")), /^AppError|This PDF is damaged/);
});
test("only a DOCX is called converted", () => {
  assert.equal(fromDocx({ converted: true, converter: "bounded-docx-layout-v3" }), true);
  assert.equal(fromDocx({ converted: true, converter: "pdf-page-copy-v1+marks" }), false);
  assert.equal(fromDocx({ converted: false, converter: "" }), false); assert.equal(pdfNotice("bounded-docx-layout-v3"), null);
});
test("ordinary file names are kept; only unsafe characters are refused, and named", () => {
  for (const name of ["Müller & Co's contract.pdf", "Vertrag (final) – 50% #2, v1+2.pdf", "契約書.pdf", "What’s next?.pdf", "عقد.pdf", "a".repeat(MAX_FILE_NAME - 4) + ".pdf"]) assert.equal(checkFileName(name).name, name);
  assert.equal(checkFileName("Mu\u0308ller.pdf").name, "Müller.pdf", "macOS writes accents as two characters");
  const refusals: [string, RegExp][] = [["../secret.pdf", /has \/ in its name.*without it/], ["a\\b<c>.pdf", /has \\ and < and > in its name.*without them/], ["fdp\u202e.exe.pdf", /has an invisible character in its name/], ["a\r\nb.pdf", /has an invisible character/], ["  ", /has no name/], ["\ud800.pdf", /can’t be read/], ["a".repeat(MAX_FILE_NAME + 1), /longer than 120 characters/]];
  for (const [name, problem] of refusals) { const result = checkFileName(name); assert.match(result.problem!, problem); assert.doesNotMatch(result.problem!, /[\p{Cc}\u202e]/u); }
});
test("a download carries the exact name and a plain one", () => {
  const header = (name: string) => fileResponse({ bytes: Buffer.from("abc"), sha256: hash("abc"), name }).headers.get("content-disposition")!;
  const value = header("Müller & Co's (final).pdf");
  assert.equal(value, "inline; filename=\"M_ller _ Co_s _final_.pdf\"; filename*=UTF-8''M%C3%BCller%20%26%20Co%27s%20%28final%29.pdf");
  assert.equal(decodeURIComponent(value.split("UTF-8''")[1]), "Müller & Co's (final).pdf");
  assert.doesNotMatch(header("a\"; x=1\r\nSet-Cookie: a\ud800.pdf"), /[\r\n]|x=1/);
});
test("one refused file does not stop the files after it, and every file gets a result", async () => {
  const sent: string[] = [], seen: UploadResult[][] = [], pick = (name: string, size = 10) => new File([new Uint8Array(size)], name);
  const refusal = new ApiError("“fake.pdf” is damaged or not a PDF.", "PDF_INVALID", 400);
  const results = await uploadEach([pick("fake.pdf"), pick("big.pdf", MAX_UPLOAD + 1), pick("agreement.pdf")], async file => { sent.push(file.name); if (file.name === "fake.pdf") throw refusal; }, value => seen.push(value));
  assert.deepEqual(sent, ["fake.pdf", "agreement.pdf"], "a file over the limit is not sent at all");
  assert.deepEqual(results, [{ name: "fake.pdf", state: "refused", problem: refusal.message }, { name: "big.pdf", state: "refused", problem: "“big.pdf” is larger than 8 MB. Make it smaller or split it." }, { name: "agreement.pdf", state: "added" }]);
  assert.deepEqual(seen[0].map(result => result.state), ["waiting", "waiting", "waiting"]); assert.equal(seen[1][0].state, "uploading");
  assert.equal(uploadNotice(results), "1 of 3 files saved privately; review each page before placing fields.");
  assert.match(uploadNotice(results.slice(2)), /^Documents saved privately/); assert.equal(uploadNotice(results.slice(0, 2)), "");
  const markup = renderToStaticMarkup(createElement(UploadResults, { results }));
  assert.match(markup, /role="status"/); assert.equal(markup.match(/<li /g)!.length, 3); assert.match(markup, /fake\.pdf<\/span> <strong>Not added<\/strong><p>“fake\.pdf” is damaged/); assert.match(markup, /agreement\.pdf<\/span> <strong>Added/);
});
test("a lost connection or a changed envelope stops the rest and says which files were not tried", async () => {
  for (const problem of [new ApiError("The connection was lost.", "NO_ANSWER", 0), new ApiError("This envelope changed.", "VERSION_CONFLICT", 409), new ApiError("You were signed out.", "SIGN_IN_REQUIRED", 401)]) {
    let last: UploadResult[] = [], sent = 0;
    await assert.rejects(uploadEach(["a.pdf", "b.pdf", "c.pdf"].map(name => new File(["x"], name)), async () => { if (++sent === 2) throw problem; }, value => { last = value; }), problem);
    assert.equal(sent, 2); assert.deepEqual(last.map(result => result.state), ["added", problem.code === "NO_ANSWER" ? "unconfirmed" : "refused", "not-tried"]); assert.equal(last[1].problem, undefined, "the page already shows this error");
  }
});

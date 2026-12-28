import { PDFDocument, rgb, type PDFPage } from "pdf-lib";
import { CERTIFICATE_PAGE } from "../lib/model";
import { formatSecondUtc } from "../lib/dates";
import { textFont, type TextFont } from "./text-font";

export type Moment = Date | string;
export type Certificate = {
  id: string; title: string; sender: string | null; sentAt: Moment | null; completedAt: Moment; inOrder: boolean;
  documents: { name: string; pages: number; sentSha256: string; signedSha256: string }[];
  people: { name: string; email: string; code: boolean; opened: Moment | null; agreed: Moment; signed: Moment }[];
};
export const CERTIFICATE_NAME = "certificate-of-completion.pdf";
const { width: WIDTH, height: HEIGHT } = CERTIFICATE_PAGE, SIDE = 48, FOOT = 64, INNER = WIDTH - 2 * SIDE, VALUES = SIDE + 128, LEAD = 13.8;
const ink = rgb(.09, .12, .18), quiet = rgb(.36, .4, .47), line = rgb(.87, .89, .92), panel = rgb(.965, .972, .98);
const when = (moment: Moment) => `${formatSecondUtc(new Date(moment).toISOString())} UTC`;

/** Breaks text to a width: between words where that is possible, inside one that is wider than the line. */
export function wrap(text: string, width: number, measure: (text: string) => number): string[] {
  const lines: string[] = []; let current = "";
  for (const word of text.replace(/\s+/gu, " ").trim().split(" ")) {
    const joined = current ? `${current} ${word}` : word;
    if (measure(joined) <= width) { current = joined; continue; }
    if (current) lines.push(current);
    current = "";
    for (const character of word) { if (current && measure(current + character) > width) { lines.push(current); current = ""; } current += character; }
  }
  return [...lines, current];
}
/** One or more pages that say who signed what, and when. It carries no network addresses, so every signer can have it. */
export const pageCount = async (bytes: Uint8Array) => (await PDFDocument.load(bytes)).getPageCount();
export async function certificatePdf(certificate: Certificate) {
  const pdf = await PDFDocument.create({ updateMetadata: false }), normal = await textFont(pdf, 400), strong = await textFont(pdf, 600);
  let page: PDFPage, y = 0;
  const sheet = () => { page = pdf.addPage([WIDTH, HEIGHT]); y = HEIGHT - 56; };
  const room = (height: number) => { if (y - height < FOOT) sheet(); };
  const lines = (text: string, font: TextFont, size: number, width: number) => wrap(text, width, part => font.width(part, size));
  function write(text: string[], font: TextFont, size: number, x: number, color = ink, lead = size * 1.45) {
    for (const part of text) { y -= lead; font.draw(page, part, { x, y: y + (lead - size) / 2 + size * .12, size, color }); }
  }
  const rule = () => page.drawLine({ start: { x: SIDE, y }, end: { x: WIDTH - SIDE, y }, thickness: .75, color: line });
  /** A name at the left and its value at the right, kept on one page. */
  function fact(label: string, value: string, size = 9.5, x = SIDE) {
    const text = lines(value, normal, size, WIDTH - SIDE - VALUES), top = y; room(text.length * LEAD);
    const start = y === top ? top : y;
    write([label], normal, 9.5, x, quiet, LEAD); y = start; write(text, normal, size, VALUES, ink, LEAD);
  }
  /** Starts the next entry of a list, with a line above it unless it opens a page. */
  function entry(index: number, height: number) { const before = pdf.getPageCount(); room(height); if (index && pdf.getPageCount() === before) { rule(); y -= 8; } }
  const section = (title: string, next: number) => { y -= 22; room(30 + next); write([title], strong, 12, SIDE); y -= 6; rule(); y -= 8; };

  sheet();
  write(["Certificate of completion"], strong, 20, SIDE);
  y -= 2; write(lines(certificate.people.length === 1 ? "The person below signed these documents electronically." : "Everyone below signed these documents electronically.", normal, 10.5, INNER), normal, 10.5, SIDE, quiet);
  y -= 14;
  const name = lines(certificate.title, strong, 11, INNER - 32), facts: [string, string][] = [
    ["Envelope number", certificate.id],
    ...(certificate.sender ? [["Sent by", certificate.sender] as [string, string]] : []),
    ...(certificate.sentAt ? [["Sent", when(certificate.sentAt)] as [string, string]] : []),
    ["Completed", when(certificate.completedAt)],
    ...(certificate.people.length > 1 ? [["Signing order", certificate.inOrder ? "One after another" : "Any order"] as [string, string]] : []),
  ], values = facts.map(([label, value]) => [label, lines(value, normal, 9.5, INNER - 144)] as const);
  const height = 28 + name.length * 16 + 4 + values.reduce((sum, [, value]) => sum + value.length * LEAD + 3, 0);
  page!.drawRectangle({ x: SIDE, y: y - height, width: INNER, height, color: panel, borderColor: line, borderWidth: .75 });
  const bottom = y - height; y -= 14; write(name, strong, 11, SIDE + 16); y -= 4;
  for (const [label, value] of values) { const top = y; write([label], normal, 9.5, SIDE + 16, quiet, LEAD); y = top; write(value, normal, 9.5, VALUES, ink, LEAD); y -= 3; }
  y = bottom;

  section(certificate.people.length === 1 ? "Who signed" : `Who signed (${certificate.people.length})`, 90);
  certificate.people.forEach((person, index) => {
    const named = lines(person.name, strong, 10.5, INNER), address = lines(person.email, normal, 9.5, INNER);
    entry(index, named.length * 15.2 + (address.length + 4) * LEAD + 22);
    write(named, strong, 10.5, SIDE); write(address, normal, 9.5, SIDE, quiet); y -= 4;
    if (person.opened) fact("Opened", when(person.opened));
    fact("Agreed to e-sign", when(person.agreed)); fact("Signed", when(person.signed));
    if (person.code) fact("Access code", "Asked for and entered");
    y -= 10;
  });

  section(certificate.documents.length === 1 ? "Document" : `Documents (${certificate.documents.length})`, 70);
  certificate.documents.forEach((file, index) => {
    const named = lines(file.name, strong, 10.5, INNER);
    entry(index, named.length * 15.2 + 3 * LEAD + 20);
    write(named, strong, 10.5, SIDE); y -= 2;
    fact("Length", file.pages === 1 ? "1 page" : `${file.pages} pages`);
    fact("Sent file", file.sentSha256, 8.5); fact("Signed file", file.signedSha256, 8.5);
    y -= 10;
  });

  const notes = ["The long numbers are SHA-256 fingerprints. If even one letter of a file is changed, its fingerprint no longer matches.",
    "This certificate summarizes the record kept with the envelope. It is not a qualified electronic signature certificate."];
  if (!normal.complete() || !strong.complete()) notes.push("Letters that can’t be printed here appear as a question mark. completion-receipt.json has them all.");
  const small = notes.map(note => lines(note, normal, 8.5, INNER)); y -= 12; room(small.flat().length * 12.4 + small.length * 3);
  for (const note of small) { write(note, normal, 8.5, SIDE, quiet); y -= 3; }

  const pages = pdf.getPages(), number = `Envelope ${certificate.id}`;
  pages.forEach((sheet, index) => {
    const at = `Page ${index + 1} of ${pages.length}`;
    normal.draw(sheet, number, { x: SIDE, y: 32, size: 8, color: quiet });
    normal.draw(sheet, at, { x: WIDTH - SIDE - normal.width(at, 8), y: 32, size: 8, color: quiet });
  });
  normal.finish(); strong.finish();
  const made = new Date(certificate.completedAt);
  pdf.setTitle(`Certificate of completion: ${certificate.title}`, { showInWindowTitleBar: true }); pdf.setLanguage("en"); pdf.setCreator("Neander E-Signatures"); pdf.setProducer("Neander E-Signatures"); pdf.setCreationDate(made); pdf.setModificationDate(made);
  return Buffer.from(await pdf.save());
}

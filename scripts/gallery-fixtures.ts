import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { PDFDocument } from "pdf-lib";
import type { BrowserContext } from "playwright";
import { parseCsv } from "../lib/csv";
import type { Field } from "../lib/model";
import type { EnvelopeView, RecipientView, WorkspaceView } from "../lib/ui-types";
import { flatten, inspectPdf, syntheticPdf } from "../server/pdf";

export const galleryDate = "2026-12-03T16:48:25.000Z";
export const agreementTitle = "Studio services agreement";
export const archivedTitle = "Archived project agreement";
export const equipmentTitle = "Equipment checkout agreement";
export const completionTitle = "Studio equipment checkout";
export const agreementPath = "/envelopes/studio-services";
export const completionPath = "/complete/gallery-copy";
export const publicationPath = "/start/gallery-equipment";
const verificationToken = "gallery-verification";
export const verificationPath = `/start/verify/${verificationToken}`;
export const signingPath = "/sign/gallery-equipment-signer";
export const signer = { id: "casey", name: "Casey Lane", email: "casey.lane@client.test" };
export const roster = "name,email\nRowan Lee,rowan.lee@client.test\nJordan Vale,jordan.vale@client.test";

const startEndpoint = `/api/public-signing${publicationPath}`;
const verifyEndpoint = `/api/public-signing/verify/${verificationToken}`;

const borrowerTemplate = {
  id: "equipment-template", name: equipmentTitle, created_at: galleryDate,
  owner_id: "alex", roles: [{ recipientId: signer.id, name: "Borrower", order: 1 }],
};

function recipient(person: typeof signer, order: number): RecipientView {
  return { ...person, status: "pending", routing_order: order };
}

function envelope(
  id: string, title: string, state: string, owner: "alex" | "sam",
  recipients: RecipientView[], documentCount: number,
): EnvelopeView {
  return {
    id, title, state, version: 1, routing: "sequential", folder: "Client agreements", tags: ["Sample", "Services"],
    created_at: galleryDate, owner_id: owner, owner_name: owner === "alex" ? "Alex Rivera" : "Sam Taylor",
    document_count: documentCount, recipients, fields: [], documents: [], events: [], outputs: [], deliveries: [],
  };
}

function signature(documentId: string, recipientId: string, x = 48, y = 100): Field {
  return {
    id: `${documentId}-${recipientId}-signature`, documentId, recipientId, type: "signature",
    page: 0, x, y, width: 180, height: 40, required: true,
  };
}

async function fixtureDocument(id: string, name: string, title: string, landscape = false) {
  const pdf = await PDFDocument.load(await syntheticPdf(title, landscape), { updateMetadata: false });
  pdf.setCreationDate(new Date(galleryDate));
  pdf.setModificationDate(new Date(galleryDate));
  const bytes = Buffer.from(await pdf.save());
  return { bytes, record: { id, name, ...await inspectPdf(bytes) } };
}

export async function installGalleryFixtures(context: BrowserContext, origin: string) {
  const [services, schedule, equipment] = await Promise.all([
    fixtureDocument("services", "Services agreement.pdf", "Fictional studio services agreement"),
    fixtureDocument("schedule", "Project schedule.pdf", "Fictional project schedule", true),
    fixtureDocument("equipment", "Equipment checkout.pdf", equipmentTitle),
  ]);
  const signers = [
    recipient({ id: "avery", name: "Avery Morgan", email: "avery@client.test" }, 1),
    recipient({ id: "jordan", name: "Jordan Lee", email: "jordan@client.test" }, 2),
  ];
  const agreement = {
    ...envelope("studio-services", agreementTitle, "draft", "sam", signers, 2),
    documents: [services.record, schedule.record],
    fields: [signature(services.record.id, signers[0].id, 48, 420), signature(services.record.id, signers[1].id, 298, 420)],
  };
  const workspace: WorkspaceView = {
    company: { id: "northstar", name: "Northstar Studio" }, role: "admin", userId: "alex", user: { name: "Alex Rivera", email: "alex@accord.test" },
    verificationOnly: true, developmentLinks: false,
    envelopes: [
      envelope("checkout-first", equipmentTitle, "viewed", "alex", [recipient(signer, 1)], 1),
      envelope("checkout-second", equipmentTitle, "viewed", "alex", [recipient(signer, 1)], 1),
      envelope("checkout-completed", completionTitle, "completed", "sam", [recipient(signer, 1)], 1),
      envelope("checkout-draft", equipmentTitle, "draft", "sam", [recipient(signer, 1)], 1),
      envelope("design-proposal", "Design proposal", "draft", "sam", signers, 2),
      agreement,
      { ...envelope("archived-project", archivedTitle, "voided", "sam", signers, 2), archived_at: galleryDate },
    ],
  };
  const field = signature(equipment.record.id, signer.id);
  const signed = await flatten(equipment.bytes, [field], { [field.id]: signer.name });
  const output = {
    id: "signed-equipment", name: "Equipment checkout-signed.pdf", kind: "signed_pdf", geometry: equipment.record.geometry,
    sha256: createHash("sha256").update(signed).digest("hex"), size: signed.length,
  };
  const signing = {
    id: "checkout-first", title: equipmentTitle, sender: "Alex Rivera", note: "", state: "viewed", now: galleryDate, expiresAt: "2026-12-10T16:48:25.000Z",
    branding: { name: "Neander E-Signatures", color: "#2563eb", logo: null },
    recipient: { ...signer, consented: false }, fields: [field], documents: [equipment.record],
  };
  const replies = new Map<string, unknown>([
    ["/api/workspace", workspace],
    ["/api/manage/templates", [borrowerTemplate]],
    ["/api/manage/colleagues", [{ id: "sam", name: "Sam Taylor", email: "sam@accord.test", role: "sender" }]],
    ["/api/manage/bulk-send", []],
    ["/api/manage/signing-links", []],
    [`/api${agreementPath}`, agreement],
    [`/api${agreementPath}/shares`, []],
    [`/api${agreementPath}/completion-copy`, { version: 1, copies: [] }],
    [startEndpoint, { title: equipmentTitle }],
    [`/api${signingPath}`, signing],
    [`/api${completionPath}`, { title: completionTitle, pdfsOnly: true, outputs: [output] }],
  ]);
  const documents = new Map([
    [`/api${agreementPath}/documents?file=${services.record.id}&for=view`, services.bytes],
    [`/api${agreementPath}/documents?file=${schedule.record.id}&for=view`, schedule.bytes],
    [`/api${signingPath}/document?file=${equipment.record.id}`, equipment.bytes],
    [`/api${completionPath}?file=${output.id}`, signed],
  ]);
  const failures: string[] = [];
  let verificationRequested = false;
  await context.route("**/*", async route => {
    const request = route.request();
    const { origin: target, pathname, search } = new URL(request.url());
    const method = request.method();
    try {
      assert.equal(target, origin, "Gallery requests must stay on the local app");
      if (!pathname.startsWith("/api/")) {
        assert.equal(method, "GET");
        return await route.continue();
      }
      if (method === "GET" && documents.has(pathname + search)) {
        return await route.fulfill({ contentType: "application/pdf", body: documents.get(pathname + search) });
      }
      if (method === "GET" && !search && replies.has(pathname)) {
        return await route.fulfill({ json: replies.get(pathname) });
      }
      if (method === "POST" && pathname === "/api/manage/bulk-preview") {
        const input = request.postDataJSON();
        assert.equal(input.templateId, borrowerTemplate.id);
        assert.equal(input.csv, roster);
        const rows = parseCsv(input.csv).slice(1).map(([name, email], index) => ({ row: index + 2, name, email }));
        return await route.fulfill({ json: { rows, fingerprint: "gallery-roster-preview" } });
      }
      if (method === "POST" && pathname === startEndpoint) {
        const { name, email } = request.postDataJSON();
        assert.ok(name === signer.name && email === signer.email);
        verificationRequested = true;
        return await route.fulfill({ json: { status: "verification_only" } });
      }
      if (method === "POST" && pathname === verifyEndpoint) {
        assert.ok(verificationRequested, "Open the fictional verification link after requesting it");
        return await route.fulfill({ json: { path: signingPath } });
      }
    } catch {
      // Record only method and path for failed fixture requests.
    }
    failures.push(target === origin ? `${method} ${pathname}` : "External request");
    await route.abort();
  });
  return failures;
}

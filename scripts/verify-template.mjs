// Built production image + disposable PostgreSQL. No delivered accounts, files or provider calls.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, writeFile, rm, mkdir } from 'node:fs/promises';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes, randomUUID, createHash } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { zipSync, strToU8 } from 'fflate';
import { chromium } from 'playwright';
import pg from 'pg';
import {startAuthEmulator,nativeToken} from './test-native-auth.mjs';

const exec = promisify(execFile);
const COMPANY = 'aaca0000-0000-4000-8000-000000000001';
const publisherOrigin = 'https://runtime.example.test';
const publisherEndpoint = `${publisherOrigin}/cloud/auth/first-publisher`;
const publisherEmail = 'publisher@accord.test';

async function publisherFixtures(directory) {
  const adapter = join(directory, 'publisher.cjs');
  const preload = join(directory, 'publisher-fetch.cjs');
  // Exercise the real mount from the built route and mint workload tokens against local metadata.
  await writeFile(adapter, `
exports.requestFirstPublisher = async () => {
  if (process.env.ACCORD_TEST_PUBLISHER_UNAVAILABLE === '1') throw new Error('Fixture adapter unavailable');
  return Response.json({ email: ${JSON.stringify(publisherEmail)} });
};
`);
  await writeFile(preload, `
const fetch = globalThis.fetch;
globalThis.fetch = (input, init) => {
  const url = input instanceof Request ? input.url : String(input);
  if (url !== ${JSON.stringify(publisherEndpoint)}) return fetch(input, init);
  const request = new Request(input, init);
  if (request.method !== 'POST' || request.redirect !== 'error' ||
      request.headers.get('authorization') !== 'Bearer fixture-token') {
    return Promise.resolve(new Response(null, { status: 403 }));
  }
  return Promise.resolve(Response.json({ email: ${JSON.stringify(publisherEmail)} }));
};
`);
  let tokens = 0;
  const metadata = createServer((request, response) => {
    const url = new URL(request.url, publisherOrigin);
    response.setHeader('Metadata-Flavor', 'Google');
    if (url.pathname === '/computeMetadata/v1/instance/service-accounts/default/identity' &&
        url.searchParams.get('audience') === publisherEndpoint) {
      tokens++;
      response.end('fixture-token');
    } else {
      response.writeHead(404).end();
    }
  });
  metadata.listen(0, '127.0.0.1');
  await once(metadata, 'listening');
  const host = process.platform === 'darwin' ? 'host.docker.internal' : '127.0.0.1';
  return {
    mounts: ['--mount', `type=bind,src=${adapter},dst=/run/secrets/publisher.cjs,readonly`,
      '--mount', `type=bind,src=${preload},dst=/run/secrets/publisher-fetch.cjs,readonly`,
      '--env', 'NODE_OPTIONS=--require=/run/secrets/publisher-fetch.cjs'],
    environment: {
      METADATA_SERVER_DETECTION: 'assume-present',
      GCE_METADATA_HOST: `${host}:${metadata.address().port}`,
      NEANDER_AUTH_FIRST_PUBLISHER_URL: publisherEndpoint,
      NEANDER_PUBLISHED_RUNTIME_URL: publisherOrigin,
    },
    tokenCount: () => tokens,
    close: () => new Promise(resolve => metadata.close(resolve)),
  };
}

async function main() {
  const image = process.env.NEANDER_TEMPLATE_IMAGE, databaseUrl = process.env.NEANDER_TEMPLATE_TEST_DATABASE_URL, password = `Accord-fixture-${randomUUID()}`;
  assert.ok(image && databaseUrl && password, 'Use a built image and an explicitly disposable PostgreSQL database');
  assert.equal(process.env.DATABASE_URL, databaseUrl);
  const origin = new URL(process.env.BETTER_AUTH_URL);
  assert.ok(origin.protocol === 'http:' && ['127.0.0.1', 'localhost'].includes(origin.hostname));
  const name = `accord-check-${randomUUID().slice(0, 12)}`, directory = await mkdtemp(join(tmpdir(), 'accord-check-'));
  const bundle = join(directory, 'neander_environment'), runtimeDatabase = new URL(databaseUrl);
  if (process.platform === 'darwin' && ['127.0.0.1', 'localhost'].includes(runtimeDatabase.hostname)) runtimeDatabase.hostname = 'host.docker.internal';
  const environment = { DATABASE_URL: runtimeDatabase.href, BETTER_AUTH_URL: origin.origin, BETTER_AUTH_SECRET: process.env.BETTER_AUTH_SECRET,
    ACCORD_PUBLIC_SIGNING_QUOTA_BYTES: JSON.stringify({ [COMPANY.replace('aaca','AaCa')]: 1 }) };
  const writeEnvironment = () => writeFile(bundle,Object.entries(environment).map(([key,value])=>`${key}=${value}`).join('\n')+'\n',{mode:0o644});
  const db = new pg.Client({ connectionString: databaseUrl });
  let browser, authFixture, publisherFixture, connected = false;
  async function ready() {
    for (let attempt = 0; attempt < 120; attempt++) {
      try { if ((await fetch(`${origin.origin}/api/health`)).ok) return; } catch {}
      await delay(500);
    }
    throw new Error('Accord production image did not become ready');
  }
  async function json(response, status = 200) { assert.equal(response.status(), status, await response.text()); return response.json(); }
  try {
    authFixture = await startAuthEmulator();
    publisherFixture = await publisherFixtures(directory);
    Object.assign(environment,authFixture.runtimeEnvironment,publisherFixture.environment);
    environment.GOOGLE_CLOUD_PROJECT = authFixture.environment.NEANDER_AUTH_PROJECT_ID;
    environment.NEANDER_AUTH_CREDENTIAL_MODE = 'app-pass';
    for(const email of ['admin@accord.test','sender@accord.test','viewer@accord.test']){
      await authFixture.auth.createUser({email,password,emailVerified:true});
    }
    await writeEnvironment();
    const networking = process.platform === 'linux' ? ['--network', 'host', '--env', `PORT=${origin.port || 80}`] : ['--publish', `127.0.0.1:${origin.port || 80}:8080`];
    await exec('docker', ['run', '--detach', '--name', name, '--mount', `type=bind,src=${bundle},dst=/run/secrets/neander_environment,readonly`,
      ...publisherFixture.mounts, ...networking, image], { timeout: 60000 });
    await ready(); await db.connect(); connected = true;
    const checkSetup = async (input, status, code) => {
      const response = await fetch(`${origin.origin}/api/company-setup`, {
        method: 'POST', headers: { origin: origin.origin, 'content-type': 'application/json' },
        body: JSON.stringify(input),
      });
      assert.equal(response.status, status, `${environment.NEANDER_AUTH_CREDENTIAL_MODE ?? 'legacy'} returned the wrong setup status`);
      assert.equal((await response.json()).code, code);
    };
    const claim = (email, status, code) => checkSetup({ action: 'claim', company: 'Fixture Company',
      name: 'Fixture Owner', email, password, code: 'invalid-fixture-code' }, status, code);
    const restart = async () => {
      await writeEnvironment();
      await exec('docker', ['restart', name], { timeout: 60000 });
      await ready();
    };
    await claim('different@accord.test', 403, 'PUBLISHER_MISMATCH');
    await claim(publisherEmail, 401, 'INVALID_IDENTITY');
    environment.ACCORD_TEST_PUBLISHER_UNAVAILABLE = '1';
    await restart();
    await checkSetup({ action: 'request-link', email: publisherEmail }, 503, 'PUBLISHER_UNAVAILABLE');
    delete environment.ACCORD_TEST_PUBLISHER_UNAVAILABLE;
    environment.NEANDER_AUTH_CREDENTIAL_MODE = 'unknown-fixture-mode';
    await restart();
    await checkSetup({ action: 'request-link', email: publisherEmail }, 503, 'PUBLISHER_UNAVAILABLE');
    assert.equal(publisherFixture.tokenCount(), 0);
    for (const mode of ['google-id-token', undefined]) {
      if (mode === undefined) delete environment.NEANDER_AUTH_CREDENTIAL_MODE;
      else environment.NEANDER_AUTH_CREDENTIAL_MODE = mode;
      await restart();
      const previousTokens = publisherFixture.tokenCount();
      await claim(publisherEmail, 401, 'INVALID_IDENTITY');
      assert.equal(publisherFixture.tokenCount(), previousTokens + 1);
    }
    console.log('PASS: built publisher route selects mounted app-pass, Google ID token and legacy credentials and rejects invalid identities');
    const before = (await db.query('SELECT id FROM "user" WHERE email=$1', ['admin@accord.test'])).rows[0].id;
    await exec('pnpm', ['db:seed'], { timeout: 60000 });
    assert.equal((await db.query('SELECT id FROM "user" WHERE email=$1', ['admin@accord.test'])).rows[0].id,before);
    await exec('pnpm', ['exec', 'playwright', 'install', ...(process.platform === 'linux' ? ['--with-deps'] : []), 'chromium'], { timeout: 180000, maxBuffer: 8 * 1024 * 1024 });
    browser = await chromium.launch();
    const context = await browser.newContext({ viewport: { width: 1600, height: 1050 } }), page = await context.newPage();
    page.setDefaultTimeout(20000);
    await page.goto(`${origin.origin}/login`); assert.match(await page.title(), /Accord/);
    await page.getByLabel('Email address', { exact: true }).fill('admin@accord.test');
    await page.getByLabel('Password', { exact: true }).fill(password);
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await page.getByRole('heading', { name: 'Overview', exact: true }).waitFor();
    await page.getByRole('link', { name: 'Studio services agreement', exact: false }).first().waitFor();
    const workspace = await json(await context.request.get(`${origin.origin}/api/workspace`));
    assert.equal(workspace.company.id, COMPANY); assert.equal(workspace.role, 'admin'); assert.equal(workspace.envelopes.length, 3);
    const archived = workspace.envelopes.find(envelope => envelope.archived_at), draft = workspace.envelopes.find(envelope => envelope.title === 'Studio services agreement');
    assert.ok(archived && draft); assert.equal(draft.document_count, 2);
    const capture = process.env.ACCORD_CAPTURE_DIRECTORY;
    if (capture) { await mkdir(join(capture, 'screenshots'), { recursive: true }); await page.screenshot({ path: join(capture, 'thumbnail.png') }); }
    const deliveryRequests = [];
    const trackDeliveryRequest = request => {
      if (new URL(request.url()).pathname === '/api/manage/deliveries') deliveryRequests.push(request.method());
    };
    page.on('request', trackDeliveryRequest);
    await page.goto(`${origin.origin}/settings/email-jobs`);
    for (const [width,height] of [[1440,900],[820,900],[375,812],[1280,600],[375,600]]) {
      await page.setViewportSize({width,height});
      await page.getByRole('link', {name:'Download recovery export'}).waitFor();
      await page.getByText('Check delivery setup and scheduler status.', {exact:true}).waitFor();
      assert.equal(await page.getByText('Recent job runs', {exact:true}).count(),0);
      assert.equal(await page.getByText('No job runs yet.', {exact:true}).count(),0);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1));
      if (capture) await page.screenshot({path:join(capture,'screenshots',`email-jobs-${width}x${height}.png`)});
    }
    page.off('request', trackDeliveryRequest);
    assert.deepEqual(deliveryRequests, []);
    await page.setViewportSize({width:1600,height:1050});
    await page.goto(origin.origin);
    await page.getByRole('combobox', { name: 'Show', exact: true }).click();
    await page.getByRole('option', { name: 'Archived envelopes', exact: true }).click();
    await page.getByRole('link', { name: archived.title, exact: false }).first().waitFor();
    assert.equal(await page.getByRole('link', { name: 'Studio services agreement', exact: false }).count(), 0);
    const exportLink = await page.getByRole('link', { name: 'Export CSV', exact: false }).getAttribute('href');
    assert.equal(new URL(exportLink, origin).searchParams.get('visibility'), 'archived');
    const exported = await context.request.get(new URL(exportLink, origin).href);
    assert.equal(exported.status(), 200); const csv = await exported.text();
    assert.ok(csv.includes(archived.title) && !csv.includes(draft.title)); assert.equal(csv.split('\r\n').length, 2);
    if (capture) await page.screenshot({ path: join(capture, 'screenshots/archived.png') });
    const envelope = await json(await context.request.get(`${origin.origin}/api/envelopes/${draft.id}`));
    const document = envelope.documents[0];
    const pdf = await context.request.get(`${origin.origin}/api/envelopes/${draft.id}/documents?file=${document.id}`);
    assert.equal(pdf.status(), 200); const bytes = await pdf.body(); assert.ok(bytes.subarray(0, 5).toString() === '%PDF-');
    assert.equal(createHash('sha256').update(bytes).digest('hex'), document.sha256);
    await page.goto(`${origin.origin}/envelopes/${draft.id}`);
    await page.getByRole('heading', { name: 'Studio services agreement', exact: true }).waitFor();
    await page.locator('canvas').first().waitFor();
    await page.waitForFunction(() => { const canvas = document.querySelector('.pdf-frame canvas'); return canvas && canvas.width > 500 && canvas.height > 500 && !document.querySelector('.pdf-loading'); });
    assert.equal(await page.locator('.pdf-frame [role=alert]').count(), 0);
    assert.ok(await page.locator('.pdf-frame canvas').evaluate(canvas => {
      const pixels = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
      let ink = 0; for (let index = 0; index < pixels.length; index += 16) if (pixels[index] < 230 && pixels[index + 1] < 230 && pixels[index + 2] < 230 && pixels[index + 3] > 0) ink++;
      return ink > 10;
    }), 'The PDF must contain rendered document content');
    if (capture) await page.screenshot({ path: join(capture, 'screenshots/agreement.png') });
    const contacts = await json(await context.request.get(`${origin.origin}/api/manage/contacts`)); assert.equal(contacts.length, 2);
    const contact = contacts[0], editedName = `Template edit ${randomUUID().slice(0, 8)}`;
    await json(await context.request.post(`${origin.origin}/api/manage/contacts`, { headers: { origin: origin.origin }, data: { id: contact.id, name: editedName, email: contact.email } }));
    await exec('pnpm', ['db:seed'], { timeout: 60000 });

    const proposal = workspace.envelopes.find(item => item.title === 'Design proposal');
    assert.ok(proposal);
    const fixture = await json(await context.request.get(`${origin.origin}/api/envelopes/${proposal.id}`));
    const [recipient] = fixture.recipients;
    const headers = { origin: origin.origin };
    await json(await context.request.patch(`${origin.origin}/api/envelopes/${proposal.id}`, { headers, data: {
      version: fixture.version, title: fixture.title, routing: 'parallel', folder: fixture.folder, tags: fixture.tags,
      recipients: [{ id: recipient.id, name: recipient.name, email: recipient.email, order: recipient.routing_order }],
      fields: fixture.fields.filter(field => field.recipientId === recipient.id),
    } }));
    const snapshot = await json(await context.request.post(`${origin.origin}/api/manage/template-save`, { headers, data: {
      envelopeId: proposal.id, name: 'Quota fixture', roles: [{ recipientId: recipient.id, name: 'Signer' }],
    } }));
    const links = await json(await context.request.post(`${origin.origin}/api/manage/signing-links`, { headers, data: {
      action: 'publish', templateId: snapshot.id, title: 'Quota fixture',
    } }));
    const publication = links.find(link => link.template_id === snapshot.id);
    assert.ok(publication);
    const proof = randomBytes(32).toString('base64url');
    // Seed a verified fictional mailbox proof without sending provider mail.
    await db.query(`INSERT INTO signing_link_claims(link_id,name,email,token_hash,expires_at)
      VALUES ($1,'Fictional signer','quota-check@accord.test',$2,now()+interval '5 minutes')`,
      [publication.id, createHash('sha256').update(proof).digest('hex')]);
    const redeem = () => context.request.post(`${origin.origin}/api/public-signing/verify/${proof}`, { headers });
    assert.equal((await json(await redeem(),409)).code,'SIGNING_STORAGE_LIMIT');

    environment.ACCORD_PUBLIC_SIGNING_QUOTA_BYTES = JSON.stringify({ [COMPANY]: 1024 * 1024 * 1024 });
    await writeEnvironment();
    await exec('docker', ['restart', name], { timeout: 60000 }); await ready();
    assert.match((await json(await redeem())).path,/^\/sign\//);
    const after = await json(await context.request.get(`${origin.origin}/api/manage/contacts`)); assert.equal(after.find(item => item.id === contact.id).name, editedName);
    assert.equal((await fetch(`${origin.origin}/api/envelopes?visibility=archived`)).status, 401);
    for (const [email, role] of [['sender@accord.test', 'sender'], ['viewer@accord.test', 'read-only']]) {
      const isolated = await browser.newContext();
      const idToken=await nativeToken(authFixture.environment,email,password);
      await json(await isolated.request.post(`${origin.origin}/api/auth/managed`, { headers: { origin: origin.origin }, data: { idToken } }));
      assert.equal((await json(await isolated.request.get(`${origin.origin}/api/workspace`))).role, role);
      assert.equal((await isolated.request.get(`${origin.origin}/api/manage/settings`)).status(), 403);
      if (role === 'read-only') assert.equal((await isolated.request.post(`${origin.origin}/api/envelopes`, { headers: { origin: origin.origin }, data: { title: 'Forbidden viewer write' } })).status(), 403);
      await isolated.close();
    }
    const upload = await json(await context.request.post(`${origin.origin}/api/envelopes`, {
      headers, data: { title: 'Fictional DOCX upload' },
    }), 201);
    const path = `${origin.origin}/api/envelopes/${upload.id}/documents`;
    const docx = Buffer.from(zipSync({
      '[Content_Types].xml': strToU8('<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>'),
      'word/document.xml': strToU8('<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Fictional agreement</w:t></w:r></w:p></w:body></w:document>'),
    }));
    const result = await json(await context.request.post(path, {
      headers: { ...headers, 'x-envelope-version': String(upload.version), 'x-file-name': 'Fictional.docx',
        'content-type': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' },
      data: docx,
    }), 201);
    assert.equal(result.documents.length, 1);
    const [converted] = result.documents;
    assert.equal(converted.name, 'Fictional.pdf');
    assert.equal(converted.converted, true);
    const downloaded = await context.request.get(path, { params: { file: converted.id } });
    assert.equal(downloaded.status(), 200);
    const convertedPdf = await downloaded.body();
    assert.equal(convertedPdf.subarray(0, 5).toString(), '%PDF-');
    assert.equal(createHash('sha256').update(convertedPdf).digest('hex'), converted.sha256);
    console.log('PASS: production image, browser login, fictional PDFs, DOCX conversion, archived UI/CSV, roles, repeat seed preservation and edit persistence after restart');
  } finally {
    await browser?.close(); if (connected) await db.end();
    try { await exec('docker', ['rm', '--force', name], { timeout: 30000 }); } finally {
      await publisherFixture?.close(); await authFixture?.close(); await rm(directory, { recursive: true, force: true });
    }
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });

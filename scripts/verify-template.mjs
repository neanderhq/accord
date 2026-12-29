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
const previewHelperPath = '/run/secrets/preview-owner.cjs';

async function publisherFixtures(directory) {
  const adapter = join(directory, 'publisher.cjs');
  const preview = join(directory, 'preview-owner.cjs');
  const preload = join(directory, 'publisher-fetch.cjs');
  // Exercise the mounted contracts from the built route.
  await writeFile(adapter, `
exports.requestFirstPublisher = async () => {
  if (process.env.ACCORD_TEST_PUBLISHER_UNAVAILABLE === '1') throw new Error('Fixture adapter unavailable');
  return Response.json({ email: process.env.ACCORD_TEST_PUBLISHER_EMAIL });
};
`);
  await writeFile(preview, `
exports.requestPreviewOwner = async () =>
  process.env.ACCORD_TEST_PREVIEW_NO_OWNER === '1' ? null : process.env.ACCORD_TEST_PUBLISHER_EMAIL;
`);
  await writeFile(preload, `
const fetch = globalThis.fetch;
const emulatorFetch = (input, init) => {
  const url = input instanceof Request ? input.url : String(input);
  const endpoint = new URL(url);
  if (process.env.NEANDER_AUTH_PROJECT_ID?.startsWith('demo-') &&
      endpoint.origin === process.env.ACCORD_TEST_AUTH_EMULATOR_URL &&
      endpoint.pathname.startsWith('/identitytoolkit.googleapis.com/')) {
    if (process.env.ACCORD_TEST_AUTH_TRANSPORT_FAILURE === '1') throw new TypeError('Synthetic emulator transport failure');
    // Keep app/browser configuration loopback-only. Only this mounted test transport
    // maps server REST requests to the same official emulator as the Admin SDK.
    endpoint.host = process.env.FIREBASE_AUTH_EMULATOR_HOST;
    return fetch(input instanceof Request ? new Request(endpoint, input) : endpoint, init);
  }
  return fetch(input, init);
};
globalThis.fetch = async (input, init) => {
  const url = input instanceof Request ? input.url : String(input);
  if (process.env.ACCORD_TEST_REJECT_PUBLISHER_IDENTITY === '1') {
    const endpoint = new URL(url);
    if (endpoint.origin === process.env.ACCORD_TEST_AUTH_EMULATOR_URL &&
        endpoint.pathname === '/identitytoolkit.googleapis.com/v1/accounts:signInWithEmailLink') {
      const exchange = await emulatorFetch(input, init);
      if (!exchange.ok) return exchange;
      const identity = await exchange.json();
      if (typeof identity.idToken !== 'string' || !identity.idToken) {
        throw new Error('Expected a successful emulator link exchange');
      }
      // Exercise Accord's real token verification after the emulator accepts the link.
      return Response.json({ idToken: 'invalid-fixture-id-token' });
    }
  }
  if (url === ${JSON.stringify(publisherEndpoint)}) throw new Error('Unexpected direct publisher fetch');
  return emulatorFetch(input, init);
};
`);
  let tokens = 0;
  const metadata = createServer((request, response) => {
    const url = new URL(request.url, publisherOrigin);
    response.setHeader('Metadata-Flavor', 'Google');
    if (url.pathname === '/computeMetadata/v1/instance/service-accounts/default/identity') tokens++;
    response.writeHead(404).end();
  });
  metadata.listen(0, '127.0.0.1');
  await once(metadata, 'listening');
  const host = process.platform === 'darwin' ? 'host.docker.internal' : '127.0.0.1';
  return {
    mounts: ['--mount', `type=bind,src=${adapter},dst=/run/secrets/publisher.cjs,readonly`,
      '--mount', `type=bind,src=${preview},dst=${previewHelperPath},readonly`,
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
  const setupSchemas = [];
  let browser, authFixture, publisherFixture, connected = false;
  async function isolateSetupDatabase() {
    const schema = `setup_test_${randomUUID().replaceAll('-', '')}`;
    await db.query(`CREATE SCHEMA "${schema}"`);
    setupSchemas.push(schema);
    for (const table of ['companies', 'user', 'staff_identities', 'session', 'memberships', 'audit_events', 'request_limits']) {
      await db.query(`CREATE TABLE "${schema}"."${table}" (LIKE public."${table}" INCLUDING ALL)`);
    }
    const url = new URL(runtimeDatabase);
    url.searchParams.set('options', `-c search_path=${schema},public`);
    environment.DATABASE_URL = url.href;
    environment.ACCORD_TEST_PUBLISHER_EMAIL = `publisher-${schema.slice(-12)}@accord.test`;
    return schema;
  }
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
    await db.connect(); connected = true;
    await isolateSetupDatabase();
    await writeEnvironment();
    const networking = process.platform === 'linux' ? ['--network', 'host', '--env', `PORT=${origin.port || 80}`] : ['--publish', `127.0.0.1:${origin.port || 80}:8080`];
    await exec('docker', ['run', '--detach', '--name', name, '--mount', `type=bind,src=${bundle},dst=/run/secrets/neander_environment,readonly`,
      ...publisherFixture.mounts, ...networking, image], { timeout: 60000 });
    await ready();
    const checkSetup = async (input, status) => {
      const response = await fetch(`${origin.origin}/api/company-setup`, {
        method: 'POST', headers: { origin: origin.origin, 'content-type': 'application/json' },
        body: JSON.stringify(input),
      });
      const body = await response.json().catch(() => ({ code: 'INVALID_JSON_RESPONSE' }));
      // Only a bounded public error code is safe to report: never bodies, links or cookies.
      const code = typeof body?.code === 'string' && /^[A-Z_]{1,64}$/.test(body.code) ? body.code : 'NO_ERROR_CODE';
      assert.equal(response.status, status, `Company setup ${input.action}: HTTP ${response.status}, code ${code}`);
      return { body, cookie: response.headers.get('set-cookie') };
    };
    const claim = (email, code, status) => checkSetup({ action: 'claim', company: 'Fixture Company',
      name: 'Fixture Owner', email, password, code }, status);
    const requestLink = (email, status) => checkSetup({ action: 'request-link', email }, status);
    const tenant = authFixture.environment.NEANDER_AUTH_TENANT_ID;
    const mailbox = new URL(`/emulator/v1/projects/${authFixture.environment.NEANDER_AUTH_PROJECT_ID}/tenants/${tenant}/oobCodes`,
      authFixture.environment.ACCORD_TEST_AUTH_EMULATOR_URL);
    const claimWithLink = async (email, status) => {
      assert.equal((await requestLink(email, 200)).body.requested, true);
      const response = await fetch(mailbox);
      assert.equal(response.status, 200);
      const { oobCodes } = await response.json();
      const code = oobCodes.findLast(item => item.email === email && item.requestType === 'EMAIL_SIGNIN')?.oobCode;
      assert.ok(code, 'The tenant emulator must issue a publisher sign-in link');
      return claim(email, code, status);
    };
    const restart = async () => {
      await writeEnvironment();
      await exec('docker', ['restart', name], { timeout: 60000 });
      await ready();
    };
    const checkNoSetupWrites = async schema => {
      const writes = await db.query(`SELECT
        (SELECT count(*)::int FROM "${schema}".companies) AS companies,
        (SELECT count(*)::int FROM "${schema}".memberships) AS memberships,
        (SELECT count(*)::int FROM "${schema}".session) AS sessions`);
      assert.deepEqual(writes.rows, [{ companies: 0, memberships: 0, sessions: 0 }]);
    };
    const checkOwnerClaim = async (schema, email, context) => {
      const accepted = await claimWithLink(email, 201);
      assert.deepEqual(accepted.body, { created: true });
      assert.ok(accepted.cookie?.startsWith(`accord.${tenant}.session=`));
      assert.match(accepted.cookie, /; HttpOnly/);
      const { uid } = await authFixture.auth.getUserByEmail(email);
      const memberships = await db.query(`SELECT m.role, m.active, u.email, i.tenant_id, i.provider_uid
        FROM "${schema}".memberships m
        LEFT JOIN "${schema}"."user" u ON u.id = m.user_id
        LEFT JOIN "${schema}".staff_identities i ON i.user_id = m.user_id`);
      assert.deepEqual(memberships.rows, [{ role: 'admin', active: true, email, tenant_id: tenant, provider_uid: uid }]);
      console.log(`PASS: built image grants one administrator membership to the verified owner in ${context}`);
    };
    const publisherEmail = environment.ACCORD_TEST_PUBLISHER_EMAIL;
    environment.ACCORD_TEST_AUTH_TRANSPORT_FAILURE = '1';
    await restart();
    assert.equal((await requestLink(publisherEmail, 503)).body.code, 'AUTH_PROVIDER_UNAVAILABLE');
    assert.equal((await claim(publisherEmail, 'unused-fixture-code', 503)).body.code, 'AUTH_PROVIDER_UNAVAILABLE');
    await checkNoSetupWrites(setupSchemas[0]);
    delete environment.ACCORD_TEST_AUTH_TRANSPORT_FAILURE;
    await restart();
    console.log('PASS: built image reports emulator transport failures as HTTP 503 without setup writes');
    assert.equal((await claim('different@accord.test', 'unused-fixture-code', 403)).body.code, 'PUBLISHER_MISMATCH');
    environment.ACCORD_TEST_PUBLISHER_UNAVAILABLE = '1';
    await restart();
    assert.equal((await requestLink(publisherEmail, 503)).body.code, 'PUBLISHER_UNAVAILABLE');
    delete environment.ACCORD_TEST_PUBLISHER_UNAVAILABLE;
    for (const mode of ['unknown-fixture-mode', 'google-id-token', undefined]) {
      if (mode === undefined) delete environment.NEANDER_AUTH_CREDENTIAL_MODE;
      else environment.NEANDER_AUTH_CREDENTIAL_MODE = mode;
      await restart();
      assert.equal((await requestLink(publisherEmail, 503)).body.code, 'PUBLISHER_UNAVAILABLE');
    }

    const appPassSchema = await isolateSetupDatabase();
    const appPassEmail = environment.ACCORD_TEST_PUBLISHER_EMAIL;
    environment.NEANDER_AUTH_CREDENTIAL_MODE = 'app-pass';
    environment.ACCORD_TEST_REJECT_PUBLISHER_IDENTITY = '1';
    await restart();
    const rejected = await claimWithLink(appPassEmail, 401);
    assert.equal(rejected.body.code, 'INVALID_IDENTITY');
    assert.equal(rejected.body.error, 'Sign in again with your workspace identity.');
    assert.equal(rejected.cookie, null);
    await checkNoSetupWrites(appPassSchema);
    delete environment.ACCORD_TEST_REJECT_PUBLISHER_IDENTITY;
    console.log('PASS: built image rejects failed publisher identity verification after link exchange without granting a membership or session');
    await restart();
    await checkOwnerClaim(appPassSchema, appPassEmail, 'published app-pass mode');

    const previewSchema = await isolateSetupDatabase();
    const previewEmail = environment.ACCORD_TEST_PUBLISHER_EMAIL;
    delete environment.NEANDER_AUTH_CREDENTIAL_MODE;
    delete environment.NEANDER_AUTH_FIRST_PUBLISHER_URL;
    delete environment.NEANDER_PUBLISHED_RUNTIME_URL;
    environment.NEANDER_PREVIEW_ACCOUNT_LINK_HELPER = '/run/secrets/missing-preview-helper.cjs';
    await restart();
    assert.equal((await requestLink(previewEmail, 503)).body.code, 'PUBLISHER_UNAVAILABLE');
    environment.NEANDER_PREVIEW_ACCOUNT_LINK_HELPER = previewHelperPath;
    environment.ACCORD_TEST_PREVIEW_NO_OWNER = '1';
    await restart();
    assert.equal((await claim(previewEmail, 'unused-fixture-code', 403)).body.code, 'PUBLISHER_MISMATCH');
    delete environment.ACCORD_TEST_PREVIEW_NO_OWNER;
    await restart();
    assert.equal((await claim('different@accord.test', 'unused-fixture-code', 403)).body.code, 'PUBLISHER_MISMATCH');
    await checkNoSetupWrites(previewSchema);
    await checkOwnerClaim(previewSchema, previewEmail, 'managed Preview');
    assert.equal(publisherFixture.tokenCount(), 0);

    environment.DATABASE_URL = runtimeDatabase.href;
    await restart();
    const before = (await db.query('SELECT id FROM "user" WHERE email=$1', ['admin@accord.test'])).rows[0].id;
    await exec('pnpm', ['db:seed'], { timeout: 60000 });
    assert.equal((await db.query('SELECT id FROM "user" WHERE email=$1', ['admin@accord.test'])).rows[0].id,before);
    await exec('pnpm', ['exec', 'playwright', 'install', ...(process.platform === 'linux' ? ['--with-deps'] : []), 'chromium'], { timeout: 180000, maxBuffer: 8 * 1024 * 1024 });
    browser = await chromium.launch();
    const context = await browser.newContext({ viewport: { width: 1600, height: 1050 } }), page = await context.newPage();
    page.setDefaultTimeout(20000);
    await page.goto(`${origin.origin}/login`); assert.match(await page.title(), /E-Signatures/);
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
      await page.getByText('See whether email is on, and what to do while it is off.', {exact:true}).waitFor();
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
    await page.getByRole('button', { name: 'Continue', exact: true }).click();
    await page.getByRole('heading', { name: 'Studio services agreement', exact: true }).waitFor();
    const drawnPage = page.locator('.place-desk .document-page[data-drawn]').first();
    await drawnPage.waitFor();
    await page.waitForFunction(() => { const canvas = document.querySelector('.place-desk .document-page[data-drawn] canvas'); return canvas && canvas.width > 500 && canvas.height > 500; });
    assert.equal(await page.locator('.place-desk .document [role=alert]').count(), 0);
    assert.ok(await drawnPage.locator('canvas').evaluate(canvas => {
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
    const publish = () => context.request.post(`${origin.origin}/api/manage/signing-links`, { headers, data: {
      action: 'publish', templateId: snapshot.id, title: 'Quota fixture',
    } });
    assert.equal((await json(await publish(), 409)).code, 'EMAIL_OFF');
    // Publishing needs email settings but sends nothing. The container has no mail credentials.
    const mailSettings = { AWS_REGION: 'us-east-1', NEANDER_EMAIL_FROM: 'no-reply@accord.test', AWS_SES_CONFIGURATION_SET: 'fixture' };
    Object.assign(environment, mailSettings);
    await restart();
    const links = await json(await publish());
    for (const key of Object.keys(mailSettings)) delete environment[key];
    await restart();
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
    await restart();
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
    await browser?.close();
    try { await exec('docker', ['rm', '--force', name], { timeout: 30000 }); } finally {
      try {
        for (const schema of setupSchemas) await db.query(`DROP SCHEMA "${schema}" CASCADE`);
      } finally {
        if (connected) await db.end();
        await publisherFixture?.close(); await authFixture?.close(); await rm(directory, { recursive: true, force: true });
      }
    }
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });

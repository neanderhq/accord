import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { setTimeout as pause } from 'node:timers/promises';

const origin = new URL(process.env.NEANDER_CERTIFICATION_ORIGIN);
const inbox = process.env.NEANDER_CERTIFICATION_INBOX;
const mailToken = process.env.NEANDER_CERTIFICATION_MAIL_TOKEN;
assert.equal(origin.href, `${origin.origin}/`);
assert.equal(origin.protocol, 'https:');
assert.ok(inbox && mailToken, 'Require the disposable staging inbox');

let cookie;
async function app(path, { status = 200, method = 'GET', body, headers = {}, anonymous = false } = {}) {
  const response = await fetch(new URL(path, origin), {
    method, redirect: 'error', signal: AbortSignal.timeout(20_000),
    headers: {
      Origin: origin.origin,
      ...(!anonymous && cookie ? { Cookie: cookie } : {}),
      ...(body ? { 'Content-Type': 'application/json' } : {}),
      ...headers,
    },
    body: JSON.stringify(body),
  });
  assert.equal(response.status, status, `${method} ${path}`);
  return response;
}

function session(response) {
  const value = response.headers.getSetCookie().map(part => part.split(';', 1)[0]).join('; ');
  assert.ok(value, 'Sign-in establishes a session');
  return value;
}

async function mailbox(path) {
  const response = await fetch(new URL(path, 'https://api.mail.tm'), {
    headers: { Authorization: `Bearer ${mailToken}` }, redirect: 'error', signal: AbortSignal.timeout(15_000),
  });
  assert.equal(response.status, 200, 'Read the disposable mailbox');
  return response.json();
}

async function waitForMail(subject, link, timeout = 180_000) {
  const inspected = new Set();
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    for (const listed of (await mailbox('/messages'))['hydra:member']) {
      if (inspected.has(listed.id) || !subject.test(listed.subject)) continue;
      const message = await mailbox(`/messages/${encodeURIComponent(listed.id)}`);
      const content = [message.text, ...(message.html || [])].join('\n');
      if (message.to.some(item => item.address === inbox) && content.includes(origin.origin + link)) return message.id;
      inspected.add(listed.id);
    }
    await pause(3_000);
  }
  throw new Error('No matching email arrived from this deployment');
}

const ready = await app('/ready');
assert.equal(await ready.text(), '');
assert.equal(ready.headers.has('set-cookie'), false);

const key = process.env.NEANDER_CERTIFICATION_COMPANY_SETUP_KEY;
assert.ok(key, 'Require the disposable company setup credential');
const config = await (await app('/api/auth/managed')).json();
assert.ok(config.apiKey && config.tenantId && config.projectId && config.authDomain);
assert.equal(Boolean(config.emulatorUrl), false);
const provider = 'https://identitytoolkit.googleapis.com/v1/accounts';
async function identity(action, body) {
  const target = new URL(`${provider}:${action}`);
  target.searchParams.set('key', config.apiKey);
  const response = await fetch(target, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Referer: origin.href },
    body: JSON.stringify({ ...body, tenantId: config.tenantId }),
    redirect: 'error', signal: AbortSignal.timeout(20_000),
  });
  assert.equal(response.status, 200, `Managed identity ${action}`);
  return response.json();
}

const credentials = { email: inbox, password: `Accord-${randomUUID()}`, returnSecureToken: true };
const registered = await identity('signUp', credentials);
const seen = new Set((await mailbox('/messages'))['hydra:member'].map(message => message.id));
await identity('sendOobCode', { idToken: registered.idToken, requestType: 'VERIFY_EMAIL' });
const mailDeadline = Date.now() + 150_000;
let verificationCode;
while (!verificationCode && Date.now() < mailDeadline) {
  for (const listed of (await mailbox('/messages'))['hydra:member']) {
    if (seen.has(listed.id) || !/verify/i.test(listed.subject)) continue;
    const message = await mailbox(`/messages/${encodeURIComponent(listed.id)}`);
    seen.add(listed.id);
    if (!message.to.some(item => item.address === inbox)) continue;
    for (const raw of message.text?.match(/https:\/\/[^\s<>]+/g) || []) {
      const link = new URL(raw);
      if (link.host !== config.authDomain && link.host !== `${config.projectId}.firebaseapp.com`) continue;
      if (link.searchParams.get('mode') !== 'verifyEmail' || link.searchParams.get('tenantId') !== config.tenantId) continue;
      verificationCode = link.searchParams.get('oobCode');
      if (verificationCode) break;
    }
    if (verificationCode) break;
  }
  if (!verificationCode) await pause(3_000);
}
assert.ok(verificationCode, 'Managed auth delivers its staging verification email');
await identity('update', { oobCode: verificationCode });
const signed = await identity('signInWithPassword', credentials);
const company = 'Fictional Accord signing team';
await app('/api/me', { status: 401 });
cookie = session(await app('/api/company-setup', {
  status: 201, method: 'POST', body: { company, name: 'Fictional Accord owner', idToken: signed.idToken, key },
}));

let contactId;
let messageId;
let userId;
try {
  const workspace = await (await app('/api/workspace')).json();
  assert.equal(workspace.company.name, company);
  assert.equal(workspace.role, 'admin');
  userId = workspace.userId;
  assert.ok(userId);
  const name = `Fictional signer ${randomUUID()}`;
  const saved = await (await app('/api/manage/contacts', { method: 'POST', body: { name, email: inbox } })).json();
  contactId = saved.id;
  assert.ok(contactId);
  const contacts = await (await app('/api/manage/contacts')).json();
  assert.ok(contacts.some(contact => contact.id === contactId && contact.name === name));
  const invitation = await (await app('/api/manage/invite', {
    method: 'POST', body: { email: inbox, role: 'admin' },
  })).json();
  assert.equal(invitation.queued, true);
  messageId = await waitForMail(/^You are invited to Accord$/, '/invite/');
} finally {
  await app('/api/auth/managed', { method: 'DELETE' });
}

await writeFile(process.argv[2], JSON.stringify({
  auth: { status: 'passed', reference: `verified-user:${userId}` },
  database: { status: 'passed', reference: `contact:${contactId}` },
  email: { status: 'passed', reference: `message:${messageId}` },
  scheduling: { status: 'passed', reference: `scheduled-invitation:${messageId}` },
  functions: { status: 'passed', reference: `accord-jobs-delivery:${messageId}` },
}));

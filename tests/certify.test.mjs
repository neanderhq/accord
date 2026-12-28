import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

test('staging certification sets up the publisher and verifies delivery to a separate teammate', async t => {
  const origin = 'https://accord-staging.test';
  const publisher = 'publisher@accord.test';
  const teammate = 'teammate@accord.test';
  const directory = await mkdtemp(join(tmpdir(), 'accord-certify-'));
  const report = join(directory, 'report.json');
  const environment = {
    NEANDER_CERTIFICATION_ORIGIN: origin,
    NEANDER_CERTIFICATION_INBOX: publisher,
    NEANDER_CERTIFICATION_MAIL_TOKEN: 'publisher-fixture',
    NEANDER_CERTIFICATION_TEAMMATE_INBOX: teammate,
    NEANDER_CERTIFICATION_TEAMMATE_MAIL_TOKEN: 'teammate-fixture',
  };
  const previousEnvironment = Object.keys(environment).map(key => [key, process.env[key]]);
  const previousArgv = process.argv;
  t.after(async () => {
    process.argv = previousArgv;
    for (const [key, value] of previousEnvironment) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    await rm(directory, { recursive: true, force: true });
  });
  Object.assign(process.env, environment);
  process.argv = [...previousArgv.slice(0, 2), report];

  const setupLink = new URL('https://auth.accord.test/action');
  setupLink.searchParams.set('continueUrl', `${origin}/login?entry=setup`);
  setupLink.searchParams.set('tenantId', 'test-tenant');
  setupLink.searchParams.set('oobCode', 'test-code');
  const inviteSubject = 'You are invited to Neander E-Signatures';
  const invitation = (id, address, linkOrigin) => ({
    id, subject: inviteSubject, to: [{ address }], text: `${linkOrigin}/invite/fictional`,
  });
  const messages = [
    invitation('wrongRecipient', publisher, origin),
    invitation('wrongDeployment', teammate, 'https://older-staging.test'),
    invitation('teammateInvite', teammate, origin),
  ];
  let setupRequested = false;
  let invitationQueued = false;
  let contactName;

  t.mock.method(globalThis, 'fetch', async (url, options) => {
    const path = url.pathname;
    if (url.origin === 'https://api.mail.tm') {
      const reader = options.headers.Authorization;
      if (reader === 'Bearer publisher-fixture') {
        if (path === '/messages') return Response.json({ 'hydra:member': setupRequested ? [{ id: 'setup' }] : [] });
        assert.equal(path, '/messages/setup');
        return Response.json({ to: [{ address: publisher }], text: setupLink.href });
      }
      assert.equal(reader, 'Bearer teammate-fixture');
      assert.equal(invitationQueued, true);
      if (path === '/messages') return Response.json({ 'hydra:member': messages });
      const message = messages.find(({ id }) => path === `/messages/${id}`);
      assert.ok(message, `Unexpected message lookup: ${path}`);
      return Response.json(message);
    }

    assert.equal(url.origin, origin);
    const body = options.body && JSON.parse(options.body);
    switch (`${options.method} ${path}`) {
      case 'GET /ready': return new Response();
      case 'GET /api/auth/managed':
        return Response.json({ apiKey: 'fixture', tenantId: 'test-tenant', projectId: 'test-project', authDomain: 'auth.accord.test' });
      case 'GET /api/me': return new Response(null, { status: 401 });
      case 'POST /api/company-setup':
        assert.equal(body.email, publisher);
        if (body.action === 'request-link') {
          setupRequested = true;
          return Response.json({ requested: true });
        }
        assert.equal(body.action, 'claim');
        assert.equal(body.code, 'test-code');
        return Response.json({ created: true }, { status: 201, headers: { 'Set-Cookie': 'session=fixture' } });
      case 'GET /api/workspace':
        return Response.json({ company: { name: 'Fictional Accord signing team' }, role: 'admin', userId: 'owner' });
      case 'POST /api/manage/contacts':
        contactName = body.name;
        return Response.json({ id: 'contact' });
      case 'GET /api/manage/contacts':
        return Response.json([{ id: 'contact', name: contactName }]);
      case 'POST /api/manage/invite':
        assert.equal(options.headers.Cookie, 'session=fixture');
        if (body.email === publisher) return Response.json({ code: 'MEMBERSHIP_EXISTS' }, { status: 409 });
        assert.deepEqual(body, { email: teammate, role: 'admin' });
        invitationQueued = true;
        return Response.json({ queued: true });
      case 'DELETE /api/auth/managed': return Response.json({});
      default: assert.fail(`Unexpected request: ${options.method} ${path}`);
    }
  });

  await import('../.neander/certify.mjs');
  const result = JSON.parse(await readFile(report, 'utf8'));
  assert.deepEqual(result.email, { status: 'passed', reference: 'message:teammateInvite' });
  assert.deepEqual(result.scheduling, { status: 'passed', reference: 'scheduled-invitation:teammateInvite' });
  assert.deepEqual(result.functions, { status: 'passed', reference: 'accord-jobs-delivery:teammateInvite' });
});

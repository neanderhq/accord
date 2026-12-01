// Official Firebase Auth emulator, scoped to this disposable test run.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { once } from 'node:events';
import { mkdtemp, open, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { initializeApp as adminApp, deleteApp as deleteAdminApp } from 'firebase-admin/app';
import { getAuth as adminAuth } from 'firebase-admin/auth';
import { initializeApp, deleteApp } from 'firebase/app';
import { getAuth, connectAuthEmulator, signInWithEmailAndPassword, signOut } from 'firebase/auth';

const require = createRequire(import.meta.url);
async function unusedPort() {
  const server = createServer(); server.listen(0, '127.0.0.1'); await once(server, 'listening');
  const port = server.address().port; await new Promise(resolve => server.close(resolve)); return port;
}

export async function startAuthEmulator() {
  const directory = await mkdtemp(join(tmpdir(), 'accord-auth-'));
  const ports = await Promise.all([unusedPort(), unusedPort(), unusedPort()]);
  const projectId = 'demo-accord-' + randomUUID().slice(0, 8);
  const configFile = join(directory, 'firebase.json');
  await writeFile(configFile, JSON.stringify({ emulators: {
    auth: { host: '127.0.0.1', port: ports[0] }, hub: { host: '127.0.0.1', port: ports[1] },
    logging: { host: '127.0.0.1', port: ports[2] }, ui: { enabled: false }, singleProjectMode: true,
  } }));
  const log = await open(join(directory, 'emulator.log'), 'w', 0o600);
  const child = spawn(process.execPath, [require.resolve('firebase-tools/lib/bin/firebase.js'), 'emulators:start', '--only', 'auth', '--project', projectId, '--config', configFile], {
    cwd: directory, env: { ...process.env, CI: 'true', FIREBASE_CLI_DISABLE_UPDATE_CHECK: 'true' }, stdio: ['ignore', log.fd, log.fd],
  });
  const origin = 'http://127.0.0.1:' + ports[0];
  const closeProcess = async () => {
    if (child.exitCode === null) { child.kill('SIGINT'); await once(child, 'exit'); }
    await log.close(); await rm(directory, { recursive: true, force: true });
  };
  try {
    let ready = false;
    for (let index = 0; index < 120; index++) {
      if (child.exitCode !== null) throw new Error('Firebase Auth emulator exited: ' + (await readFile(join(directory, 'emulator.log'), 'utf8')).slice(-2500));
      try { if ((await fetch(origin + '/emulator/v1/projects/' + projectId + '/config')).ok) { ready = true; break; } } catch {}
      await delay(250);
    }
    assert.ok(ready, 'Official Firebase Auth emulator must be available; no fake fallback');
    const prior = process.env.FIREBASE_AUTH_EMULATOR_HOST;
    process.env.FIREBASE_AUTH_EMULATOR_HOST = '127.0.0.1:' + ports[0];
    const app = adminApp({ projectId }, projectId);
    const tenant = await adminAuth(app).tenantManager().createTenant({ displayName: 'Accord isolated verification', emailSignInConfig: { enabled: true, passwordRequired: true } });
    const environment = { NEANDER_AUTH_PROJECT_ID: projectId, NEANDER_AUTH_TENANT_ID: tenant.tenantId,
      NEANDER_AUTH_API_KEY: 'accord-emulator-api-key', NEANDER_AUTH_DOMAIN: projectId + '.firebaseapp.com',
      FIREBASE_AUTH_EMULATOR_HOST: '127.0.0.1:' + ports[0], ACCORD_TEST_AUTH_EMULATOR_URL: origin,
    };
    return { environment, runtimeEnvironment: { ...environment,
      FIREBASE_AUTH_EMULATOR_HOST: (process.platform === 'darwin' ? 'host.docker.internal' : '127.0.0.1') + ':' + ports[0],
    }, auth: adminAuth(app).tenantManager().authForTenant(tenant.tenantId),
    async close() {
      await deleteAdminApp(app);
      if (prior === undefined) delete process.env.FIREBASE_AUTH_EMULATOR_HOST; else process.env.FIREBASE_AUTH_EMULATOR_HOST = prior;
      await closeProcess();
    } };
  } catch (error) { await closeProcess(); throw error; }
}

export async function nativeToken(environment, email, password) {
  const config = { apiKey: environment.NEANDER_AUTH_API_KEY, authDomain: environment.NEANDER_AUTH_DOMAIN,
    projectId: environment.NEANDER_AUTH_PROJECT_ID, tenantId: environment.NEANDER_AUTH_TENANT_ID };
  const emulator = new URL(environment.ACCORD_TEST_AUTH_EMULATOR_URL);
  assert.ok(config.projectId.startsWith('demo-') && emulator.protocol === 'http:' && emulator.hostname === '127.0.0.1',
    'Fixture login is limited to the official local emulator');
  const app = initializeApp(config, randomUUID());
  try {
    const auth = getAuth(app); auth.tenantId = config.tenantId;
    connectAuthEmulator(auth, emulator.origin, { disableWarnings: true });
    const signed = await signInWithEmailAndPassword(auth, email, password);
    try { return await signed.user.getIdToken(); }
    finally { await signOut(auth); }
  } finally { await deleteApp(app); }
}

export async function verifyFixtureEmail(environment, email) {
  const project=environment.NEANDER_AUTH_PROJECT_ID;
  const tenant=environment.NEANDER_AUTH_TENANT_ID;
  const origin=new URL(environment.ACCORD_TEST_AUTH_EMULATOR_URL);
  assert.ok(project.startsWith('demo-')&&origin.protocol==='http:'&&origin.hostname==='127.0.0.1');
  const response=await fetch(new URL(`/emulator/v1/projects/${project}/oobCodes`,origin));
  assert.equal(response.status,200);
  const {oobCodes}=await response.json();
  const code=oobCodes.findLast(v=>v.email===email&&v.requestType==='VERIFY_EMAIL'&&v.tenantId===tenant);
  assert.ok(code,'The official emulator must have issued the verification email');
  const action=await fetch(new URL(`/identitytoolkit.googleapis.com/v1/accounts:update?key=${environment.NEANDER_AUTH_API_KEY}`,origin),{
    method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({oobCode:code.oobCode,tenantId:tenant}),
  });
  assert.equal(action.status,200,await action.text());
}

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { validateStaging, productionProject } from '../../scripts/staging-config.js';
import { firebaseConfig as productionConfig } from '../../js/firebase-config.js';

const config = { environment: 'staging', firebase: { projectId: 'isolated-shop-staging', apiKey: 'public-test-placeholder', authDomain: 'isolated-shop-staging.firebaseapp.com', appId: 'public-app-id' }, region: 'asia-east1', firestoreLocation: 'operator-verified', appCheckSiteKey: 'public-placeholder', customerOrigin: 'https://customer.example.test', customerBaseUrl: 'https://customer.example.test/staging/', adminOrigin: 'https://admin.example.test', adminUid: 'fixture-admin' };
test('staging config rejects production, demo and incomplete configuration', () => {
  for (const projectId of [productionProject, 'demo-community-shop', '']) assert.throws(() => validateStaging({ ...config, firebase: { ...config.firebase, projectId } }));
  assert.throws(() => validateStaging(JSON.parse(readFileSync('config/staging.example.json', 'utf8'))));
  assert.throws(() => validateStaging({ ...config, customerOrigin: 'http://localhost' }));
  assert.throws(() => validateStaging({ ...config, firebase: { ...config.firebase, apiKey: productionConfig.apiKey } }));
  assert.throws(() => validateStaging({ ...config, firebase: { ...config.firebase, authDomain: productionConfig.authDomain } }));
  assert.throws(() => validateStaging({ ...config, customerBaseUrl: 'https://production.example.test/' }));
  assert.equal(validateStaging(config), config);
});
test('production Callable enforcement and safe initial runtime configuration remain explicit', () => {
  const index = readFileSync('functions/src/index.js', 'utf8');
  assert.match(index, /enforceAppCheck: !emulator/);
  assert.match(readFileSync('js/commerce-config.js', 'utf8'), /enabled: false/);
  assert.match(readFileSync('firestore.rules', 'utf8'), /allow write: if false/);
});
test('cloud runners refuse missing staging authorization before network access', () => {
  for (const script of ['staging-acceptance.js', 'maintenance-control.js', 'probe-security.js']) {
    const result = spawnSync(process.execPath, [`scripts/${script}`], { encoding: 'utf8', env: { PATH: process.env.PATH } });
    assert.notEqual(result.status, 0, script);
    assert.match(result.stderr, /required|Supply|staging/i);
  }
});
test('staging bundle generation stays isolated and replaces production share metadata', () => {
  const dir = mkdtempSync(resolve(tmpdir(), 'rc1-static-'));
  try {
    const admin = resolve(dir, 'admin-source');
    for (const root of [dir, admin]) {
      mkdirSync(resolve(root, 'js'), { recursive: true });
      writeFileSync(resolve(root, 'index.html'), '<meta property="og:url" content="https://lalalalala1357.github.io/community-shop/index.html">');
      writeFileSync(resolve(root, 'js/firebase-config.js'), 'original source');
    }
    const file = resolve(dir, 'staging.json');
    writeFileSync(file, JSON.stringify(config));
    const result = spawnSync(process.execPath, [resolve('scripts/prepare-staging.js'), file], { cwd: dir, env: { PATH: process.env.PATH, ADMIN_WORKSPACE: admin }, encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
    for (const name of ['customer', 'admin']) {
      const root = resolve(dir, 'test-results/staging', name);
      assert.match(readFileSync(resolve(root, 'index.html'), 'utf8'), /https:\/\/customer.example.test\/staging\/index.html/);
      const firebase = readFileSync(resolve(root, 'js/firebase-config.js'), 'utf8');
      assert.ok(firebase.includes(config.firebase.projectId));
      assert.ok(!firebase.includes(productionProject));
      assert.ok(readFileSync(resolve(root, 'js/commerce-config.js'), 'utf8').includes(config.customerBaseUrl));
      assert.match(readFileSync(resolve(root, 'js/commerce-config.js'), 'utf8'), /"enabled": false/);
    }
    assert.equal(readFileSync(resolve(admin, 'js/firebase-config.js'), 'utf8'), 'original source');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

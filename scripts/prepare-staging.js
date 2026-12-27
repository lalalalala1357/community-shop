import { readFileSync, mkdirSync, cpSync, readdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { validateStaging } from './staging-config.js';
import { authorizeCloud } from './staging-release-core.js';

if (!process.env.ADMIN_WORKSPACE || !process.argv[2]) throw new Error('Set ADMIN_WORKSPACE and supply a completed staging JSON file.');
const config = validateStaging(JSON.parse(readFileSync(process.argv[2], 'utf8')));
const enabled = process.argv.includes('--enable-commerce');
if (enabled) {
  const opsFile = process.argv[3];
  if (!opsFile || opsFile.startsWith('--')) throw new Error('Verified staging operations file required before enabling commerce.');
  authorizeCloud(config, JSON.parse(readFileSync(opsFile, 'utf8')), 'activate');
}
const output = resolve('test-results/staging');
for (const [name, root] of [['customer', resolve('.')], ['admin', resolve(process.env.ADMIN_WORKSPACE)]]) {
  const target = resolve(output, name);
  mkdirSync(target, { recursive: true });
  for (const entry of readdirSync(root)) if (entry.endsWith('.html') || ['js', 'css', 'assets'].includes(entry)) cpSync(resolve(root, entry), resolve(target, entry), { recursive: true });
  for (const entry of readdirSync(target)) if (entry.endsWith('.html')) {
    const file = resolve(target, entry);
    writeFileSync(file, readFileSync(file, 'utf8').replaceAll('https://lalalalala1357.github.io/community-shop/', new URL(config.customerBaseUrl).href));
  }
  writeFileSync(resolve(target, 'js/firebase-config.js'), `export const firebaseConfig = Object.freeze(${JSON.stringify(config.firebase, null, 2)});\n`);
  writeFileSync(resolve(target, 'js/commerce-config.js'), `export const commerceConfig = Object.freeze(${JSON.stringify({ enabled, region: config.region, appCheckSiteKey: config.appCheckSiteKey, publicSiteBaseUrl: config.customerBaseUrl, phoneVerificationEnabled: false }, null, 2)});\nexport const useEmulators = false;\n`);
}
console.log(`Prepared isolated static bundles at ${output}. No upload or cloud access performed.`);

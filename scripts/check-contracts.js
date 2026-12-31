import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import assert from 'node:assert/strict';

if (!process.env.ADMIN_WORKSPACE) throw new Error('Set ADMIN_WORKSPACE to the isolated admin checkout.');
for (const file of ['firestore.rules', 'js/firebase.js', 'js/commerce-config.js', 'js/services/commerce-api.js', 'js/services/order-client.js', 'js/services/phone-verification.js', 'js/services/phone-verification-core.js', 'js/ui/commerce-status.js']) {
  assert.equal(readFileSync(file, 'utf8'), readFileSync(resolve(process.env.ADMIN_WORKSPACE, file), 'utf8'), `Shared contract differs: ${file}`);
}
assert.equal(readFileSync('js/services/csv-core.js', 'utf8'), readFileSync(resolve(process.env.ADMIN_WORKSPACE, 'js/services/csv-core.js'), 'utf8'));
console.log('Front/admin Rules, initialization, configuration and API client contracts match.');
assert.equal(readFileSync('functions/src/payment-core.js', 'utf8'), readFileSync('js/services/payment-core.js', 'utf8'));
assert.equal(readFileSync('js/services/payment-core.js', 'utf8'), readFileSync(resolve(process.env.ADMIN_WORKSPACE, 'js/services/payment-core.js'), 'utf8'));

for (const file of ['js/services/batch-core.js', 'js/services/image-policy.js', 'js/services/image-client.js']) assert.equal(readFileSync(file, 'utf8'), readFileSync(resolve(process.env.ADMIN_WORKSPACE, file), 'utf8'), `Shared repair contract differs: ${file}`);
for (const file of ['image-policy.js', 'catalog-core.js']) assert.equal(readFileSync(`functions/src/${file}`, 'utf8'), readFileSync(`js/services/${file}`, 'utf8'));

for (const file of ['js/services/retail-api.js', 'js/services/site-context.js', 'css/retail.css', 'css/experience.css', 'css/simple.css']) assert.equal(readFileSync(file, 'utf8'), readFileSync(resolve(process.env.ADMIN_WORKSPACE, file), 'utf8'), `Shared cash workflow differs: ${file}`);

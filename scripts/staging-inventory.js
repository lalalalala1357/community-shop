import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { productionProject } from './staging-config.js';

if (!process.argv.includes('--read-cloud')) {
  console.log(JSON.stringify({ cloudChecked: false, stagingProject: 'UNKNOWN', localApprovedConfigExists: existsSync('test-results/staging-config.json'), productionProject, next: 'With read-only project-list permission, use --read-cloud; never create a duplicate based on this dry-run.' }));
} else {
  const result = spawnSync(resolve('node_modules/.bin/firebase'), ['projects:list', '--json', '--non-interactive'], { encoding: 'utf8' });
  let response; try { response = JSON.parse(result.stdout); } catch { /* Keep authentication logs and tokens out of inventory output. */ }
  if (result.status !== 0 || response?.status !== 'success' || !Array.isArray(response.result)) {
    console.log(JSON.stringify({ cloudChecked: false, stagingProject: 'UNKNOWN', error: 'Project listing failed; operator must verify account/network/IAM and Console project inventory. No resource was created.' }));
    process.exitCode = 1;
  } else {
    const projects = response.result.map(row => ({ projectId: row.projectId, displayName: row.displayName, production: row.projectId === productionProject }));
    console.log(JSON.stringify({ cloudChecked: true, checkedAt: new Date().toISOString(), projects, note: 'A name is not proof of isolation. Operator must confirm project ID, ownership, billing and synthetic-only data before reuse.' }, null, 2));
  }
}

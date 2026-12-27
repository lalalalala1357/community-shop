import { readFileSync } from 'node:fs';
import { validateStaging, productionProject } from './staging-config.js';

export function backupPlan(config, ops) {
  validateStaging(config);
  const restore = ops.restoreProjectId;
  if (ops.projectId !== config.firebase.projectId || !/^[a-z][a-z0-9-]{4,28}[a-z0-9]$/.test(restore || '') || [productionProject, config.firebase.projectId].includes(restore) || restore.startsWith('demo-')) throw new Error('A separate approved empty restore project is required. Never import into live or source staging.');
  if (!/^gs:\/\/[a-z0-9][a-z0-9._-]+\/[a-zA-Z0-9/_-]+$/.test(ops.backupPrefix || '')) throw new Error('Verified staging-owned Cloud Storage export prefix required.');
  const completed = ops.completedExportUri;
  if (completed && (!/^gs:\/\/[a-z0-9][a-z0-9._-]+\/[a-zA-Z0-9/_.-]+$/.test(completed) || !(completed === ops.backupPrefix || completed.startsWith(ops.backupPrefix + '/')))) throw new Error('Completed export URI must be verified under the approved staging export prefix.');
  return { planOnly: true, neverExecutes: true, sourceProject: config.firebase.projectId, restoreProject: restore, commands: [
    ['gcloud', 'firestore', 'export', ops.backupPrefix, '--project', config.firebase.projectId, '--database', '(default)'],
    ...(completed ? [['gcloud', 'firestore', 'import', completed, '--project', restore, '--database', '(default)']] : [])
  ], importStatus: completed ? 'PLAN_ONLY_REQUIRES_SEPARATE_APPROVAL' : 'PENDING_COMPLETED_EXPORT_URI', prerequisites: ['Explicit separate backup/restore/bucket/billing/IAM approval', 'Close all application and privileged writers; wait for in-flight operations', 'Use a fully completed export only; verify actual output metadata URI', 'Restore target isolated, empty and maintenance closed', 'Rules/indexes/Auth/Secret/IAM are separate backups; imports do not fire Functions', 'Verify auxiliary credentials/counters/requests/payment/refund audit before any opening'] };
}
if (process.argv[1]?.endsWith('/staging-backup-plan.js')) {
  if (!process.argv[2] || !process.argv[3] || process.argv.includes('--apply')) throw new Error('Supply staging config and operations file. This tool is plan-only; --apply is forbidden.');
  console.log(JSON.stringify(backupPlan(JSON.parse(readFileSync(process.argv[2], 'utf8')), JSON.parse(readFileSync(process.argv[3], 'utf8'))), null, 2));
}

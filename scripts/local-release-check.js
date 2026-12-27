import { spawnSync } from 'node:child_process';
if (process.env.FIRESTORE_EMULATOR_HOST !== '127.0.0.1:8088') throw new Error('Fixed demo Emulator required.');
for (const args of [['scripts/benchmark-checkout.js', 'rc1'], ['scripts/probe-security.js', '--emulator'], ['scripts/maintenance-control.js', '--emulator'], ['scripts/maintenance-control.js', '--emulator', '--apply']]) {
  const result = spawnSync(process.execPath, args, { stdio: 'inherit', env: process.env });
  if (result.status !== 0) throw new Error(`Local release check failed: ${args[0]}`);
}

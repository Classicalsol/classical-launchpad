const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const action = process.argv[2] || 'status';
const commands = { up: ['up', '-d'], public: ['--profile', 'public', 'up', '-d'], status: ['--profile', 'public', 'ps'], logs: ['--profile', 'public', 'logs', '--tail=100'], down: ['--profile', 'public', 'down'] };
try {
  if (!commands[action]) throw new Error('Usage: node --env-file=.env manage.cjs up|public|status|logs|down');
  if (!fs.existsSync(path.join(__dirname, '.local', 'runtime.env'))) throw new Error('Run init.cjs first. No generated chain was found.');
  if (action === 'public') {
    if (!/^(?=.{4,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(process.env.RPC_HOSTNAME || '') || /\.example$|\.invalid$|\.localhost$/.test(process.env.RPC_HOSTNAME || '')) throw new Error('Set RPC_HOSTNAME to a real public DNS hostname you control');
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(process.env.ACME_EMAIL || '')) throw new Error('Set ACME_EMAIL for public TLS certificate management');
  }
  const runtime = Object.fromEntries(fs.readFileSync(path.join(__dirname, '.local', 'runtime.env'), 'utf8').trim().split('\n').map(line => {
    const separator = line.indexOf('=');
    return [line.slice(0, separator), line.slice(separator + 1)];
  }));
  // Compose prioritizes process environment over --env-file. Keep the generated
  // network addresses and non-root UID fixed even if .env is edited later.
  const result = spawnSync('docker', ['compose', '--env-file', '.env', '--env-file', '.local/runtime.env', ...commands[action]], { cwd: __dirname, stdio: 'inherit', env: { ...process.env, ...runtime } });
  if (result.error) throw new Error('Docker Engine and Docker Compose v2 must be available');
  process.exitCode = result.status || 0;
} catch (error) { console.error(error.message); process.exitCode = 1; }

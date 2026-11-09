const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

async function main() {
  const port = Number(process.argv[2]);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Provide the verified local DSH port');
  const endpoint = `http://127.0.0.1:${port}/api`;
  const evidence = {
    observedAt: new Date().toISOString(),
    endpoint,
    purpose: 'Unauthenticated admission check only; not a session enumeration test.',
    sentCredentials: false,
  };
  try {
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
      credentials: 'omit',
      redirect: 'error',
      signal: AbortSignal.timeout(5000),
    });
    evidence.status = response.status;
    evidence.contentType = response.headers.get('content-type');
    await response.body?.cancel();
    evidence.unauthenticatedDenied = response.status === 401;
  } catch (error) {
    evidence.error = error.message;
    evidence.unauthenticatedDenied = false;
  }
  const id = new Date().toISOString().replace(/[:.]/g, '-') + '-' + crypto.randomBytes(3).toString('hex');
  const directory = path.resolve(__dirname, '..', '..', '_work', 'p1', 'evidence', id);
  fs.mkdirSync(directory, { recursive: true });
  const target = path.join(directory, 'gateway-admission.json');
  fs.writeFileSync(target, JSON.stringify(evidence, null, 2) + '\n', { flag: 'wx' });
  console.log(JSON.stringify({ evidence: target, ...evidence }, null, 2));
  if (!evidence.unauthenticatedDenied) process.exitCode = 1;
}

main().catch((error) => { console.error(error.message); process.exitCode = 1; });

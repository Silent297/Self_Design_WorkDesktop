const fs = require('node:fs'), path = require('node:path'), { randomUUID } = require('node:crypto');
const { createTimeWorkbench } = require('../../src/main/time/workbench.cjs');
const dir = process.argv[2];
const root = path.join(dir, 'vault'), privateRoot = path.join(dir, 'private');
fs.mkdirSync(root, { recursive: true }); fs.mkdirSync(privateRoot, { recursive: true });
fs.writeFileSync(path.join(root, 'a.md'), 'a before\n');
fs.writeFileSync(path.join(root, 'b.md'), 'b before\n');
const marker = path.join(dir, 'killed.marker');
const app = createTimeWorkbench({ filename: path.join(dir, 'time.sqlite'), files: { root, privateRoot },
  fault: stage => {
    if (stage === 'after-file') {
      fs.writeFileSync(marker, 'killed-after-first-file');
      process.kill(process.pid, 'SIGKILL');
    }
  } });
const semester = app.trusted.semesters.create({ name: 'Kill term', firstWeekMonday: '2026-09-07' }).data;
const sessionId = 'session-' + randomUUID();
const agent = app.createAgent({ sessionId, semesterIds: [semester.id], notePaths: ['a.md', 'b.md'],
  source: { mode: 'synthetic-validation', hostId: 'host-kill', generation: 1, serviceEpoch: 0 } });
const read = file => app.trusted.notes.read({ path: file }).data;
const a = read('a.md'), b = read('b.md');
const proposal = agent.propose({ semesterId: semester.id, changes: [
  { entityType: 'todo', op: 'create', after: { title: 'kill time target' } },
  { entityType: 'file', path: 'a.md', op: 'update', baseHash: a.sha256, after: 'a after\n' },
  { entityType: 'file', path: 'b.md', op: 'update', baseHash: b.sha256, after: 'b after\n' },
] });
if (!proposal.ok) throw new Error(JSON.stringify(proposal));
const approvalId = randomUUID();
const approved = app.trusted.approveWithSource({ id: proposal.data.id, revision: proposal.data.revision,
  contentHash: proposal.data.contentHash, approval: { id: approvalId, reviewDigest: 'sha256:' + 'a'.repeat(64),
    reviewVersion: 1, approvalSource: 'test-native', mode: 'synthetic-validation', hostId: 'host-kill',
    sessionId, semesterId: semester.id, grantGeneration: 1, serviceEpoch: 0 } });
if (!approved.ok) throw new Error(JSON.stringify(approved));
const result = app.trusted.execute({ id: proposal.data.id, revision: proposal.data.revision,
  contentHash: proposal.data.contentHash, idempotencyKey: 'kill-key', approvalId });
if (result.ok) throw new Error('expected injected kill, got success');
setTimeout(() => process.exit(2), 5000);

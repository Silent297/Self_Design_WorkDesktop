const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { canonical, hash, publish } = require('./request-admission.cjs');

// P1 single-file feasibility probe, not the P2 multi-entity transaction service.
class FixtureChanges {
  #root;
  #target;
  #journal;
  #proposals = new Map();
  #approvals = new Map();

  constructor(root, target = 'fixture.md') {
    this.#root = fs.realpathSync(root);
    if (fs.lstatSync(root).isSymbolicLink() || path.basename(target) !== target || /[:\\/\0]/.test(target)) {
      throw new Error('Invalid fixture root or target');
    }
    this.#target = target;
    this.#journal = path.join(root, 'trusted-journal');
    fs.mkdirSync(this.#journal, { recursive: true });
    if (fs.lstatSync(this.#journal).isSymbolicLink()) throw new Error('Linked journal refused');
    for (const name of fs.readdirSync(this.#journal)) {
      if (!/^[a-f0-9-]+\.json$/.test(name)) continue;
      const file = path.join(this.#journal, name);
      if (fs.lstatSync(file).isSymbolicLink()) throw new Error('Linked proposal refused');
      const proposal = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (['applying', 'undoing'].includes(proposal.status)) proposal.status = 'needs-review';
      this.#proposals.set(proposal.id, proposal);
    }
  }

  #file(requested = this.#target) {
    if (requested !== this.#target || fs.lstatSync(this.#root).isSymbolicLink()
      || fs.realpathSync(this.#root) !== this.#root) throw new Error('Target outside granted scope');
    const file = path.join(this.#root, this.#target);
    const info = fs.lstatSync(file);
    if (!info.isFile() || info.isSymbolicLink() || info.nlink !== 1) throw new Error('Linked or nonregular target refused');
    if (path.dirname(fs.realpathSync(file)) !== this.#root) throw new Error('Target escaped fixture root');
    return file;
  }

  #save(proposal) {
    publish(path.join(this.#journal, proposal.id + '.json'), proposal);
    this.#proposals.set(proposal.id, structuredClone(proposal));
  }

  #get(id) {
    const value = this.#proposals.get(id);
    if (!value) throw new Error('Unknown proposal');
    return structuredClone(value);
  }

  #digest(proposal) {
    return hash(canonical({
      id: proposal.id, revision: proposal.revision, sessionId: proposal.sessionId,
      target: proposal.target, beforeHash: proposal.beforeHash, after: proposal.after,
    }));
  }

  read() { return fs.readFileSync(this.#file(), 'utf8'); }

  propose(args, priorId) {
    const keys = Object.keys(args).sort().join(',');
    if (keys !== 'after,sessionId,target' || typeof args.after !== 'string'
      || Buffer.byteLength(args.after) > 50000 || typeof args.sessionId !== 'string' || !args.sessionId) {
      throw new Error('Invalid proposal; approval/execution fields are not model capabilities');
    }
    const before = fs.readFileSync(this.#file(args.target), 'utf8');
    const prior = priorId ? this.#get(priorId) : undefined;
    if (prior && !['pending', 'approved', 'rejected'].includes(prior.status)) throw new Error('Cannot revise an executed proposal');
    const proposal = {
      id: prior?.id || crypto.randomUUID(), revision: (prior?.revision || 0) + 1,
      sessionId: args.sessionId, target: args.target, before, beforeHash: hash(before),
      after: args.after, status: 'pending',
    };
    proposal.digest = this.#digest(proposal);
    this.#save(proposal);
    return this.preview(proposal.id);
  }

  preview(id) {
    const proposal = this.#get(id);
    return {
      id: proposal.id, revision: proposal.revision, digest: proposal.digest,
      target: proposal.target, before: proposal.before, after: proposal.after, status: proposal.status,
    };
  }

  // Only the trusted controller receives these functions; no tool schema exports them.
  controller() {
    return {
      approve: ({ id, revision, digest }) => {
        const proposal = this.#get(id);
        if (proposal.status !== 'pending' || proposal.revision !== revision
          || proposal.digest !== digest || this.#digest(proposal) !== digest) throw new Error('Approval version mismatch');
        const capability = Object.freeze({});
        this.#approvals.set(capability, { id, revision, digest });
        proposal.status = 'approved';
        this.#save(proposal);
        return capability;
      },
      reject: (id) => {
        const proposal = this.#get(id);
        if (!['pending', 'approved'].includes(proposal.status)) throw new Error('Proposal no longer reviewable');
        proposal.status = 'rejected';
        this.#save(proposal);
      },
      apply: (capability) => this.#apply(capability),
      undo: (id) => this.#undo(id),
    };
  }

  #apply(capability) {
    const grant = this.#approvals.get(capability);
    if (!grant) throw new Error('Trusted approval capability required');
    const proposal = this.#get(grant.id);
    if (proposal.revision !== grant.revision || proposal.digest !== grant.digest
      || this.#digest(proposal) !== grant.digest) throw new Error('Stale approval');
    if (proposal.status === 'applied') return { applied: true, duplicate: true };
    if (proposal.status !== 'approved') throw new Error('Proposal is not approved');
    const file = this.#file(proposal.target);
    if (hash(fs.readFileSync(file, 'utf8')) !== proposal.beforeHash) throw new Error('External change; review again');
    proposal.status = 'applying';
    this.#save(proposal);
    this.#write(file, proposal.after);
    proposal.status = 'applied';
    this.#save(proposal);
    return { applied: true, duplicate: false };
  }

  #write(file, content) {
    const temp = file + '.' + crypto.randomUUID() + '.tmp';
    const fd = fs.openSync(temp, 'wx');
    try { fs.writeFileSync(fd, content, 'utf8'); fs.fsyncSync(fd); }
    finally { fs.closeSync(fd); }
    this.#file();
    fs.renameSync(temp, file);
  }

  #undo(id) {
    const proposal = this.#get(id);
    if (proposal.status === 'undone') return { undone: true, duplicate: true };
    if (proposal.status !== 'applied') throw new Error('Nothing safely undoable');
    const file = this.#file(proposal.target);
    if (hash(fs.readFileSync(file, 'utf8')) !== hash(proposal.after)) throw new Error('Undo conflicts with external change');
    proposal.status = 'undoing';
    this.#save(proposal);
    this.#write(file, proposal.before);
    proposal.status = 'undone';
    this.#save(proposal);
    return { undone: true, duplicate: false };
  }
}

module.exports = { FixtureChanges };

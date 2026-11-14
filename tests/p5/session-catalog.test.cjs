const { test } = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), { randomUUID } = require('node:crypto');
const { createSessionCatalog } = require('../../src/main/agent/session-catalog.cjs');
const { owner } = require('../../src/main/agent/host-storage.cjs');
function fixture(extra = {}) {
  const base = path.resolve('_work/p5/catalog-unit',randomUUID()), options = { root:path.join(base,'catalog'),defaultRoot:path.join(base,'legacy'),mode:'synthetic-validation',...extra };
  return { options, open:()=>createSessionCatalog(options) };
}
test('catalog adopts only the known default root without rewriting legacy data',()=>{
  const f=fixture(),original=owner(f.options.defaultRoot,true);fs.writeFileSync(path.join(f.options.defaultRoot,'legacy.txt'),'keep');
  const c=f.open();assert.equal(c.list()[0].id,original.sessionId);assert.equal(c.resolve(original.sessionId),f.options.defaultRoot);
  assert.equal(fs.readFileSync(path.join(f.options.defaultRoot,'legacy.txt'),'utf8'),'keep');assert.deepEqual(f.open().list(),c.list());
});
test('session creation is immutable and idempotent and rejects traversal and scope fields',()=>{
  const f=fixture(),c=f.open(),intent={requestId:randomUUID(),title:'论文讨论 <img>'},first=c.create(intent);
  assert.deepEqual(c.create(intent),first);assert.equal(c.list().length,2);assert.ok(!JSON.stringify(c.list()).includes(f.options.root));
  assert.throws(()=>c.create({...intent,title:'changed'}),{code:'SESSION_CREATE_MISMATCH'});
  assert.throws(()=>c.create({...intent,root:'foreign'}),{code:'INVALID_REQUEST'});assert.throws(()=>c.create({requestId:'../escape',title:'x'}),{code:'INVALID_REQUEST'});
  assert.throws(()=>c.resolve('original-dsh-session'),{code:'INVALID_SESSION'});
});
test('catalog refuses checksum corruption and never replaces a partial record',()=>{
  const f=fixture(),c=f.open(),file=path.join(f.options.root,'entries','default.json');
  fs.writeFileSync(file,'{"partial":');const before=fs.readFileSync(file);assert.throws(()=>c.list(),{code:'SESSION_CATALOG_CORRUPT'});
  assert.throws(()=>f.open().list(),{code:'SESSION_CATALOG_CORRUPT'});assert.deepEqual(fs.readFileSync(file),before);
});
test('catalog refuses a substituted directory junction and hardlinked metadata',()=>{
  const f=fixture(),c=f.open(),file=path.join(f.options.root,'entries','default.json');
  fs.linkSync(file,path.join(path.dirname(f.options.root),'linked.json'));assert.throws(()=>c.list(),{code:'SESSION_CATALOG_CORRUPT'});
  const g=fixture(),other=g.open(),entries=path.join(g.options.root,'entries'),moved=path.join(g.options.root,'moved');
  fs.renameSync(entries,moved);fs.symlinkSync(moved,entries,'junction');assert.throws(()=>other.list(),{code:'HOST_STORAGE_UNSAFE'});
});
test('catalog enforces the session limit before creating another host root',()=>{
  const f=fixture({limit:2}),c=f.open();c.create({requestId:randomUUID(),title:'second'});const requestId=randomUUID();
  assert.throws(()=>c.create({requestId,title:'third'}),{code:'SESSION_CATALOG_LIMIT'});assert.equal(fs.existsSync(path.join(f.options.root,'roots',requestId)),false);
});
test('retry can complete an unpublished creation using the same owned identity',()=>{
  const f=fixture(),c=f.open(),requestId=randomUUID(),root=path.join(f.options.root,'roots',requestId),original=owner(root,true);
  const created=c.create({requestId,title:'retry'});assert.equal(created.id,original.sessionId);assert.equal(c.resolve(created.id),root);assert.equal(c.list().length,2);
});

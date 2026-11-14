// Only the isolated browser-session record is supported; no files or environment secrets.
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';
const secrets=createRequire(import.meta.url)('./runtime-secret.cjs');
const { CredentialProvider } = await import(pathToFileURL(path.join('D:/DSHDesktop/Official/resources/app.asar/dsh/node_modules/@deepseek-ai/dsh-credentials/lib/index.js')).href);
export default class EmptyCredentials extends CredentialProvider {
  #record;
  #tail = Promise.resolve();
  constructor(ctx) {
    super(ctx);
    for (const key of ['resolve', 'describe', 'set', 'unset', 'readRecord', 'describeRecord', 'listRecords', 'modifyRecord', 'deleteRecord']) this[key] = this[key].bind(this);
  }
  async resolve(ref) { return secrets.resolve(ref); }
  async describe() { return { configured: false, writable: false }; }
  async set() { throw Error('Credential writes denied'); }
  async unset() { throw Error('Credential writes denied'); }
  async readRecord(key) { return key === 'client-connection/browser-session' ? structuredClone(this.#record) : undefined; }
  async describeRecord(key) { return { configured: !!(await this.readRecord(key)), writable: key === 'client-connection/browser-session' }; }
  async listRecords() { return []; }
  modifyRecord(key, mutate) {
    if (key !== 'client-connection/browser-session') return Promise.reject(Error('Credential scope denied'));
    const next = this.#tail.then(async () => { const value = await mutate(structuredClone(this.#record)); if (value !== undefined) this.#record = structuredClone(value); this.notifyRecordUpdated(key); return structuredClone(this.#record); });
    this.#tail = next.catch(() => {}); return next;
  }
  async deleteRecord(key) { if (key !== 'client-connection/browser-session') throw Error('Credential scope denied'); this.#record = undefined; this.notifyRecordUpdated(key); }
}

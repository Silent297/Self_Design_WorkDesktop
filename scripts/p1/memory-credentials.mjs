import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import probe from './runtime-probe.cjs';
import memory from './memory-credential-store.cjs';

const { CredentialProvider } = await import(pathToFileURL(
  probe.archivePath('dsh/node_modules/@deepseek-ai/dsh-credentials/lib/index.js')).href);
const { parseCredentialsDocument } = await import(pathToFileURL(
  probe.archivePath('dsh/node_modules/@deepseek-ai/dsh-credentials-local/lib/index.js')).href);

export default class MemoryCredentials extends CredentialProvider {
  constructor(ctx, config) {
    super(ctx);
    let parsed = {};
    if (config.sourcePath) {
      try {
        parsed = parseCredentialsDocument(fs.readFileSync(config.sourcePath, 'utf8'), config.sourcePath);
      } catch {
        throw new Error('P1 could not parse the managed credential document; values withheld');
      }
    }
    const store = new memory.MemoryCredentialStore({
      ...parsed, reference: config.reference, recordKey: config.recordKey, environment: process.env,
    });
    for (const method of ['resolve', 'describe', 'set', 'unset', 'readRecord', 'describeRecord', 'listRecords']) {
      this[method] = store[method].bind(store);
    }
    this.modifyRecord = async (key, mutate) => {
      const next = await store.modifyRecord(key, mutate);
      this.notifyRecordUpdated(key);
      return next;
    };
    this.deleteRecord = async (key) => {
      await store.deleteRecord(key);
      this.notifyRecordUpdated(key);
    };
  }
}

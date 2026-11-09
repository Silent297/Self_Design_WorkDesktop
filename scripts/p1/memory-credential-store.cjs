class MemoryCredentialStore {
  #refs;
  #records;
  #keys;
  #tail = Promise.resolve();

  constructor({ refs = new Map(), records = new Map(), reference, recordKey, environment = {} }) {
    this.#refs = new Map();
    this.#records = new Map();
    this.#keys = new Set(['client-connection/browser-session', ...(recordKey ? [recordKey] : [])]);
    if (reference) {
      const value = refs.get(reference) || environment[reference];
      if (value) this.#refs.set(reference, value);
    }
    const record = records.get(recordKey);
    if (record) {
      if (record.kind !== 'api-key') throw new Error('P1 refuses automatic reuse of refreshable model grants');
      this.#records.set(recordKey, structuredClone(record));
    }
  }

  async resolve(ref) {
    const value = this.#refs.get(ref);
    return value ? { value, source: 'file' } : undefined;
  }

  async describe(ref) {
    return { configured: this.#refs.has(ref), writable: false };
  }

  async set() { throw new Error('P1 reference writes are disabled'); }
  async unset() { throw new Error('P1 reference writes are disabled'); }

  async readRecord(key) {
    return this.#keys.has(key) ? structuredClone(this.#records.get(key)) : undefined;
  }

  async describeRecord(key) {
    const record = await this.readRecord(key);
    return { configured: !!record, ...(record ? { kind: record.kind } : {}), writable: this.#keys.has(key) };
  }

  async listRecords() {
    return [...this.#records].map(([key, record]) => ({ key, kind: record.kind }));
  }

  modifyRecord(key, mutate) {
    if (!this.#keys.has(key)) return Promise.reject(new Error('P1 credential record outside permitted scope'));
    const task = this.#tail.then(async () => {
      const current = await this.readRecord(key);
      const next = await mutate(current);
      if (next === undefined) return current;
      this.#records.set(key, structuredClone(next));
      return structuredClone(next);
    });
    this.#tail = task.then(() => undefined, () => undefined);
    return task;
  }

  async deleteRecord(key) {
    return this.modifyRecord(key, () => {
      this.#records.delete(key);
      return undefined;
    });
  }
}

module.exports = { MemoryCredentialStore };

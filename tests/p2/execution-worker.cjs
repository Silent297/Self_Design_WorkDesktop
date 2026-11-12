const { workerData, parentPort } = require('node:worker_threads');
const { DatabaseSync } = require('node:sqlite');
const { createTimeWorkbench } = require('../../src/main/time/workbench.cjs');

if (workerData.mode === 'crash') {
  const db = new DatabaseSync(workerData.filename);
  db.exec('PRAGMA foreign_keys=ON; BEGIN IMMEDIATE');
  db.prepare("UPDATE todos SET title='UNCOMMITTED' WHERE id=?").run(workerData.todoId);
  parentPort.postMessage('uncommitted');
  // Simulate termination after a write but before COMMIT, without orderly DB close.
  setInterval(() => {}, 1000);
} else {
  const app = createTimeWorkbench({ filename: workerData.filename });
  parentPort.postMessage('ready');
  const gate = new Int32Array(workerData.gate);
  Atomics.wait(gate, 0, 0);
  if (workerData.mode === 'lost-ack') {
    const result = app.trusted.execute(workerData.input);
    if (!result.ok) throw new Error(JSON.stringify(result));
    parentPort.postMessage('committed-without-receipt');
    setInterval(() => {}, 1000);
  } else {
    try { parentPort.postMessage(app.trusted.execute(workerData.input)); }
    finally { app.close(); }
  }
}

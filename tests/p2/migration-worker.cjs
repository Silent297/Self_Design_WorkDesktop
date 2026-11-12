const { workerData, parentPort } = require('node:worker_threads');
const { createTimeWorkbench } = require('../../src/main/time/workbench.cjs');
const app = createTimeWorkbench({ filename: workerData.filename,
  fault: stage => { if (stage === workerData.stage) process.exit(73); } });
const result = app.trusted.migration.execute(workerData.input);
if (!result.ok) throw new Error(JSON.stringify(result));
if (workerData.reply) {
  parentPort.postMessage(result);
  app.close();
} else {
// Model a committed transaction whose response never reaches the caller.
  process.exit(74);
}

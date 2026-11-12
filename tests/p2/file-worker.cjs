const { workerData, parentPort } = require('node:worker_threads');
const { createTimeWorkbench } = require(workerData.modulePath);
const app = createTimeWorkbench({
  filename: workerData.filename, files: workerData.files,
  fault(stage, target) {
    if (stage === workerData.crashStage && (!workerData.crashPath || target === workerData.crashPath)) process.exit(73);
  },
});
const result = app.trusted[workerData.action](workerData.input);
app.close();
if (workerData.lostAck) process.exit(74);
parentPort.postMessage(result);

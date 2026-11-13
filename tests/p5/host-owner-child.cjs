const { startOwnedHost } = require('../../src/main/agent/owned-host.cjs');
startOwnedHost({ root: process.argv[2], mode: 'synthetic-validation' }).then(() => process.send({ ready: true })).catch(() => process.exit(1));

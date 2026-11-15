const { createOwnedConversationService } = require('./owned-conversation-service.cjs');
function createOwnedDesktop(options) {
  const service = createOwnedConversationService(options);
  return {
    snapshot:()=>service.snapshot(),
    close: () => service.close(),
    async call(method, input = {}) {
      let result;
      try {
        if (!input || typeof input !== 'object' || Array.isArray(input)) throw Error();
        if (['status', 'disconnect'].includes(method)) {
          if (Object.keys(input).length) throw Error();
          if (method === 'disconnect') await service.close();
          result = { ok: true };
        } else if (method === 'connect') result = await service.connect(input);
        else if (method === 'inspectRecovery') {
          if (Object.keys(input).length) throw Error();
          result = await service.inspectRecovery();
        } else if (method === 'inspectCurrentRecovery') {
          if (Object.keys(input).length) throw Error();
          result = await service.inspectCurrentRecovery();
        } else if (method === 'repairRecovery') {
          if (Object.keys(input).join(',') !== 'confirmation' || !input.confirmation || typeof input.confirmation !== 'object') throw Error();
          result = await service.repairRecovery(input.confirmation);
        } else if (['send', 'cancel', 'reconcile', 'loadEarlier', 'abandon'].includes(method)) result = await service.call(method, input);
        else throw Error();
      } catch { result = { ok: false, error: { code: 'INVALID_REQUEST' } }; }
      return { ...result, data: service.snapshot() };
    },
  };
}
module.exports = { createOwnedDesktop };

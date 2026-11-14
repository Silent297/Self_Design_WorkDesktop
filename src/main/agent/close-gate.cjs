// A failed resource close must keep the window alive and allow an explicit retry.
function createCloseGate({ close, finished, failed }) {
  let pending = false;
  return { get pending() { return pending; },
    async request() {
      if (pending) return; pending = true;
      try { await close(); finished(); }
      catch { failed(); }
      finally { pending = false; }
    },
  };
}
module.exports = { createCloseGate };

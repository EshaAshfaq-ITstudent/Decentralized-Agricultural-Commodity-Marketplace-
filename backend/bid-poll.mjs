/** Poll only new mined blocks. A failed range is retried without advancing the cursor. */
export function createBidPoll({ lastBlock, getHead, getEvents, publish }) {
  let cursor = lastBlock;
  let running = false;
  return async () => {
    if (running) return;
    running = true;
    try {
      const head = await getHead();
      if (head < cursor) throw new Error("Local chain moved behind the bid cursor; verify the deployment.");
      if (head === cursor) return;
      const to = Math.min(head, cursor + 500);
      const events = await getEvents(cursor + 1, to);
      for (const event of events) publish(event);
      cursor = to;
    } finally {
      running = false;
    }
  };
}

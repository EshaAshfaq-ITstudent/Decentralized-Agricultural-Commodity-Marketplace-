import assert from "node:assert/strict";
import { test } from "node:test";
import { createBidPoll } from "./bid-poll.mjs";

test("bid polling skips idle blocks, retries a failed range, and publishes each new event once", async () => {
  let head = 43;
  let failed = false;
  const ranges = [];
  const events = [];
  const poll = createBidPoll({
    lastBlock: 43,
    getHead: async () => head,
    getEvents: async (from, to) => {
      ranges.push([from, to]);
      if (!failed) { failed = true; throw new Error("temporary RPC failure"); }
      return ["bid-a", "bid-b"];
    },
    publish: (bid) => events.push(bid),
  });
  await poll();
  assert.deepEqual(ranges, []);
  head = 47;
  await assert.rejects(poll, /temporary RPC failure/);
  await poll();
  await poll();
  assert.deepEqual(ranges, [[44, 47], [44, 47]]);
  assert.deepEqual(events, ["bid-a", "bid-b"]);
});

test("bid polling prevents concurrent range delivery", async () => {
  const events = [];
  const poll = createBidPoll({
    lastBlock: 0, getHead: async () => 1, getEvents: async () => ["event"], publish: (event) => events.push(event),
  });
  await Promise.all([poll(), poll(), poll()]);
  assert.deepEqual(events, ["event"]);
});

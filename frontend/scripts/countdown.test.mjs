import assert from "node:assert/strict";
import { test } from "node:test";
import { countdown } from "../src/countdown.mjs";

test("auction countdown preserves days and clamps expired times", () => {
  assert.equal(countdown(90062), "1d 1h 1m 2s");
  assert.equal(countdown(9), "0d 0h 0m 9s");
  assert.equal(countdown(-1), "Closed");
});

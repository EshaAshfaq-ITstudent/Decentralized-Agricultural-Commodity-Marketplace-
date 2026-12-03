import assert from "node:assert/strict";
import { test } from "node:test";
import { deadlineFromLatest, localChainTime, parseTotalEth, showTotalEth } from "../src/local-auction.mjs";

test("ETH entry is converted exactly to wei, including subunit prices", () => {
  assert.equal(parseTotalEth("0.42"), 420000000000000000n);
  assert.equal(parseTotalEth("0.000000000000000001"), 1n);
  assert.equal(showTotalEth(parseTotalEth("0.42")), "0.42 ETH");
  assert.equal(showTotalEth(110n), "0.00000000000000011 ETH (110 wei)");
  for (const bad of ["0", "-1", "1e-2", "1,500", "0.0000000000000000001"]) {
    assert.throws(() => parseTotalEth(bad));
  }
});

test("new durations survive idle Hardhat blocks and local chain time advances", () => {
  assert.equal(deadlineFromLatest(1000, 60, 1983), 2043);
  assert.equal(deadlineFromLatest(4000, 60, 1983), 4060);
  assert.equal(localChainTime(4000, 1983), 4000);
  assert.throws(() => deadlineFromLatest(1000, 0, 1983));
});

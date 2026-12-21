import assert from "node:assert/strict";
import test from "node:test";
import { addressHue, donutSegments, featureRatio, formatDuration, gaugeAngle, lifecycle, matchesFilter, nextAction, riskBand, splitAmounts, summarize, summarizeRisk, weiForPercent, windowProgress } from "../src/payments-view.mjs";

const order = (status, extra = {}) => ({ status, price: 10n ** 18n, fundingDeadline: 1000, deliveryDeadline: 2000, acceptanceDeadline: 0, ...extra });

test("lifecycle marks the right step for every status", () => {
  const states = (status, delivered) => lifecycle(status, delivered).steps.map((step) => step.state);
  assert.deepEqual(states("Created"), ["current", "upcoming", "upcoming", "upcoming"]);
  assert.deepEqual(states("Funded"), ["done", "current", "upcoming", "upcoming"]);
  assert.deepEqual(states("Delivered"), ["done", "done", "current", "upcoming"]);
  assert.deepEqual(states("Released"), ["done", "done", "done", "done"]);
  assert.deepEqual(states("Refunded"), ["done", "done", "skipped", "done"]);
  assert.deepEqual(states("Cancelled"), ["done", "skipped", "skipped", "alert"]);
  assert.deepEqual(states("Disputed", false), ["done", "done", "skipped", "alert"]);
  assert.deepEqual(states("Disputed", true), ["done", "done", "done", "alert"]);
  assert.deepEqual(states("Resolved", true), ["done", "done", "done", "done"]);
  assert.equal(lifecycle("Refunded").steps[3].label, "Refunded to buyer");
});

test("durations read naturally and negative values are overdue", () => {
  assert.equal(formatDuration(0), "0s");
  assert.equal(formatDuration(59), "59s");
  assert.equal(formatDuration(61), "1m 1s");
  assert.equal(formatDuration(3661), "1h 1m");
  assert.equal(formatDuration(90061), "1d 1h");
  assert.equal(formatDuration(-3600), "1h 0m overdue");
});

test("window progress is clamped", () => {
  assert.equal(windowProgress(0, 100, -5), 0);
  assert.equal(windowProgress(0, 100, 25), 0.25);
  assert.equal(windowProgress(0, 100, 500), 1);
  assert.equal(windowProgress(10, 10, 10), 1);
});

test("next action follows the contract rules for each role and time", () => {
  assert.equal(nextAction(order("Created"), "buyer", 500).needsAction, true);
  assert.equal(nextAction(order("Created"), "seller", 500).needsAction, false);
  assert.equal(nextAction(order("Created"), "buyer", 1001).title, "Funding window closed");
  assert.equal(nextAction(order("Funded"), "buyer", 1500, true).title, "Record the delivery");
  assert.equal(nextAction(order("Funded"), "buyer", 1500).needsAction, false);
  assert.equal(nextAction(order("Funded"), "buyer", 2001).needsAction, true);
  assert.equal(nextAction(order("Funded"), "seller", 2001).needsAction, false);
  const delivered = order("Delivered", { acceptanceDeadline: 3000 });
  assert.equal(nextAction(delivered, "buyer", 2500).needsAction, true);
  assert.equal(nextAction(delivered, "seller", 2500).needsAction, false);
  assert.equal(nextAction(delivered, "seller", 3001).needsAction, true);
  assert.equal(nextAction(delivered, "buyer", 3001).needsAction, false);
  assert.equal(nextAction(order("Disputed"), "arbitrator", 1).needsAction, true);
  assert.equal(nextAction(order("Disputed"), "buyer", 1).needsAction, false);
  assert.equal(nextAction(order("Released"), "buyer", 1).needsAction, false);
  assert.equal(nextAction(delivered, "buyer", 2500).remaining, 500);
});

test("summary uses exact bigint totals", () => {
  const rows = [order("Created"), order("Funded"), order("Delivered", { price: 3n * 10n ** 18n }), order("Disputed"), order("Released"), order("Refunded"), order("Resolved"), order("Cancelled")];
  const s = summarize(rows);
  assert.equal(s.heldWei, 5n * 10n ** 18n);
  assert.equal(s.completedWei, 3n * 10n ** 18n);
  assert.equal(s.openCount, 4);
  assert.equal(s.disputeCount, 1);
  assert.equal(s.doneCount, 4);
  assert.equal(s.total, 8);
  assert.equal(s.counts.Released, 1);
});

test("filters pick the right orders", () => {
  assert.equal(matchesFilter("all", order("Cancelled"), false), true);
  assert.equal(matchesFilter("action", order("Funded"), true), true);
  assert.equal(matchesFilter("action", order("Funded"), false), false);
  assert.equal(matchesFilter("open", order("Disputed"), false), true);
  assert.equal(matchesFilter("open", order("Released"), false), false);
  assert.equal(matchesFilter("disputed", order("Disputed"), false), true);
  assert.equal(matchesFilter("done", order("Cancelled"), false), true);
});

test("splits always add up to the locked price", () => {
  const price = 10n ** 18n + 7n;
  const half = splitAmounts(price, price / 2n);
  assert.equal(half.buyerWei + half.sellerWei, price);
  assert.equal(splitAmounts(price, 0n).sellerPct, 100);
  assert.equal(splitAmounts(price, price).buyerPct, 100);
  assert.equal(splitAmounts(4n, 1n).buyerPct, 25);
  assert.throws(() => splitAmounts(price, price + 1n));
  assert.throws(() => splitAmounts(price, -1n));
  assert.equal(weiForPercent(1000n, 25), 250n);
  assert.equal(weiForPercent(1000n, 150), 1000n);
  assert.equal(weiForPercent(1000n, -5), 0n);
});

test("risk bands, gauge and summaries", () => {
  assert.equal(riskBand(0).key, "low");
  assert.equal(riskBand(34.9).key, "low");
  assert.equal(riskBand(35).key, "medium");
  assert.equal(riskBand(64.9).key, "medium");
  assert.equal(riskBand(65).key, "high");
  assert.equal(riskBand(100).key, "high");
  assert.equal(gaugeAngle(0), -90);
  assert.equal(gaugeAngle(50), 0);
  assert.equal(gaugeAngle(100), 90);
  assert.equal(gaugeAngle(250), 90);
  const rows = [
    { id: "a", status: "ok", riskScore: 10, flagged: false, review: "PENDING", createdAt: "2026-12-01T10:00:00Z" },
    { id: "b", status: "ok", riskScore: 90, flagged: true, review: "ESCALATED", createdAt: "2026-12-01T09:00:00Z" },
    { id: "c", status: "ok", riskScore: 100, flagged: true, review: "CLEARED", createdAt: "2026-12-02T09:00:00Z" },
    { id: "d", status: "unavailable", riskScore: null, flagged: null, review: "PENDING", createdAt: "2026-12-03T09:00:00Z" },
  ];
  const s = summarizeRisk(rows);
  assert.deepEqual([s.total, s.scored, s.unavailable, s.flagged, s.pending, s.cleared, s.escalated], [4, 3, 1, 2, 2, 1, 1]);
  assert.deepEqual(s.bins, [1, 0, 0, 0, 2]);
  assert.deepEqual(s.bands, { low: 1, medium: 0, high: 2 });
  assert.equal(s.average, 200 / 3);
  assert.deepEqual(s.trend.map((p) => p.id), ["b", "a", "c"]);
  assert.equal(summarizeRisk([]).average, null);
});

test("feature ratios are capped and tolerate bad input", () => {
  assert.equal(featureRatio("order_value_eth", 2), 2);
  assert.equal(featureRatio("order_value_eth", 400), 4);
  assert.equal(featureRatio("nope", 3), 0);
  assert.equal(featureRatio("order_value_eth", NaN), 0);
});

test("address colours are stable and donut arcs cover the full circle", () => {
  assert.equal(addressHue("0xAbC"), addressHue("0xabc"));
  assert.ok(addressHue("0x1") >= 0 && addressHue("0x1") < 360);
  assert.deepEqual(donutSegments([0, 0]), []);
  const segments = donutSegments([1, 1, 2]);
  assert.equal(segments.length, 3);
  assert.ok(Math.abs(segments[2].end - segments[0].start - Math.PI * 2) < 1e-9);
  assert.equal(segments[2].fraction, 0.5);
});

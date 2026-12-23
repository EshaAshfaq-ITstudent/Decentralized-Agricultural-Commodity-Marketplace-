import { formatEther } from "ethers";

// Pure view logic for the Member 3 pages: lifecycle steps, next actions, summaries, formatting and risk helpers.
// Kept free of React and the chain so it can be unit-tested exactly.

const OPEN = ["Created", "Funded", "Delivered", "Disputed"];
const HELD = ["Funded", "Delivered", "Disputed"];
const DONE = ["Released", "Refunded", "Resolved", "Cancelled"];
const MOVED = ["Released", "Refunded", "Resolved"];

export const STATUS_TONE = {
  Created: "info", Funded: "info", Delivered: "info", Disputed: "warning",
  Released: "success", Refunded: "success", Resolved: "success", Cancelled: "muted", None: "muted",
};

/** Four-step lifecycle with a state per step: done, current, upcoming, skipped or alert. */
export function lifecycle(status, delivered = false) {
  const labels = ["Created", "Funded", "Delivered", "Settled"];
  const mk = (states, finalLabel) => ({
    steps: labels.map((label, index) => ({ label: index === 3 && finalLabel ? finalLabel : label, state: states[index] })),
    tone: STATUS_TONE[status] ?? "muted",
  });
  switch (status) {
    case "Created": return mk(["current", "upcoming", "upcoming", "upcoming"]);
    case "Funded": return mk(["done", "current", "upcoming", "upcoming"]);
    case "Delivered": return mk(["done", "done", "current", "upcoming"]);
    case "Released": return mk(["done", "done", "done", "done"], "Released to seller");
    case "Refunded": return mk(["done", "done", "skipped", "done"], "Refunded to buyer");
    case "Cancelled": return mk(["done", "skipped", "skipped", "alert"], "Cancelled");
    case "Disputed": return mk(["done", "done", delivered ? "done" : "skipped", "alert"], "In dispute");
    case "Resolved": return mk(["done", "done", delivered ? "done" : "skipped", "done"], "Settled by arbitrator");
    default: return mk(["upcoming", "upcoming", "upcoming", "upcoming"]);
  }
}

/** Human readable duration. Negative values read as overdue. */
export function formatDuration(seconds) {
  const total = Math.floor(Math.abs(seconds));
  const d = Math.floor(total / 86400), h = Math.floor(total / 3600) % 24, m = Math.floor(total / 60) % 60, s = total % 60;
  const text = d > 0 ? d + "d " + h + "h" : h > 0 ? h + "h " + m + "m" : m > 0 ? m + "m " + s + "s" : s + "s";
  return seconds < 0 ? text + " overdue" : text;
}

/** Fraction of a window already used, clamped to 0..1. */
export function windowProgress(start, end, now) {
  if (!(end > start)) return 1;
  return Math.min(1, Math.max(0, (now - start) / (end - start)));
}

/** What should happen next for this order, for this viewer. `reporter` is true for delivery-reporter wallets. */
export function nextAction(order, role, now, reporter = false) {
  const { status } = order;
  const buyer = role === "buyer", seller = role === "seller";
  const countdown = (deadline, label) => ({ deadline, deadlineLabel: label, remaining: deadline - now });
  switch (status) {
    case "Created":
      if (now > order.fundingDeadline) return { tone: "warning", title: "Funding window closed", detail: "No funds were deposited in time. Anyone can cancel this order.", needsAction: false, ...countdown(order.fundingDeadline, "Funding deadline") };
      if (buyer) return { tone: "action", title: "Fund the escrow", detail: "Deposit the exact price to lock the deal.", needsAction: true, ...countdown(order.fundingDeadline, "Time left to fund") };
      return { tone: "info", title: "Waiting for the buyer to fund", detail: "Funds are not locked yet.", needsAction: false, ...countdown(order.fundingDeadline, "Time left to fund") };
    case "Funded":
      if (reporter && now <= order.deliveryDeadline) return { tone: "action", title: "Record the delivery", detail: "Reporting opens the buyer's acceptance window. It never releases funds.", needsAction: true, ...countdown(order.deliveryDeadline, "Delivery due") };
      if (now > order.deliveryDeadline) return buyer
        ? { tone: "action", title: "Delivery is overdue", detail: "No delivery was recorded in time. Claim your refund.", needsAction: true, ...countdown(order.deliveryDeadline, "Delivery due") }
        : { tone: "warning", title: "Delivery is overdue", detail: "The buyer may now claim a refund.", needsAction: false, ...countdown(order.deliveryDeadline, "Delivery due") };
      return { tone: "info", title: "Funds are held in escrow", detail: "Waiting for the delivery to be recorded.", needsAction: false, ...countdown(order.deliveryDeadline, "Delivery due") };
    case "Delivered":
      if (now > order.acceptanceDeadline) return { tone: "action", title: "Acceptance window closed", detail: "The buyer did not respond. Anyone can now release the payment to the seller.", needsAction: seller, ...countdown(order.acceptanceDeadline, "Response deadline") };
      if (buyer) return { tone: "action", title: "Review the delivery", detail: "Accept it to pay the seller, or open a dispute before the window closes.", needsAction: true, ...countdown(order.acceptanceDeadline, "Time left to respond") };
      return { tone: "info", title: "Waiting for the buyer to respond", detail: "Payment is released on acceptance or after the window closes.", needsAction: false, ...countdown(order.acceptanceDeadline, "Time left to respond") };
    case "Disputed":
      return { tone: "warning", title: "Frozen for dispute", detail: "Settlement and timeouts are paused until an arbitrator decides.", needsAction: role === "arbitrator", deadline: 0, deadlineLabel: "", remaining: 0 };
    case "Released": return { tone: "success", title: "Payment released to the seller", detail: "This order is complete.", needsAction: false, deadline: 0, deadlineLabel: "", remaining: 0 };
    case "Refunded": return { tone: "success", title: "Refunded to the buyer", detail: "This order is complete.", needsAction: false, deadline: 0, deadlineLabel: "", remaining: 0 };
    case "Resolved": return { tone: "success", title: "Settled by an arbitrator", detail: "This order is complete.", needsAction: false, deadline: 0, deadlineLabel: "", remaining: 0 };
    case "Cancelled": return { tone: "muted", title: "Cancelled before funding", detail: "No funds were ever locked.", needsAction: false, deadline: 0, deadlineLabel: "", remaining: 0 };
    default: return { tone: "muted", title: "Unknown order", detail: "", needsAction: false, deadline: 0, deadlineLabel: "", remaining: 0 };
  }
}

/** Totals for the dashboard. Prices are BigInt wei. */
export function summarize(orders) {
  const counts = { Created: 0, Funded: 0, Delivered: 0, Disputed: 0, Released: 0, Refunded: 0, Resolved: 0, Cancelled: 0 };
  let held = 0n, completed = 0n, open = 0, disputes = 0;
  for (const order of orders) {
    counts[order.status] = (counts[order.status] ?? 0) + 1;
    if (HELD.includes(order.status)) held += order.price;
    if (MOVED.includes(order.status)) completed += order.price;
    if (OPEN.includes(order.status)) open += 1;
    if (order.status === "Disputed") disputes += 1;
  }
  return { counts, heldWei: held, completedWei: completed, openCount: open, disputeCount: disputes, doneCount: orders.filter((o) => DONE.includes(o.status)).length, total: orders.length };
}

export const FILTERS = [
  { key: "all", label: "All" },
  { key: "action", label: "Action needed" },
  { key: "open", label: "Open" },
  { key: "disputed", label: "Disputed" },
  { key: "done", label: "Completed" },
];

export function matchesFilter(filter, order, needsAction) {
  if (filter === "action") return needsAction;
  if (filter === "open") return OPEN.includes(order.status);
  if (filter === "disputed") return order.status === "Disputed";
  if (filter === "done") return DONE.includes(order.status);
  return true;
}

/** Split a locked price between buyer and seller. refundWei is the buyer's share. */
export function splitAmounts(price, refundWei) {
  if (refundWei < 0n || refundWei > price) throw new Error("Refund must be between 0 and the locked price.");
  const sellerWei = price - refundWei;
  const pct = (part) => (price === 0n ? 0 : Number((part * 10000n) / price) / 100);
  return { buyerWei: refundWei, sellerWei, buyerPct: pct(refundWei), sellerPct: pct(sellerWei) };
}

/** Wei for a whole-number percentage of the price (rounded down). */
export const weiForPercent = (price, percent) => (price * BigInt(Math.min(100, Math.max(0, Math.round(percent))))) / 100n;

export const RISK_BANDS = [
  { key: "low", label: "Low", max: 35 },
  { key: "medium", label: "Medium", max: 65 },
  { key: "high", label: "High", max: 100.0001 },
];
export const riskBand = (score) => RISK_BANDS.find((band) => score < band.max) ?? RISK_BANDS[2];

/** Needle angle for a semicircle gauge: 0 maps to -90 degrees and 100 to +90 degrees. */
export const gaugeAngle = (score) => -90 + (Math.min(100, Math.max(0, score)) / 100) * 180;

/** Summary, histogram and trend from assessment rows (only rows with a score count towards averages). */
export function summarizeRisk(items) {
  const scored = items.filter((item) => item.status === "ok" && Number.isFinite(item.riskScore));
  const bins = [0, 0, 0, 0, 0];
  for (const item of scored) bins[Math.min(4, Math.floor(item.riskScore / 20))] += 1;
  const bands = { low: 0, medium: 0, high: 0 };
  for (const item of scored) bands[riskBand(item.riskScore).key] += 1;
  const trend = [...scored].sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt)).map((item) => ({ at: new Date(item.createdAt).getTime(), score: item.riskScore, id: item.id }));
  return {
    total: items.length, scored: scored.length, unavailable: items.filter((i) => i.status !== "ok").length,
    flagged: scored.filter((i) => i.flagged).length, pending: items.filter((i) => i.review === "PENDING").length,
    cleared: items.filter((i) => i.review === "CLEARED").length, escalated: items.filter((i) => i.review === "ESCALATED").length,
    average: scored.length ? scored.reduce((sum, i) => sum + i.riskScore, 0) / scored.length : null, bins, bands, trend,
  };
}

/** Typical values of the SIMULATED training baseline, used only to draw relative bars (not a fraud threshold). */
export const FEATURE_BASELINE = {
  order_value_eth: { label: "Order value (ETH)", typical: 1, unit: "ETH" },
  price_vs_reserve_pct: { label: "Price vs reserve", typical: 12, unit: "%" },
  party_cancel_rate: { label: "Buyer cancel rate", typical: 0.06, unit: "" },
  party_orders_7d: { label: "Buyer orders (7 days)", typical: 2, unit: "" },
  hours_create_to_fund: { label: "Hours to fund", typical: 18, unit: "h" },
};

/** Value relative to the typical baseline, capped so one outlier cannot flatten the chart. */
export function featureRatio(key, value) {
  const base = FEATURE_BASELINE[key]?.typical;
  if (!base || !Number.isFinite(value)) return 0;
  return Math.min(4, Math.max(0, value / base));
}

/** Deterministic hue for an address so the same wallet always gets the same colour. */
export function addressHue(address) {
  let hash = 0;
  for (const char of address.toLowerCase()) hash = (hash * 31 + char.charCodeAt(0)) % 360;
  return hash;
}

export const shortAddress = (address) => (address ? address.slice(0, 6) + "..." + address.slice(-4) : "");

/** Donut arc paths: returns [{start, end}] in radians for the given non-negative values. */
export function donutSegments(values) {
  const total = values.reduce((sum, value) => sum + value, 0);
  if (!total) return [];
  let angle = -Math.PI / 2;
  return values.map((value) => {
    const start = angle;
    angle += (value / total) * Math.PI * 2;
    return { start, end: angle, value, fraction: value / total };
  });
}

/** Plain ETH amount without a unit, for example "0.8". Amounts are exact: formatEther never rounds. */
export const fmtEth = (wei) => formatEther(wei);

export function countdown(seconds) {
  const remaining = Math.max(0, Math.floor(seconds));
  if (!remaining) return "Closed";
  const days = Math.floor(remaining / 86400);
  const hours = Math.floor(remaining / 3600) % 24;
  const minutes = Math.floor(remaining / 60) % 60;
  return [days + "d", hours + "h", minutes + "m", remaining % 60 + "s"].join(" ");
}

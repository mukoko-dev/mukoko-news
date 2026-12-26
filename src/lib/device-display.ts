/** Words for the signed-in devices on Settings, Security. */

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** "Active now", "Active 3 hours ago", or the date when it is long ago. */
export function lastActiveLabel(iso: string, now: number): string {
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return "Active recently";
  const age = Math.max(0, now - t);
  if (age < 5 * MINUTE) return "Active now";
  if (age < HOUR) return `Active ${Math.floor(age / MINUTE)} minutes ago`;
  if (age < DAY) {
    const h = Math.floor(age / HOUR);
    return `Active ${h} ${h === 1 ? "hour" : "hours"} ago`;
  }
  if (age < 30 * DAY) {
    const d = Math.floor(age / DAY);
    return `Active ${d} ${d === 1 ? "day" : "days"} ago`;
  }
  return `Active ${new Date(t).toISOString().slice(0, 10)}`;
}

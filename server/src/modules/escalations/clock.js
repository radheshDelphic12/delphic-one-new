// Time limits. P1 / P2 run 24x7; P3 / P4 count working time only: Monday to Friday, 09:30 to 18:30 India time.
const IST_MS = 330 * 60000;
const DAY_START = 9 * 60 + 30;
const DAY_END = 18 * 60 + 30;

function addMinutes(from, minutes, businessHours) {
  if (!businessHours) return new Date(from.getTime() + minutes * 60000);
  // walk the clock in India time (held in the UTC fields)
  let t = new Date(from.getTime() + IST_MS);
  let left = minutes;
  for (let guard = 0; guard < 4000; guard += 1) {
    const day = t.getUTCDay();
    const now = t.getUTCHours() * 60 + t.getUTCMinutes();
    const midnight = Date.UTC(t.getUTCFullYear(), t.getUTCMonth(), t.getUTCDate());
    if (day === 0 || day === 6 || now >= DAY_END) {
      t = new Date(midnight + 86400000 + DAY_START * 60000);
      continue;
    }
    const start = Math.max(now, DAY_START);
    const room = DAY_END - start;
    if (left <= room) return new Date(midnight + (start + left) * 60000 - IST_MS);
    left -= room;
    t = new Date(midnight + 86400000 + DAY_START * 60000);
  }
  return new Date(from.getTime() + minutes * 60000);
}

module.exports = { addMinutes };

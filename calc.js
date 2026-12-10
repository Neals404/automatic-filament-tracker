// Mirrors inventory.py. Replay completed estimates from the physical count at each location.
function calculate(inventory, history) {
  const fail = msg => { throw new Error(msg); };
  const locNames = new Map([["Neal's Bambu printer", "neal"], ["R&D", "rnd"]]);
  function label(value) {
    if (typeof value !== "string" || !value.trim()) fail("Missing material or colour");
    return value.trim().toLowerCase().replace(/\s+/g, " ");
  }
  function rgb(value) {
    const hex = label(value).replace(/^#/, "");
    if (!/^[a-f0-9]{6}([a-f0-9]{2})?$/.test(hex)) fail("Invalid RGB colour");
    return "#" + hex.slice(0, 6);
  }
  function time(value) {
    if (typeof value !== "string") fail("Missing completion timestamp");
    const ms = Date.parse(value);
    if (!Number.isFinite(ms)) fail("Invalid timestamp");
    if (!/(Z|[+-]\d\d:?\d\d)$/i.test(value)) fail("Timestamp needs a UTC offset");
    return ms;
  }
  // Integer micrograms prevent accumulated floating point error on exact depletion.
  function weight(value) {
    if (!["number", "string"].includes(typeof value) || !String(value).trim())
      fail("Missing or invalid gram amount");
    const n = Math.round(Number(value) * 1e6);
    if (Number(value) < 0 || !Number.isSafeInteger(n)) fail("Invalid gram amount");
    return n;
  }
  function portions(job) {
    if (job.status !== "finished") fail("Stopped or uncertain result. Confirm actual grams or dismiss");
    const list = job.materials;
    if (!Array.isArray(list) || !list.length) fail("No filament breakdown");
    const total = job.completed_print_estimated_g;
    let sum = 0;
    const parts = [];
    for (const m of list) {
      if (!m || typeof m !== "object" || Array.isArray(m)) fail("Invalid filament breakdown");
      const amount = weight(list.length === 1 && (m.estimated_g == null || m.estimated_g === "") ? total : m.estimated_g);
      if (!amount) continue;
      sum += amount;
      parts.push([label(m.filamentType), rgb(m.targetColor), amount]);
    }
    if (!parts.length) fail("No positive filament estimate");
    if (total != null && total !== "" && Math.abs(sum - weight(total)) > 50000 * parts.length)
      fail("Colour weights do not add up to the job estimate");
    return parts;
  }
  const items = inventory.items.map(row => ({...row}));
  const balances = new Map(), cutoff = new Map(), index = new Map();
  const key = (...values) => JSON.stringify(values);
  for (const row of items) {
    const {id, location} = row;
    if (!id || balances.has(id) || !["neal", "rnd"].includes(location)) fail("Invalid stock ID or location");
    const since = time(row.since);
    cutoff.set(location, Math.min(since, cutoff.get(location) ?? Infinity));
    balances.set(id, weight(row.grams));
    const k = key(location, label(row.material), rgb(row.hex));
    if (!index.has(k)) index.set(k, []);
    index.get(k).push({since, row});
  }
  const ignored = new Set(inventory.ignored || []), events = [], review = [];
  function order(job) { try { return time(job.end); } catch { return Infinity; } }
  const jobs = Object.entries(history).sort(([a,x],[b,y]) => order(x) - order(y) || (a < b ? -1 : a > b ? 1 : 0));
  for (const [id, job] of jobs) {
    if (ignored.has(id) || ["printing","running","queued","pending"].includes(job.status)) continue;
    const location = locNames.get(String(job.printer).trim()) || "unknown";
    if (!cutoff.size || (location !== "unknown" && !cutoff.has(location))) continue;
    const title = job.title || id;
    try {
      const end = time(job.end);
      if (end < (cutoff.get(location) ?? Math.min(...cutoff.values()))) continue;
      if (location === "unknown") fail("Unrecognised printer");
      const deductions = new Map();
      for (const [material, colour, amount] of portions(job)) {
        const matches = (index.get(key(location, material, colour)) || []).filter(x => x.since <= end);
        if (matches.length !== 1) fail(`Expected one match for ${material} ${colour}, found ${matches.length}`);
        const row = matches[0].row;
        deductions.set(row, (deductions.get(row) || 0) + amount);
      }
      for (const [row, amount] of deductions)
        if (amount > balances.get(row.id)) fail("Estimated usage exceeds available stock");
      const parts = [];
      for (const [row, amount] of deductions) {
        balances.set(row.id, balances.get(row.id) - amount);
        parts.push(`${amount / 1e6} g ${row.material} ${row.color}`);
      }
      events.push({id, at:job.end, location, text:title + " · Estimated use " + parts.join(", ")});
    } catch (err) {
      review.push({id, location, text:title + " · " + err.message});
    }
  }
  for (const row of items) row.grams = balances.get(row.id) / 1e6;
  return {items, applied_ids:events.map(e=>e.id), events:events.slice().reverse(), review, low_stock:items.filter(x=>x.grams<400),
    reorder:items.filter(x=>x.grams<150), applied_jobs:events.length};
}

// Bounded scans keep substring search compatible with old documents and never
// declare the catalog exhausted merely because one batch contained no matches.
export async function catalogPage({ load, matches, cursor = null, pageSize = 12, scanLimit = 96 }) {
  const items = [];
  let scanned = 0, hasMore = true, nextCursor = cursor;
  while (items.length < pageSize && scanned < scanLimit && hasMore) {
    const requested = Math.min(24, scanLimit - scanned);
    const batch = await load(nextCursor, requested);
    if (!batch.length) { hasMore = false; break; }
    let consumed = 0;
    for (const row of batch) {
      nextCursor = row.cursor;
      scanned++; consumed++;
      if (matches(row.item)) items.push(row.item);
      if (items.length === pageSize) break;
    }
    hasMore = consumed < batch.length || batch.length === requested;
  }
  return { items, cursor: nextCursor, hasMore, scanned };
}

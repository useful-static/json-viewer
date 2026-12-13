// json.place main-side tree row model: the main thread never holds the tree.
// Expanded containers are known by path with their child counts; the visible
// row list is a small set of contiguous SEGMENTS (ranges of a container's
// children), so a 570k-child array costs one segment, not 570k row objects.
// Pure functions; the view fetches descriptors for the visible window only.
import { partsKey } from './path.js';

export function parentPathOf(parts) { return partsKey(parts.slice(0, -1)); }

// expanded: Map<pathString, {parts, type, size, index, parentPath, desc}>
// Returns {segments, totalRows, childRowStart: Map<pathString, firstChildRow>}.
export function buildModel(rootDesc, expanded) {
  const segments = [];
  const childRowStart = new Map();
  let totalRows = 0;
  const push = (seg) => { seg.rowStart = totalRows; totalRows += seg.count; segments.push(seg); };
  // (each container's expanded children, found once: a scan of every entry
  // per entry was 1.4 s a rebuild at 16,000 of them)
  const kidsOf = new Map();
  for (const e of expanded.values()) {
    if (e.parentPath == null || e.parentPath === e.path) continue;
    let l = kidsOf.get(e.parentPath);
    if (!l) kidsOf.set(e.parentPath, (l = []));
    l.push(e);
  }

  push({ root: true, path: '', parts: [], depth: 0, from: 0, count: 1 });
  const rootEntry = expanded.get('');
  if (rootEntry && rootDesc && (rootDesc.type === 'object' || rootDesc.type === 'array') && rootDesc.size > 0) {
    emitChildren(rootEntry, 0);
  }
  return { segments, totalRows, childRowStart };

  function emitChildren(entry, depth) {
    childRowStart.set(entry.path, totalRows);
    const kids = kidsOf.get(entry.path) || [];
    kids.sort((a, b) => a.index - b.index);
    let prev = 0;
    for (const e of kids) {
      if (e.index > prev) push({ path: entry.path, parts: entry.parts, depth: depth + 1, from: prev, count: e.index - prev });
      push({ path: entry.path, parts: entry.parts, depth: depth + 1, from: e.index, count: 1, single: e });
      emitChildren(e, depth + 1);
      prev = e.index + 1;
    }
    if (prev < entry.size) push({ path: entry.path, parts: entry.parts, depth: depth + 1, from: prev, count: entry.size - prev });
  }
}

// The segment holding a global row index, and the offset within it.
export function segmentAt(segments, row) {
  let lo = 0, hi = segments.length - 1, idx = 0;
  while (lo <= hi) { const mid = (lo + hi) >> 1; if (segments[mid].rowStart <= row) { idx = mid; lo = mid + 1; } else hi = mid - 1; }
  const seg = segments[idx];
  if (!seg || row >= seg.rowStart + seg.count) return null;
  return { seg, offset: row - seg.rowStart, childIndex: seg.from + (row - seg.rowStart) };
}

// The row of a child given its parent's path and its index (parent expanded):
// the parent's segment holding that index -- an expanded earlier sibling's rows
// sit between the parent's first child row and this one.
export function rowIndexForPath(model, parentPath, index) {
  if (!model.childRowStart.has(parentPath)) return null;
  for (const seg of model.segments) {
    if (!seg.root && seg.path === parentPath && index >= seg.from && index < seg.from + seg.count) return seg.rowStart + (index - seg.from);
  }
  return null;
}
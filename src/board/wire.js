/* Keeps every client frame well under the server's 8 MB WebSocket limit. A large
   message sends its items first in `stage` batches, then refers to them by index. */
export const FRAME_LIMIT = 2_000_000;
export const STAGE_MAX = 64_000_000;
const ITEM_MAX = 6_000_000;

export function frameMessage(msg) {
  const whole = JSON.stringify(msg);
  if (whole.length <= FRAME_LIMIT) return [whole];
  if (whole.length > STAGE_MAX) return null;
  const frames = [];
  let batch = [];
  let size = 0;
  let count = 0;
  let tooBig = false;
  const flush = () => {
    if (!batch.length) return;
    frames.push('{"t":"stage","items":[' + batch.join(',') + ']}');
    batch = [];
    size = 0;
  };
  const stage = (list) =>
    list.map((item) => {
      const text = JSON.stringify(item);
      if (text.length > ITEM_MAX) tooBig = true;
      if (size + text.length > FRAME_LIMIT) flush();
      batch.push(text);
      size += text.length;
      return { staged: count++ };
    });
  const slim = { ...msg };
  if (Array.isArray(msg.items)) slim.items = stage(msg.items);
  if (Array.isArray(msg.sheets)) slim.sheets = msg.sheets.map((s) => ({ ...s, items: stage(s.items || []) }));
  if (Array.isArray(msg.sheet?.items)) slim.sheet = { ...msg.sheet, items: stage(msg.sheet.items) };
  if (tooBig) return null;
  flush();
  frames.push(JSON.stringify(slim));
  return frames;
}

/* Boards with large images are only synced when a drag or erase ends, not while it moves. */
export function isHeavy(items) {
  let size = 0;
  for (const it of items) if (it && typeof it.src === 'string') size += it.src.length;
  return size > 1_000_000;
}

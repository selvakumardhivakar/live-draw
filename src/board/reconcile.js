/* Decides what a teacher keeps after a reconnect or reload.
   `rev` counts local changes; `ackRev` is the last revision the server confirmed saving. */
const hasContent = (b) =>
  !!b && (b.sheets.some((s) => s.items?.length) || Object.values(b.code?.docs || {}).some((d) => d.trim()));

const mergeCode = (server, local) => {
  if (!local) return server;
  const io = {};
  for (const lang of Object.keys(server.io)) io[lang] = { ...server.io[lang], stdin: local.io?.[lang]?.stdin ?? '' };
  return { ...server, open: local.open, lang: local.lang, docs: { ...server.docs, ...local.docs }, io };
};

export function reconcile(local, server, makeId) {
  const localState = () => ({
    action: 'local',
    state: {
      sheets: local.sheets,
      cur: local.cur,
      bg: local.bg,
      code: mergeCode(server.code, local.code),
      rev: Math.max(local.rev, server.rev + 1),
    },
  });
  if (server.empty && hasContent(local)) return localState();
  if (!local || !(local.rev > local.ackRev)) return { action: 'server' };
  if (server.rev === local.ackRev) return localState();

  // Both sides moved on: keep the server's board and add what only exists locally.
  const recovered = [];
  for (const sheet of local.sheets) {
    if (!sheet.items?.length) continue;
    const same = server.sheets.find((s) => s.id === sheet.id);
    if (same && JSON.stringify(same.items) === JSON.stringify(sheet.items)) continue;
    recovered.push({
      id: makeId(),
      name: (sheet.name + ' (recovered)').slice(0, 60),
      items: sheet.items,
      view: sheet.view || null,
    });
  }
  const lostCode = Object.entries(local.code?.docs || {}).filter(
    ([lang, text]) => text.trim() && text !== server.code.docs[lang],
  );
  if (lostCode.length) {
    recovered.push({
      id: makeId(),
      name: 'Recovered code',
      view: null,
      items: lostCode.map(([lang, text], i) => ({
        id: makeId(),
        type: 'text',
        x: i * 640,
        y: 0,
        size: 14,
        mono: true,
        color: '#111827',
        text: '[' + lang + ']\n' + text,
      })),
    });
  }
  if (!recovered.length) return { action: 'server' };
  return {
    action: 'merge',
    state: {
      sheets: [...server.sheets, ...recovered],
      cur: server.cur,
      bg: server.bg,
      code: server.code,
      rev: Math.max(local.rev, server.rev) + 1,
    },
  };
}

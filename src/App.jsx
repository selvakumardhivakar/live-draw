import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { createBoardEngine } from './board/engine.js';
import { TopBar } from './components/TopBar.jsx';
import { CodePanel } from './components/CodePanel.jsx';
import { Overlays } from './components/Overlays.jsx';
import { DialogContent } from './components/Dialogs.jsx';

export function App() {
  const [engine] = useState(() => createBoardEngine());
  const snapshot = useSyncExternalStore(engine.subscribe, engine.getSnapshot);
  const dlgRef = useRef(null);
  const actions = engine.actions;

  useEffect(() => {
    engine.attach();
    return () => engine.destroy();
  }, [engine]);

  useEffect(() => {
    const b = document.body.classList;
    b.toggle('viewer', snapshot.isViewer);
    b.toggle('tool-hand', snapshot.tool === 'hand');
    b.toggle('tool-text', snapshot.tool === 'text');
    b.toggle('tool-laser', snapshot.tool === 'laser');
    b.toggle('tool-redlaser', snapshot.tool === 'redlaser');
    b.toggle('code-open', snapshot.code.open);
    b.toggle('focus-mode', snapshot.fullscreen.focusMode);
    document.body.dataset.bg = snapshot.background;
  }, [snapshot]);

  useLayoutEffect(() => {
    const dlg = dlgRef.current;
    if (!dlg) return;
    if (snapshot.dialog) {
      if (!dlg.open) {
        try {
          dlg.showModal();
        } catch (e) {
          dlg.setAttribute('open', '');
        }
      }
    } else if (dlg.open) {
      dlg.close();
    }
  }, [snapshot.dialog]);

  function onDialogClick(e) {
    if (!e.target.closest('[data-close]')) return;
    actions.closeDialog();
    const dlg = dlgRef.current;
    if (dlg && dlg.open) dlg.close();
  }

  function onDialogClose() {
    if (engine.getSnapshot().dialog) actions.closeDialog();
  }

  return (
    <>
      <div id="stage" aria-label="Infinite whiteboard">
        <canvas id="bg" aria-hidden="true"></canvas>
        <canvas id="ink" aria-label="Whiteboard drawing area"></canvas>
        <textarea
          id="editor"
          spellCheck={false}
          autoCapitalize="off"
          autoComplete="off"
          autoCorrect="off"
          aria-label="Text note"
        ></textarea>
      </div>

      <TopBar snapshot={snapshot} actions={actions} />
      <CodePanel snapshot={snapshot} actions={actions} />
      <Overlays snapshot={snapshot} actions={actions} />

      <dialog
        id="dlg"
        ref={dlgRef}
        aria-labelledby="dlgTitle"
        className={snapshot.dialog?.type === 'sheets' ? 'sheet-dialog' : ''}
        onClick={onDialogClick}
        onClose={onDialogClose}
      >
        <DialogContent snapshot={snapshot} actions={actions} />
      </dialog>
    </>
  );
}

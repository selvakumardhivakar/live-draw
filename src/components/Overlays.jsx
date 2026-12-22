import { Icon } from './Icon.jsx';
import { Dock } from './Dock.jsx';

export function Overlays({ snapshot, actions }) {
  const { sheet, showFollow, selectedImage, selectedText, selectedCount, fullscreen, toast } = snapshot;

  return (
    <>
      <button
        id="followBtn"
        className="follow-pill"
        type="button"
        hidden={!showFollow}
        onClick={actions.followTeacher}
      >
        <Icon name="broadcast" />
        <span>Follow teacher</span>
      </button>

      <button
        id="sheetChip"
        className="sheet-chip"
        type="button"
        aria-haspopup="dialog"
        title={sheet.title}
        aria-label={sheet.ariaLabel}
        onClick={actions.sheetChipClick}
      >
        <Icon name="sheets" />
        <span id="sheetName">{sheet.name}</span>
        <span id="sheetCount" className="sheet-count">{sheet.index}/{sheet.count}</span>
      </button>

      <Dock snapshot={snapshot} actions={actions} />

      <div
        id="imgBar"
        className="img-bar teacher-only"
        role="toolbar"
        aria-label="Selected image options"
        hidden={!selectedImage}
      >
        <button type="button" id="imgReplace" title="Replace image" onClick={() => actions.openImagePicker('replace')}>
          <Icon name="image" /><span>Replace</span>
        </button>
        <button type="button" id="imgDelete" className="danger" title="Delete image (Del)" onClick={actions.deleteSelectedImage}>
          <Icon name="trash" /><span>Delete</span>
        </button>
        <button type="button" id="imgDone" title="Done (Esc)" onClick={actions.clearSelection}>
          <Icon name="x" /><span>Done</span>
        </button>
      </div>
      <div
        id="textBar"
        className="img-bar teacher-only"
        role="toolbar"
        aria-label="Selected text options"
        hidden={!selectedText}
      >
        <button type="button" id="txtEdit" title="Edit text" onClick={actions.editSelectedText}>
          <Icon name="text" /><span>Edit</span>
        </button>
        <button type="button" id="txtDup" title="Duplicate text" onClick={actions.duplicateSelectedText}>
          <Icon name="copy" /><span>Duplicate</span>
        </button>
        <button type="button" id="txtDelete" className="danger" title="Delete text (Del)" onClick={actions.deleteSelectedText}>
          <Icon name="trash" /><span>Delete</span>
        </button>
        <button type="button" id="txtDone" title="Done (Esc)" onClick={actions.clearSelection}>
          <Icon name="x" /><span>Done</span>
        </button>
      </div>

      <div
        id="selBar"
        className="img-bar teacher-only"
        role="toolbar"
        aria-label="Selected items options"
        hidden={!selectedCount}
      >
        <span className="sel-count"><Icon name="select" /><b>{selectedCount}</b> selected</span>
        <button type="button" id="selDelete" className="danger" title="Delete selected items (Del)" onClick={actions.deleteSelectedSelection}>
          <Icon name="trash" /><span>Delete</span>
        </button>
        <button type="button" id="selDone" title="Done (Esc)" onClick={actions.clearSelection}>
          <Icon name="x" /><span>Done</span>
        </button>
      </div>

      <input type="file" id="imageInput" accept="image/*" multiple hidden />

      <button
        id="fsExit"
        type="button"
        title="Exit focus mode"
        aria-label="Exit focus mode"
        hidden={!fullscreen.focusMode}
        onClick={actions.leaveFullscreen}
      >
        <Icon name="collapse" />
      </button>

      <div id="toast" role="status" aria-live="polite" className={`${toast.show ? 'show' : ''}${toast.warn ? ' warn' : ''}`.trim()}>
        {toast.msg}
      </div>
    </>
  );
}

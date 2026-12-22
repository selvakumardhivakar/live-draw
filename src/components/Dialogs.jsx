import { useEffect, useRef, useState } from 'react';
import { Icon } from './Icon.jsx';

function focusSoon(ref) {
  const t = setTimeout(() => {
    try {
      ref.current?.focus({ preventScroll: true });
    } catch (e) {
      ref.current?.focus();
    }
  }, 30);
  return () => clearTimeout(t);
}

function RoomDialog({ dialog, actions }) {
  const create = dialog.mode === 'create';
  const [value, setValue] = useState('');
  const inputRef = useRef(null);

  useEffect(() => focusSoon(inputRef), []);

  function onChange(e) {
    const next = e.target.value.replace(/\D+/g, '').slice(0, 12);
    setValue(next);
    if (dialog.error) actions.clearDialogError();
  }

  function go() {
    actions.submitRoomDialog(dialog.mode, value);
  }

  return (
    <>
      <h2 id="dlgTitle">
        <Icon name={create ? 'plus' : 'broadcast'} />
        {create ? 'Create class room' : 'Join class room'}
      </h2>
      <p>
        {create
          ? 'Choose a room number for your class. Students open its link to join, and you enter as the teacher. If the room already exists, you open that room.'
          : 'Enter the room number your teacher shared. You will join as a student and follow the board live.'}
      </p>
      <label htmlFor="roomNum">Room number (numbers only)</label>
      <input
        ref={inputRef}
        id="roomNum"
        className="room-input"
        type="text"
        inputMode="numeric"
        pattern="[0-9]*"
        maxLength="12"
        autoComplete="off"
        placeholder="e.g. 101"
        value={value}
        onChange={onChange}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            go();
          }
        }}
      />
      <div className="room-preview">
        Student path: <strong id="roomPreview">/room/{value}</strong>
      </div>
      <div className="dlg-err" id="roomErr">{dialog.error || ''}</div>
      <div className="dlg-actions">
        <button className="btn" type="button" data-close>Cancel</button>
        <button className="btn primary" type="button" id="roomGo" onClick={go}>
          <Icon name={create ? 'plus' : 'broadcast'} />
          {create ? 'Create room' : 'Join room'}
        </button>
      </div>
    </>
  );
}

function TeacherDialog({ dialog, actions }) {
  const [pw, setPw] = useState('');
  const inputRef = useRef(null);

  useEffect(() => focusSoon(inputRef), []);

  function go() {
    if (!pw) {
      actions.submitTeacherPassword(pw);
      try {
        inputRef.current?.focus();
      } catch (e) {
        // Ignore focus failures.
      }
      return;
    }
    actions.submitTeacherPassword(pw);
  }

  return (
    <>
      <h2 id="dlgTitle"><Icon name="lock" />Teacher mode</h2>
      <p>Enter your teacher password to draw on the board and control what students see.</p>
      <label htmlFor="pw">Password</label>
      <input
        ref={inputRef}
        id="pw"
        type="password"
        autoComplete="off"
        autoCapitalize="off"
        spellCheck={false}
        value={pw}
        onChange={(e) => setPw(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            go();
          }
        }}
      />
      <div className="dlg-err" id="pwErr">{dialog.error || ''}</div>
      <div className="dlg-actions">
        <button className="btn" type="button" data-close>Cancel</button>
        <button className="btn primary" type="button" id="ok" onClick={go}>
          <Icon name="broadcast" />Start teaching
        </button>
      </div>
    </>
  );
}

function ShareDialog({ dialog, actions }) {
  const inputRef = useRef(null);

  useEffect(() => {
    const t = setTimeout(() => {
      try {
        inputRef.current?.focus({ preventScroll: true });
        inputRef.current?.select();
      } catch (e) {
        // Ignore focus failures.
      }
    }, 30);
    return () => clearTimeout(t);
  }, []);

  return (
    <>
      <h2 id="dlgTitle"><Icon name="broadcast" />Share class link</h2>
      <p>Each class room has its own board and teacher. Students who open this link only see this room.</p>
      <label htmlFor="shareLink">Class link</label>
      <input
        ref={inputRef}
        id="shareLink"
        className="share-link"
        type="text"
        readOnly
        value={dialog.url}
        onClick={(e) => e.target.select()}
      />
      <div className="dlg-actions">
        <button className="btn" type="button" data-close>Done</button>
        <button className="btn primary" type="button" id="shareCopy" onClick={actions.copyShareLink}>
          <Icon name="copy" />Copy link
        </button>
      </div>
    </>
  );
}

function SheetsDialog({ snapshot, actions }) {
  const { sheets } = snapshot;
  return (
    <>
      <h2 id="dlgTitle"><Icon name="sheets" />Sheets</h2>
      <p>Every sheet is its own endless canvas. Students follow the sheet you open.</p>
      <div className="sheet-list">
        {sheets.map((s) => (
          <button
            key={s.id}
            type="button"
            className={`sheet-row${s.active ? ' on' : ''}`}
            data-sheet={s.id}
            onClick={() => actions.selectSheetFromDialog(s.id)}
          >
            <span className="sheet-ic"><Icon name="sheets" /></span>
            <span className="sheet-meta">
              <strong>{s.name}</strong>
              <small>{s.count} {s.count === 1 ? 'item' : 'items'}</small>
            </span>
            {s.active ? <span className="sheet-check">Current</span> : <span className="sheet-open">Open</span>}
          </button>
        ))}
      </div>
      <div className="sheet-actions">
        <button className="btn primary" type="button" id="sheetNew" onClick={actions.sheetDialogNew}>
          <Icon name="plus" />New sheet
        </button>
        <button className="btn" type="button" id="sheetDup" onClick={actions.sheetDialogDup}>Duplicate</button>
        <button className="btn" type="button" id="sheetRename" onClick={actions.sheetDialogRename}>Rename</button>
        <button className="btn" type="button" id="sheetClear" onClick={actions.sheetDialogClear}>Clear sheet</button>
        <button
          className="btn danger"
          type="button"
          id="sheetDelete"
          disabled={sheets.length <= 1}
          onClick={actions.sheetDialogDelete}
        >Delete sheet</button>
      </div>
      <div className="dlg-actions">
        <button className="btn" type="button" data-close>Done</button>
      </div>
    </>
  );
}

const HELP_TOUCH = [
  ['Draw or write', '1 finger'],
  ['Move around the board', '2 fingers'],
  ['Zoom in / out', 'Pinch'],
  ['Move board / select image', 'Move tool'],
  ['Resize selected image', 'Corner handles'],
  ['Select an area · move · resize · delete', 'Select tool'],
  ['Edit existing text', 'Text tool tap'],
  ['Select / move / duplicate text', 'Move tool'],
];
const HELP_MOUSE = [
  ['Pan the board', 'Scroll / wheel'],
  ['Zoom', 'Ctrl / ⌘ + wheel'],
  ['Fit everything on screen', '0'],
  ['Fullscreen', 'F'],
];
const HELP_TOOLS = [
  ['Pen · Marker · Eraser', 'P · H · E'],
  ['Super eraser (big area)', 'X'],
  ['Laser pointer (live only)', 'S'],
  ['Red laser (stays until cleared)', 'G'],
  ['Clear red laser only (keeps other drawings)', 'Clear'],
  ['Select tool — area select · move · resize · delete', 'C'],
  ['Text note', 'T'],
  ['Line · Arrow · Rect · Oval', 'L · A · R · O'],
  ['Add image from device', 'I'],
  ['Board background (White · Light gray · Dusty blue · Dusty green · Black)', 'More menu'],
  ['Move tool', 'V'],
  ['Previous / next sheet', '[ · ]'],
  ['Undo / Redo', '⌘/Ctrl + Z'],
];
const HELP_ROOMS = [
  ['Create or join a class room', 'Create / Join room'],
  ['Give your class a room number', 'Create room'],
  ['Students join at', '/room/<number>'],
  ['Teach in the current room', 'Start teaching here'],
  ['Share the current room link', 'More → Share class link'],
];
const HELP_CODE = [
  ['Open the live code editor', 'Code button (top bar)'],
  ['Switch language (C++, Java, Python)', 'C++ · Java · Python tabs'],
  ['Load DSA starter code', 'Boilerplate menu'],
  ['Boilerplate categories', 'Array & Strings · Linked List · Tree · Graph · Trie · more'],
  ['Format the current code', 'Format · Shift+Alt+F'],
  ['Change editor font size / theme', 'Size / Theme menus'],
  ['Broadcast code to students', 'Type in the editor'],
  ['Copy the current code', 'Copy'],
  ['Students', 'Read-only live view'],
];

function HelpGroup({ title, rows }) {
  return (
    <>
      <div className="help-h">{title}</div>
      <div className="help-list">
        {rows.map(([label, key]) => (
          <div className="help-row" key={label}><span>{label}</span><kbd>{key}</kbd></div>
        ))}
      </div>
    </>
  );
}

function HelpDialog() {
  return (
    <>
      <h2 id="dlgTitle"><Icon name="help" />Gestures &amp; shortcuts</h2>
      <p>Everything lives on one endless canvas. Use the buttons, or these quick controls.</p>
      <HelpGroup title="Touch" rows={HELP_TOUCH} />
      <HelpGroup title="Mouse & trackpad" rows={HELP_MOUSE} />
      <HelpGroup title="Tools" rows={HELP_TOOLS} />
      <HelpGroup title="Class rooms" rows={HELP_ROOMS} />
      <HelpGroup title="Live code editor" rows={HELP_CODE} />
      <div className="dlg-actions">
        <button className="btn primary" type="button" data-close>Got it</button>
      </div>
    </>
  );
}

export function DialogContent({ snapshot, actions }) {
  const dialog = snapshot.dialog;
  if (!dialog) return null;
  switch (dialog.type) {
    case 'room':
      return <RoomDialog dialog={dialog} actions={actions} />;
    case 'teacher':
      return <TeacherDialog dialog={dialog} actions={actions} />;
    case 'share':
      return <ShareDialog dialog={dialog} actions={actions} />;
    case 'sheets':
      return <SheetsDialog snapshot={snapshot} actions={actions} />;
    case 'help':
      return <HelpDialog />;
    default:
      return null;
  }
}

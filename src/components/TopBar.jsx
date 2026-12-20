import { BACKGROUND_KEYS, BOARD_BACKGROUNDS } from '../board/constants.js';
import { Icon } from './Icon.jsx';

export function TopBar({ snapshot, actions }) {
  const { status, isViewer, popover, code, fullscreen, canUndo, canRedo, redLaserCount, background } = snapshot;
  const live = !isViewer;
  const moreOpen = popover === 'more';
  const roomOpen = popover === 'room';
  const teachTitle = live ? 'Live — room options' : 'Create or join a class room';
  const fullscreenActive = fullscreen.active;

  return (
    <header id="topbar" aria-label="Board controls">
      <div className="brand" aria-hidden="true">
        <span className="logo"><Icon name="pen" /></span>
        <span className="brand-name">Live Board</span>
      </div>
      <div id="status" className={`status ${status.cls}`} role="status" aria-live="polite" title={status.title}>
        <span className="dot"></span>
        <span id="statusText">{status.text}</span>
        <span id="statusExtra" className="status-extra">{status.extra}</span>
      </div>
      <div className="grow"></div>
      <button
        id="undo"
        className="icon-btn teacher-only"
        type="button"
        title="Undo (Ctrl/⌘+Z)"
        aria-label="Undo"
        disabled={!canUndo}
        onClick={actions.undo}
      >
        <Icon name="undo" />
      </button>
      <button
        id="redo"
        className="icon-btn teacher-only"
        type="button"
        title="Redo (Ctrl/⌘+Shift+Z)"
        aria-label="Redo"
        disabled={!canRedo}
        onClick={actions.redo}
      >
        <Icon name="redo" />
      </button>
      <button
        id="codeBtn"
        className="icon-btn code-btn"
        type="button"
        title="Live code editor"
        aria-label="Live code editor"
        aria-pressed={code.open}
        onClick={actions.toggleCodeOpen}
      >
        <Icon name="code" />
      </button>
      <button
        id="fit"
        className="icon-btn"
        type="button"
        title="Fit board to screen (0)"
        aria-label="Fit board to screen"
        onClick={actions.fitBoard}
      >
        <Icon name="fit" />
      </button>
      <button
        id="fullscreen"
        className="icon-btn"
        type="button"
        title={(fullscreenActive ? 'Exit fullscreen' : 'Fullscreen') + ' (F)'}
        aria-label={fullscreenActive ? 'Exit fullscreen' : 'Enter fullscreen'}
        aria-pressed={fullscreenActive}
        onClick={actions.toggleFullscreen}
      >
        <Icon name={fullscreenActive ? 'collapse' : 'expand'} useId="fsIcon" />
      </button>
      <div className="menu-wrap">
        <button
          id="more"
          className="icon-btn"
          type="button"
          title="More options"
          aria-label="More options"
          aria-haspopup="menu"
          aria-expanded={moreOpen}
          onClick={() => actions.togglePopover('more')}
        >
          <Icon name="more" />
        </button>
        <div id="moreMenu" className="menu" role="menu" hidden={!moreOpen}>
          <button type="button" role="menuitem" id="zoomIn" onClick={actions.zoomIn}>
            <Icon name="zoom-in" /><span>Zoom in</span><kbd>+</kbd>
          </button>
          <button type="button" role="menuitem" id="zoomOut" onClick={actions.zoomOut}>
            <Icon name="zoom-out" /><span>Zoom out</span><kbd>−</kbd>
          </button>
          <button type="button" role="menuitem" id="menuFit" onClick={actions.fitBoard}>
            <Icon name="fit" /><span>Fit to board</span><kbd>0</kbd>
          </button>
          <div className="menu-sep"></div>
          <div className="menu-bg teacher-only" role="group" aria-label="Board background">
            <span className="menu-bg-label">Board background</span>
            <div className="menu-bg-opts">
              {BACKGROUND_KEYS.map((key) => {
                const spec = BOARD_BACKGROUNDS[key];
                const on = background === key;
                return (
                  <button
                    key={key}
                    id={`bg-${key}`}
                    type="button"
                    className={`bg-opt${on ? ' on' : ''}`}
                    data-bg={key}
                    aria-pressed={on}
                    title={`${spec.label} board`}
                    onClick={() => actions.setBackground(key)}
                  >
                    <span className="bg-swatch" style={{ '--bg': spec.fill }} aria-hidden="true"></span>
                    <span>{spec.shortLabel}</span>
                  </button>
                );
              })}
            </div>
          </div>
          <div className="menu-sep"></div>
          <button type="button" role="menuitem" id="shareRoom" onClick={actions.shareClassLink}>
            <Icon name="broadcast" /><span>Share class link</span>
          </button>
          <div className="menu-sep"></div>
          <button type="button" role="menuitem" id="newSheet" className="teacher-only" onClick={actions.createSheet}>
            <Icon name="sheets" /><span>New sheet</span>
          </button>
          <button type="button" role="menuitem" id="addImage" className="teacher-only" onClick={() => actions.openImagePicker('add')}>
            <Icon name="image" /><span>Add image</span><kbd>I</kbd>
          </button>
          <button
            type="button"
            role="menuitem"
            id="menuClearLaser"
            className="teacher-only laser-clear-item"
            disabled={redLaserCount === 0}
            onClick={actions.clearRedLasers}
          >
            <Icon name="redlaser" /><span>Clear red laser</span>
          </button>
          <button type="button" role="menuitem" id="save" onClick={actions.exportPNG}>
            <Icon name="download" /><span>Download PNG</span>
          </button>
          <button type="button" role="menuitem" id="clear" className="teacher-only danger" onClick={actions.clearActiveSheet}>
            <Icon name="trash" /><span>Clear sheet</span>
          </button>
          <button type="button" role="menuitem" id="deleteSheet" className="teacher-only danger" onClick={actions.requestDeleteActiveSheet}>
            <Icon name="trash" /><span>Delete sheet</span>
          </button>
          <div className="menu-sep"></div>
          <button type="button" role="menuitem" id="helpBtn" onClick={actions.showHelp}>
            <Icon name="help" /><span>Gestures &amp; shortcuts</span>
          </button>
        </div>
      </div>
      <div className="menu-wrap">
        <button
          id="teach"
          className={`teach-btn${live ? ' live' : ''}`}
          type="button"
          title={teachTitle}
          aria-label={teachTitle}
          aria-haspopup="menu"
          aria-expanded={roomOpen}
          onClick={() => actions.togglePopover('room')}
        >
          <Icon name="broadcast" useId="teachIcon" />
          <span id="teachLabel" className="teach-label">{live ? 'Live' : 'Create / Join room'}</span>
          <Icon name="chevron-down" className="ic teach-caret" />
        </button>
        <div id="roomMenu" className="menu" role="menu" hidden={!roomOpen}>
          <button type="button" role="menuitem" id="createRoom" onClick={() => actions.openRoomDialog('create')}>
            <Icon name="plus" /><span>Create room</span>
          </button>
          <button type="button" role="menuitem" id="joinRoom" onClick={() => actions.openRoomDialog('join')}>
            <Icon name="broadcast" /><span>Join room</span>
          </button>
          <div className="menu-sep"></div>
          <button
            type="button"
            role="menuitem"
            id="teachHere"
            className={live ? 'danger' : ''}
            onClick={actions.teachHereAction}
          >
            <Icon name={live ? 'x' : 'lock'} useId="teachHereIcon" />
            <span id="teachHereLabel">{live ? 'Stop teaching' : 'Start teaching here'}</span>
          </button>
        </div>
      </div>
    </header>
  );
}

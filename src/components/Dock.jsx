import { useEffect, useRef } from 'react';
import { PRESET_COLORS, RED_LASER, SHAPES, SHAPE_LABELS } from '../board/constants.js';
import { inkColorFor } from '../board/colors.js';
import { Icon } from './Icon.jsx';

const PRESET_NAMES = {
  '#111827': 'Ink',
  '#dc2626': 'Red',
  '#2563eb': 'Blue',
  '#059669': 'Green',
};

const SHAPE_OPTIONS = [
  { key: 'line', label: 'Line', aria: 'Line', title: 'Line (L)' },
  { key: 'arrow', label: 'Arrow', aria: 'Arrow', title: 'Arrow (A)' },
  { key: 'rect', label: 'Rect', aria: 'Rectangle', title: 'Rectangle (R)' },
  { key: 'ellipse', label: 'Oval', aria: 'Ellipse', title: 'Ellipse (O)' },
];

const clamp = (n, a, b) => Math.min(b, Math.max(a, n));

function ToolButton({ tool, active, onSelect, icon, label, ariaLabel, title }) {
  return (
    <button
      className={`tool${active ? ' on' : ''}`}
      type="button"
      data-tool={tool}
      aria-label={ariaLabel}
      aria-pressed={active}
      title={title}
      onClick={() => onSelect(tool)}
    >
      <Icon name={icon} /><span>{label}</span>
    </button>
  );
}

export function Dock({ snapshot, actions }) {
  const { tool, lastShape, color, background, strokeSize, mono, redLaserCount, popover } = snapshot;
  const shapeOn = SHAPES.includes(tool);
  const shownShape = shapeOn ? tool : lastShape;
  const preset = PRESET_COLORS.includes(color);
  const tone = tool === 'redlaser' ? RED_LASER : inkColorFor(color, background);
  const dotSize = Math.round(clamp(5 + strokeSize * 0.58, 6, 22));
  const previewHeight = clamp(strokeSize, 2, 30);
  const previewOpacity = tool === 'marker'
    ? 0.5 + (strokeSize - 1) / 58
    : tool === 'eraser' || tool === 'supereraser'
      ? (strokeSize - 1) / 50
      : 1;
  const sizeTitle = tool === 'text'
    ? 'Text size'
    : tool === 'supereraser'
      ? 'Super eraser size'
      : tool === 'eraser'
        ? 'Eraser size'
        : 'Thickness';

  const sizeBtnRef = useRef(null);
  const sizePopRef = useRef(null);
  const shapeBtnRef = useRef(null);
  const shapePopRef = useRef(null);

  useEffect(() => {
    if (popover !== 'shape' && popover !== 'size') return;
    const btn = popover === 'shape' ? shapeBtnRef.current : sizeBtnRef.current;
    const pop = popover === 'shape' ? shapePopRef.current : sizePopRef.current;
    if (!btn || !pop) return;
    const ar = btn.getBoundingClientRect();
    const pr = pop.getBoundingClientRect();
    if (!pr.width) return;
    const left = clamp(ar.left + ar.width / 2 - pr.width / 2, 8, Math.max(8, window.innerWidth - 8 - pr.width));
    const parent = btn.offsetParent || document.body;
    const par = parent.getBoundingClientRect();
    pop.style.left = `${left - par.left}px`;
    pop.style.setProperty('--arrow-x', `${clamp(ar.left + ar.width / 2 - left, 18, pr.width - 18)}px`);
  }, [popover]);

  return (
    <div id="dock" className="teacher-only" role="group" aria-label="Drawing tools">
      <div className="style-row">
        <div className="swatches" role="group" aria-label="Ink colour">
          {PRESET_COLORS.map((c) => {
            const on = color === c;
            return (
              <button
                key={c}
                className={`sw${on ? ' on' : ''}`}
                type="button"
                data-color={c}
                style={{ '--c': inkColorFor(c, background) }}
                aria-label={PRESET_NAMES[c]}
                aria-pressed={on}
                title={PRESET_NAMES[c]}
                onClick={() => actions.setColor(c)}
              ></button>
            );
          })}
          <label
            className={`sw custom${!preset ? ' on' : ''}`}
            id="customSw"
            title="Custom colour"
            style={{ background: preset ? undefined : inkColorFor(color, background) }}
          >
            <input
              type="color"
              id="color"
              value={color}
              aria-label="Custom colour"
              onChange={(e) => actions.setColor(e.target.value)}
            />
            <Icon name="plus" />
          </label>
        </div>
        <span className="divider" aria-hidden="true"></span>
        <div className="pop-wrap">
          <button
            ref={sizeBtnRef}
            id="sizeBtn"
            className="pill-btn"
            type="button"
            title="Thickness / text size"
            aria-label="Thickness"
            aria-haspopup="true"
            aria-expanded={popover === 'size'}
            style={{ '--c': tone }}
            onClick={() => actions.togglePopover('size')}
          >
            <span id="sizeDot" className="size-dot" style={{ width: dotSize, height: dotSize, background: tone }}></span>
            <span id="sizeNum">{strokeSize}</span>
          </button>
          <div id="sizePop" className="popover" hidden={popover !== 'size'} ref={sizePopRef}>
            <div className="pop-title"><span>{sizeTitle}</span><output id="sizeOut">{strokeSize}</output></div>
            <input
              type="range"
              id="size"
              min="1"
              max="30"
              step="1"
              value={strokeSize}
              aria-label="Thickness"
              onChange={(e) => actions.setStrokeSize(e.target.value)}
            />
            <div className="size-preview" aria-hidden="true">
              <span
                id="sizePreview"
                style={{ height: `${previewHeight}px`, background: tone, opacity: previewOpacity }}
              ></span>
            </div>
          </div>
        </div>
        <button
          id="clearLaser"
          className="pill-btn laser-clear"
          type="button"
          title="Clear red laser marks — other drawings stay"
          aria-label="Clear red laser marks"
          hidden={redLaserCount === 0}
          onClick={actions.clearRedLasers}
        >
          <Icon name="redlaser" /><span className="laser-clear-label">Clear</span>
        </button>
        <button
          id="mono"
          className="pill-btn mono-btn"
          type="button"
          title={mono ? 'Proportional text (M)' : 'Monospace text (M)'}
          aria-label="Monospace text"
          aria-pressed={mono}
          onClick={actions.toggleMono}
        >Aa</button>
      </div>
      <div className="tool-row" role="toolbar" aria-label="Tools">
        <ToolButton tool="pen" active={tool === 'pen'} onSelect={actions.setTool} icon="pen" label="Pen" ariaLabel="Pen" title="Pen (P)" />
        <ToolButton tool="marker" active={tool === 'marker'} onSelect={actions.setTool} icon="marker" label="Marker" ariaLabel="Highlighter" title="Highlighter (H)" />
        <ToolButton tool="eraser" active={tool === 'eraser'} onSelect={actions.setTool} icon="eraser" label="Eraser" ariaLabel="Eraser" title="Eraser (E)" />
        <ToolButton tool="supereraser" active={tool === 'supereraser'} onSelect={actions.setTool} icon="supereraser" label="Super" ariaLabel="Super eraser" title="Super eraser — wipe a big area (X)" />
        <ToolButton tool="select" active={tool === 'select'} onSelect={actions.setTool} icon="select" label="Select" ariaLabel="Select area" title="Select — drag an area to move, resize or delete (C)" />
        <ToolButton tool="text" active={tool === 'text'} onSelect={actions.setTool} icon="text" label="Text" ariaLabel="Text" title="Text — tap existing text to edit (T)" />
        <div className="pop-wrap">
          <button
            ref={shapeBtnRef}
            id="shapeBtn"
            className={`tool${shapeOn ? ' on' : ''}`}
            type="button"
            aria-label="Shapes"
            aria-pressed={shapeOn}
            aria-haspopup="true"
            aria-expanded={popover === 'shape'}
            title="Shapes (L, A, R, O)"
            onClick={() => actions.togglePopover('shape')}
          >
            <Icon name={shownShape} useId="shapeIcon" />
            <span id="shapeLabel">{SHAPE_LABELS[shownShape]}</span>
          </button>
          <div id="shapePop" className="popover" hidden={popover !== 'shape'} ref={shapePopRef}>
            {SHAPE_OPTIONS.map((opt) => (
              <button
                key={opt.key}
                className={`shape-opt${shownShape === opt.key ? ' on' : ''}`}
                type="button"
                data-shape={opt.key}
                aria-label={opt.aria}
                title={opt.title}
                onClick={() => actions.setTool(opt.key)}
              >
                <Icon name={opt.key} /><span>{opt.label}</span>
              </button>
            ))}
          </div>
        </div>
        <ToolButton tool="laser" active={tool === 'laser'} onSelect={actions.setTool} icon="laser" label="Laser" ariaLabel="Laser pointer" title="Laser pointer — temporary live pointer (S)" />
        <ToolButton tool="redlaser" active={tool === 'redlaser'} onSelect={actions.setTool} icon="redlaser" label="Red" ariaLabel="Red laser — stays until cleared" title="Red laser — stays on the board until you clear it (G)" />
        <button
          className="tool"
          type="button"
          id="imageBtn"
          aria-label="Add image"
          title="Add image from your device (I)"
          onClick={() => actions.openImagePicker('add')}
        >
          <Icon name="image" /><span>Image</span>
        </button>
        <ToolButton tool="hand" active={tool === 'hand'} onSelect={actions.setTool} icon="hand" label="Move" ariaLabel="Move board or edit images" title="Move board / edit images (V)" />
      </div>
    </div>
  );
}

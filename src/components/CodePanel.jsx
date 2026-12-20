import { CODE_BOILERPLATES } from '../board/boilerplates.js';
import { CODE_FONT_SIZES, CODE_LABELS, CODE_LANGS, CODE_THEME_ATTR } from '../board/constants.js';
import { Icon } from './Icon.jsx';

const TEMPLATE_OPTIONS = Object.entries(CODE_BOILERPLATES).filter(
  ([, tpl]) => tpl && typeof tpl.label === 'string',
);

export function CodePanel({ snapshot, actions }) {
  const { code } = snapshot;
  const themeAttr = CODE_THEME_ATTR[code.prefs.theme] || 'light';

  function onTemplateChange(e) {
    const key = e.target.value;
    e.target.value = '';
    if (key) actions.loadCodeTemplate(key);
  }

  return (
    <section
      id="codePanel"
      aria-label="Live code editor"
      hidden={!code.open}
      data-code-theme={themeAttr}
      style={{ '--code-font-size': `${code.prefs.fontSize}px` }}
    >
      <div id="codeBar">
        <div className="code-bar-row">
          <div className="code-tabs" id="codeTabs" role="tablist" aria-label="Programming language">
            {CODE_LANGS.map((lang) => (
              <button
                key={lang}
                type="button"
                role="tab"
                data-lang={lang}
                aria-selected={code.lang === lang}
                className={code.lang === lang ? 'on' : ''}
                onClick={() => actions.setCodeLang(lang)}
              >
                {CODE_LABELS[lang]}
              </button>
            ))}
          </div>
          <span id="codeMode" className={`code-mode${code.live ? ' live' : ''}`}>{code.mode}</span>
          <div className="grow"></div>
          <button
            id="codeCopy"
            className="code-act"
            type="button"
            title="Copy current code"
            aria-label="Copy current code"
            onClick={actions.copyCode}
          >
            <Icon name="copy" /><span>Copy</span>
          </button>
          <button
            id="codeClose"
            className="code-act icon-only"
            type="button"
            title="Close code editor"
            aria-label="Close code editor"
            onClick={actions.closeCodePanel}
          >
            <Icon name="x" />
          </button>
        </div>
        <div className="code-bar-row code-template-row teacher-only">
          <label htmlFor="codeTemplate" className="code-template-label">Boilerplate</label>
          <select
            id="codeTemplate"
            className="code-template-select"
            aria-label="Load boilerplate for the selected language"
            defaultValue=""
            onChange={onTemplateChange}
          >
            <option value="">Choose category…</option>
            {TEMPLATE_OPTIONS.map(([key, tpl]) => (
              <option key={key} value={key}>{tpl.label}</option>
            ))}
          </select>
        </div>
        <div className="code-bar-row code-style-row">
          <button
            id="codeFormat"
            className="code-act teacher-only"
            type="button"
            title="Format code (Shift+Alt+F)"
            aria-label="Format code"
            onClick={actions.formatCurrentCode}
          >
            <Icon name="format" /><span>Format</span>
          </button>
          <div className="grow"></div>
          <label className="code-style-field">
            <span className="code-style-label">Size</span>
            <select
              id="codeFontSize"
              className="code-mini-select"
              aria-label="Editor font size"
              value={String(code.prefs.fontSize)}
              onChange={(e) => actions.setCodePref('fontSize', Number(e.target.value))}
            >
              {CODE_FONT_SIZES.map((n) => (
                <option key={n} value={String(n)}>{n}px</option>
              ))}
            </select>
          </label>
          <label className="code-style-field">
            <span className="code-style-label">Theme</span>
            <select
              id="codeTheme"
              className="code-mini-select"
              aria-label="Editor theme"
              value={code.prefs.theme}
              onChange={(e) => actions.setCodePref('theme', e.target.value)}
            >
              <option value="vs">Light</option>
              <option value="vs-dark">Dark</option>
              <option value="hc-black">High contrast</option>
            </select>
          </label>
        </div>
      </div>
      <div id="codeHost" className="code-host" hidden={code.hostHidden}></div>
      <textarea
        id="codeFallback"
        className="code-fallback"
        spellCheck={false}
        autoCapitalize="off"
        autoComplete="off"
        autoCorrect="off"
        aria-label="Code editor"
        hidden={code.fallbackHidden}
        readOnly={!code.live}
      ></textarea>
      <div id="codeNote" className="code-note" hidden={code.noteHidden}>{code.note}</div>
    </section>
  );
}

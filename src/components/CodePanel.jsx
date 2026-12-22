import { CODE_BOILERPLATES } from '../board/boilerplates.js';
import { CODE_FONT_SIZES, CODE_LABELS, CODE_LANGS, CODE_STDIN_MAX, CODE_THEME_ATTR } from '../board/constants.js';
import { Icon } from './Icon.jsx';

const TEMPLATE_OPTIONS = Object.entries(CODE_BOILERPLATES).filter(
  ([, tpl]) => tpl && typeof tpl.label === 'string',
);
const VERDICT_LABELS = {
  ok: 'OK',
  compile_error: 'Compile error',
  runtime_error: 'Runtime error',
  timeout: 'Timeout',
  error: 'Error',
};

function formatTime(ms) {
  if (!Number.isFinite(ms)) return '';
  if (ms < 1000) return Math.round(ms) + ' ms';
  return (ms / 1000).toFixed(2) + ' s';
}

function formatMemory(kb) {
  if (!Number.isFinite(kb)) return '';
  if (kb >= 1024) return (kb / 1024).toFixed(1) + ' MB';
  return Math.round(kb) + ' KB';
}

function OutputBody({ result }) {
  const blocks = [];
  if (result.stdout) {
    blocks.push(
      <pre key="stdout" id="codeStdout" className="code-out-text">{result.stdout}</pre>,
    );
  }
  if (result.stderr) {
    blocks.push(
      <pre key="stderr" id="codeStderr" className="code-out-text err">{result.stderr}</pre>,
    );
  }
  if (result.message) {
    blocks.push(
      <div key="message" id="codeRunMessage" className="code-out-msg">{result.message}</div>,
    );
  }
  if (!blocks.length) {
    blocks.push(
      <div key="empty" className="code-output-empty">
        {result.verdict === 'ok' ? 'Completed with no output.' : 'No output.'}
      </div>,
    );
  }
  return blocks;
}

export function CodePanel({ snapshot, actions }) {
  const { code } = snapshot;
  const themeAttr = CODE_THEME_ATTR[code.prefs.theme] || 'light';
  const result = code.result;
  const runningLang = code.running?.lang;
  const runningCurrent = !!code.running && runningLang === code.lang;
  const meta = [];
  if (result) {
    if (result.timeMs !== null && result.timeMs !== undefined) meta.push(formatTime(result.timeMs));
    if (result.memoryKb !== null && result.memoryKb !== undefined) meta.push(formatMemory(result.memoryKb));
    if (result.exitCode !== null && result.exitCode !== undefined) meta.push('exit ' + result.exitCode);
  }

  function onTemplateChange(e) {
    const key = e.target.value;
    e.target.value = '';
    if (key) actions.loadCodeTemplate(key);
  }

  function onStdinKeyDown(e) {
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      actions.runCode();
    }
  }

  return (
    <section
      id="codePanel"
      aria-label="Live code editor"
      hidden={!code.open}
      data-code-theme={themeAttr}
      data-verdict={result?.verdict || ''}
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
            id="codeRun"
            className={`code-act code-run teacher-only${code.running ? ' running' : ''}`}
            type="button"
            title="Run code (Ctrl/Cmd+Enter)"
            aria-label={code.running ? 'Running code' : 'Run code'}
            aria-keyshortcuts="Control+Enter Meta+Enter"
            disabled={!code.live || !!code.running}
            onClick={actions.runCode}
          >
            {code.running ? <i className="code-spinner" aria-hidden="true"></i> : <Icon name="play" />}
            <span>{code.running ? 'Running…' : 'Run'}</span>
          </button>
          <button
            id="codeAnalyze"
            className="code-act code-analyze teacher-only"
            type="button"
            title="Analyze code and draw a data-structure diagram on the board"
            aria-label="Analyze code and draw diagram"
            disabled={!code.live}
            onClick={actions.analyzeCode}
          >
            <Icon name="analyze" /><span>Analyze</span>
          </button>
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
      <div id="codeIO" className="code-io">
        <div className="code-io-bar">
          <div className="code-io-heading-wrap">
            <span className="code-io-heading">Input &amp; Output</span>
            {code.running && (
              <span id="codeRunning" className="code-running" role="status" aria-live="polite">
                <span className="code-spinner" aria-hidden="true"></span>
                Running {CODE_LABELS[runningLang] || 'code'}…
              </span>
            )}
          </div>
          <div className="code-io-status" id="codeRunStatus">
            {result && !runningCurrent && (
              <span
                id="codeVerdict"
                className={`code-verdict v-${result.verdict}`}
                data-verdict={result.verdict}
              >
                {VERDICT_LABELS[result.verdict] || 'Error'}
              </span>
            )}
            {result && !runningCurrent && meta.length > 0 && (
              <span id="codeRunMeta" className="code-run-meta">{meta.join(' · ')}</span>
            )}
            {code.stale && result && !runningCurrent && (
              <span id="codeStale" className="code-stale" title="The code changed after this output was produced.">
                Stale
              </span>
            )}
          </div>
        </div>
        <div className="code-io-grid">
          <div className="code-io-pane code-input-pane">
            <div className="code-io-label">
              <label htmlFor="codeStdin">Input</label>
              <span className="code-io-hint">stdin</span>
            </div>
            <textarea
              id="codeStdin"
              className="code-stdin"
              value={code.stdin}
              readOnly={!code.live}
              spellCheck={false}
              autoCapitalize="off"
              autoComplete="off"
              autoCorrect="off"
              maxLength={CODE_STDIN_MAX}
              placeholder={code.live ? 'Optional program input…' : 'No input provided'}
              aria-label="Program input (stdin)"
              onChange={(e) => actions.setCodeStdin(e.target.value)}
              onKeyDown={onStdinKeyDown}
            ></textarea>
          </div>
          <div className="code-io-pane code-output-pane">
            <div className="code-io-label">
              <span id="codeOutputLabel">Output</span>
              {result?.truncated && !runningCurrent && (
                <span className="code-io-hint warn">truncated</span>
              )}
            </div>
            <div
              id="codeOutput"
              className="code-output"
              role="log"
              aria-live="polite"
              aria-labelledby="codeOutputLabel"
              tabIndex={0}
            >
              {runningCurrent ? (
                <div className="code-output-wait">
                  <span className="code-spinner" aria-hidden="true"></span>
                  Running {CODE_LABELS[code.lang]}…
                </div>
              ) : result ? (
                <OutputBody result={result} />
              ) : (
                <div className="code-output-empty">Run your code to see output.</div>
              )}
            </div>
          </div>
        </div>
      </div>
      <div id="codeNote" className="code-note" hidden={code.noteHidden}>{code.note}</div>
    </section>
  );
}

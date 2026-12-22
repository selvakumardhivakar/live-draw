import { CODE_OUTPUT_MAX, CODE_RUN_TIMEOUT_SEC } from '../protocol.js';

export const ONLINE_COMPILER_URL = 'https://api.onlinecompiler.io/api/run-code-sync/';
export const ONLINECOMPILER_COMPILERS = {
  cpp: 'g++-15',
  java: 'openjdk-25',
  python: 'python-3.14',
};
export const CODE_HTTP_TIMEOUT_MS = 14000;

const COMPILE_PATTERNS = {
  cpp: /(?:\.(?:cpp|cc|cxx|c)\b[^\n]*:\d+(?::\d+)?:\s*(?:fatal )?error:|collect2:|undefined reference to|ld returned \d+ exit status|compilation terminated)/i,
  java: /(?:\.java:\d+:\s*error:|error:\s*(?:cannot find symbol|';' expected|illegal start|reached end of file|class .* is public|method .* not found))/i,
  python: /(?:^|\n)[^\n]*\b(?:SyntaxError|IndentationError|TabError)\b/,
};

function toIntOrNull(value) {
  const n = Number(value);
  if (value === null || value === undefined || value === '' || !Number.isFinite(n)) return null;
  return Math.trunc(n);
}

function toSecondsMs(value) {
  const n = Number(value);
  if (value === null || value === undefined || value === '' || !Number.isFinite(n) || n < 0) return null;
  return Math.round(n * 1000);
}

function errorResult(message, extra = {}) {
  return {
    verdict: 'error',
    stdout: '',
    stderr: '',
    exitCode: null,
    timeMs: null,
    memoryKb: null,
    truncated: false,
    message,
    ...extra,
  };
}

export function classifyVerdict(lang, raw) {
  const body = raw && typeof raw === 'object' ? raw : {};
  const exitCode = toIntOrNull(body.exit_code);
  if (exitCode === 124) return 'timeout';
  if (body.status === 'success' && (exitCode === 0 || exitCode === null)) return 'ok';
  if (exitCode === 137) return 'runtime_error';
  const error = typeof body.error === 'string' ? body.error : '';
  const pattern = COMPILE_PATTERNS[lang];
  if (error && pattern && pattern.test(error)) return 'compile_error';
  if (exitCode === 0 && body.status === 'success') return 'ok';
  return 'runtime_error';
}

export function normalizeProviderResponse(lang, raw, timeoutSec = CODE_RUN_TIMEOUT_SEC) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return errorResult('Compiler service returned an invalid response.');
  }
  const stdoutRaw = typeof raw.output === 'string' ? raw.output : '';
  const stderrRaw = typeof raw.error === 'string' ? raw.error : '';
  const exitCode = toIntOrNull(raw.exit_code);
  const verdict = classifyVerdict(lang, raw);
  const truncated = !!raw.truncated || stdoutRaw.length > CODE_OUTPUT_MAX || stderrRaw.length > CODE_OUTPUT_MAX;
  let message = '';
  if (verdict === 'timeout') message = 'Execution timed out after ' + timeoutSec + 's.';
  else if (exitCode === 137) message = 'Memory limit exceeded (512 MB).';
  return {
    verdict,
    stdout: stdoutRaw,
    stderr: stderrRaw,
    exitCode,
    timeMs: toSecondsMs(raw.time) ?? toSecondsMs(raw.total),
    memoryKb: toIntOrNull(raw.memory),
    truncated,
    message,
  };
}

export async function runOnlineCompiler({
  apiKey = '',
  lang,
  code = '',
  stdin = '',
  timeoutSec = CODE_RUN_TIMEOUT_SEC,
  httpTimeoutMs = CODE_HTTP_TIMEOUT_MS,
  fetchImpl = fetch,
  logger = console,
} = {}) {
  const compiler = ONLINECOMPILER_COMPILERS[lang];
  if (!compiler) return errorResult('Unsupported language for code execution.');
  const key = typeof apiKey === 'string' ? apiKey.trim() : '';
  if (!key) {
    return errorResult('Code execution is not configured on the server (missing ONLINECOMPILER_API_KEY).');
  }
  const limit = Math.max(1, Math.min(10, Math.trunc(Number(timeoutSec)) || CODE_RUN_TIMEOUT_SEC));
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), Math.max(1000, Number(httpTimeoutMs) || CODE_HTTP_TIMEOUT_MS));
  timer.unref?.();
  try {
    const res = await fetchImpl(ONLINE_COMPILER_URL, {
      method: 'POST',
      headers: {
        Authorization: key,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({
        compiler,
        code: String(code),
        input: String(stdin || ''),
        time_limit: limit,
      }),
      signal: controller.signal,
    });
    if (!res.ok) {
      try { await res.text(); } catch (e) { /* Ignore response drain failures. */ }
      if (logger && typeof logger.error === 'function') {
        logger.error('OnlineCompiler request failed with HTTP ' + res.status);
      }
      if (res.status === 401 || res.status === 403) {
        return errorResult('Compiler service authentication failed. Check ONLINECOMPILER_API_KEY on the server.');
      }
      if (res.status === 429) {
        return errorResult('Compiler service is busy (rate limit). Try again shortly.');
      }
      if (res.status === 413) return errorResult('The submitted code or input is too large.');
      return errorResult('Compiler service returned HTTP ' + res.status + '.');
    }
    let body;
    try {
      body = await res.json();
    } catch (e) {
      return errorResult('Compiler service returned an invalid response.');
    }
    return normalizeProviderResponse(lang, body, limit);
  } catch (err) {
    if (err && (err.name === 'AbortError' || controller.signal.aborted)) {
      return errorResult('The compiler service did not finish in time. Try a shorter program.');
    }
    if (logger && typeof logger.error === 'function') {
      logger.error('OnlineCompiler request failed: ' + (err?.message || err));
    }
    return errorResult('Could not reach the compiler service.');
  } finally {
    clearTimeout(timer);
  }
}

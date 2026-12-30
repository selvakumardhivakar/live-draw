import test from 'node:test';
import assert from 'node:assert/strict';
import { formatCodeText } from '../src/board/formatters.js';

const src = (...lines) => lines.join('\n') + '\n';
const unchanged = (lang, code) => assert.equal(formatCodeText(code, lang), code);

test('python: a column-0 comment does not move code out of its block', () => {
  unchanged('python', src('def f(x):', '    if x:', '        a = 1', '# note', '        b = 2', '    return a'));
});

test('python: comments follow the block they sit in', () => {
  assert.equal(formatCodeText(src('if x:', '  # why', '  a = 1'), 'python'), src('if x:', '    # why', '    a = 1'));
});

test('python: lines inside brackets or after a backslash do not change blocks', () => {
  unchanged('python', src('for i in r:', '    if i:', '        v = [', '1,', '        ]', '        w = 1 + \\', '2', '        print(w)'));
});

test('python: continuation lines move with their statement', () => {
  assert.equal(formatCodeText(src('if x:', '  f(a,', '    b)'), 'python'), src('if x:', '    f(a,', '      b)'));
});

test('python: multi-line strings keep every space', () => {
  unchanged('python', src('def f():', '    s = """a  ', '  b', '"""', '    t = f("""', 'x""",', '2)', '    u = "c\\', '   d"', '    return s'));
});

test('python: a tab counts to the next multiple of 8, as Python does', () => {
  assert.equal(
    formatCodeText(src('if x:', '    if y:', '\ta = 1', '        b = 2'), 'python'),
    src('if x:', '    if y:', '        a = 1', '        b = 2'),
  );
});

test('java: text block contents are untouched and indentation resumes after it', () => {
  const code = src('class A {', '    void f() {', '        String s = """', '    {', '      two  ', '', '  \\"""', '            """;', '        g(s);', '    }', '}');
  unchanged('java', code);
});

test('cpp: raw string contents are untouched', () => {
  unchanged('cpp', src('int main() {', '    auto s = R"x(', '  { )" ', ' tail)x";', "    int n = 1'000; auto t = u8R\"(", '   z', ')";', '    return n;', '}'));
});

test('cpp: a string continued with a backslash is untouched', () => {
  unchanged('cpp', src('int main() {', '    const char* s = "a\\', '  b";', '    return 0;', '}'));
});

test('cpp: ordinary code is still re-indented', () => {
  assert.equal(formatCodeText(src('int main() {', 'char c = \'{\';', 'if (c) {', 'return 0;', '}', '}'), 'cpp'), src('int main() {', "    char c = '{';", '    if (c) {', '        return 0;', '    }', '}'));
});

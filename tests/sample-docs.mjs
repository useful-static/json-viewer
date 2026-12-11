// Shared test documents: the two fixtures, a generated document covering
// every value kind (unicode and escapes in keys and values, lone surrogates,
// big and odd numbers, empty containers, repeated keys at several depths,
// 60-deep nesting), and scalars/empties.
import { readFileSync } from 'node:fs';

export function generatedDoc() {
  let seed = 7;
  const rnd = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };
  const strs = ['', 'a', 'é', '漢字', '😀', 'tab\tnl\nq"bs\\', '\u0000\u001f', '\ud800', 'x\udfffy', '</script>'];
  const nums = ['0', '-0', '1e400', '12345678901234567890123', '-1.5E-7', '3.14'];
  const val = (d) => {
    const k = d > 5 ? rnd(4) : rnd(7);
    if (k === 0) return JSON.stringify(strs[rnd(strs.length)]);
    if (k === 1) return nums[rnd(nums.length)];
    if (k === 2) return ['true', 'false', 'null'][rnd(3)];
    if (k === 3) return rnd(2) ? '[]' : '{}';
    if (k === 4 || k === 5) return '[' + Array.from({ length: 1 + rnd(4) }, () => val(d + 1)).join(',') + ']';
    // objects reuse a few keys, so repeats (duplicate-key warnings) appear
    return '{' + Array.from({ length: 1 + rnd(5) }, () => `${JSON.stringify(strs[rnd(5)])}:${val(d + 1)}`).join(', ') + '}';
  };
  const deep = '['.repeat(60) + '1' + ']'.repeat(60);
  return `{"doc": [${Array.from({ length: 200 }, () => val(0)).join(',\n')}], "deep": ${deep}, "doc": 1}`;
}

export const fixtures = () => ['sample.json', 'array-sample.json'].map((f) => [f, readFileSync(new URL(f, import.meta.url), 'utf8')]);
// the last one holds RAW (unescaped) surrogates: a lone one, which
// JSON.stringify writes as \ud800, and a well-formed pair, which it keeps
export const scalars = ['1', '"x"', 'null', 'true', '[]', '{}', '[[]]', '{"a":{}}', '{"":""}', ' \r\n [ 1 ,\r\n2 ] \n', '{"\ud800k": ["\udc00x", "é😀"]}'];

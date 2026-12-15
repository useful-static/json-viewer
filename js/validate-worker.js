// json.place schema validation, in a worker of its own: started by the
// document worker for one Validate and ended after it -- or ended when it
// takes too long. A schema "pattern" can backtrack for minutes on one long
// value (^(a+)+$ on 36 letters); in the document worker that held every
// other step, Minify queued behind it for two minutes with no way to stop.
// in:  { schemaText, doc }   out: { valid, errors: [{ message, path }], total } | { error }
import { loadLib } from './lib-load.js';

const SHOWN_ERRORS = 200;
// (a member named by the error's own params -- additionalProperties says "$
// must NOT have additional properties", the member it means left out)
const escPtr = (k) => String(k).replace(/~/g, '~0').replace(/\//g, '~1');
function placed(e) {
  const p = e.params || {};
  const extra = p.additionalProperty ?? p.unevaluatedProperty;
  if (extra != null) return { message: `${e.message}: ${JSON.stringify(String(extra))}`, path: `${e.instancePath}/${escPtr(extra)}` };
  return { message: e.message, path: e.instancePath };
}

// (a "format" keyword or a "__proto__" property in the schema -- not a
// property named "format": walked as a schema, its maps' keys as names)
const MAPS = new Set(['properties', 'patternProperties', '$defs', 'definitions', 'dependentSchemas']);
function scan(s, out, depth = 0) {
  if (!s || typeof s !== 'object' || depth > 200) return out;
  if (Array.isArray(s)) { for (const x of s) scan(x, out, depth + 1); return out; }
  if (typeof s.format === 'string') out.formats = true;
  for (const [k, v] of Object.entries(s)) {
    if (MAPS.has(k) && v && typeof v === 'object' && !Array.isArray(v)) { if (k === 'properties' && Object.prototype.hasOwnProperty.call(v, '__proto__')) out.proto = true; for (const x of Object.values(v)) scan(x, out, depth + 1); }
    else if (k !== 'enum' && k !== 'const' && k !== 'examples' && k !== 'default') scan(v, out, depth + 1);
  }
  return out;
}

export async function runValidate(schemaText, doc, ready) {
  const Ajv = (await loadLib(new URL('../vendor/ajv2020.mjs', import.meta.url), 'the schema validator')).default;
  // (ownProperties: a document member only -- not an object's inherited
  // "constructor"; multipleOfPrecision: 0.3 is a multiple of 0.1, which a
  // double's remainder said it was not)
  const ajv = new Ajv({ allErrors: true, strict: false, ownProperties: true, multipleOfPrecision: 12 });
  const schema = JSON.parse(schemaText);
  // (another draft said in the validator's words: no schema with key or ref
  // "http://json-schema.org/draft-07/schema#")
  const draft = schema && typeof schema === 'object' && typeof schema.$schema === 'string' ? schema.$schema : null;
  if (draft && !/draft\/2020-12\/schema/.test(draft)) {
    const name = /draft-0?(\d+)/.exec(draft) ? `draft-${/draft-0?(\d+)/.exec(draft)[1].padStart(2, '0')}` : /2019-09/.test(draft) ? 'draft 2019-09' : draft;
    throw new Error(`this schema is ${name}: the validator here reads JSON Schema draft 2020-12 only — change its "$schema", and what differs (items as an array is prefixItems now)`);
  }
  let validateFn;
  try { validateFn = ajv.compile(schema); } catch (err) {
    // (each failing place said once -- "data/items must be object,boolean" came
    // eight times -- and an items array named as the older drafts' form)
    const m = /^schema is invalid: (.*)$/s.exec(String(err && err.message));
    if (!m) throw err;
    const parts = [...new Set(m[1].split(/, (?=data)/))];
    const old = parts.some((p) => /items must be object,boolean/.test(p)) && Array.isArray(schema.items);
    throw new Error(`schema is invalid: ${parts.join('; ')}${old ? ' — "items" as an array is draft-07\'s form: 2020-12 calls it "prefixItems"' : ''}`);
  }
  if (ready) ready();
  const valid = validateFn(doc);
  const all = validateFn.errors || [];
  return { valid, errors: all.slice(0, SHOWN_ERRORS).map(placed), total: all.length, ...scan(schema, { formats: false, proto: false }) };
}

if (typeof WorkerGlobalScope !== 'undefined' && typeof self !== 'undefined' && !self.__jpDocWorker) {
  self.onmessage = async (e) => {
    try { self.postMessage(await runValidate(e.data.schemaText, e.data.doc, () => self.postMessage({ ready: true }))); } catch (err) {
      // (a schema's $ref loop or a schema nested past the stack: the schema's, not the document's)
      if (err instanceof RangeError && /call stack/i.test(err.message)) self.postMessage({ error: 'validation ran out of stack — the schema refers to itself in a loop or nests too deeply, or the document nests too deeply' });
      else self.postMessage({ error: String((err && err.message) || err) });
    }
  };
}

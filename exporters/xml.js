// A small XML builder and parser, enough for manikin packages: elements,
// attributes, text, CDATA and comments; no DTDs or processing beyond the
// declaration. Avoids a dependency for files whose shape we know.

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

function escapeText(value) {
  return String(value ?? '')
    // Characters XML 1.0 can't carry at all.
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f￾￿]/g, '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function escapeAttr(value) {
  return escapeText(value).replace(/"/g, '&quot;').replace(/\r/g, '&#xD;').replace(/\n/g, '&#xA;').replace(/\t/g, '&#x9;');
}

// el('A:Name', { attr: 1 }, child, child...) → string. Children are strings
// (already-built markup) or arrays of them; use text() for character data.
// Attributes whose value is undefined or null are left out.
function el(name, attrs, ...children) {
  const a = Object.entries(attrs || {})
    .filter(([, v]) => v !== undefined && v !== null)
    .map(([k, v]) => ` ${k}="${escapeAttr(v)}"`).join('');
  const inner = children.flat(Infinity).filter(c => c !== undefined && c !== null && c !== false).join('');
  return inner ? `<${name}${a}>${inner}</${name}>` : `<${name}${a}/>`;
}

const text = escapeText;

function decodeEntities(s) {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
    if (e[0] === '#') {
      const code = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(code) && code <= 0x10ffff ? String.fromCodePoint(code) : m;
    }
    return ENTITIES[e.toLowerCase()] ?? m;
  });
}

// Decode a file's bytes: UTF-16 by BOM (SoundPresets.xml), else UTF-8.
function decode(buf) {
  if (!Buffer.isBuffer(buf)) return String(buf);
  if (buf[0] === 0xff && buf[1] === 0xfe) return buf.subarray(2).toString('utf16le');
  if (buf[0] === 0xfe && buf[1] === 0xff) return Buffer.from(buf.subarray(2)).swap16().toString('utf16le');
  // UTF-16LE without a BOM, as Laerdal's SoundPresets.xml is written.
  if (buf.length > 1 && buf[0] === 0x3c && buf[1] === 0x00) return buf.toString('utf16le');
  const s = buf.toString('utf8');
  return s.charCodeAt(0) === 0xfeff ? s.slice(1) : s;
}

// Parse into { name, local, attrs, children, text } nodes. `local` drops the
// namespace prefix ("AA:ScenarioInfo" → "ScenarioInfo"); attribute names are
// kept as written and also stored without prefix. Throws on malformed input.
function parse(input) {
  const src = decode(input);
  const root = { name: '#document', local: '#document', attrs: {}, children: [], text: '' };
  const stack = [root];
  let i = 0;
  const top = () => stack[stack.length - 1];
  const addText = (t) => { if (t) top().text += t; };

  while (i < src.length) {
    const lt = src.indexOf('<', i);
    if (lt === -1) { addText(decodeEntities(src.slice(i))); break; }
    if (lt > i) addText(decodeEntities(src.slice(i, lt)));
    if (src.startsWith('<!--', lt)) {
      const end = src.indexOf('-->', lt + 4);
      if (end === -1) throw new Error('Unclosed comment');
      i = end + 3;
    } else if (src.startsWith('<![CDATA[', lt)) {
      const end = src.indexOf(']]>', lt + 9);
      if (end === -1) throw new Error('Unclosed CDATA');
      addText(src.slice(lt + 9, end));
      i = end + 3;
    } else if (src.startsWith('<?', lt)) {
      const end = src.indexOf('?>', lt + 2);
      if (end === -1) throw new Error('Unclosed declaration');
      i = end + 2;
    } else if (src.startsWith('<!', lt)) {
      const end = src.indexOf('>', lt + 2);
      if (end === -1) throw new Error('Unclosed declaration');
      i = end + 1;
    } else if (src[lt + 1] === '/') {
      const end = src.indexOf('>', lt);
      if (end === -1) throw new Error('Unclosed end tag');
      const name = src.slice(lt + 2, end).trim();
      const open = stack.pop();
      if (!open || open.name !== name) throw new Error(`Mismatched </${name}>`);
      i = end + 1;
    } else {
      const m = /^<([A-Za-z_][\w.:-]*)/.exec(src.slice(lt, lt + 256));
      if (!m) throw new Error(`Bad tag at ${lt}`);
      const name = m[1];
      const node = { name, local: name.replace(/^.*:/, ''), attrs: {}, children: [], text: '' };
      let j = lt + m[0].length;
      const attrRe = /\s*([A-Za-z_][\w.:-]*)\s*=\s*("([^"]*)"|'([^']*)')|\s*(\/?)>/y;
      for (;;) {
        attrRe.lastIndex = j;
        const a = attrRe.exec(src);
        if (!a) throw new Error(`Bad attributes in <${name}>`);
        j = attrRe.lastIndex;
        if (a[1]) {
          const value = decodeEntities(a[3] ?? a[4] ?? '');
          node.attrs[a[1]] = value;
          node.attrs[a[1].replace(/^.*:/, '')] ??= value;
        } else {
          top().children.push(node);
          if (a[5] !== '/') stack.push(node);
          break;
        }
      }
      i = j;
    }
  }
  if (stack.length !== 1) throw new Error(`Unclosed <${top().name}>`);
  const docRoot = root.children[0];
  if (!docRoot) throw new Error('Empty document');
  return docRoot;
}

// Helpers over parsed nodes, matching on local names.
const kids = (node, local) => (node?.children || []).filter(c => !local || c.local === local);
const kid = (node, local) => kids(node, local)[0] || null;
const path = (node, ...locals) => locals.reduce((n, l) => kid(n, l), node);
const textOf = (node) => (node ? node.text : '');

module.exports = { el, text, escapeAttr, parse, decode, kids, kid, path, textOf };

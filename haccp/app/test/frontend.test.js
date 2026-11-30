const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const jsDir = path.join(__dirname, '..', 'public', 'js');

function fakeDom() {
  const node = (tag) => ({ tag, children: [], attrs: {}, nodeType: 1, append(...c) { this.children.push(...c); }, addEventListener() {}, setAttribute() {} });
  global.document = { createElement: node, createTextNode: (t) => ({ nodeType: 3, text: String(t) }) };
}
const text = (n) => (n.nodeType === 3 ? n.text : n.children.map(text).join(''));

test('h und add lassen null, undefined und false aus (kein "null" im DOM)', async () => {
  fakeDom();
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dom-'));
  fs.copyFileSync(path.join(jsDir, 'dom.js'), path.join(tmp, 'dom.mjs'));
  const { h, add } = await import(path.join(tmp, 'dom.mjs'));
  const el = h('div', {}, 'a', null, undefined, false, [null, 'b', [undefined, 'c']], 0);
  assert.equal(text(el), 'abc0');
  add(el, null, 'd', false);
  assert.equal(text(el), 'abc0d');
  assert.ok(!text(el).includes('null') && !text(el).includes('undefined'));
});

test('Kein direktes .append( außerhalb von dom.js', () => {
  for (const f of fs.readdirSync(jsDir).filter((x) => x.endsWith('.js') && x !== 'dom.js')) {
    const src = fs.readFileSync(path.join(jsDir, f), 'utf8');
    const bad = src.split('\n').filter((l) => /\.append\(/.test(l) && !l.includes('document.head.append('));
    assert.deepEqual(bad, [], `${f} nutzt .append( direkt`);
  }
});

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const source = fs.readFileSync(new URL('./app.js', import.meta.url), 'utf8');
const loader = source.slice(source.indexOf('// load a card\'s picture'), source.indexOf('function tile('));

function harness() {
  let intersect;
  const images = [], unobserved = [];
  const context = {
    IntersectionObserver: class { constructor(fn) { intersect = fn; } unobserve(el) { unobserved.push(el); } },
    Image: class { constructor() { images.push(this); } },
    h: (tag, attrs, text) => ({ tag, ...attrs, text }), encodeURIComponent,
    // Catalog cards must never load a film, start a job or create background timers.
    document: { createElement() { throw new Error('A cover must not create a player'); } },
    fetch() { throw new Error('Use the cached image URL only'); },
    setTimeout() { throw new Error('No cover refresh queue'); },
  };
  vm.createContext(context); vm.runInContext(loader, context);
  const card = (live = true) => {
    const children = [];
    return { dataset: { thumb: 'film-id', version: 'revision-1', ...(live ? { live: '1' } : {}) },
      isConnected: true, style: {}, children,
      append(el) { children.push(el); }, querySelector() { return null; } };
  };
  return { images, card, unobserved, intersect: entries => intersect(entries) };
}

test('many visible live cards load cached images without opening hidden films or refresh loops', () => {
  const h = harness(), cards = Array.from({ length: 30 }, () => h.card());
  h.intersect(cards.map(target => ({ target, isIntersecting: true })));
  assert.equal(h.images.length, 30);
  for (const [index, image] of h.images.entries()) {
    assert.equal(image.src, '/api/thumb/film-id?source=live&v=revision-1'); image.onload();
    assert.ok(cards[index].style.backgroundImage); assert.equal(cards[index].children.length, 0);
  }
});

test('missing covers offer the live preview and detached cards receive no image work', () => {
  const h = harness(), card = h.card();
  h.intersect([{ target: card, isIntersecting: true }]); h.images[0].onerror();
  assert.equal(card.children[0].text, 'Open live preview');
  const detached = h.card(); detached.isConnected = false;
  h.intersect([{ target: detached, isIntersecting: true }]); assert.equal(h.images.length, 1);
  card.isConnected = false; h.images[0].onload(); assert.equal(card.style.backgroundImage, undefined);
});

test('a card plays its film in place, one at a time, and opens the project from its own button', () => {
  const code = source.slice(source.indexOf('// A click on a card\'s picture'), source.indexOf('async function pinProject'));
  const made = [];
  const context = { encodeURIComponent, toast() { }, h: (tag, attrs) => {
    const el = { tag, ...attrs, on: {}, isConnected: true, paused: true, addEventListener(k, f) { this.on[k] = f; }, hasAttribute: () => true, removeAttribute() { }, load() { },
      play() { this.paused = false; return Promise.resolve(); }, pause() { this.paused = true; }, remove() { this.isConnected = false; } };
    made.push(el); return el;
  } };
  vm.createContext(context); vm.runInContext(code + ';globalThis.playInCard = playInCard;', context);
  const thumb = () => { const c = new Set(); return { classList: { add: x => c.add(x), remove: x => c.delete(x), contains: x => c.has(x) }, append() { } }; };
  const one = thumb(), two = thumb();
  context.playInCard(one, { latestPath: '/films/a b.mp4' });
  assert.equal(made[0].src, '/media?p=%2Ffilms%2Fa%20b.mp4'); assert.equal(made[0].paused, false); assert.ok(one.classList.contains('playing'));
  context.playInCard(two, { latestPath: '/films/c.mp4' });
  assert.equal(made[0].isConnected, false); assert.equal(one.classList.contains('playing'), false); assert.ok(two.classList.contains('playing'));
  made[1].on.ended(); assert.equal(two.classList.contains('playing'), false);
  assert.match(source, /onclick: e => \{ e\.stopPropagation\(\); openProject\(p\); \} \}, 'Open project'\)/);
});

const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const PickerAnswers = require('../frontend-src/picker-answers');
const html = require('node:fs').readFileSync(require.resolve('../sessions.html'), 'utf8');

test('карандаш у сохранённого комментария учитывает повтор цитаты, индекс и удаление', () => {
  const notes = [{ quote: '', comment: 'reply' }, { quote: 'word', at: 4, comment: 'second' }];
  const buttons = new Set();
  const ctx = {
    window: { CSS: { highlights: new Map() }, Highlight: class {}, PickerAnswers },
    answersState: { frame: { kind: 'review' } },
    answersDraft: { quote: 'word', at: 0 }, notesNow: () => notes, quotedNow: () => [],
    answersTextNodes: () => [{ data: 'word word' }],
    answersBody: { querySelectorAll: () => [...buttons], append: b => buttons.add(b) },
    answersPanel: { scrollTop: 40, getBoundingClientRect: () => ({ top: 10 }) },
    document: {
      createElement() { return { dataset: {}, style: {}, remove() { buttons.delete(this); } }; },
      createRange() {
        return { setStart(node, i) { this.i = i; }, setEnd() {},
          getClientRects() { return [{ top: this.i * 10, height: 20 }]; } };
      },
    },
  };
  const paint = () => vm.runInNewContext(html.match(/  function paintNotes\(\) \{[\s\S]*?\n  \}/)[0] + '\npaintNotes()', ctx);
  paint();
  assert.equal(buttons.size, 1);
  const [button] = buttons;
  assert.equal(button.dataset.note, '1');
  assert.equal(button.title, 'second');
  assert.equal(button.style.top, '90px');
  notes.length = 0;
  ctx.answersDraft = null;
  paint();
  assert.equal(buttons.size, 0);
});

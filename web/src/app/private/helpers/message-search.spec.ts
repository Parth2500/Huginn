import { ChatMessage } from 'src/app/models/chat.interface';
import { RichTextPipe } from 'src/app/shared/pipes/rich-text.pipe';
import { markParts, searchMessages, searchQuery, snippet } from './message-search';

const message = (id: number, text: string | null, more: Partial<ChatMessage> = {}) =>
  ({ id, text, kind: 'text', deleted: false, ...more }) as ChatMessage;
const ids = (messages: ChatMessage[], term: string) =>
  searchMessages(messages, searchQuery(term)).map((m) => m.id);
const marked = (text: string, term: string) =>
  markParts(new RichTextPipe().transform(text), searchQuery(term));

describe('searchMessages', () => {
  it('finds messages holding every word, newest first, whatever the case', () => {
    const list = [message(1, 'Deploy on Friday'), message(2, 'ok'), message(3, 'friday, then DEPLOY'), message(4, 'deploy')];
    expect(ids(list, ' deploy  friday ')).toEqual([3, 1]);
  });

  it('skips system and deleted messages, and finds nothing for an empty search', () => {
    const list = [message(1, 'lunch', { kind: 'system' }), message(2, null, { deleted: true }), message(3, 'lunch')];
    expect(ids(list, 'lunch')).toEqual([3]);
    expect(ids(list, '   ')).toEqual([]);
  });

  it('takes symbols literally and looks through formatting', () => {
    const list = [message(1, 'is it 2+2 (really)?'), message(2, 'a *bo*ld'), message(3, 'say *hello* there')];
    expect(ids(list, '2+2 (')).toEqual([1]);
    expect(ids(list, '.')).toEqual([]);
    expect(ids(list, 'hello there')).toEqual([3]);
  });
});

describe('markParts', () => {
  it('leaves parts whole without a search', () => {
    expect(markParts([{ text: 'hi' }], null)).toEqual([{ text: 'hi', chunks: [{ text: 'hi', hit: false }] }]);
  });

  it('marks a match that runs across formatting', () => {
    expect(marked('(*Dep*)loy', 'p)l').map((p) => p.chunks)).toEqual([
      [{ text: '(', hit: false }],
      [{ text: 'De', hit: false }, { text: 'p', hit: true }],
      [{ text: ')l', hit: true }, { text: 'oy', hit: false }],
    ]);
  });

  it('keeps a link one part, with its address untouched', () => {
    const [link] = marked('https://angular.dev/guide', 'angular');
    expect(link.href).toBe('https://angular.dev/guide');
    expect(link.chunks.map((c) => c.text)).toEqual(['https://', 'angular', '.dev/guide']);
  });

  it('marks the right letters after one that grows in lower case', () => {
    expect(marked('İİİ deploy', 'deploy')[0].chunks).toEqual([
      { text: 'İİİ ', hit: false },
      { text: 'deploy', hit: true },
    ]);
  });
});

describe('snippet', () => {
  const text = (value: string, term: string) => snippet(value, searchQuery(term)!).map((c) => c.text).join('');

  it('starts near the first match in a long message', () => {
    expect(text(`${'word '.repeat(40)}deploy now`, 'deploy')).toMatch(/^…(word )+deploy now$/);
    expect(text(`${'word '.repeat(40)}deploy now`, 'deploy').length).toBeLessThan(50);
    expect(text(`https://a.dev/${'x'.repeat(300)}deploy`, 'deploy')).toMatch(/deploy$/);
  });

  it('keeps a short message whole, on one line', () => {
    expect(text('one\ntwo *three*', 'three')).toBe('one two three');
  });
});

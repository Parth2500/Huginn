import { ChatMessage } from 'src/app/models/chat.interface';
import { TextPart } from 'src/app/shared/pipes/rich-text.pipe';
import { plainText } from './chat-display';

/** What to look for: every word has to be in the message, in any order (product-spec.md §3.9). */
export interface SearchQuery {
  words: RegExp[];
  /** Any of the words, everywhere in a text: what gets highlighted. */
  any: RegExp;
}

/** A piece of text, and whether it matched. */
export interface TextChunk {
  text: string;
  hit: boolean;
}

/** A formatted part of a message, cut where the highlights start and end. */
export type MarkedPart = TextPart & { chunks: TextChunk[] };

/** Null when there's nothing to look for yet. */
export function searchQuery(term: string): SearchQuery | null {
  // Regular expressions rather than toLowerCase(), which can change a text's length ("İ") and
  // shift every highlight after it.
  const words = term
    .split(/\s+/)
    .filter(Boolean)
    .sort((a, b) => b.length - a.length)
    .map((word) => word.replace(/[\\^$.*+?()[\]{}|/]/g, '\\$&'));
  return words.length === 0
    ? null
    : { words: words.map((word) => new RegExp(word, 'iu')), any: new RegExp(words.join('|'), 'giu') };
}

/** The messages that match, newest first. Looks at what's shown, so without formatting markers. */
export function searchMessages(messages: ChatMessage[], query: SearchQuery | null): ChatMessage[] {
  if (!query) {
    return [];
  }
  return messages
    .filter((message) => {
      if (message.kind === 'system' || message.deleted || !message.text) {
        return false;
      }
      const text = plainText(message.text);
      return query.words.every((word) => word.test(text));
    })
    .reverse();
}

/** Cuts a message's parts at the highlights, including ones that run across formatting. */
export function markParts(parts: TextPart[], query: SearchQuery | null): MarkedPart[] {
  if (!query) {
    return parts.map((part) => ({ ...part, chunks: [{ text: part.text, hit: false }] }));
  }
  const all = chunks(parts.map((part) => part.text).join(''), query);
  let next = 0;
  let used = 0;
  return parts.map((part) => {
    const own: TextChunk[] = [];
    let left = part.text.length;
    while (left > 0) {
      const { text, hit } = all[next];
      const piece = text.slice(used, used + left);
      own.push({ text: piece, hit });
      left -= piece.length;
      used += piece.length;
      if (used === text.length) {
        next++;
        used = 0;
      }
    }
    return { ...part, chunks: own };
  });
}

/** One line around the first match, for the results list. */
export function snippet(text: string, query: SearchQuery): TextChunk[] {
  const line = plainText(text).replace(/\s+/g, ' ').trim();
  const first = Math.max(0, line.search(query.any));
  const start = first > 40 ? line.lastIndexOf(' ', first - 20) + 1 : 0;
  // A match deep inside one very long word (a link, say) still has to be in view.
  const from = first - start > 60 ? first - 20 : start;
  const shown = chunks(line.slice(from, from + 200), query);
  return from > 0 ? [{ text: '…', hit: false }, ...shown] : shown;
}

function chunks(text: string, query: SearchQuery): TextChunk[] {
  const result: TextChunk[] = [];
  let last = 0;
  for (const match of text.matchAll(query.any)) {
    if (match.index > last) {
      result.push({ text: text.slice(last, match.index), hit: false });
    }
    result.push({ text: match[0], hit: true });
    last = match.index + match[0].length;
  }
  if (last < text.length) {
    result.push({ text: text.slice(last), hit: false });
  }
  return result;
}

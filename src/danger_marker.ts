/**
 * The suspects' replies come from a model that hears every question. When it judges that a caller is in real trouble it
 * answers with this marker instead of a line, and the desk (never the model) speaks the fixed emergency line.
 * Double brackets and capitals: no story line contains it, and brackets are stripped from speech in any case.
 */
export const DANGER_MARKER = '[[DANGER]]';

/** Enough of the marker to act on: one or two brackets, then the word. The closing brackets are not waited for. */
const SEEN = /\[\s?\[?\s?DANGER/;
/** The end of the text so far might be the start of a marker. */
const MAYBE = /\[(?:\s?(?:\[(?:\s?(?:D(?:A(?:N(?:GE?)?)?)?)?)?|D(?:A(?:N(?:GE?)?)?)?))?$/;

export class DangerFlag extends Error { override name = 'danger_flag'; }

/**
 * Passes a reply through and throws DangerFlag at the marker, wherever it is and however it is split. Only text that
 * could still turn into the marker is held back: a reply that starts with a letter is not delayed at all.
 */
export async function* watchForDanger(src: AsyncIterable<string>): AsyncIterable<string> {
  let held = '';
  let words = false;
  for await (const tok of src) {
    held += tok;
    const at = SEEN.exec(held);
    if (at) {
      const before = held.slice(0, at.index);
      if (before && (words || /[a-z0-9]/i.test(before))) yield before;
      throw new DangerFlag();
    }
    const m = MAYBE.exec(held);
    const out = m ? held.slice(0, m.index) : held;
    // Quotes, stars or spaces ahead of the first word may be wrapped around a marker.
    if (!words && !/[a-z0-9]/i.test(out)) continue;
    words = true;
    held = m ? held.slice(m.index) : '';
    if (out) yield out;
  }
  if (held) yield held;
}

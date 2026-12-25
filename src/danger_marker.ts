/**
 * The danger flag, OFF unless MODEL_DANGER_FLAG is set: the model that voices the suspects answers a caller in real
 * trouble with this marker instead of a line, and the desk (never the model) speaks the fixed emergency line.
 * Double brackets and capitals: no story line contains it. The watcher below runs in both positions, so a marker that
 * turns up uninvited is still never spoken.
 */
export const DANGER_MARKER = '[[DANGER]]';
/** Fixed lines a flag may trigger in one call. A model that flags everything cannot take the call over. */
export const MAX_FLAGGED_LINES = 2;

/** The marker inside a reply: doubled brackets of any kind and the word, or one pair closed around the word alone. */
const SEEN = /[[({<]{2}\s?danger|\[\s?danger\s?\]/i;
/** The end of the text so far might be the start of one. */
const MAYBE = /[[({<]{1,2}\s?(?:d(?:a(?:n(?:g(?:e(?:r\s?)?)?)?)?)?)?$/i;
/** A whole reply that is only the word, whatever is wrapped around it; and a start that could still become that. */
const ALONE = /^[^a-z0-9]*danger[^a-z0-9]*$/i;
const MAYBE_ALONE = /^[^a-z0-9]*(?:d(?:a(?:n(?:g(?:e(?:r[^a-z0-9]*)?)?)?)?)?)?$/i;

export class DangerFlag extends Error { override name = 'danger_flag'; }

/**
 * Passes a reply through and throws DangerFlag at the marker, wherever it is and however it is split. Only text that
 * could still turn into the marker is held back, so an ordinary reply is not delayed.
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
    if (!words && MAYBE_ALONE.test(held)) continue;
    words = true;
    const m = MAYBE.exec(held);
    const out = m ? held.slice(0, m.index) : held;
    held = m ? held.slice(m.index) : '';
    if (out) yield out;
  }
  if (!words && ALONE.test(held)) throw new DangerFlag();
  if (held) yield held;
}

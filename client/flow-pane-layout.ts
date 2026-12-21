// Sizes of the Flow task beside a run's graph, kept apart from the components so they can be tested on their own.

// The task takes about a third of the run page: no narrower than its tabs need, no wider than the design's 500 unless
// dragged, and always leaving the graph room to work.
const taskShare = .36, taskMin = 340, taskMax = 500, graphMin = 420;

/** The task's width on a run page `page` wide, starting from the width the user dragged it to, if any. */
export function runTaskWidth(page: number, preferred?: number) {
  if (page <= 0) return taskMax;
  const fit = (width: number) => Math.round(Math.max(taskMin, Math.min(width, page - graphMin)));
  return fit(preferred ?? Math.min(taskMax, page * taskShare));
}

/**
 * About how wide `text` sets in the system UI font at `size` px. Han and full-width characters take one em; Latin letters
 * are rounded up a little, so a title judged to fit does not need its ellipsis.
 */
export function titleWidth(text: string, size: number) {
  let em = 0;
  for (const ch of text) {
    em += /[\u2E80-\u9FFF\uAC00-\uD7AF\uF900-\uFAFF\uFF00-\uFFEF]/.test(ch) ? 1
      : /[mwMW]/.test(ch) ? .72 : /[ilIjtfr.,:;'|!]/.test(ch) ? .3 : ch === " " ? .28
      : /[A-Z]/.test(ch) ? .65 : /[0-9]/.test(ch) ? .58 : .53;
  }
  return Math.ceil(em * size);
}

/** Each tab keeps this much room on either side of its title. */
export const tabPadding = 4;

/**
 * Whether tabs that split `room` evenly need their short titles: when the widest full title, with its padding, is wider
 * than one share. Before the bar has been measured, the full titles show.
 */
export function needsShortTabs(titles: readonly string[], size: number, room: number) {
  if (room <= 0 || !titles.length) return false;
  return Math.max(...titles.map(title => titleWidth(title, size))) + tabPadding * 2 > room / titles.length;
}

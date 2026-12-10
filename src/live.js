// The Dec 10 update is held until an owner runs `!release all` (or `!release dec10`). This flag says whether it's
// live. It lives in its own file (no imports) so every module can read it without import loops.
// index.js sets it on start from store.data.released.dec10; release.js turns it on.

let dec10Live = false;
export const dec10 = () => dec10Live;
const listeners = [];
/** Run `fn(live)` now and every time the Dec 10 update switches on (used to swap prices and tables). */
export function onDec10(fn) { listeners.push(fn); fn(dec10Live); }
export function setDec10(on) {
  dec10Live = !!on;
  for (const fn of listeners) fn(dec10Live);
}

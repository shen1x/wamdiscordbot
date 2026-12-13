// A fill-in-the-blanks check for job actions (Cybersecurity "Clear rats", Banker "Freeze vault" / "Transfer now"): a
// pop-up shows an everyday word with about half its letters blanked out ("k_l__d_sc_p_"); the whole word has to be typed. Get it wrong and that worker can't try that
// action on the same player again (until that player is ratted / breached again: callers pick the key).
// Fails are saved in data.json as jobCheckFails[key] = time.

import { ActionRowBuilder, MessageFlags, ModalBuilder, TextInputBuilder, TextInputStyle } from 'discord.js';

// everyday words, each with a hint shown in the pop-up
const HINTS = {
  kitchen: 'room where you cook', window: 'glass in a wall you look through', garden: 'where flowers and vegetables grow',
  pocket: 'small bag sewn into your pants', blanket: 'keeps you warm in bed', monday: 'first workday of the week',
  weekend: 'saturday and sunday', morning: 'early part of the day', chicken: 'farm bird that lays eggs',
  sandwich: 'food between two slices of bread', pencil: 'you write with it and can erase it', bottle: 'holds water or soda',
  jacket: 'short coat', library: 'place full of books to borrow', holiday: 'day off to celebrate', birthday: 'the day you were born',
  computer: 'machine you type on', airport: 'where planes take off', hospital: 'where doctors treat sick people',
  teacher: 'person who runs a class', banana: 'long yellow fruit', orange: 'fruit and a color', mountain: 'very tall hill',
  weather: 'rain, sun or snow', pillow: 'you rest your head on it', basket: 'woven holder for picnic food', kitten: 'baby cat',
  puppy: 'baby dog', friend: 'someone you like hanging out with', family: 'parents, kids, brothers and sisters',
  summer: 'hottest season', winter: 'coldest season', yellow: 'color of the sun', purple: 'mix of red and blue',
  football: 'sport with touchdowns', picture: 'photo or drawing', pizza: 'italian food with cheese and slices',
  school: 'where kids go to learn', bridge: 'goes over a river', castle: 'where a king lives', rocket: 'goes to space',
  candle: 'wax stick you light', button: 'small thing that closes a shirt', carpet: 'soft floor covering',
  doctor: 'checks you when you are sick', engine: 'makes a car go', forest: 'lots of trees', hammer: 'tool for nails',
  island: 'land with water all around', ladder: 'you climb it', market: 'place to buy food', number: '1, 2, 3...',
  parrot: 'bird that can talk', rabbit: 'animal with long ears that hops', silver: 'shiny grey metal', tomato: 'red fruit in ketchup',
  umbrella: 'keeps the rain off', village: 'very small town', wallet: 'holds your cash and cards', balloon: 'you blow air into it',
  chocolate: 'sweet brown candy', dinosaur: 'giant extinct reptile', elephant: 'big grey animal with a trunk',
  grandma: "your parent's mother", hamburger: 'meat patty in a bun', keyboard: 'you type on it',
};
const WORDS = Object.keys(HINTS);
/** A random hard word and its puzzle with letters blanked out, e.g. "kaleidoscope" → "k_l__d_sc_p_". About half the
 *  letters are blanks (never the first one), so it has to be worked out, not just copied. */
function makeWord() {
  const word = WORDS[Math.floor(Math.random() * WORDS.length)].slice(0, 30);
  const letters = word.split('');
  const hide = new Set();
  const want = Math.max(2, Math.round(letters.length * 0.5));
  while (hide.size < want) hide.add(1 + Math.floor(Math.random() * (letters.length - 1)));
  return { word, hint: HINTS[word], puzzle: letters.map((ch, k) => (hide.has(k) ? '_' : ch)).join('') };
}

// Owner request (Dec 11): these players skip the fill-in check.
const NO_CHECK = new Set(['1539451674576551946']);

export const checkFailed = (store, key) => !NO_CHECK.has(String(key).split(':')[1]) && !!store.data.jobCheckFails?.[key];
export function clearCheckFails(store, prefixEnd) {
  // forget fails for a player/vault (they were ratted or breached again): keys end with `:${prefixEnd}`
  const f = store.data.jobCheckFails;
  if (!f) return;
  for (const k of Object.keys(f)) if (k.endsWith(`:${prefixEnd}`)) delete f[k];
  store.dirty = true;
}

/**
 * Shows the typing pop-up for button interaction `i`. Returns { sub, ok }: `sub` is the pop-up's submit interaction
 * (use it to answer from then on), or null if they closed it / ran out of time. On a wrong answer the fail is saved
 * under `key` and the worker is told they can't try again.
 */
export async function typingCheck(i, store, key, what) {
  if (NO_CHECK.has(i.user.id)) return { sub: i, ok: true }; // skips the fill-in for these players
  const { word, hint, puzzle } = makeWord();
  const mid = `jobchk_${i.id}`;
  await i.showModal(new ModalBuilder().setCustomId(mid).setTitle(what.slice(0, 45)).addComponents(
    new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('w').setLabel(`Fill in: ${puzzle}`.slice(0, 45))
      .setStyle(TextInputStyle.Short).setRequired(true).setMaxLength(40).setPlaceholder(`Hint: ${hint} · ${word.length} letters · one try`.slice(0, 100))),
  ));
  const sub = await i.awaitModalSubmit({ time: 90_000, filter: (m) => m.customId === mid && m.user.id === i.user.id }).catch(() => null);
  if (!sub) return { sub: null, ok: false };
  if (sub.fields.getTextInputValue('w').trim().toLowerCase() === word) return { sub, ok: true };
  (store.data.jobCheckFails ??= {})[key] = Date.now();
  store.dirty = true;
  await sub.reply({ content: `❌ Wrong word (it was \`${word}\`). You can't try this one again.`, flags: MessageFlags.Ephemeral }).catch(() => {});
  return { sub, ok: false };
}

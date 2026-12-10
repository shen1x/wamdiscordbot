import fs from 'node:fs';
import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { COINS } from './config.js';
import { setCoinEmoji, setIconEmoji } from './util.js';

const ASSETS = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'assets');
const ASSET_DIR = path.join(ASSETS, 'coins');
const ICON_DIR = path.join(ASSETS, 'icons');
// Remembers which version of each icon was uploaded, so a changed PNG gets re-uploaded on the next start.
// An entry set to "replace" forces a re-upload once.
const UPLOADED = path.join(ICON_DIR, 'uploaded.json');
const fileHash = (file) => crypto.createHash('sha1').update(fs.readFileSync(file)).digest('hex');

/**
 * Makes sure the bot owns a custom emoji for every coin logo in assets/coins/.
 * These are "application emojis": they belong to the bot, so they work in every server it's in,
 * and they're only uploaded once (later starts just look them up).
 *
 * To change a coin logo: replace the PNG, delete the old emoji under your app's "Emojis" page in the
 * Developer Portal, and restart the bot. Icons in assets/icons/ are re-uploaded automatically when their PNG changes.
 */
export async function syncCoinEmojis(application) {
  let existing;
  try {
    existing = await application.emojis.fetch();
  } catch (err) {
    console.warn('Could not load the bot\'s emojis, using text icons instead:', err.message);
    return;
  }

  let created = 0;
  for (const sym of Object.keys(COINS)) {
    const name = `coin_${sym.toLowerCase()}`;
    let emoji = existing.find((e) => e.name === name);
    if (!emoji) {
      const file = path.join(ASSET_DIR, `${sym.toLowerCase()}.png`);
      if (!fs.existsSync(file)) continue;
      try {
        emoji = await application.emojis.create({ attachment: file, name });
        created++;
      } catch (err) {
        console.warn(`Could not upload the ${sym} logo:`, err.message);
        continue;
      }
    }
    setCoinEmoji(sym, emoji.id, emoji.name);
  }
  // Extra icons: assets/icons/wallet.png -> emoji "icon_wallet"
  const icons = fs.existsSync(ICON_DIR) ? fs.readdirSync(ICON_DIR).filter((f) => f.endsWith('.png')) : [];
  let uploaded = {};
  try { uploaded = JSON.parse(fs.readFileSync(UPLOADED, 'utf8')); } catch {}
  let replaced = 0;
  for (const file of icons) {
    const key = path.basename(file, '.png');
    const name = `icon_${key.replace(/[^a-z0-9_]/gi, '_').toLowerCase()}`;
    const hash = fileHash(path.join(ICON_DIR, file));
    let emoji = existing.find((e) => e.name === name);
    // The PNG changed since it was uploaded: delete the old emoji so the new picture is uploaded below.
    if (emoji && uploaded[name] && uploaded[name] !== hash) {
      try { await emoji.delete(); emoji = null; replaced++; } catch (err) { console.warn(`Could not replace the ${key} icon:`, err.message); }
    }
    if (emoji) uploaded[name] = hash;
    if (!emoji) {
      try {
        emoji = await application.emojis.create({ attachment: path.join(ICON_DIR, file), name });
        created++;
      } catch (err) {
        console.warn(`Could not upload the ${key} icon:`, err.message);
        continue;
      }
      uploaded[name] = hash;
    }
    setIconEmoji(key, emoji.id, emoji.name);
  }
  try { fs.writeFileSync(UPLOADED, JSON.stringify(uploaded, null, 2)); } catch {}
  if (replaced) console.log(`Replaced ${replaced} changed icon${replaced === 1 ? '' : 's'}.`);

  console.log(`Coin logos ready${created ? ` (uploaded ${created} new)` : ''}.`);
}

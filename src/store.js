import fs from 'node:fs';
import { COINS, STARTING_USD } from './config.js';
import { randInt, scale } from './util.js';

/**
 * Tiny JSON-file database. No native modules, so it installs cleanly on Windows.
 * Shape: { users: { [id]: { balances: { [coin]: units }, lastDaily: ms } }, prices: { [coin]: usd } }
 */
export class Store {
  constructor(file) {
    this.file = file;
    this.data = { users: {}, prices: {} };
    if (fs.existsSync(file)) {
      this.data = { ...this.data, ...JSON.parse(fs.readFileSync(file, 'utf8')) };
    }
    this.dirty = false;
    setInterval(() => this.flush(), 5000).unref();
  }

  flush() {
    if (!this.dirty) return;
    const tmp = this.file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(this.data));
    fs.renameSync(tmp, this.file); // atomic swap so a crash never leaves a half-written file
    this.dirty = false;
  }

  /** Gets a user, creating their wallet on first use with a starter pack: a random coin worth STARTING_USD. */
  user(id) {
    let u = this.data.users[id];
    if (!u) {
      const coins = Object.keys(COINS);
      const coin = coins[randInt(0, coins.length - 1)];
      const price = this.data.prices?.[coin] || COINS[coin].price; // last live price the bot saved
      u = this.data.users[id] = { balances: { [coin]: Math.floor((STARTING_USD / price) * scale(coin)) }, lastDaily: 0 };
      this.dirty = true;
    }
    return u;
  }

  /** Gets a user without creating one. */
  peek(id) {
    return this.data.users[id] ?? null;
  }

  get(id, coin) {
    return this.user(id).balances[coin] ?? 0;
  }

  add(id, coin, units) {
    const b = this.user(id).balances;
    b[coin] = (b[coin] ?? 0) + units;
    this.dirty = true;
    if (units > 0 && this.afterCredit) { try { this.afterCredit(id, coin, units); } catch { /* cap hook must never break a credit */ } }
  }

  /** Removes units if the user has enough. Returns true on success. */
  take(id, coin, units) {
    if (units <= 0 || this.get(id, coin) < units) return false;
    this.add(id, coin, -units);
    return true;
  }
}

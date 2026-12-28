// One background read at a time, which can't stick (SF-177): a mark a `finally` lowers isn't enough in the window.
// A promise may never settle, and Herdr cuts off a task that runs too long ("interrupted"), running neither its
// `catch` nor its `finally`. So the mark runs out by itself, and every read has a number: a later one's answer is never
// overwritten by an earlier one that comes late.
// Shared: the source is lib/once.js; bin/sync-shared copies it into each mod in lib/COPIES.
//   const n = once.take();          0: one is under way (and still has time)
//   if (!once.fresh(n)) return;     before putting what it read: a later read has already put its own
//   once.done(n);                   it ended
//   once.drop()                     the one under way was a gone view's: the next needn't wait for it
//   once.keep(n)                    a read of many steps, between two: true while it is still the one, its time anew
export class Once {
  constructor(limit) {
    this.limit = limit; // ms: past it, a read that hasn't ended no longer stops the next
    this.at = 0;        // when the one under way was last heard of; 0: none
    this.seq = 0;
    this.put = 0;
  }

  take(now = Date.now()) {
    // abs: a clock set back mustn't hold the mark until it catches up
    if (this.at && Math.abs(now - this.at) < this.limit) return 0;
    this.at = now;
    return ++this.seq;
  }

  keep(n) {
    if (n !== this.seq) return false;
    this.at = Date.now();
    return true;
  }

  fresh(n) {
    if (n < this.put) return false;
    this.put = n;
    return true;
  }

  drop() {
    this.at = 0;
  }

  done(n) {
    if (n === this.seq) this.at = 0;
  }
}

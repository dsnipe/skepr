// How long a test may wait on a loaded machine. test/tools/run_bun.py gives bun a time limit per test that grows with the
// load and names it in SHEPHERDR_TEST_TIMEOUT (ms); unset (bun test by hand) is a calm machine.
const given = Number(process.env.SHEPHERDR_TEST_TIMEOUT) || 0;

/** How many times longer than calm a wait may take: 1 to 12. */
export const patience = Math.max(1, given / 5000);

/** For a limit a test sits out in full (a hang it lets run into its limit): stretched less, or every busy run waits it. */
export const sat = Math.min(patience, 4);

/** A test's own time limit, never under the run's: `test(name, fn, testLimit(15_000))`. */
export const testLimit = (ms: number) => Math.max(ms, given);

/** The window's Tasks view goes by the clock while it draws: after a render over 30 ms it draws a lean list for a while, and
 *  Herdr's lists, read once a render, are read again after 250 ms (mods/tasks/live.js). A loaded machine passes both. In a
 *  test the clock stands still during a render, so what one sees and counts never depends on how busy the machine is; a
 *  cut-off render still turns the view lean. */
export function unhurried(Tasks: any) {
  const real = Tasks.prototype.render;
  Tasks.prototype.render = function (this: any, cx: any) {
    const clock = Date.now, at = clock();
    Date.now = () => at;
    try { return real.call(this, cx); } finally { Date.now = clock; }
  };
}

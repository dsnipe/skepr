// When Herdr draws a mod's view again, for bun tests of window mods (beside fake-herdr.ts and fake-gpui.ts). After
// herdr-app 0.1.21 that is for two things only: the view's own cx.notify(), and a shared key which that view itself read
// and whose value changed. Before, any setShared() by any mod redrew them all, which hid an answer that came after the
// draw with no notify(). A view that passes here is right on both.
//   const w = redraws({ "tasks.scope": "" });                        its shared() and setShared() go into fakeHerdr()
//   const v = w.mount(new View(), () => built.length = 0);           init, then drawn while something asks for it
//   await v.settle();  await v.tick(1000);                           let answers come in; run the timers of 1 s and less

type Fn = (cx: any) => unknown;
type Copy = { read: Set<string>; due: boolean; draws: number };

export function redraws(start: Record<string, unknown> = {}) {
  const kept: Record<string, unknown> = { ...start };
  const copies: Copy[] = [];
  let running: Copy | null = null; // whose code runs now: a read is its own (code after an await is nobody's)
  const as = <T>(copy: Copy, fn: () => T): T => {
    const was = running;
    running = copy;
    try { return fn(); } finally { running = was; }
  };

  return {
    kept,
    shared: (key: string) => { running?.read.add(key); return kept[key]; },
    setShared: (key: string, value: unknown) => {
      if (JSON.stringify(kept[key]) === JSON.stringify(value)) return;
      kept[key] = value;
      for (const c of copies) if (c.read.has(key)) c.due = true;
    },
    mount(view: any, before: () => void = () => {}) {
      const copy: Copy = { read: new Set(), due: true, draws: 0 };
      copies.push(copy);
      const every: { ms: number; fn: Fn }[] = [];
      let soon: Fn[] = [];
      const cx: any = {
        notify: () => { copy.due = true; },
        spawn: (fn: Fn) => { void Promise.resolve(as(copy, () => fn(cx))).catch(() => {}); },
        sleep: () => new Promise(() => {}),
        timer: { every: (ms: number, fn: Fn) => { every.push({ ms, fn }); }, after: (ms: number, fn: Fn) => { if (!ms) soon.push(fn); } },
        focus_handle: () => ({ focus() {}, is_focused: () => false }),
        bind_keys() {},
        stop_propagation() {},
      };
      as(copy, () => view.init?.({}, cx));
      const settle = async () => {
        for (let round = 0; round < 10; round++) {
          for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r));
          const now = soon;
          soon = [];
          for (const fn of now) as(copy, () => fn(cx));
          if (!copy.due) { if (now.length) continue; return; }
          copy.due = false;
          copy.draws++;
          before();
          as(copy, () => view.render(cx));
        }
      };
      return {
        cx, settle,
        draws: () => copy.draws,
        tick: async (ms: number) => { for (const t of every) if (t.ms <= ms) as(copy, () => t.fn(cx)); await settle(); },
      };
    },
  };
}

// A stand-in for gpui-kit and gpui-base: every builder call is recorded on a plain tree that a test can walk.
class El {
  constructor(kind) {
    this.kind = kind;
    this.calls = [];
    this.kids = [];
    return new Proxy(this, {
      get: (el, key, self) => (key in el || typeof key === "symbol" ? el[key] : (...args) => (el.calls.push([key, ...args]), self)),
    });
  }
  child(x) {
    this.kids.push(x);
    return this;
  }
  children(list) {
    this.kids.push(...list);
    return this;
  }
  when(on, fn) {
    if (on) fn(this);
    return this;
  }
  // a test's view of it
  arg(name) {
    return this.calls.findLast((c) => c[0] === name)?.[1];
  }
  get(id) {
    return this.all().find((el) => el.arg("id") === id);
  }
  all() {
    return [this, ...this.kids.flatMap((k) => (k instanceof El ? k.all() : []))];
  }
  text() {
    return this.kids.map((k) => (k instanceof El ? k.text() : String(k ?? ""))).filter(Boolean).join(" ");
  }
  icons() {
    return this.all().filter((el) => el.kind.startsWith("svg:")).map((el) => el.kind.split("/").pop().replace(".svg", ""));
  }
  // Runs the handler that on_mouse_down("left", fn), on_mouse_move(fn) ... was given, as a press, a move or a release would.
  fire(name, button) {
    const call = this.calls.findLast((c) => c[0] === name && (button === undefined || c[1] === button));
    const event = { stopped: false };
    const cx = { notify() {}, stop_propagation: () => (event.stopped = true) };
    call?.at(-1)(event, cx);
    return event;
  }
  click() {
    const event = { stopped: false };
    const cx = { notify() {}, stop_propagation: () => (event.stopped = true) };
    this.arg("on_click")(event, cx);
    return event;
  }
}
export const div = () => new El("div");
export const h_flex = () => new El("h_flex");
export const v_flex = () => new El("v_flex");
export const svg = (path) => new El("svg:" + path);
export const image = (path) => new El("image:" + path);
export class View {}
export const Popover = { new: () => new El("popover") };
// Its content is drawn as a child, so that a test can press the list's rows.
export const Popup = {
  new: (id, trigger) => {
    const el = new El("popup").id(id).child(trigger);
    el.content = (x) => el.child(x);
    return el;
  },
};
export const Input = { new: () => new El("input") };
export const InputState = {
  new: ({ value = "", placeholder = "" } = {}) => {
    const on = {};
    let range = null;
    return {
      placeholder,
      on: (name, fn) => void (on[name] = fn),
      fire: (name) => on[name]?.({}, { notify() {} }),
      focus() {
        this.focused = (this.focused ?? 0) + 1;
      },
      value: () => value,
      set: (v) => void (value = v),
      set_value: (v) => void (value = v),
      set_selected_range: (r) => void (range = r),
      selected_range: () => range,
      release: () => true,
    };
  },
};

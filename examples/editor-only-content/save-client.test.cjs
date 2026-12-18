"use strict";

// Exercise 1.13.0's actual key bindings, header actions and useDocumentSave.
// Run via stdin at /opt/outline, or set OUTLINE_ASSETS to a local build.
const fs = require("node:fs");
const path = require("node:path");
const assert = require("node:assert/strict");
const prefix = fs.existsSync(`${__dirname}/server/save.js`)
  ? "./server/"
  : "./build/plugins/project-view/server/";
const { fingerprint, saveCode, saveChanges } = require(prefix + "save");
const dir = process.env.OUTLINE_ASSETS || "./build/app/assets";
const asset = (name) => fs.readFileSync(path.join(dir, name), "utf8");
const text = {
  type: "doc",
  content: [
    {
      type: "paragraph",
      content: [{ type: "text", text: "已隐藏【仅编辑】SECRET【/仅编辑】" }],
    },
  ],
};
const snapshot = { toJSON: () => text };
const model = {
  id: "fixture",
  preferences: { projectMaskAllowed: true },
  isDirty: () => true,
  path: "/doc/fixture",
  isDraft: false,
  collectionId: "demo",
  save: async () => model,
};
const editor = {
  props: {},
  view: { state: { doc: snapshot }, editable: true },
};
const requests = [],
  errors = [],
  success = [],
  paths = [];
let replies = [],
  wait = (cb) => cb();
const le = {
  error: (msg) => errors.push(msg),
  success: (msg) => success.push(msg),
};
const ne = {
  async post(route, body, options) {
    requests.push({ route, body, options });
    const status = replies.shift();
    if (status === "offline") {
      throw Error("offline");
    }
    return { data: { status } };
  },
};
const run = new Function(
  "ne",
  "le",
  "setTimeout",
  saveCode() + ";return projectSave;"
)(ne, le, (fn) => wait(fn));
const expected = fingerprint(text);
async function main() {
  replies = ["pending", "pending", "saved"];
  await run(model, snapshot, editor);
  assert.equal(success.length, 1);
  assert.equal(requests.length, 3);
  for (const request of requests) {
    assert.deepEqual(request, {
      route: "/projectView.save",
      body: { id: "fixture", fingerprint: expected },
      options: { retry: false },
    });
  }
  await run({ ...model, isDraft: true }, snapshot, editor);
  await run({ ...model, preferences: {} }, snapshot, editor);
  assert.equal(requests.length, 3);
  for (const status of [
    "invalid",
    "conflict",
    "withdrawn",
    "offline",
    "unknown",
  ]) {
    replies = [status];
    await assert.rejects(() => run(model, snapshot, editor));
  }
  replies = Array(7).fill("pending");
  await assert.rejects(() => run(model, snapshot, editor), /syncing/);
  replies = ["pending", "saved"];
  wait = (cb) => {
    editor.view.state.doc = {};
    cb();
  };
  await assert.rejects(() => run(model, snapshot, editor), /changed/);
  assert.deepEqual(replies, ["saved"]);
  assert.equal(success.length, 1);
  editor.view.state.doc = snapshot;
  wait = (cb) => cb();
  console.log(
    "PASS editor sync retries, changed content, drafts, network error, timeout and denied saves"
  );
  if (!fs.existsSync(dir)) {
    return;
  }
  let src = asset("Document.KBpvlQRq.js");
  for (const [before, after] of saveChanges()) {
    assert.equal(src.split(before).length, 2);
    src = src.replace(before, () => after);
  }
  const get = (begin, end) => {
    const start = src.indexOf(begin),
      stop = src.indexOf(end, start);
    assert.ok(start > 0 && stop > start);
    return src.slice(start, stop);
  };
  const Q = {
    useCallback: (fn) => fn,
    useRef: (v) => ({ current: v }),
    useState: (v) => [v, () => {}],
    useEffect: () => {},
    useMemo: (fn) => fn(),
  };
  const bindings = {
    Q,
    ne,
    le,
    R: () => ({ auth: {}, ui: { setActiveDocument() {} } }),
    a: () => ({ push: (r) => paths.push(r.pathname) }),
    zt: () => ({}),
    q: { isEmpty: () => false, getTasksSummary: () => ({}) },
    T: (e) => e.message,
    h: (f) => f,
    cn: 3000,
    setTimeout: (fn) => fn(),
  };
  const bind = (code, env) =>
    new Function(...Object.keys(env), code)(...Object.values(env));
  const hook = bind(
    get("function un({document:e", "var dn=") + saveCode() + "return un;",
    bindings
  );
  const { onSave } = hook({
    document: model,
    editorRef: { current: editor },
    readOnly: false,
  });
  const before = requests.length;
  await onSave({ done: false, autosave: true });
  await onSave({ autosave: true });
  await onSave({});
  assert.equal(requests.length, before);
  const keys = asset("SmartText.Czw8fqsM.js").match(
    /"Mod-s":.*?(?=,Escape:)/
  )[0];
  let pending;
  editor.props.onSave = (opts) => (pending = onSave(opts));
  const map = new Function("K", "return ({" + keys + "});").call(
    { editor },
    () => false
  );
  replies = ["saved", "saved"];
  assert.ok(map["Mod-s"]());
  await pending;
  assert.equal(paths.length, 0);
  assert.ok(map["Mod-Enter"]());
  await pending;
  assert.deepEqual(paths, [model.path]);
  assert.equal(requests.length, before + 2);
  assert.deepEqual(errors, []);

  // Render the header's action list with a small JSX recorder. It leaves the
  // native callbacks intact and does not load any other application UI.
  const jsx = (type, props) => ({ type, ...props });
  const stubs = Object.fromEntries(
    "H ir J U i Ft ar Yt rr G N pt Yn Xn Vn tr Kt It"
      .split(" ")
      .map((key) => [key, key])
  );
  const header = bind(
    get("function nr({document:e", "var rr=") + ";return nr;",
    {
      ...bindings,
      ...stubs,
      L: () => ({ t: (x) => x }),
      l: () => ({}),
      $e: () => ({}),
      K: () => ({}),
      V: () => false,
      Nn: () => false,
      Y: () => ({}),
      rt: () => [null, { width: 950 }],
      et: (m) => ({ update: true, publish: m.isDraft }),
      Z: { jsx, jsxs: jsx },
      $: {},
      ce: "Shift",
      se: "Ctrl",
      we: (m) => m.path,
      yt: () => {},
    }
  );
  function buttons(overrides = {}) {
    const tree = header({
      document: model,
      isDraft: model.isDraft,
      isEditing: false,
      projectEditable: true,
      onSave: editor.props.onSave,
      ...overrides,
    }).actions({ isCompact: false });
    const result = [];
    function walk(node) {
      if (!node) {
        return;
      }
      if (Array.isArray(node)) {
        return node.forEach(walk);
      }
      if (node.type === "U") {
        result.push(node);
      }
      if (node.children) {
        walk(node.children);
      }
    }
    walk(tree);
    return result;
  }
  assert.equal(buttons({ projectEditable: false }).length, 0);
  assert.equal(buttons({ savingIsDisabled: true })[0].disabled, true);
  assert.equal(buttons({ isEditing: true })[0].children, "Done editing");
  assert.equal(buttons({ isEditing: true }).length, 1);
  assert.equal(buttons()[0].children, "Save");
  assert.equal(buttons().length, 1);
  replies = ["pending", "saved"];
  await buttons()[0].onClick();
  assert.equal(requests.length, before + 4);
  replies = ["invalid"];
  buttons({ isEditing: true })[0].onClick();
  await pending;
  assert.match(errors.at(-1), /unavailable/);
  assert.equal(paths.length, 1);
  replies = ["saved"];
  buttons({ isEditing: true })[0].onClick();
  await pending;
  assert.equal(paths.length, 2);
  assert.equal(success.length, 5);
  editor.props.cacheOnly = true;
  await onSave({ done: false });
  assert.match(errors.at(-1), /syncing/);
  editor.props.cacheOnly = false;
  model.isDraft = true;
  await onSave({ done: false });
  assert.equal(success.length, 5);
  model.save = async (_, opts) => {
    if (opts.publish) {
      model.isDraft = false;
    }
    return model;
  };
  replies = ["saved"];
  await buttons()[0].onClick();
  assert.equal(success.length, 6);
  assert.equal(errors.length, 2);
  console.log(
    "PASS Outline 1.13.0 Save, Done, Ctrl+S, Ctrl+Enter, draft publish, cache-only and autosave paths"
  );
}
main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});

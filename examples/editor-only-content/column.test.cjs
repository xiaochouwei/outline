"use strict";

// Run via stdin in the Outline 1.13.0 container. React/DOM component test only,
// with an in-memory document and no database reads, login or browser session.
const fs = require("node:fs");
const assert = require("node:assert/strict");
const local = fs.existsSync(`${__dirname}/server/editor.js`);
const prefix = local ? "./server/" : "./build/plugins/project-view/server/";
const { editorChanges } = require(prefix + "editor");
const { review, visibleBody } = require(prefix + "visibility");
const [name, hash, changes] = editorChanges();
if (local) {
  assert.match(
    changes[0][1],
    /This cell is hidden. Show just this cell to readers./
  );
  assert.doesNotMatch(
    changes[0][1],
    /column已隐藏|请预览|发布给浏览者|恢复本格隐藏/
  );
  console.log(
    "Cell toolbar present. Run via stdin in Outline for the native React and Yjs checks."
  );
  process.exit(0);
}
const { schema, parser } = require("./build/server/editor");
const { TextSelection, EditorState } = require("prosemirror-state");
const {
  history,
  undoDepth,
  redoDepth,
  closeHistory,
} = require("prosemirror-history");
const { prosemirrorToYDoc, yDocToProsemirrorJSON } = require("y-prosemirror");
const { JSDOM } = require("jsdom");
const dom = new JSDOM("<!doctype html><body><main></main></body>");
Object.assign(globalThis, {
  window: dom.window,
  document: dom.window.document,
});
const React = require("react"),
  jsx = require("react/jsx-runtime");
const root = require("react-dom/client").createRoot(
  document.querySelector("main")
);
const { flushSync } = require("react-dom");
const src = fs.readFileSync("./build/app/assets/" + name, "utf8");
assert.equal(
  require("node:crypto").createHash("sha256").update(src).digest("hex"),
  hash
);
const first = "EXAMPLE-HIDDEN-3",
  second = "EXAMPLE-HIDDEN-4";
const doc = parser.parse(`| 环境 | 服务 | 【隐藏列】密码 | 联系人 |
| --- | --- | --- | --- |
| 测试 | 应用 | 【仅编辑】${first}【/仅编辑】 | 甲 |
| 预发 | 数据库 | ${second} | 乙 |`);
const view = {
  state: EditorState.create({ doc, plugins: [history()] }),
  editable: true,
  dispatch(tr) {
    view.state = view.state.apply(tr);
  },
  focus() {},
};
const editor = { view, props: { projectMaskAllowed: true }, commands: {} };

// Use the actual Outline history wrapper and native ToolbarMenu click handler
// from the hashed JS bundle, substituting only visual wrappers and context.
const historyCode = src.match(/function sa\(e\)\{[^}]+\}/)[0];
const sa = new Function("ot", "et", "$e", "sn", historyCode + ";return sa;")(
  undoDepth,
  redoDepth,
  closeHistory,
  (state) => assert.ok(state.doc)
);
const menuCode = src.slice(
  src.indexOf("function ya(e){"),
  src.indexOf("var ba=a.div")
);
const wrap = ({ children }) => children;
const bindings = {
  Z: jsx,
  Y: React,
  J: () => editor,
  N: () => ({ t: (x) => x }),
  Te: () => false,
  sa,
  we: wrap,
  aa: wrap,
  ba: "div",
  ma: ({ children, onClick }) => jsx.jsx("button", { onClick, children }),
  ga: wrap,
  oa: wrap,
  wa: "span",
};
const Menu = new Function(...Object.keys(bindings), menuCode + ";return ya;")(
  ...Object.values(bindings)
);
const tools = new Function(
  "tt",
  "sa",
  "Z",
  "X",
  "W",
  changes[0][1] + "}return projectMask();"
)(
  TextSelection,
  sa,
  jsx,
  { EyeIcon: () => null, HiddenIcon: () => null },
  { inline: "inline" }
);
function select(text) {
  let from;
  view.state.doc.descendants((n, p) => {
    if (n.isText && n.text.includes(text)) {
      from = p + n.text.indexOf(text);
    }
  });
  assert.ok(from);
  view.dispatch(
    view.state.tr.setSelection(
      TextSelection.create(view.state.doc, from, from + text.length)
    )
  );
}
function click(label) {
  flushSync(() =>
    root.render(jsx.jsx(Menu, { items: tools.toolbar([], editor) }))
  );
  const button = Array.from(document.querySelectorAll("button")).find(
    (b) => b.textContent === label
  );
  assert.ok(button, "Expected control " + label);
  flushSync(() => button.click());
  view.state.doc.check();
}
function verify(a, b) {
  const native = view.state.doc;
  const ydoc = prosemirrorToYDoc(native, "default");
  const saved = schema
    .nodeFromJSON(yDocToProsemirrorJSON(ydoc, "default"))
    .toJSON();
  ydoc.destroy();
  assert.deepEqual(native.toJSON(), saved);
  const item = { id: "temporary", collectionId: "demo", content: saved };
  const preview = review(item);
  assert.ok(preview.valid, preview.warning);
  const reader = visibleBody(item, { digest: preview.digest });
  assert.deepEqual(reader.data, preview.content);
  const table = schema.nodeFromJSON(reader.data).firstChild;
  assert.deepEqual(
    [table.child(1).child(2).textContent, table.child(2).child(2).textContent],
    [a, b]
  );
  for (const value of [first, second]) {
    if (value !== a && value !== b) {
      assert.ok(!JSON.stringify(reader).includes(value));
    }
  }
  assert.doesNotMatch(
    JSON.stringify(reader),
    /【(?:本格可见|\/?仅编辑|隐藏列)】/
  );
  console.log("PASS rendered reader column", a, b);
}
try {
  const hidden = "******";
  verify(hidden, hidden);
  select(first);
  click("Show to readers");
  verify(first, hidden);
  select(first);
  click("Hide from readers");
  verify(hidden, hidden);
  select(second);
  click("Show to readers");
  verify(hidden, second);
  select("密码");
  click("Show column to readers");
  verify(first, second);
  select(first);
  click("Hide from readers");
  verify(hidden, second);
  select(first);
  click("Show to readers");
  verify(first, second);
  select("密码");
  click("Hide column from readers");
  verify(hidden, hidden);
  root.unmount();
  window.close();
  console.log(
    "PASS Outline toolbar React clicks, ProseMirror schema, Yjs, preview and reader output"
  );
  process.exit(0);
} catch (err) {
  console.error(err);
  process.exit(1);
}

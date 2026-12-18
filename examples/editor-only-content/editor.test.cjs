"use strict";

// Full tests use Outline's installed ProseMirror packages with in-memory docs.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const { createHash } = require("node:crypto");
const local = fs.existsSync(`${__dirname}/server/editor.js`);
const { editorChanges, createMaskEditor } = require(
  local ? "./server/editor" : "./build/plugins/project-view/server/editor"
);
const [asset, digest, changes] = editorChanges();
const scan = createMaskEditor().scan;
const open = "【仅编辑】",
  close = "【/仅编辑】",
  prefix = "【隐藏列】";
assert.equal(scan(open + "x", 0, 5), null);
assert.equal(scan(close + open, 0, 5), null);
assert.equal(scan(open + open + close + close, 0, 20), null);
assert.equal(
  scan(open + "x" + close, open.length, open.length + 1).remove.length,
  2
);
assert.equal(scan(prefix + "x", 0, prefix.length).add.length, 0);
assert.equal(scan("x", 0, 0).add.length, 0);
assert.equal(scan(open + "x" + close + "y", 0, 100).add.length, 2);
assert.doesNotMatch(JSON.stringify(changes), /collectionId|groupId/);
const makeUI = new Function(
  "tt",
  "sa",
  "Z",
  "X",
  "W",
  changes[0][1] + "}return projectMask;"
);
assert.equal(typeof makeUI(null, null, null, null, null), "function"); // No eager module reads
if (!local) {
  let src = fs.readFileSync("./build/app/assets/" + asset, "utf8");
  assert.equal(createHash("sha256").update(src).digest("hex"), digest);
  for (const [before, after] of changes) {
    assert.equal(
      src.split(before).length,
      2,
      `Ambiguous editor anchor ${before}`
    );
    src = src.replace(before, after);
  }
  if (vm.SourceTextModule) {
    new vm.SourceTextModule(src);
  }
  const icons = fs.readFileSync("./build/app/assets/lib.CLAj41DN.js", "utf8");
  for (const name of ["HiddenIcon", "EyeIcon"]) {
    assert.ok(icons.includes(`Object.defineProperty(e,"${name}"`));
  }
  console.log("Verified editor asset digest and injection anchors");
}
try {
  require.resolve("prosemirror-model");
} catch (err) {
  if (!local || err.code !== "MODULE_NOT_FOUND") {
    throw err;
  }
  console.log(
    "Marker tests passed. Run inside the Outline container for ProseMirror and bundle tests."
  );
  process.exit(0);
}

const { Schema } = require("prosemirror-model");
const { EditorState, TextSelection } = require("prosemirror-state");
const { tableNodes, CellSelection } = require("prosemirror-tables");
const { history, closeHistory, undo } = require("prosemirror-history");
const schema = new Schema({
  nodes: {
    doc: { content: "block+" },
    paragraph: { group: "block", content: "inline*" },
    text: { group: "inline" },
    atom: { group: "inline", inline: true, atom: true },
    ...tableNodes({ tableGroup: "block", cellContent: "paragraph+" }),
  },
  marks: { strong: {}, link: { attrs: { href: {} } } },
});
const text = (value) => schema.text(value);
const p = (...args) =>
  schema.node(
    "paragraph",
    null,
    args.map((x) => (typeof x === "string" ? text(x) : x))
  );
const doc = (...args) => schema.node("doc", null, args);
const table = (merged = false) =>
  doc(
    schema.node(
      "table",
      null,
      [
        ["用户", "密码", "备注"],
        ["Alex", "abc", "I"],
        ["Lee", "xyz", "II"],
      ].map((values, i) =>
        schema.node(
          "table_row",
          null,
          values.map((s, j) =>
            schema.node(
              i ? "table_cell" : "table_header",
              { colspan: merged && !i && !j ? 2 : 1 },
              p(s)
            )
          )
        )
      )
    )
  );

const ui = makeUI(
  TextSelection,
  (view) => view.dispatch(closeHistory(view.state.tr)),
  { jsx: (type) => type },
  { HiddenIcon: "hide", EyeIcon: "show" },
  { inline: "inline" }
)();
function fixture(document) {
  const notices = [];
  const view = {
    state: EditorState.create({ doc: document, plugins: [history()] }),
    editable: true,
    dispatch(tr) {
      view.state = view.state.apply(tr);
    },
    focus() {},
  };
  const editor = {
    view,
    props: { projectMaskAllowed: true, onNotice: (s) => notices.push(s) },
  };
  const select = (from, to) =>
    view.dispatch(
      view.state.tr.setSelection(TextSelection.create(view.state.doc, from, to))
    );
  const cells = (first, last) => {
    const pos = [];
    view.state.doc.descendants((node, n) => {
      if (node.type.spec.tableRole?.endsWith("cell")) {
        pos.push(n);
      }
    });
    view.dispatch(
      view.state.tr.setSelection(
        CellSelection.create(view.state.doc, pos[first], pos[last])
      )
    );
  };
  const buttons = () => ui.toolbar([], editor);
  const click = (label) => {
    const btn = buttons().find((item) => item.label === label);
    assert.ok(btn, "Missing button " + label);
    btn.onClick();
    view.state.doc.check();
  };
  return {
    view,
    editor,
    select,
    cells,
    buttons,
    click,
    notices,
    content: () => view.state.doc.textContent,
  };
}

const marked = schema.text("😀密码", [
  schema.mark("strong"),
  schema.mark("link", { href: "/x" }),
]);
const original = doc(p("A", marked, "B"), p(), p("CDE"));
const f = fixture(original);
assert.deepEqual(f.buttons(), []);
f.select(2, 2 + marked.nodeSize);
for (const props of [
  { projectMaskAllowed: false },
  { readOnly: true },
  { template: true },
]) {
  const editor = { ...f.editor, props: { ...f.editor.props, ...props } };
  assert.deepEqual(ui.toolbar([], editor), []);
  assert.deepEqual(ui.slash([], editor), []);
}
f.view.editable = false;
assert.deepEqual(f.buttons(), []);
f.view.editable = true;
assert.equal(f.buttons()[0].icon, "hide");
assert.equal(f.buttons()[0].group, "inline");
f.click("Hide from readers");
assert.equal(f.content(), `A${open}😀密码${close}BCDE`);
assert.ok(f.view.state.doc.firstChild.child(1).eq(marked));
assert.equal(f.buttons()[0].icon, "show");
f.click("Show to readers");
assert.ok(f.view.state.doc.eq(original));
f.select(2, original.content.size - 2);
f.click("Hide from readers");
assert.equal(f.content(), `A${open}😀密码B${close}${open}CD${close}E`);
assert.ok(undo(f.view.state, f.view.dispatch));
assert.ok(f.view.state.doc.eq(original));

const inline = fixture(doc(p("a", schema.node("atom"), "b")));
inline.select(3, 4);
inline.click("Hide from readers");
assert.equal(inline.content(), `a${open}b${close}`);
inline.select(3 + open.length, 4 + open.length);
inline.click("Show to readers");
assert.equal(inline.content(), "ab");

// Reveal just part of an old pair, leaving everything outside it hidden.
for (const [from, to, expected] of [
  [0, 1, `a${open}bc${close}`],
  [1, 2, `${open}a${close}b${open}c${close}`],
  [2, 3, `${open}ab${close}c`],
  [0, 3, "abc"],
]) {
  const partial = fixture(doc(p(open + "abc" + close)));
  partial.select(1 + open.length + from, 1 + open.length + to);
  partial.click("Show to readers");
  assert.equal(partial.content(), expected);
}

// Selecting the whole hidden value should remove its pair, rather than leave
// adjacent delimiters that fail closed during the server review.
const wholeHidden = fixture(doc(p(open + "secret" + close)));
wholeHidden.select(1 + open.length, 1 + open.length + "secret".length);
wholeHidden.click("Show to readers");
assert.equal(wholeHidden.content(), "secret");
const { review } = require(
  local
    ? "./server/visibility"
    : "./build/plugins/project-view/server/visibility"
);
assert.equal(
  review({
    id: "editor-test",
    collectionId: "test",
    title: "test",
    content: wholeHidden.view.state.doc.toJSON(),
  }).valid,
  true
);
const mixed = fixture(doc(p(open + "abc" + close + "def")));
mixed.select(1, 1 + open.length);
assert.deepEqual(mixed.buttons(), []);
mixed.select(1, 1 + mixed.content().length);
mixed.click("Hide from readers");
assert.equal(mixed.content(), `${open}abc${close}${open}def${close}`);
mixed.click("Show to readers");
assert.equal(mixed.content(), "abcdef");
const stale = fixture(doc(p("abc")));
stale.select(1, 2);
const oldButton = stale.buttons()[0];
stale.select(2, 3);
oldButton.onClick();
assert.equal(stale.content(), "abc");
assert.match(stale.notices.at(-1), /selection changed/);

const t = fixture(table());
t.cells(1, 7);
t.click("Hide column from readers");
assert.equal(t.content(), `用户${prefix}密码备注AlexabcILeexyzII`);
t.cells(7, 1);
t.click("Show column to readers");
assert.ok(t.view.state.doc.eq(table()));
t.cells(1, 8);
t.click("Hide column from readers");
assert.equal(t.content(), `用户${prefix}密码${prefix}备注AlexabcILeexyzII`);
t.cells(8, 1);
t.click("Show column to readers");
assert.ok(t.view.state.doc.eq(table()));
t.select(5, 6);
t.click("Hide column from readers");
assert.equal(t.content(), `${prefix}用户密码备注AlexabcILeexyzII`);
t.click("Show column to readers");
assert.ok(t.view.state.doc.eq(table()));
t.cells(1, 1);
t.click("Hide column from readers");
assert.equal(t.content(), `用户${prefix}密码备注AlexabcILeexyzII`);
t.cells(1, 1);
t.click("Show column to readers");
t.cells(4, 7);
t.click("Hide from readers");
assert.equal(
  t.content(),
  `用户密码备注Alex${open}abc${close}ILee${open}xyz${close}II`
);
t.cells(4, 7);
t.click("Show to readers");
assert.ok(t.view.state.doc.eq(table()));
const merged = fixture(table(true));
merged.select(5, 6);
merged.click("Hide column from readers");
assert.match(merged.notices.at(-1), /merged/);
assert.ok(merged.view.state.doc.eq(table(true)));

// Reproduce the selected text in a cell already covered by the column rule.
const except = "【本格可见】";
function choose(f, value) {
  let where;
  f.view.state.doc.descendants((n, pos) => {
    if (n.isText && n.text.includes(value)) {
      where = pos + n.text.indexOf(value);
    }
  });
  assert.ok(where);
  f.select(where, where + value.length);
}
const overlap = fixture(table());
choose(overlap, "abc");
assert.deepEqual(
  overlap.buttons().map((b) => b.label),
  ["Hide from readers"]
);
assert.equal(overlap.buttons()[0].tooltip, "Hide only this cell");
overlap.click("Hide from readers");
assert.match(overlap.buttons()[0].tooltip, /This cell is hidden/);
choose(overlap, "密码");
assert.deepEqual(
  overlap.buttons().map((b) => b.label),
  ["Hide column from readers"]
);
overlap.click("Hide column from readers");
assert.deepEqual(
  overlap.buttons().map((b) => b.label),
  ["Show column to readers"]
);
choose(overlap, "abc");
assert.deepEqual(
  overlap.buttons().map((b) => b.label),
  ["Show to readers"]
);
assert.match(
  overlap.buttons()[0].tooltip,
  /This cell is hidden. Show just this cell to readers./
);
overlap.click("Show to readers");
assert.equal(
  overlap.content(),
  `用户${prefix}密码备注Alex${except}abcILeexyzII`
);
assert.deepEqual(
  overlap.buttons().map((b) => b.label),
  ["Hide from readers"]
);
assert.match(overlap.buttons()[0].tooltip, /This cell is visible/);
overlap.click("Hide from readers");
assert.equal(overlap.content(), `用户${prefix}密码备注AlexabcILeexyzII`);
choose(overlap, "bc");
assert.equal(overlap.buttons()[0].label, "This cell is hidden");
overlap.click("This cell is hidden");
assert.ok(!overlap.content().includes(except));
overlap.cells(4, 4);
overlap.click("Show to readers");
assert.equal(
  overlap.content(),
  `用户${prefix}密码备注Alex${except}abcILeexyzII`
);
choose(overlap, "密码");
overlap.click("Show column to readers");
assert.ok(overlap.view.state.doc.eq(table()));
choose(overlap, "密码");
overlap.click("Hide column from readers");
assert.ok(!overlap.content().includes(except));
overlap.cells(4, 7);
assert.equal(overlap.buttons()[0].label, "This cell is hidden");
choose(overlap, "xyz");
overlap.click("Show to readers");
assert.ok(overlap.content().includes(except + "xyz"));
assert.ok(undo(overlap.view.state, overlap.view.dispatch));
assert.ok(!overlap.content().includes(except));
assert.doesNotMatch(overlap.notices.join(" "), /preview|publish|【/);

// Dragging over a decorative boundary can include none, part or all of its
// hidden text. All these selections refer to the same complete cell value.
for (const [left, right] of [
  [0, 0],
  [open.length, 0],
  [0, close.length],
  [1, 2],
  [open.length, close.length],
]) {
  const value = fixture(table());
  choose(value, "abc");
  value.click("Hide from readers");
  choose(value, "密码");
  value.click("Hide column from readers");
  choose(value, "abc");
  const { from, to } = value.view.state.selection;
  value.select(from - left, to + right);
  assert.deepEqual(
    value.buttons().map((b) => b.label),
    ["Show to readers"]
  );
  value.click("Show to readers");
  assert.equal(
    value.content(),
    `用户${prefix}密码备注Alex${except}abcILeexyzII`
  );
  choose(value, except + "abc");
  value.click("Hide from readers");
  assert.equal(value.content(), `用户${prefix}密码备注AlexabcILeexyzII`);
}
const partialCell = fixture(table());
choose(partialCell, "abc");
partialCell.click("Hide from readers");
choose(partialCell, "密码");
partialCell.click("Hide column from readers");
choose(partialCell, open + "ab");
partialCell.click("This cell is hidden");
assert.ok(!partialCell.content().includes(except));
assert.match(partialCell.notices.at(-1), /entire value/);
choose(partialCell, "abc");
partialCell.select(partialCell.view.state.selection.from);
ui.slash([], partialCell.editor)[0].onClick();
assert.equal(
  partialCell.content(),
  `用户${prefix}密码备注Alex${open}abc${close}ILeexyzII`
);
assert.doesNotMatch(partialCell.notices.at(-1), /column|【/);
const partialInline = fixture(table());
choose(partialInline, "abc");
partialInline.click("Hide from readers");
choose(partialInline, open + "ab");
assert.equal(
  partialInline.buttons()[0].tooltip,
  "Show only the selected text to readers"
);
partialInline.click("Show to readers");
assert.equal(
  partialInline.content(),
  `用户密码备注Alexab${open}c${close}ILeexyzII`
);
const rowSelection = fixture(table());
rowSelection.cells(0, 2);
assert.ok(!rowSelection.buttons().some((b) => b.label.includes("整列")));

const slash = fixture(doc(p("XY")));
slash.select(2);
const item = ui.slash([{ name: "heading" }], slash.editor)[0];
assert.equal(item.name, "noop");
assert.equal(item.title, "Hide from readers");
item.onClick();
assert.equal(slash.view.state.selection.from, 2 + open.length);
assert.equal(slash.content(), "X" + open + close + "Y");
assert.ok(undo(slash.view.state, slash.view.dispatch));
assert.equal(slash.content(), "XY");
slash.select(2);
item.onClick();
slash.view.dispatch(slash.view.state.tr.insertText("pass"));
assert.equal(slash.content(), `X${open}pass${close}Y`);
item.onClick();
assert.match(slash.notices.at(-1), /outside/);
for (const cursor of [3, 2 + open.length + 1, 2 + open.length + 4 + 2]) {
  slash.select(cursor);
  item.onClick();
  assert.equal(slash.content(), `X${open}pass${close}Y`);
  assert.match(slash.notices.at(-1), /outside/);
}
const broken = fixture(doc(p("x" + open + "secret")));
broken.select(1, 2);
broken.click("Check the hidden range");
assert.match(broken.notices.at(-1), /incomplete/);
console.log(
  "ProseMirror selection, toolbar, permissions, slash menu, cell, column and undo tests passed"
);

"use strict";

// With Outline 1.13.0 this file can be piped into `node --experimental-vm-modules -`
// at /opt/outline. It exercises the isolated editor with an in-memory document.
const fs = require("node:fs");
const vm = require("node:vm");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const local = fs.existsSync(`${__dirname}/server/decorations.js`);
const base = local ? "./server/" : "./build/plugins/project-view/server/";
const { decorationChanges } = require(base + "decorations");
const [asset, digest, edits] = decorationChanges();
const make = new Function(
  edits[0][1].slice(edits[0][0].length) + ";return projectMaskView;"
)();
const disabled = { props: { projectMaskAllowed: false } };
assert.equal(make(disabled).decorations({}), null);
assert.equal(make(disabled).clipboardTextSerializer({}), undefined);
if (local) {
  console.log(
    "Decoration factory compiled. Run the Outline container test for DOM, ProseMirror and Yjs."
  );
  process.exit(0);
}
let code = fs.readFileSync("./build/app/assets/" + asset, "utf8");
assert.equal(crypto.createHash("sha256").update(code).digest("hex"), digest);
for (const [before, after] of edits) {
  assert.equal(code.split(before).length, 2);
  code = code.replace(before, () => after);
}
assert.ok(code.includes("projectMaskView(this,Ge,Be,Re)"));
assert.ok(code.includes("Ge.widget(") && code.includes("Be.create("));
if (vm.SourceTextModule) {
  new vm.SourceTextModule(code);
}
const { parser, schema } = require("./build/server/editor");
const { JSDOM } = require("jsdom");
const dom = new JSDOM("<!doctype html><html><body><main></main></body></html>");
Object.assign(globalThis, {
  window: dom.window,
  document: dom.window.document,
  MutationObserver: dom.window.MutationObserver,
  getComputedStyle: dom.window.getComputedStyle.bind(dom.window),
});
const { Decoration, DecorationSet, EditorView } = require("prosemirror-view");
const {
  EditorState,
  TextSelection,
  AllSelection,
  Plugin,
} = require("prosemirror-state");
const { CellSelection } = require("prosemirror-tables");
const { history, undo } = require("prosemirror-history");
const { prosemirrorToYDoc, yDocToProsemirrorJSON } = require("y-prosemirror");
const editor = {
  props: { projectMaskAllowed: true },
  handleEditorFocus: () => false,
  handleEditorBlur: () => false,
};
const options = make(editor, Decoration, DecorationSet, TextSelection);
const model = parser.parse(
  "说明【仅编辑】HIDDEN【/仅编辑】保留\n\n| 环境 | 【隐藏列】密码 | 备注 |\n| --- | --- | --- |\n| 测试 | 【本格可见】TEST-1 | 普通 |\n| 生产 | TEST-2 | 【仅编辑】TEST-3【/仅编辑】 |\n| 新行 | TEST-4 | A【仅编辑】TEST-5【/仅编辑】B |"
);
const original = model.toJSON();
const serializer = new Plugin({
  props: {
    clipboardTextSerializer: (slice) =>
      "COPY " + slice.content.textBetween(0, slice.content.size, "\n"),
  },
});
const create = (doc) =>
  EditorState.create({ doc, plugins: [serializer, history()] });
const view = new EditorView(document.querySelector("main"), {
  ...options,
  state: create(model),
});
editor.view = view;
const find = (s) => view.dom.querySelector(s);
const all = (s) => Array.from(view.dom.querySelectorAll(s));
const posOf = (value) => {
  let pos;
  view.state.doc.descendants((n, i) => {
    if (n.isText && n.text.includes(value) && pos === undefined) {
      pos = i + n.text.indexOf(value);
    }
  });
  assert.notEqual(pos, undefined);
  return pos;
};
const select = (from, to = from) =>
  view.dispatch(
    view.state.tr.setSelection(TextSelection.create(view.state.doc, from, to))
  );
const verify = () => {
  assert.equal(all('[data-project-mask-cell="column"]').length, 1);
  assert.equal(all('[data-project-mask-cell="visible"]').length, 1);
  assert.equal(all('[data-project-mask-cell="cell"]').length, 3);
  assert.equal(all('[data-project-mask-icon="text"]').length, 2);
  assert.equal(all("[data-project-mask-text]").length, 2);
  assert.equal(all("[data-project-mask-token]").length, 8);
  assert.equal(all("[data-project-mask-icon]").length, 7);
  for (const el of all("[data-project-mask-token]")) {
    assert.equal(getComputedStyle(el).display, "none");
    assert.equal(el.getAttribute("aria-hidden"), "true");
  }
  for (const el of all("[data-project-mask-icon]")) {
    assert.equal(el.style.userSelect, "none");
    assert.ok(el.title.length && el.getAttribute("aria-label") === el.title);
    assert.equal(el.querySelector("svg").getAttribute("width"), "14");
    assert.equal(el.textContent, "");
  }
  assert.ok(
    find('[data-project-mask-icon="text"]').style.color !==
      find('[data-project-mask-icon="visible"]').style.color
  );
  assert.equal(find('[data-project-mask-cell="column"]').nodeName, "TH");
  assert.equal(find('[data-project-mask-cell="visible"]').nodeName, "TD");
  assert.equal(
    find("tr:nth-child(2) td:last-child").querySelector(
      "[data-project-mask-icon]"
    ),
    null
  );
  assert.equal(
    find('[data-project-mask-icon="cell"]').style.position,
    "absolute"
  );
  assert.equal(find("[data-project-mask-text]").textContent, "HIDDEN");
  const clone = view.dom.cloneNode(true);
  for (const n of clone.querySelectorAll("[data-project-mask-token]")) {
    n.remove();
  }
  assert.doesNotMatch(clone.textContent, /【(?:隐藏列|本格可见|\/?仅编辑)】/);
  assert.match(clone.textContent, /TEST-1/);
  assert.match(clone.textContent, /TEST-2/);
};
try {
  verify();
  assert.equal(view.props.handleDOMEvents.blur, editor.handleEditorBlur);
  assert.equal(view.props.handleDOMEvents.focus, editor.handleEditorFocus);
  assert.deepEqual(view.state.doc.toJSON(), original);
  const source = prosemirrorToYDoc(view.state.doc, "default");
  const saved = schema.nodeFromJSON(yDocToProsemirrorJSON(source, "default"));
  source.destroy();
  assert.equal(saved.textContent, model.textContent);
  const clipboard = view.serializeForClipboard(
    new AllSelection(view.state.doc).content()
  );
  assert.match(clipboard.text, /^COPY /);
  assert.match(clipboard.text, /HIDDEN/);
  assert.doesNotMatch(clipboard.text, /【(?:隐藏列|本格可见|\/?仅编辑)】/);
  assert.doesNotMatch(clipboard.dom.innerHTML, /data-project-mask|<svg/);
  assert.match(clipboard.dom.textContent, /【隐藏列】/);
  editor.props.projectMaskAllowed = false;
  view.setProps({});
  assert.equal(
    all("[data-project-mask-token],[data-project-mask-icon]").length,
    0
  );
  editor.props.projectMaskAllowed = true;
  view.setProps({});
  verify();
  const at = posOf("HIDDEN");
  select(at);
  assert.equal(options.handleKeyDown(view, { key: "Backspace" }), true);
  assert.equal(view.state.selection.head, at - "【仅编辑】".length);
  assert.equal(options.handleKeyDown(view, { key: "ArrowRight" }), true);
  assert.equal(view.state.selection.head, at);
  assert.deepEqual(view.state.doc.toJSON(), original);
  select(posOf("【本格可见】"), posOf("TEST-1"));
  view.dispatch(view.state.tr.deleteSelection());
  assert.equal(all('[data-project-mask-icon="visible"]').length, 0);
  assert.equal(all('[data-project-mask-icon="cell"]').length, 4);
  assert.ok(undo(view.state, view.dispatch));
  verify();
  const type = (value) => {
    const event = new dom.window.InputEvent("beforeinput", {
      bubbles: true,
      cancelable: true,
      inputType: "insertText",
      data: value,
    });
    view.dom.dispatchEvent(event);
    return event.defaultPrevented;
  };
  const paste = (value) =>
    options.handlePaste(view, { clipboardData: { getData: () => value } });
  const selectHeader = () => {
    const at = posOf("【隐藏列】");
    select(at, at + "【隐藏列】密码".length);
  };
  selectHeader();
  assert.ok(type("新表头"));
  assert.match(view.state.doc.textContent, /【隐藏列】新表头/);
  assert.equal(all('[data-project-mask-cell="cell"]').length, 3);
  assert.ok(undo(view.state, view.dispatch));
  verify();
  selectHeader();
  assert.ok(paste("新密码列"));
  assert.match(view.state.doc.textContent, /【隐藏列】新密码列/);
  assert.ok(undo(view.state, view.dispatch));
  selectHeader();
  assert.ok(options.handleKeyDown(view, { key: "Backspace" }));
  assert.match(view.state.doc.textContent, /【隐藏列】备注/);
  assert.ok(undo(view.state, view.dispatch));
  const headerPos = posOf("【隐藏列】") - 2;
  view.dispatch(
    view.state.tr.setSelection(CellSelection.create(view.state.doc, headerPos))
  );
  assert.ok(paste("单格键入"));
  assert.match(view.state.doc.textContent, /【隐藏列】单格键入/);
  assert.ok(undo(view.state, view.dispatch));
  select(posOf("【隐藏列】"));
  assert.ok(type("新"));
  assert.match(view.state.doc.textContent, /【隐藏列】新密码/);
  assert.ok(undo(view.state, view.dispatch));
  selectHeader();
  const composition = new dom.window.CompositionEvent("compositionstart", {
    cancelable: true,
  });
  options.handleDOMEvents.compositionstart(view, composition);
  assert.equal(view.state.selection.from, posOf("密码"));
  assert.equal(view.state.selection.to, posOf("密码") + 2);
  selectHeader();
  const cut = new dom.window.Event("cut", { cancelable: true, bubbles: true });
  view.dom.dispatchEvent(cut);
  assert.ok(cut.defaultPrevented);
  verify();
  select(posOf("【仅编辑】"), posOf("保留"));
  assert.ok(paste("更新后的值"));
  assert.match(
    view.state.doc.textContent,
    /说明【仅编辑】更新后的值【\/仅编辑】保留/
  );
  assert.ok(undo(view.state, view.dispatch));
  select(posOf("说明"), posOf("保留") + 2);
  assert.ok(paste("整行粘贴"));
  assert.deepEqual(view.state.doc.toJSON(), original);
  select(posOf("保留"), posOf("保留") + 2);
  assert.equal(type("普通编辑"), false);
  assert.equal(paste("普通粘贴"), false);
  view.updateState(create(parser.parse("【仅编辑】SECRET【/仅编辑】")));
  select(1, view.state.doc.content.size - 1);
  assert.ok(type("完整替换"));
  assert.equal(view.state.doc.textContent, "【仅编辑】完整替换【/仅编辑】");
  select(1, view.state.doc.content.size - 1);
  assert.ok(paste("保留范围"));
  assert.equal(view.state.doc.textContent, "【仅编辑】保留范围【/仅编辑】");
  select(1, view.state.doc.content.size - 1);
  assert.ok(paste("多行\n文本"));
  assert.equal(view.state.doc.textContent, "【仅编辑】保留范围【/仅编辑】");
  console.log(
    "PASS protected header, text selection and cell replacements, IME range, paste, deletion, native edits and undo"
  );
  const blank = parser.parse("输入【仅编辑】【/仅编辑】");
  view.updateState(create(blank));
  select(posOf("【/仅编辑】"));
  assert.equal(view.domAtPos(view.state.selection.head, -1).node.nodeName, "P");
  const ev = new dom.window.InputEvent("beforeinput", {
    bubbles: true,
    cancelable: true,
    inputType: "insertText",
    data: "X",
  });
  view.dom.dispatchEvent(ev);
  assert.ok(ev.defaultPrevented);
  assert.equal(view.state.doc.textContent, "输入【仅编辑】X【/仅编辑】");
  assert.equal(find("[data-project-mask-text]").textContent, "X");
  view.updateState(create(blank));
  select(posOf("【/仅编辑】"));
  assert.ok(options.handleKeyDown(view, { key: "Backspace" }));
  assert.equal(view.state.doc.textContent, "输入");
  assert.ok(undo(view.state, view.dispatch));
  assert.equal(view.state.doc.textContent, blank.textContent);

  // Yjs / formatting can split the markers across nodes.
  const split = schema.nodeFromJSON({
    type: "doc",
    content: [
      {
        type: "paragraph",
        content: [
          { type: "text", text: "【仅" },
          { type: "text", text: "编辑】split【/", marks: [{ type: "strong" }] },
          { type: "text", text: "仅编辑】" },
        ],
      },
    ],
  });
  view.updateState(create(split));
  assert.equal(find("[data-project-mask-text]").textContent, "split");
  assert.equal(all("[data-project-mask-icon]").length, 1);
  assert.equal(
    all("[data-project-mask-token]")
      .map((el) => el.textContent)
      .join(""),
    "【仅编辑】【/仅编辑】"
  );
  view.updateState(create(parser.parse("未配对【仅编辑】示例")));
  assert.equal(
    all("[data-project-mask-icon],[data-project-mask-token]").length,
    0
  );
  assert.match(find("span[title]").title, /unmatched/);
  console.log(
    "PASS native EditorView, icons, tooltip, selection, undo, Yjs, copy, typing and invalid controls"
  );
  view.destroy();
  dom.window.close();
  process.exit(0);
} catch (e) {
  console.error(e);
  process.exit(1);
}

"use strict";
const assert = require("node:assert/strict");
const {
  review,
  visibleBody,
  digestFor,
  saveProjection,
} = require("./server/visibility");
const text = (text, marks) => ({
  type: "text",
  text,
  ...(marks ? { marks } : {}),
});
const p = (value) => ({ type: "paragraph", content: [text(value)] });
const row = (cells, type = "td") => ({
  type: "tr",
  content: cells.map((value) => ({ type, content: [p(value)] })),
});
const table = {
  type: "table",
  content: [
    row(["账号", "【隐藏列】密码", "环境"], "th"),
    row(["A", "SECRET1", "dev"]),
    row(["B", "SECRET2", "prod"]),
  ],
};
const mixed = {
  type: "doc",
  content: [
    p("可见段落"),
    {
      type: "paragraph",
      content: [
        text("密码是【仅"),
        text("编辑】SEC", [{ type: "strong" }]),
        text("RET【/仅编辑】 后续说明", [
          { type: "link", attrs: { href: "https://example.org/SECRET" } },
        ]),
      ],
    },
    {
      type: "code_block",
      content: [text("user=abc\npass=【仅编辑】SECRET【/仅编辑】")],
    },
    {
      type: "bullet_list",
      content: [
        { type: "list_item", content: [p("列表【仅编辑】SECRET【/仅编辑】")] },
      ],
    },
    table,
    {
      type: "image",
      attrs: { title: "SECRET", src: "https://example.org/SECRET" },
    },
    {
      type: "paragraph",
      content: [
        text("可见粗体", [
          { type: "strong" },
          { type: "comment", attrs: { id: "SECRET" } },
        ]),
      ],
    },
  ],
};
const original = structuredClone(mixed);
const doc = { content: mixed, id: "doc", collectionId: "col", title: "项目" };
const approved = { digest: digestFor(doc) };
assert.equal(visibleBody(doc), null);
const result = review(doc);
assert.equal(result.valid, true);
assert.deepEqual(result.content, visibleBody(doc, approved).data);
for (const output of [
  JSON.stringify(result),
  ...Object.values(visibleBody(doc, approved)).map((x) => JSON.stringify(x)),
]) {
  assert.doesNotMatch(
    output,
    /SECRET|【仅编辑】|【隐藏列】|【\/仅编辑】|example\.org|href|comment/
  );
  for (const str of [
    "可见段落",
    "密码是",
    "后续说明",
    "user=abc",
    "列表",
    "密码",
    "dev",
    "prod",
    "******",
  ]) {
    assert.ok(output.includes(str));
  }
}
assert.deepEqual(mixed, original);

// Selection in an already hidden column used to change its raw text without
// changing the preview. Only a deliberate exception may reveal the value.
const exception = "【本格可见】";
function withFirstCell(...parts) {
  const col = structuredClone(table);
  col.content[1].content[1].content = parts;
  return { ...doc, content: { type: "doc", content: [col] } };
}
const hidden = withFirstCell(p("【仅编辑】EXAMPLE-HIDDEN-3【/仅编辑】"));
assert.doesNotMatch(JSON.stringify(review(hidden)), /EXAMPLE-HIDDEN/);
const shown = withFirstCell({
  type: "paragraph",
  content: [
    text("【本格"),
    text("可见】示例", [{ type: "strong" }]),
    text("【仅编辑】SECRET【/仅编辑】"),
  ],
});
const one = review(shown);
assert.equal(one.valid, true);
assert.match(one.warning, /Visible cell exceptions: 1/);
assert.match(JSON.stringify(one.content), /示例/);
assert.doesNotMatch(JSON.stringify(one.content), /SECRET|本格可见|【仅编辑】/);
assert.equal(visibleBody(shown, { digest: digestFor(hidden) }), null);
assert.equal(visibleBody(shown), null);
assert.deepEqual(visibleBody(shown, one).data, one.content);
const oldDigest = require("node:crypto")
  .createHash("sha256")
  .update(
    JSON.stringify(["review-v1", shown.id, shown.collectionId, shown.content])
  )
  .digest("hex");
assert.equal(visibleBody(shown, { digest: oldDigest }), null);
for (const unsafe of [
  withFirstCell(p(exception + "示例"), p("SECRET")),
  withFirstCell(p("a" + exception + "SECRET")),
  withFirstCell(p(exception + exception + "SECRET")),
  withFirstCell(p(exception + "【仅编辑】SECRET")),
  { ...doc, content: { type: "doc", content: [p(exception + "SECRET")] } },
]) {
  assert.equal(review(unsafe).valid, false);
  assert.doesNotMatch(JSON.stringify(review(unsafe)), /SECRET/);
}
const legacyException = withFirstCell(p(exception + "SECRET"));
legacyException.content.content.unshift(p("【开发】"));
assert.equal(review(legacyException).valid, false);
assert.doesNotMatch(JSON.stringify(review(legacyException)), /SECRET/);
assert.equal(
  visibleBody(
    { ...doc, content: { ...mixed, content: [...mixed.content, p("SECRET")] } },
    approved
  ),
  null
);
assert.equal(visibleBody({ ...doc, id: "copy" }, approved), null);
for (const broken of [
  "【仅编辑】SECRET",
  "SECRET【/仅编辑】",
  "【仅编辑】嵌套【仅编辑】SECRET【/仅编辑】",
  "【隐藏列】SECRET",
]) {
  const invalid = { ...doc, content: { type: "doc", content: [p(broken)] } };
  assert.equal(review(invalid).valid, false);
  assert.doesNotMatch(JSON.stringify(review(invalid)), /SECRET/);
  assert.equal(visibleBody(invalid, { digest: digestFor(invalid) }), null);
}
const unsupported = {
  ...doc,
  content: { type: "doc", content: [p("【开发】"), p("SECRET")] },
};
assert.deepEqual(saveProjection(unsupported), { status: "invalid" });
assert.equal(visibleBody(unsupported), null);
assert.deepEqual(saveProjection({ ...doc, content: null }), {
  status: "invalid",
});
const bad = structuredClone(mixed);
bad.content[4].content[1].content[0].attrs = { colspan: 2 };
assert.equal(review({ ...doc, content: bad }).valid, false);
console.log(
  "PASS reviewed text, code, lists, entire columns, unsupported controls, revisions and malformed markers"
);

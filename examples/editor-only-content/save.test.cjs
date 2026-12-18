"use strict";

// Run directly, or pipe into node - in the Outline container. No network or DB.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const root = path.resolve(__dirname, "server");
const prefix = fs.existsSync(path.join(root, "save.js"))
  ? root
  : path.resolve(__dirname, "build/plugins/project-view/server");
const save = require(path.join(prefix, "save.js"));
const visibility = require(path.join(prefix, "visibility.js"));

const paragraph = (text) => ({
  type: "paragraph",
  content: [{ type: "text", text }],
});
const documentWith = (...blocks) => ({ type: "doc", content: blocks });
const base = documentWith(
  paragraph("公开文字"),
  paragraph("账号【仅编辑】alice【/仅编辑】"),
  paragraph("密码【仅编辑】s3cret😀【/仅编辑】")
);

assert.equal(typeof save.fingerprint, "function");
assert.match(save.fingerprint(base), /^[0-9a-f]{64}$/);
const reordered = JSON.parse(
  JSON.stringify(base, (_key, value) =>
    value && typeof value === "object" && !Array.isArray(value)
      ? Object.fromEntries(Object.entries(value).reverse())
      : value
  )
);
assert.equal(
  save.fingerprint(base),
  save.fingerprint(reordered),
  "jsonb key order"
);
const changed = structuredClone(base);
changed.content[2] = paragraph("密码【仅编辑】new-secret😀【/仅编辑】");
assert.notEqual(
  save.fingerprint(base),
  save.fingerprint(changed),
  "changed hidden value"
);
const unmasked = structuredClone(base);
unmasked.content[2] = paragraph("密码s3cret😀");
assert.notEqual(
  save.fingerprint(base),
  save.fingerprint(unmasked),
  "changed visibility"
);

// A reviewed save returns a stable digest and only the safe projection.
const doc = {
  id: "00000000-0000-0000-0000-000000000001",
  collectionId: "00000000-0000-0000-0000-000000000002",
  content: base,
};
const checked = visibility.review(doc);
assert.equal(checked.valid, true);
assert.equal(visibility.visibleBody(doc), null, "no explicit save");
assert.deepEqual(visibility.saveProjection(doc), {
  status: "saved",
  digest: checked.digest,
});
assert.doesNotMatch(JSON.stringify(checked.content), /alice|s3cret|仅编辑/);
const safe = visibility.visibleBody(doc, { digest: checked.digest });
assert.match(safe.text, /公开文字/);
assert.doesNotMatch(safe.text, /alice|s3cret/);
assert.equal(visibility.visibleBody(doc, { digest: null }), null);
assert.equal(
  visibility.saveProjection(doc, { digest: null }).status,
  "withdrawn"
);
const edited = { ...doc, content: changed };
assert.equal(
  visibility.visibleBody(edited, checked),
  null,
  "auto-saved changes are unavailable to readers"
);
const confirmed = visibility.saveProjection(edited, checked);
assert.equal(confirmed.status, "saved");
assert.notEqual(confirmed.digest, checked.digest);
assert.doesNotMatch(
  visibility.visibleBody(edited, confirmed).text,
  /new-secret/
);
assert.equal(
  visibility.visibleBody({ ...edited, id: "copy" }, confirmed),
  null
);
assert.equal(
  visibility.visibleBody({ ...edited, collectionId: "other" }, confirmed),
  null
);

// Incomplete selections keep the reader view closed.
const malformed = {
  ...doc,
  content: documentWith(paragraph("密码【仅编辑】未闭合")),
};
const bad = visibility.review(malformed);
assert.equal(bad.valid, false);
assert.equal(visibility.saveProjection(malformed).status, "invalid");
assert.equal(visibility.visibleBody(malformed, { digest: bad.digest }), null);
console.log(
  "PASS save fingerprint, explicit saves, stale versions, withdrawal and malformed markers"
);

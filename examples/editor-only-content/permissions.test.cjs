"use strict";

// Use the release's models and policy registry. Building these fixtures does
// not persist them. Pass review records in memory, as the list presenter does.
const assert = require("node:assert/strict");
require("./build/server/storage/database");
const { Document, User } = require("./build/server/models");
const { can } = require("./build/server/policies");
const { view, finish } = require("./build/plugins/project-view/server/global");
const { digestFor } = require("./build/plugins/project-view/server/visibility");

const actor = User.build({ id: "member", teamId: "workspace" }, { raw: true });
const doc = Document.build(
  {
    id: "page",
    teamId: "workspace",
    publishedAt: new Date(),
    content: {
      type: "doc",
      content: [
        {
          type: "paragraph",
          content: [
            {
              type: "text",
              text: "Public note 【仅编辑】PRIVATE-DETAIL【/仅编辑】",
            },
          ],
        },
      ],
    },
  },
  { raw: true }
);
doc.groupMemberships = [];
const approval = { digest: digestFor(doc) };

async function present(user, options = {}, row = approval) {
  const ctx = { state: { auth: { user } } };
  const result = await view(
    ctx,
    doc,
    {
      ...options,
      pvRows: new Map([[doc.id, row]]),
    },
    doc.content
  );
  return finish(
    {
      data: result.data,
      summary: "PRIVATE-DETAIL",
      sourceMetadata: { fileName: "PRIVATE-DETAIL" },
      preferences: { projectMaskAllowed: true },
    },
    result
  );
}

function expectRedacted(response) {
  assert.equal(response.preferences.projectView, true);
  assert.equal(response.preferences.projectMaskAllowed, undefined);
  assert.doesNotMatch(JSON.stringify(response), /PRIVATE-DETAIL|【|】/);
  assert.match(JSON.stringify(response.data), /Public note/);
  assert.match(JSON.stringify(response.data), /\*{6}/);
}

async function run() {
  doc.memberships = [{ id: "grant", permission: "read_write" }];
  assert.ok(can(actor, "update", doc));
  const editor = await present(actor);
  assert.equal(editor.preferences.projectMaskAllowed, true);
  assert.match(JSON.stringify(editor.data), /PRIVATE-DETAIL/);
  expectRedacted(await present(actor, { isPublic: true }));
  expectRedacted(await present(actor, { shareId: "share" }));
  expectRedacted(await present(undefined, { isPublic: true }));

  doc.memberships = [{ id: "grant", permission: "read" }];
  assert.ok(can(actor, "read", doc));
  assert.ok(!can(actor, "update", doc));
  expectRedacted(await present(actor));
  for (const row of [null, { digest: null }, { digest: "stale" }]) {
    const waiting = await present(actor, {}, row);
    assert.doesNotMatch(JSON.stringify(waiting), /Public note|PRIVATE-DETAIL/);
    assert.match(JSON.stringify(waiting.data), /Refresh after an editor saves/);
  }

  doc.groupMemberships = [{ id: "group", permission: "read_write" }];
  assert.ok(can(actor, "update", doc));
  assert.match(JSON.stringify((await present(actor)).data), /PRIVATE-DETAIL/);
  doc.groupMemberships = [];
  doc.memberships = [];
  assert.ok(!can(actor, "read", doc));
  assert.equal(digestFor(doc), approval.digest);
  console.log(
    "PASS native policy, editor, reader, share, stale version, group and revocation"
  );
}

run().then(
  () => process.exit(0),
  (error) => {
    console.error(error);
    process.exit(1);
  }
);

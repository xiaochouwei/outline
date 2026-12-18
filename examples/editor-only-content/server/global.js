"use strict";

// The global view keeps Outline's own user/group/document ACL. Only explicitly
// protected documents have state in the extra table. No plaintext is stored here.
const { AsyncLocalStorage } = require("node:async_hooks");
const { visibleBody, digestFor, saveProjection } = require("./visibility");
const { fingerprint } = require("./save");
const { QueryTypes } = require("sequelize");
const table = "public.project_view_global";
const exportActor = new AsyncLocalStorage();
const publicCopies = new WeakSet();
const model = () => require("../../../server/models");
const db = () => model().Document.sequelize;
const errors = () => require("../../../server/errors");
const helper = () =>
  require("../../../server/models/helpers/DocumentHelper").DocumentHelper;
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const hiddenText =
  "This document has changed. Refresh after an editor saves it.";
const blank = () => ({
  type: "doc",
  content: [
    { type: "paragraph", content: [{ type: "text", text: hiddenText }] },
  ],
});

/**
 * Detect controls across formatted text nodes.
 *
 * @param node a ProseMirror JSON node.
 * @returns whether this subtree has visibility controls.
 */
function marked(node) {
  if (!node?.content?.length) {
    return false;
  }

  // Formatting marks can split a delimiter. Inline atoms must not join text.
  if (node.content.some((n) => n.type === "text")) {
    const value = node.content
      .map((n) => (n.type === "text" ? n.text : "\uFFFC"))
      .join("");
    if (
      /【(?:\/?仅编辑|本格可见|隐藏列)】/.test(value) ||
      (["heading", "paragraph"].includes(node.type) &&
        value.trim().startsWith("【开发】"))
    ) {
      return true;
    }
  }
  return node.content.some(marked);
}

/**
 * Resolve edit access using the native permission policy.
 *
 * @param actor the authenticated user.
 * @param doc the document under review.
 * @returns whether the actor can read the original body.
 */
function editable(actor, doc) {
  if (!actor || !doc || actor.teamId !== doc.teamId || actor.isSuspended) {
    return false;
  }
  try {
    return !!require("../../../server/policies").can(actor, "update", doc);
  } catch {
    return false;
  }
}
async function content(doc) {
  return doc.content ?? (await helper().toJSON(doc));
}

/**
 * Load confirmations for a batch of documents.
 *
 * @param ids the document IDs to load.
 * @param transaction the current database transaction.
 * @returns a map keyed by document ID.
 */
async function rows(ids, transaction) {
  if (!ids.length) {
    return new Map();
  }
  const result = await db().query(
    `SELECT "documentId",digest FROM ${table} WHERE "documentId" IN (:ids)`,
    { type: QueryTypes.SELECT, transaction, replacements: { ids } }
  );
  return new Map(result.map((x) => [x.documentId, x]));
}
async function getRow(id, transaction) {
  return id ? (await rows([id], transaction)).get(id) : undefined;
}

// No stale pre-plugin revision may resurrect sensitive data through the
// history of a page which had its last control removed before an upgrade.
async function adoptHistory(transaction) {
  let after = "00000000-0000-0000-0000-000000000000";
  for (;;) {
    const revisions = await db().query(
      `SELECT r.id,r."documentId",r.content FROM public.revisions r
      WHERE r.id>:after AND r.content::text LIKE '%【%' AND r."documentId" IS NOT NULL
      AND NOT EXISTS(SELECT 1 FROM ${table} pv WHERE pv."documentId"=r."documentId")
      ORDER BY r.id LIMIT 64`,
      { transaction, type: QueryTypes.SELECT, replacements: { after } }
    );
    for (const r of revisions) {
      after = r.id;
      if (marked(r.content)) {
        await remember(r.documentId, transaction);
      }
    }
    if (revisions.length < 64) {
      break;
    }
  }
}
async function remember(id, transaction) {
  if (!id || !uuid.test(id)) {
    throw Error("Missing Outline document ID");
  }
  await db().query(
    `INSERT INTO ${table} ("documentId") VALUES (:id) ON CONFLICT DO NOTHING`,
    { transaction, replacements: { id } }
  );
}

/**
 * Remember the first appearance of visibility controls.
 *
 * @param doc the document under review.
 * @param next the next body to persist.
 * @param transaction the current database transaction.
 * @returns a promise resolving after tracking the document.
 */
async function track(doc, next, transaction) {
  if (
    marked(next) ||
    marked(doc.content) ||
    marked(doc.previous?.("content"))
  ) {
    await remember(doc.id, transaction);
  }
}

/**
 * Set up the review table and index previously marked pages.
 *
 * @returns a promise resolving after initialization.
 * @throws if the adapter failed to register.
 */
async function start() {
  if (!globalThis[Symbol.for("outline.project-view.r2.ready")]) {
    throw Error("Global view plugin did not initialize");
  }
  await db().transaction(async (transaction) => {
    await require("../../../server/storage/LockHelper").LockHelper.acquire(
      db(),
      "project-view:global:schema",
      transaction
    );
    await db().query(
      `CREATE TABLE IF NOT EXISTS ${table} ("documentId" uuid PRIMARY KEY, digest text,
      "reviewerId" uuid, "updatedAt" timestamptz NOT NULL DEFAULT now())`,
      { transaction }
    );

    // One-time adoption for imported documents that already contain
    // control words. Select only candidates and never convert old grants.
    const [init] = await db().query(
      `SELECT EXISTS(SELECT 1 FROM ${table} WHERE "documentId"='00000000-0000-0000-0000-000000000000') AS done`,
      { transaction, type: QueryTypes.SELECT }
    );
    if (!init.done) {
      let after = "00000000-0000-0000-0000-000000000000";
      for (;;) {
        const docs = await db().query(
          `SELECT id,content FROM public.documents WHERE id>:after AND content::text LIKE '%【%' ORDER BY id LIMIT 64`,
          { type: QueryTypes.SELECT, transaction, replacements: { after } }
        );
        for (const doc of docs) {
          after = doc.id;
          if (marked(doc.content)) {
            await remember(doc.id, transaction);
          }
        }
        if (docs.length < 64) {
          break;
        }
      }
      await adoptHistory(transaction);
      await remember("00000000-0000-0000-0000-000000000000", transaction);
    }
  });
  console.info(
    "[project-view] r2 global enabled with native Outline permissions"
  );
}

/**
 * Choose the last confirmed body when it is still current.
 *
 * @param doc the document under review.
 * @param row the stored confirmation if present.
 * @returns the reader body or a waiting message.
 */
function readerContent(doc, row) {
  if (!row && !marked(doc.content)) {
    return doc.content;
  }
  if (row?.digest && row.digest === digestFor(doc)) {
    return marked(doc.content)
      ? visibleBody(doc, row)?.data || blank()
      : doc.content;
  }
  return blank();
}

/**
 * Choose content before JSON or Markdown serialization.
 *
 * @param ctx the current request context.
 * @param doc the document under review.
 * @param options the presentation options.
 * @param body the native document representation.
 * @returns the body and flags for this request.
 */
async function view(ctx, doc, options, body) {
  const actor = ctx?.state?.auth?.user;
  const editor =
    !options.isPublic &&
    !options.shareId &&
    !ctx?.input?.body?.shareId &&
    editable(actor, doc);
  const row =
    options.pvRows instanceof Map
      ? options.pvRows.get(doc.id)
      : await getRow(doc.id, ctx?.state?.transaction);
  const source = await content(doc);
  const protectedDoc = !!row || marked(source);
  if (ctx?.set) {
    ctx.set("Cache-Control", "private, no-store");
    ctx.vary("Cookie");
    ctx.vary("Authorization");
  }
  const masked = protectedDoc && !editor;
  const current = {
    id: doc.id,
    title: doc.title,
    collectionId: doc.collectionId,
    content: source,
  };
  const evaluated =
    masked && !publicCopies.has(doc) ? readerContent(current, row) : body;
  const data = evaluated === source ? body : evaluated;
  return { data, editor, masked, protectedDoc };
}

/**
 * Remove derived fields from the filtered response.
 *
 * @param result the presenter response.
 * @param mode the viewer-specific flags.
 * @returns the amended presentation object.
 */
function finish(result, mode) {
  const preferences = { ...result.preferences };
  for (const k of ["projectView", "projectMaskAllowed", "projectMaskTracked"]) {
    delete preferences[k];
  }
  if (mode.editor) {
    preferences.projectMaskAllowed = true;
    preferences.projectMaskTracked = mode.protectedDoc;
  }
  if (mode.masked) {
    delete result.summary;
    delete result.backlinkIds;
    delete result.sourceMetadata;
    result.tasks = { completed: 0, total: 0 };
  }

  // Only a protected body uses the restricted presentation. Collaboration
  // admission for all documents is checked separately on the server.
  if (mode.masked) {
    preferences.projectView = true;
  }
  result.preferences = preferences;
  return result;
}

/**
 * Check both current and previous protection.
 *
 * @param doc the document under review.
 * @param transaction the current database transaction.
 * @returns whether the page needs restricted handling.
 */
async function restricted(doc, transaction) {
  if (!doc) {
    return true;
  }
  return !!(await getRow(doc.id, transaction)) || marked(await content(doc));
}

/**
 * Check permission for operations that need the original body.
 *
 * @param user the requesting user.
 * @param doc the document under review.
 * @param transaction the current database transaction.
 * @returns a promise resolving on success.
 * @throws if the actor cannot access the original.
 */
async function requireEditorForProtected(user, doc, transaction) {
  if (!doc) {
    throw errors().AuthorizationError();
  }
  if (editable(user, doc)) {
    return;
  }
  if (await restricted(doc, transaction)) {
    throw errors().AuthorizationError();
  }
}

/**
 * Check access to original revisions.
 *
 * @param user the requesting user.
 * @param doc the document under review.
 * @param revision the historical version if requested.
 * @returns a promise resolving on success.
 * @throws if the revision requires edit permission.
 */
async function history(user, doc, revision) {
  if (editable(user, doc)) {
    return;
  }
  if (
    !doc ||
    (await getRow(doc.id)) ||
    marked(await content(doc)) ||
    (revision && marked(await content(revision)))
  ) {
    throw errors().AuthorizationError();
  }
}

/**
 * Check permission before making a new copy.
 *
 * @param ctx the current request context.
 * @param doc the document under review.
 * @returns a promise resolving on success.
 * @throws if the user cannot copy the protected source.
 */
async function copy(ctx, doc) {
  if (!(await restricted(doc, ctx.state.transaction))) {
    return;
  }
  const original = await model().Document.findByPk(doc.id, {
    userId: ctx.state.auth.user.id,
    transaction: ctx.state.transaction,
    includeContent: false,
  });
  if (!editable(ctx.state.auth.user, original)) {
    throw errors().AuthorizationError();
  }
}

/**
 * Check each document against the requesting export user.
 *
 * @param doc the document under review.
 * @param transaction the current database transaction.
 * @returns a promise resolving on success.
 * @throws if the exporting user lacks permission.
 */
async function forExport(doc, transaction) {
  if (!(await restricted(doc, transaction))) {
    return;
  }
  const actor = exportActor.getStore();
  if (!actor) {
    throw errors().AuthorizationError();
  }
  const scoped = await model().Document.findByPk(doc.id, {
    userId: actor.id,
    transaction,
    includeContent: false,
  });
  if (!editable(actor, scoped)) {
    throw errors().AuthorizationError();
  }
}

/**
 * Prepare a request-local document for public sharing.
 *
 * @param doc the document under review.
 * @returns the document to render.
 */
async function publicPage(doc) {
  if (!doc) {
    return doc;
  }
  const raw = await content(doc),
    row = await getRow(doc.id);
  if (!row && !marked(raw)) {
    return doc;
  }

  // Use a request-local instance, never mutate or save the original document.
  const safe = readerContent(
    {
      id: doc.id,
      title: doc.title,
      collectionId: doc.collectionId,
      content: raw,
    },
    row
  );
  const copy = model().Document.build(
    {
      ...doc.get({ plain: true }),
      content: safe,
      state: null,
      text: null,
      summary: null,
    },
    { isNewRecord: false, raw: true }
  );
  publicCopies.add(copy);
  return copy;
}

/**
 * Exclude protected pages before ranking and generating snippets.
 *
 * @param where the query conditions.
 * @param Op the Sequelize operators.
 * @param Sequelize the Sequelize query builder.
 * @returns the amended query conditions.
 */
async function searchWhere(where, Op, Sequelize) {
  // Filter before LIMIT, count, rank and snippet generation. No term match
  // against stored protected text is returned, even to a public share or MCP.
  where[Op.and].push(
    Sequelize.literal(
      `NOT EXISTS (SELECT 1 FROM ${table} pv WHERE pv."documentId"="document"."id")`
    )
  );
  return where;
}
async function onSave(ctx) {
  const { user } = ctx.state.auth || {};
  const { id, fingerprint: requested } = ctx.request.body || {};
  if (
    typeof id !== "string" ||
    !uuid.test(id) ||
    typeof requested !== "string" ||
    !/^[a-f0-9]{64}$/.test(requested) ||
    !user ||
    user.isSuspended
  ) {
    throw errors().AuthorizationError();
  }
  ctx.set("Cache-Control", "private, no-store");
  const result = await db().transaction(async (transaction) => {
    const { Document } = model();
    const scoped = await Document.findByPk(id, {
      userId: user.id,
      transaction,
      includeContent: false,
    });
    if (!scoped?.publishedAt || !editable(user, scoped)) {
      throw errors().AuthorizationError();
    }
    const stored = await Document.unscoped().findOne({
      attributes: ["id", "title", "content", "collectionId"],
      where: {
        id,
        teamId: user.teamId,
        archivedAt: null,
        deletedAt: null,
        template: false,
      },
      transaction,
      lock: transaction.LOCK.UPDATE,
      raw: true,
    });
    if (!stored) {
      throw errors().AuthorizationError();
    }
    const doc = await Document.findByPk(id, {
      userId: user.id,
      transaction,
      includeContent: false,
    });
    if (
      !doc?.publishedAt ||
      doc.sourceMetadata?.trial ||
      !editable(user, doc)
    ) {
      throw errors().AuthorizationError();
    }
    if (!stored.content || requested !== fingerprint(stored.content)) {
      return { status: "pending" };
    }
    const previous = await getRow(id, transaction);
    if (!previous && !marked(stored.content)) {
      return { status: "plain" };
    }
    const result = marked(stored.content)
      ? saveProjection(stored)
      : { status: "saved", digest: digestFor(stored) };
    if (result.status !== "saved") {
      return { status: "invalid" };
    }
    const { digest } = result;
    await db().query(
      `INSERT INTO ${table} ("documentId",digest,"reviewerId") VALUES (:id,:digest,:actor)
      ON CONFLICT ("documentId") DO UPDATE SET digest=EXCLUDED.digest,"reviewerId"=EXCLUDED."reviewerId","updatedAt"=now()`,
      { transaction, replacements: { id, digest, actor: user.id } }
    );
    return { status: "saved" };
  });
  ctx.body = { data: result };
}

/**
 * Register tracking and the authenticated confirmation route.
 *
 * @param router the plugin API router.
 * @param models the registered Outline models.
 * @returns nothing.
 */
function install(router, models) {
  const {
    default: auth,
  } = require("../../../server/middlewares/authentication");
  const { rateLimiter } = require("../../../server/middlewares/rateLimiter");
  const { RateLimiterStrategy } = require("../../../server/utils/RateLimiter");
  models.Document.addHook(
    "beforeSave",
    "project-view-global",
    async (doc, { transaction }) => {
      if (doc.content || doc.previous?.("content")) {
        await track(doc, doc.content, transaction);
      }
    }
  );

  // Hide unavailable actions in the standard Outline UI as well as enforcing
  // them on the server. Native checks still decide who may open the document.
  for (const name of [
    "documents.info",
    "documents.list",
    "documents.viewed",
    "documents.search",
    "documents.search_titles",
    "documents.archived",
  ]) {
    router.post(name, async (ctx, next) => {
      await next();
      const data = ctx.body?.data,
        policies = ctx.body?.policies;
      if (!data || !Array.isArray(policies)) {
        return;
      }
      const masked = new Set(
        (Array.isArray(data) ? data : [data])
          .map((x) => x?.document || x)
          .filter((x) => x?.preferences?.projectView)
          .map((x) => x.id)
      );
      for (const p of policies) {
        if (masked.has(p.id)) {
          p.abilities = {
            ...p.abilities,
            download: false,
            duplicate: false,
            listRevisions: false,
          };
        }
      }
    });
  }
  router.post(
    "projectView.save",
    auth({ transports: ["cookie"] }),
    rateLimiter(RateLimiterStrategy.OneHundredPerMinute),
    onSave
  );
}
module.exports = {
  install,
  marked,
  editable,
  start,
  rows,
  view,
  finish,
  restricted,
  requireEditorForProtected,
  history,
  track,
  publicPage,
  copy,
  forExport,
  exportActor,
  searchWhere,
  readerContent,
};

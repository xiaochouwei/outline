"use strict";

// Transform only the exact 1.13.0 modules verified below. Nothing is written to
// the image. A missing or ambiguous anchor aborts before the HTTP server starts.
const { readFileSync } = require("node:fs");
const { createHash } = require("node:crypto");
const { join, resolve } = require("node:path");
const { pathToFileURL } = require("node:url");
const { registerHooks } = require("node:module");
const hashes = require("./builds.json");
const globalModule = JSON.stringify(join(__dirname, "global.js"));
const pv = `require(${globalModule})`;
const guards = {
  "server/main.js": [
    [
      "_PluginManager.PluginManager.loadPlugins();",
      `_PluginManager.PluginManager.loadPlugins();await ${pv}.start();`,
    ],
  ],
  "server/presenters/document.js": [
    [
      "const data = await _DocumentHelper.DocumentHelper.toJSON(document, options.isPublic ?",
      "const pvRaw = await _DocumentHelper.DocumentHelper.toJSON(document, options.isPublic ?",
    ],
    [
      "const text = !asData",
      `const pvMode=await ${pv}.view(ctx,document,options,pvRaw);const data=pvMode.data;const text = !asData`,
    ],
    ["return res;", `return ${pv}.finish(res,pvMode);`],
    [
      "return Promise.all(documents.map((document)=>presentDocument(ctx, document, opts)));",
      `opts.pvRows=await ${pv}.rows(documents.map(d=>d.id),ctx?.state?.transaction);return Promise.all(documents.map((document)=>presentDocument(ctx, document, opts)));`,
    ],
  ],
  "server/collaboration/AuthenticationExtension.js": [
    [
      "connection.readOnly = true;",
      `throw (0, _errors.AuthenticationError)("Editor permission required");`,
    ],
  ],
  "server/commands/documentCollaborativeUpdater.js": [
    [
      "await document.update({",
      `await ${pv}.track(document,content,transaction);await document.update({`,
    ],
  ],
  "server/queues/processors/WebsocketsProcessor.js": [
    [
      "return socketio.to(channels).emit(event.name, data);",
      `if(event.name==='documents.update')return socketio.to(channels).emit('entities',{event:event.name,invalidatedPolicies:[document.id],documentIds:[{id:document.id,updatedAt:document.updatedAt}]});return socketio.to(channels).emit(event.name,data);`,
    ],
  ],
  "server/routes/api/documents/documents.js": [
    [
      '(0, _policies.authorize)(user, "download", document);',
      `(0, _policies.authorize)(user, "download", document);await ${pv}.requireEditorForProtected(user,document);`,
    ],
    [
      '(0, _policies.authorize)(user, "update", original);',
      `(0, _policies.authorize)(user, "update", original);if(await ${pv}.restricted(original,transaction))throw (0,_errors.ValidationError)('Documents with a history of hidden content cannot be converted to templates.');`,
    ],
  ],
  "server/routes/api/revisions/revisions.js": [
    [
      '(0, _policies.authorize)(user, "listRevisions", document);',
      `(0, _policies.authorize)(user, "listRevisions", document);await ${pv}.history(user,document,typeof revision==='undefined'?null:revision);`,
      4,
    ],
  ],
  "server/mcp/tools/revisions.js": [
    [
      '(0, _policies.authorize)(actor, "listRevisions", document);',
      `(0, _policies.authorize)(actor, "listRevisions", document);await ${pv}.history(actor,document);`,
    ],
  ],
  "server/commands/documentDuplicator.js": [
    [
      "const duplicated = await (0, _documentCreator.default)(ctx, {",
      `await ${pv}.copy(ctx,original);const duplicated = await (0, _documentCreator.default)(ctx, {`,
    ],
  ],
  "server/queues/tasks/ExportTask.js": [
    [
      "const documentStructure = document.collection?.getDocumentTree(document.id);",
      `await ${pv}.forExport(document);const documentStructure = document.collection?.getDocumentTree(document.id);`,
    ],
    [
      "filePath = await this.loadDataAndExport(fileOperation, user);",
      `filePath = await ${pv}.exportActor.run(user,()=>this.loadDataAndExport(fileOperation,user));`,
    ],
  ],
  "server/commands/shareLoader.js": [
    [
      "        sharedTree,\n        collection: share.collection,\n        document\n",
      `        sharedTree,\n        collection: share.collection,\n        document:await ${pv}.publicPage(document)\n`,
    ],
  ],
  "server/utils/RedisPrefixHelper.js": [
    [
      "`share:html:${id}:${updatedAt.getTime()}`",
      "`share:html:pv-r2:${id}:${updatedAt.getTime()}`",
    ],
  ],
  "server/presenters/unfurl.js": [
    [
      "const viewer = data.viewer;",
      `const viewer=data.viewer;if(await ${pv}.restricted(document))return {type:_types.UnfurlResourceType.Document,id:document.id,title:document.displayTitle,url:data.url??document.url};`,
    ],
  ],
  "server/presenters/comment.js": [
    [
      "if (includeAnchorText && comment.document) {",
      `if (includeAnchorText && comment.document && !${pv}.marked(comment.document.content)) {`,
    ],
  ],
  "server/routes/api/comments/comments.js": [
    [
      "if (anchored) {\n        const docState",
      `if (anchored) {\n        await ${pv}.requireEditorForProtected(user,document,transaction);const docState`,
    ],
  ],
  "server/mcp/tools/comments.js": [
    [
      "if (anchorText) {",
      `if (anchorText) {await ${pv}.requireEditorForProtected(user,document,transaction);`,
    ],
  ],
  "plugins/search-postgres/server/PostgresSearchProvider.js": [
    [
      "const queryWhere = query ? {",
      `if(query)await ${pv}.searchWhere(where,_sequelize.Op,_sequelize.Sequelize);const queryWhere = query ? {`,
    ],
    [
      "context: query ? PostgresSearchProvider.buildResultContext(document, query) : undefined,",
      `context:query&&!${pv}.marked(document.content)?PostgresSearchProvider.buildResultContext(document,query):undefined,`,
    ],
  ],
};
for (const name of ["ExportDocumentTreeTask", "ExportJSONTask"]) {
  guards["server/queues/tasks/" + name + ".js"] = [
    [
      "const attachmentIds = includeAttachments ?",
      `await ${pv}.forExport(document,transaction);const attachmentIds = includeAttachments ?`,
    ],
  ];
}
for (const name of [
  "DocumentPublishedOrUpdatedEmail",
  "DocumentMentionedEmail",
  "GroupDocumentMentionedEmail",
  "ShareDocumentUpdatedEmail",
]) {
  const field = [
    "ShareDocumentUpdatedEmail",
    "DocumentMentionedEmail",
  ].includes(name)
    ? "            body\n"
    : "            body,";

  // Never mail a cached copy of document text, an old diff or its mention excerpt.
  guards["server/emails/templates/" + name + ".js"] = [
    [
      field,
      ["ShareDocumentUpdatedEmail", "DocumentMentionedEmail"].includes(name)
        ? "            body:undefined\n"
        : "            body:undefined,",
    ],
  ];
}

/**
 * Validate the pinned modules before installing load hooks.
 *
 * @param build the directory containing compiled modules.
 * @returns replacement sources by file URL.
 * @throws if a file or anchor does not match.
 */
function compile(build) {
  const modules = new Map();
  for (const [path, changes] of Object.entries(guards)) {
    const full = join(build, path);
    const bytes = readFileSync(full);
    if (createHash("sha256").update(bytes).digest("hex") !== hashes[path]) {
      throw Error("Unsupported Outline 1.13.0 module " + path);
    }
    let source = bytes.toString("utf8");
    for (const [before, after, count = 1] of changes) {
      if (source.split(before).length !== count + 1) {
        throw Error("Unexpected Outline module layout " + path);
      }
      source = source.split(before).join(after);
    }
    new (require("node:vm").Script)(require("node:module").wrap(source), {
      filename: full,
    });
    modules.set(pathToFileURL(full).href, source);
  }
  return modules;
}
function boot() {
  const build = resolve(__dirname, "../../..");
  if (
    process.env.SENSITIVE_SCOPE !== "all" ||
    process.env.CDN_URL ||
    (process.env.SEARCH_PROVIDER || "postgres") !== "postgres" ||
    require(join(build, "../package.json")).version !== "1.13.0"
  ) {
    throw Error(
      "Expected global mode, same origin assets and Outline 1.13.0 with PostgreSQL search"
    );
  }
  const modules = compile(build);
  require("./client").clientMiddleware();
  registerHooks({
    load(url, context, next) {
      const source = modules.get(url);
      return source
        ? { format: "commonjs", source, shortCircuit: true }
        : next(url, context);
    },
  });
  globalThis[Symbol.for("outline.project-view.r2.preload")] = true;
}
if (process.env.SENSITIVE_ENABLED === "true") {
  boot();
} else if (process.env.SENSITIVE_ENABLED !== "false") {
  throw Error("Explicit SENSITIVE_ENABLED=true or false required");
}
module.exports = { compile };

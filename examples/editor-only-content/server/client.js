"use strict";

// Outline 1.13.0 normally opens a Yjs room even for a read-only document.
// Use its non-collaborative Editor for projections. Keep all native assets
// unchanged, including their immutable cache keys and relative imports.
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const { createHash } = require("node:crypto");
const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");
const variants = [
  [
    "Document.KBpvlQRq.js",
    "98c7600229fe5d149eb8e96a995207482bfd285b96bfbb7638ec841ccd9257a2",
    [
      [
        "multiplayer:ye,isDraft:e.isDraft",
        "multiplayer:ye&&!e.preferences?.projectView&&!!o.update,projectMaskAllowed:!!o.update&&!!e.preferences?.projectMaskAllowed,isDraft:e.isDraft",
      ],
      ...require("./save").saveChanges(),

      // Keep the native child list from the authorized tree, without fetching
      // backlinks or any relationships for a projected document.
      [
        "!o&&!l&&t.fetchRelationships(e.id)",
        "!o&&!l&&!e.preferences?.projectView&&t.fetchRelationships(e.id)",
      ],
    ],
  ],
  [
    "Document.CxzsaTY0.js",
    "021d415a99a5ce5c77be3b9c17244388d1e9df730571effb435dd25c806700dd",
    [
      [
        "if(b?.id&&!b?.isDeleted&&!v&&!k)",
        "if(b?.id&&!b.preferences?.projectView&&!b?.isDeleted&&!v&&!k)",
      ],
      [
        "w.read&&!b.isDeleted&&!v&&",
        "w.read&&!b.preferences?.projectView&&!b.isDeleted&&!v&&",
      ],
      [
        "!x&&(0,X.jsx)(qe,{document:b})",
        "!x&&!b.preferences?.projectView&&(0,X.jsx)(qe,{document:b})",
      ],

      // Search and recently viewed can populate a native document without
      // loading its editor capabilities. Recheck on navigation and on loss of
      // the capability through a store update, excluding unsaved new records.
      [
        "c.fetch(y,{force:O})",
        "c.fetch(y,{force:O||!!b?.preferences?.projectView||(!k&&!!b&&(w?.update!==!!b.preferences?.projectMaskAllowed))})",
      ],
      ["[n,c,O,y]", "[n,c,O,y,w?.update,!!b?.preferences?.projectMaskAllowed]"],
    ],
  ],
  require("./editor").editorChanges(),
  require("./decorations").decorationChanges(),
  [
    "MultiplayerEditor.Dv3Pite0.js",
    "e841015717acb7dc942b074f6ef7b5572fba9b090ab1f13bb76cf76da11225ae",
    [
      [
        "cacheOnly:!0,readOnly:!0,ref:t",
        "cacheOnly:!0,projectMaskAllowed:r.projectMaskAllowed,readOnly:!0,ref:t",
      ],
    ],
  ],
  [
    "vendor-collab.CdhSv1bF.js",
    "13e0f79bc087542f7dbb7bc6b889d6539fb5ecdbf6a3daa5a4f916855c3ba7cd",
    [
      [
        "export{I as _,Gu as a",
        "export{Yl as projectMaskDigest,I as _,Gu as a",
      ],
    ],
  ],
];

// Assemble all changes before registering the middleware. A different build
// must never receive just the editor controls or just the save hook.

/**
 * Prepare the browser modules and their import map.
 *
 * @param directory the directory containing browser assets.
 * @returns the Koa middleware.
 * @throws if the build or origin is unsupported.
 */
function clientMiddleware(directory = join(__dirname, "../../../app/assets")) {
  if (process.env.CDN_URL) {
    throw Error("Requires same-origin Outline assets");
  }
  const imports = {},
    assets = new Map();
  for (const [name, digest, changes] of variants) {
    let code = readFileSync(join(directory, name), "utf8");
    if (hash(code) !== digest) {
      throw Error(`Unsupported Outline module: ${name}`);
    }
    for (const [before, after] of changes) {
      if (code.split(before).length !== 2) {
        throw Error(`Unexpected editor module layout: ${name}`);
      }
      code = code.replace(before, () => after);
    }
    if (name === "Document.KBpvlQRq.js") {
      code += require("./save").saveCode();
    }
    const path = `/static/assets/project-view-${hash(code).slice(0, 20)}.js`;
    imports["/static/assets/" + name] = path;
    assets.set(path, code);
  }
  const map = JSON.stringify({ imports });
  return async (ctx, next) => {
    if (ctx.method !== "GET" && ctx.method !== "HEAD") {
      return next();
    }
    if (assets.has(ctx.path)) {
      ctx.set("Cache-Control", "public, max-age=31536000, immutable");
      ctx.set("X-Content-Type-Options", "nosniff");
      ctx.type = "application/javascript";
      ctx.body = assets.get(ctx.path);
      return;
    }
    await next();
    if (
      typeof ctx.body !== "string" ||
      ctx.type !== "text/html" ||
      !ctx.state.cspNonce ||
      !ctx.body.includes('<script type="module"') ||
      !ctx.body.includes("<head>")
    ) {
      return;
    }
    const tag = `<script type="importmap" nonce="${ctx.state.cspNonce}">${map}</script>`;
    ctx.body = ctx.body.replace("<head>", "<head>" + tag);
  };
}

/**
 * Register the import map before serving the first page.
 *
 * @returns nothing.
 */
function installClient() {
  const middleware = clientMiddleware();
  require("../../../server/routes").default.middleware.unshift(middleware);
}

module.exports = { installClient, clientMiddleware };

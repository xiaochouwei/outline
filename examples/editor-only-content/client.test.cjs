"use strict";

// Run from /opt/outline with node --experimental-vm-modules - < client.test.cjs
// or use OUTLINE_ASSETS for an unpacked 1.13.0 build. OUTLINE_LOCAL_HTTP=1
// fetches the currently running local app instead. No document is opened.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { createHash, webcrypto } = require("node:crypto");
const local = fs.existsSync(`${__dirname}/server/client.js`);
const { clientMiddleware } = require(
  local ? "./server/client" : "./build/plugins/project-view/server/client"
);
const directory = process.env.OUTLINE_ASSETS || "./build/app/assets";
const live = process.env.OUTLINE_LOCAL_HTTP === "1";
const origin = "http://localhost:3009";
const sha = (value) => createHash("sha256").update(value).digest("hex");

async function run() {
  if (!live && !fs.existsSync(directory)) {
    console.log(
      "Run in the Outline container or set OUTLINE_ASSETS or OUTLINE_LOCAL_HTTP=1."
    );
    return;
  }
  assert.ok(vm.SourceTextModule, "Use node --experimental-vm-modules");
  const middleware = live ? null : clientMiddleware(directory);
  const html = '<html><head><script type="module"></script></head></html>';
  async function request(url) {
    assert.ok(url === "/" || /^\/static\/assets\/[\w.-]+\.js$/.test(url), url);
    if (live) {
      const response = await fetch(origin + url, { redirect: "error" });
      assert.equal(response.status, 200, url);
      return {
        body: await response.text(),
        type: response.headers.get("content-type"),
        get: (key) => response.headers.get(key),
      };
    }
    const ctx = {
      method: "GET",
      path: url,
      state: { cspNonce: "local" },
      set(k, v) {
        this[k] = v;
      },
      get(k) {
        return this[k];
      },
    };
    await middleware(ctx, () => {
      ctx.type = url === "/" ? "text/html" : "application/javascript";
      ctx.body =
        url === "/"
          ? html
          : fs.readFileSync(path.join(directory, path.basename(url)), "utf8");
    });
    return ctx;
  }
  if (middleware) {
    const untrusted = {
      method: "GET",
      path: "/",
      type: "text/html",
      state: {},
      body: html,
    };
    await middleware(untrusted, async () => {});
    assert.equal(
      untrusted.body,
      html,
      "HTML without a CSP nonce must not be rewritten"
    );
  }
  const { body } = await request("/");
  const tag = body.match(
    /<script type="importmap" nonce="[^"]+">([^<]+)<\/script>/
  );
  assert.ok(
    tag && tag.index < body.indexOf('<script type="module"'),
    "Import map must precede the first module"
  );
  const { imports } = JSON.parse(tag[1]);
  const asset = (name) => "/static/assets/" + name;
  const documentAsset = asset("Document.KBpvlQRq.js");
  const collaboration = asset("vendor-collab.CdhSv1bF.js");

  // HTTP on the intranet has crypto.getRandomValues but no crypto.subtle.
  const context = vm.createContext({
    console,
    TextEncoder,
    TextDecoder,
    performance,
    setTimeout,
    clearTimeout,
    URL,
    URLSearchParams,
    crypto: { getRandomValues: webcrypto.getRandomValues.bind(webcrypto) },
  });
  const modules = new Map(),
    sources = new Map();
  function load(specifier, referrer = { identifier: origin + "/" }) {
    const url = new URL(specifier, referrer.identifier);
    assert.equal(url.origin, origin);
    const name = imports[url.pathname] || url.pathname;
    if (!modules.has(name)) {
      modules.set(
        name,
        request(name).then((response) => {
          assert.match(response.type, /javascript/);
          if (imports[url.pathname]) {
            assert.equal(
              name,
              asset("project-view-" + sha(response.body).slice(0, 20) + ".js")
            );
            assert.match(response.get("Cache-Control"), /immutable/);
            assert.equal(response.get("X-Content-Type-Options"), "nosniff");
            sources.set(url.pathname, response.body);
          }
          return new vm.SourceTextModule(response.body, {
            identifier: origin + name,
            context,
          });
        })
      );
    }
    return modules.get(name);
  }
  for (const name of Object.keys(imports)) {
    const module = await load(name);
    if (module.status === "unlinked") {
      await module.link(load);
    }
    assert.equal(module.status, "linked");
  }
  const doc = sources.get(documentAsset);
  assert.match(doc, /projectMaskAllowed:!!o\.update/);
  assert.match(doc, /multiplayer:ye&&.*?projectView/);
  assert.match(doc, /projectView\.save/);
  assert.doesNotMatch(
    doc,
    /ProjectReview|Reader preview|Publish to readers|projectView\.(preview|publish)/
  );
  assert.match(
    sources.get(asset("Document.CxzsaTY0.js")),
    /projectMaskAllowed/
  );
  assert.match(
    sources.get(asset("editor.NJcCttKa.js")),
    /projectMaskView\(this,Ge,Be,Re\)/
  );
  assert.match(
    sources.get(asset("extensions.CoOOXlxl.js")),
    /projectMask\(\)\.toolbar/
  );
  assert.match(
    sources.get(asset("MultiplayerEditor.Dv3Pite0.js")),
    /cacheOnly:!0,projectMaskAllowed:r.projectMaskAllowed/
  );
  const fallback = doc.match(
    /import\(["'`]\.\/vendor-collab\.[\w-]+\.js["'`]\)/
  )?.[0];
  assert.ok(fallback, "Missing intranet SHA-256 fallback");

  // Run the exact dynamic import from the patched document, resolving its
  // relative URL through the generated map and using the real vendor graph.
  const call = new vm.SourceTextModule(
    `export const digest = (await ${fallback}).projectMaskDigest`,
    {
      identifier: origin + imports[documentAsset],
      context,
      importModuleDynamically: async (specifier, referrer) => {
        const module = await load(specifier, referrer);
        assert.equal(module.identifier, origin + imports[collaboration]);
        await module.evaluate();
        return module;
      },
    }
  );
  await call.link(load);
  await call.evaluate();
  for (const text of [
    "",
    "example",
    "中文【仅编辑】例子【/仅编辑】✅",
    "A".repeat(511),
    "B".repeat(65536),
  ]) {
    const bytes = new TextEncoder().encode(text);
    assert.equal(
      Buffer.from(call.namespace.digest(bytes)).toString("hex"),
      sha(bytes)
    );
  }
  console.log(
    `PASS ${live ? "localhost HTTP" : "mounted assets"}, ${sources.size} patched modules, ${modules.size} linked modules, editor decorations and intranet digest fallback`
  );
}
run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});

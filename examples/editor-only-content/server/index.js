"use strict";
if (process.env.SENSITIVE_ENABLED === "true") {
  if (!globalThis[Symbol.for("outline.project-view.r2.preload")]) {
    if (require("node:cluster").isWorker) {
      process.nextTick(() => {
        throw Error("Global masking requires the r2 preload command");
      });
    }
    throw Error("Global masking requires the r2 preload command");
  }
  const Router = require("@koa/router");
  const {
    PluginManager,
    Hook,
  } = require("../../../server/utils/PluginManager");
  const router = new (Router.default || Router)();
  require("./global").install(router, require("../../../server/models"));
  require("./client").installClient();
  PluginManager.add({ type: Hook.API, value: router });
  globalThis[Symbol.for("outline.project-view.r2.ready")] = true;
}

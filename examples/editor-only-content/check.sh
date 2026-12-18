#!/bin/sh
# Run in an isolated, network-disabled Outline 1.13.0 container.
set -eu
cd /opt/outline
export NODE_ENV=test
export URL=http://localhost:3000 COLLABORATION_URL=http://localhost:3000
export REDIS_URL=redis://localhost:6379 DATABASE_URL=postgres://localhost:5432/test
SECRET_KEY=$(node -p 'require("node:crypto").randomBytes(32).toString("hex")')
UTILS_SECRET=$(node -p 'require("node:crypto").randomBytes(32).toString("hex")')
export SECRET_KEY UTILS_SECRET
example=build/plugins/project-view
SENSITIVE_ENABLED=true SENSITIVE_SCOPE=all node --require "./$example/server/preload.js" \
  -e 'console.log("PASS pinned server and browser modules")'
for spec in permissions editor column decorations save save-client client; do
  echo "Checking $spec"
  node --no-warnings --experimental-vm-modules - < "$example/$spec.test.cjs"
done
cd "$example"
node visibility.test.cjs

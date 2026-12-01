#!/usr/bin/env node
// Entry point installed as `hypeframe`. Checks the Node version before loading the bundle so old Node gets a clear
// message instead of a syntax error.
const [major, minor] = process.versions.node.split('.').map(Number);
if (major < 20 || (major === 20 && minor < 3)) {
  console.error(`hypeframe needs Node.js 20.3 or newer (this is ${process.versions.node}). https://nodejs.org`);
  process.exit(1);
}
await import('../dist/index.js');

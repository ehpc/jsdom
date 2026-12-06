"use strict";

const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const spawnSync = require("child_process").spawnSync;

process.argv = [process.execPath, __filename, "--__proto__.polluted=yes",
  "--constructor.prototype.polluted=yes", "-s", "living-html/cookie", "-v"];
const options = require("./runner-options").argv;
assert.strictEqual({}.polluted, undefined);
assert.strictEqual(options.suites, "living-html/cookie");
assert.strictEqual(options.verbose, true);

const root = fs.mkdtempSync(path.join(os.tmpdir(), "jsdom-mkdirp-"));
const nested = path.join(root, "one", "two");
const result = spawnSync(process.execPath, [require.resolve("mocha/node_modules/mkdirp/bin/cmd.js"), nested]);
assert.strictEqual(result.status, 0, String(result.stderr));
assert(fs.statSync(nested).isDirectory());
fs.rmdirSync(nested);
fs.rmdirSync(path.dirname(nested));
fs.rmdirSync(root);

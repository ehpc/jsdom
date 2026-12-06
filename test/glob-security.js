"use strict";

const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");

assert.strictEqual(require("mocha/node_modules/glob/package.json").version, "7.2.3");
assert.strictEqual(require("tap/node_modules/glob/package.json").version, "7.2.3");

const root = fs.mkdtempSync(path.join(os.tmpdir(), "jsdom-glob-"));
const target = path.join(root, "test.js");
fs.writeFileSync(target, "");

const mocha = require("mocha");
assert.strictEqual(mocha.utils.lookupFiles(target, ["js"], true), path.resolve(target));
assert.strictEqual(mocha.utils.lookupFiles(path.join(root, "*.js"), ["js"], false).length, 1);
assert.throws(() => mocha.utils.lookupFiles(path.join(root, "*.md"), ["js"], false), /cannot resolve path/);

const glob = require("mocha/node_modules/glob");
assert.strictEqual(glob.sync(path.join(root, "*.js")).length, 1);

fs.unlinkSync(target);
fs.rmdirSync(root);
console.log("Glob consumer proof passed");

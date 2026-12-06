"use strict";

const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");

const root = path.join(__dirname, "..", "node_modules");

// The patched glob chain (glob 7.2.3 requires minimatch ^3.1.1, which is >=
// the 3.1.4 fix for the ReDoS advisories); assert whichever layout npm chose.
assert.strictEqual(require("glob/package.json").version, "7.2.3");
["mocha", "tap"].forEach(pkg => {
  ["glob", "minimatch"].forEach(name => {
    const nested = path.join(root, pkg, "node_modules", name, "package.json");
    if (fs.existsSync(nested)) {
      assert.strictEqual(require(nested).version, name === "glob" ? "7.2.3" : "3.1.5",
        pkg + "/" + name + " must resolve to the patched version");
    }
  });
});

const target = fs.mkdtempSync(path.join(os.tmpdir(), "jsdom-glob-"));
const fixture = path.join(target, "test.js");
fs.writeFileSync(fixture, "");

const mocha = require("mocha");
assert.strictEqual(mocha.utils.lookupFiles(fixture, ["js"], true), path.resolve(fixture));
assert.strictEqual(mocha.utils.lookupFiles(path.join(target, "*.js"), ["js"], false).length, 1);
assert.throws(() => mocha.utils.lookupFiles(path.join(target, "*.md"), ["js"], false), /cannot resolve path/);

let glob;
try {
  glob = require("mocha/node_modules/glob");
} catch (err) {
  glob = require("glob");
}
assert.strictEqual(glob.sync(path.join(target, "*.js")).length, 1);

fs.unlinkSync(fixture);
fs.rmdirSync(target);
console.log("Glob consumer proof passed");

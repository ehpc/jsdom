"use strict";

const assert = require("assert");
const childProcess = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "jsdom-nodeunit-"));
const fixture = path.join(dir, "fixture.js");
const cli = require.resolve("nodeunit/bin/nodeunit");

function run(reporter, succeeds) {
  fs.writeFileSync(fixture, "exports.fixture = function (test) { test.ok(" + succeeds + ", 'fixture assertion'); test.done(); };\n");
  const result = childProcess.spawnSync(process.execPath, [cli, "--reporter", reporter, fixture], { encoding: "utf8" });
  assert.strictEqual(result.status, succeeds ? 0 : 1, result.stdout + result.stderr);
  assert(result.stdout.indexOf("fixture assertion") !== -1 || (reporter === "default" && succeeds), result.stdout);
  if (reporter === "tap") {
    assert(new RegExp(succeeds ? "(^|\\n)ok " : "(^|\\n)not ok ").test(result.stdout), result.stdout);
    assert.strictEqual((result.stdout.match(/(^|\n)(?:not )?ok /g) || []).length, 1, result.stdout);
  }
}

try {
  ["default", "tap"].forEach(reporter => {
    run(reporter, true);
    run(reporter, false);
  });
} finally {
  fs.unlinkSync(fixture);
  fs.rmdirSync(dir);
}
console.log("Nodeunit default and TAP reporter proofs passed");

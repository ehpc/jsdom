"use strict";

const assert = require("assert");
const childProcess = require("child_process");
const path = require("path");
const root = path.join(process.env.RUNNER_TEMP, "dependency-floor-proof", "node_modules");
const isNode6 = Number(process.versions.node.split(".")[0]) === 6;

function probe(code) {
  return childProcess.spawnSync(process.execPath, ["-e", code], { encoding: "utf8" });
}

const watcher = probe("require(" + JSON.stringify(path.join(root, "watchify")) + ")");
const braces = probe("require(" + JSON.stringify(path.join(root, "braces")) + ").expand('{1..2}')");
const decoder = probe("require(" + JSON.stringify(path.join(root, "decode-uri-component")) + ")");
const matcher = probe("require(" + JSON.stringify(path.join(root, "micromatch")) + ")");
if (isNode6) {
  [watcher, braces, matcher, decoder].forEach(result => assert.notStrictEqual(result.status, 0, result.stderr));
  assert(/promisify|Unexpected token|SyntaxError/.test(watcher.stderr), watcher.stderr);
  assert(/Unexpected token|SyntaxError/.test(braces.stderr), braces.stderr);
  assert(/Unexpected token|SyntaxError/.test(matcher.stderr), matcher.stderr);
  assert(/Unexpected token|SyntaxError/.test(decoder.stderr), decoder.stderr);
  console.log("Node 6 rejects watchify 4, braces 3, micromatch 4 and the ESM decoder");
} else {
  [watcher, braces, matcher, decoder].forEach(result => assert.strictEqual(result.status, 0, result.stderr));
  console.log("Modern Node loads watchify 4, braces 3, micromatch 4 and the patched decoder");
}

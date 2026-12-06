"use strict";

const assert = require("assert");
const evaluate = require("../scripts/audit-accounting");

function sample() {
  return {
    report: {
      vulnerabilities: {
        glob: {
          name: "glob", severity: "moderate",
          via: [{ name: "glob", dependency: "glob", url: "https://github.com/advisories/GHSA-c6wh-w8c3-cv3g" }],
          nodes: ["node_modules/glob"]
        }
      },
      metadata: { vulnerabilities: { info: 0, low: 0, moderate: 1, high: 0, critical: 0, total: 1 } }
    },
    lock: { packages: { "node_modules/glob": { dev: true } } }
  };
}

let data = sample();
assert.strictEqual(evaluate(data.report, data.lock).glob, 1);
data = sample();
data.lock.packages["node_modules/glob"].dev = false;
assert.throws(() => evaluate(data.report, data.lock), /Runtime/);
data = sample();
data.lock.packages["node_modules/glob"].link = true;
assert.throws(() => evaluate(data.report, data.lock), /unresolved/);
data = sample();
data.report.vulnerabilities.glob.via[0].url = "https://github.com/advisories/GHSA-aaaa-bbbb-cccc";
assert.throws(() => evaluate(data.report, data.lock), /Unaccounted identity/);
data = sample();
data.report.vulnerabilities.glob.nodes.push("node_modules/new-parent/node_modules/glob");
assert.throws(() => evaluate(data.report, data.lock), /Unaccounted dependency path/);
data = sample();
data.report.vulnerabilities.glob.severity = "high";
assert.throws(() => evaluate(data.report, data.lock), /Unaccounted finding/);
data = sample();
data.report.vulnerabilities.unexpected = data.report.vulnerabilities.glob;
assert.throws(() => evaluate(data.report, data.lock), /Unaccounted finding/);
data = sample();
data.report.metadata.vulnerabilities.total = 0;
assert.throws(() => evaluate(data.report, data.lock), /Inconsistent/);
data = sample();
data.report.vulnerabilities.glob.via = ["rimraf"];
assert.throws(() => evaluate(data.report, data.lock), /Missing transitive/);
data = sample();
data.report.vulnerabilities = {};
data.report.metadata.vulnerabilities.moderate = 0;
data.report.metadata.vulnerabilities.total = 0;
assert.deepStrictEqual(evaluate(data.report, data.lock), { watcher: 0, decoder: 0, glob: 0, elliptic: 0 });
console.log("Audit accounting acceptance and rejection proofs passed");

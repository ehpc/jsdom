"use strict";

const childProcess = require("child_process");
const fs = require("fs");

// Package severity, accepted dependency/advisory identities, and exact audited paths.
// See PR #1, "Remaining full-audit accounting", for risk and floor evidence.
const allowed = {
  anymatch: ["watcher", "moderate", ["micromatch"], ["node_modules/watchify/node_modules/anymatch"]],
  braces: ["watcher", "high", ["GHSA-grv7-fg5c-xmjg"], [
    "node_modules/micromatch/node_modules/braces", "node_modules/watchify/node_modules/braces"
  ]],
  chokidar: ["watcher", "high", ["anymatch", "braces", "readdirp"], ["node_modules/watchify/node_modules/chokidar"]],
  micromatch: ["watcher", "high", ["GHSA-952p-6rrq-rcjv", "braces"], ["node_modules/micromatch"]],
  readdirp: ["watcher", "moderate", ["micromatch"], ["node_modules/watchify/node_modules/readdirp"]],
  watchify: ["watcher", "high", ["anymatch", "browserify", "chokidar"], ["node_modules/watchify"]],
  "decode-uri-component": ["decoder", "high", ["GHSA-vcc3-ghjq-m6fr", "GHSA-qr28-fpjm-wq7f"],
    ["node_modules/decode-uri-component"]],
  "source-map-resolve": ["decoder", "high", ["decode-uri-component"], ["node_modules/source-map-resolve"]],
  browserify: ["glob", "moderate", ["glob"], [
    "node_modules/browserify", "node_modules/watchify/node_modules/browserify"
  ]],
  eslint: ["glob", "moderate", ["glob"], ["node_modules/eslint"]],
  "flat-cache": ["glob", "moderate", ["rimraf"], ["node_modules/flat-cache"]],
  glob: ["glob", "moderate", ["GHSA-c6wh-w8c3-cv3g"], ["node_modules/glob"]],
  karma: ["glob", "moderate", ["glob", "rimraf"], ["node_modules/karma"]],
  "karma-browserify": ["glob", "moderate", ["browserify", "karma"], ["node_modules/karma-browserify"]],
  mocha: ["glob", "moderate", ["glob"], ["node_modules/mocha"]],
  nodeunit: ["glob", "moderate", ["tap"], ["node_modules/nodeunit"]],
  rimraf: ["glob", "moderate", ["glob"], ["node_modules/karma/node_modules/rimraf", "node_modules/rimraf"]],
  shelljs: ["glob", "moderate", ["glob"], ["node_modules/shelljs"]],
  tap: ["glob", "moderate", ["glob"], ["node_modules/tap"]],
  "tap-mocha-reporter": ["glob", "moderate", ["glob"], ["node_modules/tap-mocha-reporter"]],
  elliptic: ["elliptic", "low", ["GHSA-848j-6mx2-7j84"], ["node_modules/elliptic"]],
  "browserify-sign": ["elliptic", "low", ["elliptic"], ["node_modules/browserify-sign"]],
  "create-ecdh": ["elliptic", "low", ["elliptic"], ["node_modules/create-ecdh"]],
  "crypto-browserify": ["elliptic", "low", ["browserify-sign", "create-ecdh"], ["node_modules/crypto-browserify"]]
};

function evaluate(report, lock) {
  if (!report || report.error || !report.vulnerabilities || !report.metadata || !report.metadata.vulnerabilities ||
      !lock || !lock.packages) {
    throw new Error("Invalid npm audit report or lockfile");
  }
  const counts = { watcher: 0, decoder: 0, glob: 0, elliptic: 0 };
  const severities = { info: 0, low: 0, moderate: 0, high: 0, critical: 0 };
  Object.keys(report.vulnerabilities).forEach(name => {
    const item = report.vulnerabilities[name];
    const rule = Object.prototype.hasOwnProperty.call(allowed, name) && allowed[name];
    if (!rule || !item || item.name !== name || item.severity !== rule[1] ||
        !Array.isArray(item.via) || item.via.length === 0 || !Array.isArray(item.nodes) || item.nodes.length === 0) {
      throw new Error("Unaccounted finding: " + name);
    }
    item.via.forEach(entry => {
      let identity;
      if (typeof entry === "string") {
        identity = entry;
        if (!Object.prototype.hasOwnProperty.call(report.vulnerabilities, identity)) {
          throw new Error("Missing transitive finding " + identity + " for " + name);
        }
      } else {
        if (!entry || entry.name !== name || entry.dependency !== name || typeof entry.url !== "string" ||
            !/^https:\/\/github\.com\/advisories\/GHSA-[a-z0-9]{4}-[a-z0-9]{4}-[a-z0-9]{4}$/.test(entry.url)) {
          throw new Error("Unrecognized advisory for " + name);
        }
        identity = entry.url.slice(entry.url.lastIndexOf("/") + 1);
      }
      if (rule[2].indexOf(identity) === -1) {
        throw new Error("Unaccounted identity " + identity + " for " + name);
      }
    });
    item.nodes.forEach(node => {
      const pkg = lock.packages[node];
      if (rule[3].indexOf(node) === -1) {
        throw new Error("Unaccounted dependency path: " + node);
      }
      if (!pkg || pkg.dev !== true || pkg.link) {
        throw new Error("Runtime or unresolved dependency path: " + node);
      }
    });
    counts[rule[0]]++;
    severities[item.severity]++;
  });
  const summary = report.metadata.vulnerabilities;
  const total = Object.keys(report.vulnerabilities).length;
  if (summary.total !== total || Object.keys(severities).some(level => summary[level] !== severities[level])) {
    throw new Error("Inconsistent npm audit totals");
  }
  return counts;
}

if (require.main === module) {
  try {
    const result = childProcess.spawnSync("npm", ["audit", "--json"], {
      encoding: "utf8", maxBuffer: 32 * 1024 * 1024
    });
    if (result.error || (result.status !== 0 && result.status !== 1)) {
      throw new Error("npm audit failed to produce a usable report: " +
        (result.error || result.stderr || result.status));
    }
    const report = JSON.parse(result.stdout);
    const counts = evaluate(report, JSON.parse(fs.readFileSync("package-lock.json", "utf8")));
    if ((result.status === 0) !== (report.metadata.vulnerabilities.total === 0)) {
      throw new Error("Unexpected npm audit exit status");
    }
    process.stdout.write("Accepted residual package findings (PR #1: Remaining full-audit accounting):\n");
    process.stdout.write("  watcher: " + counts.watcher +
      " — Node 6 incompatible fixes; trusted development patterns only\n");
    process.stdout.write("  decoder: " + counts.decoder + " — Node 6 incompatible fix; source maps opt-in\n");
    process.stdout.write("  glob: " + counts.glob + " — accepted development-tooling residual\n");
    process.stdout.write("  elliptic: " + counts.elliptic +
      " — no patched release; test bundles contain crypto, no production secrets\n");
  } catch (error) {
    process.stderr.write("Audit accounting failed: " + error.message + "\n");
    process.exitCode = 1;
  }
}

module.exports = evaluate;

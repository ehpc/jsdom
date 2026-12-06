#!/usr/bin/env node
"use strict";

require("colors");
const browserify = require("browserify");
const EventEmitter = require("events").EventEmitter;
const fs = require("fs");
const http = require("http");
const nodeunit = require("nodeunit");
const optimist = require("./runner-options");
const puppeteer = require("puppeteer-core");
const querystring = require("querystring");
const st = require("st");
const runnerDisplay = require("./browser-display");

optimist.usage("Run the jsdom test suite in a local browser")
  .describe("http-port", "port to run test server on")
  .describe("verbose-browser-console", "print browser console to stdout");
const argv = optimist.argv;
if (argv.help) {
  optimist.showHelp();
  process.exit();
}

const server = http.createServer(st({ path: process.cwd(), index: "index.html", cache: false }));
let browser;
let listening = false;
new Promise((resolve, reject) => {
  const bundle = browserify("./test/worker.js").bundle();
  const output = fs.createWriteStream("./test/worker-bundle.js");
  bundle.on("error", reject);
  output.on("error", reject);
  output.on("finish", resolve);
  bundle.pipe(output);
}).then(() => new Promise(resolve => {
  server.listen(argv["http-port"] || 0, "127.0.0.1", () => {
    listening = true;
    resolve();
  });
})).then(() => puppeteer.launch({
  executablePath: process.env.CHROME_BIN || "/usr/bin/google-chrome",
  headless: true,
  args: ["--no-sandbox", "--disable-background-networking"]
})).then(instance => {
  browser = instance;
  return browser.newPage();
}).then(page => {
  if (argv["verbose-browser-console"]) {
    page.on("console", message => console.log(message.text()));
  }
  const runner = new EventEmitter();
  let result;
  runnerDisplay(runner, argv, error => { result = !error; });
  function poll() {
    return page.evaluate(() => {
      if (!window._browserRunner) return [];
      return window._browserRunner.events.splice(0);
    }).then(events => {
      events.forEach(event => {
        switch (event.event) {
          case "testDone":
          case "moduleDone":
            runner.emit(event.event, event.detail[0], nodeunit.types.assertionList(event.detail[1].map(nodeunit.types.assertion)));
            break;
          case "log":
            runner.emit(event.event, nodeunit.types.assertion(event.detail[0]));
            break;
          case "done":
            runner.emit(event.event, nodeunit.types.assertionList(event.detail[0].map(nodeunit.types.assertion)));
            break;
          default:
            runner.emit.apply(runner, [event.event].concat(event.detail));
        }
      });
      if (result !== undefined) return result;
      return new Promise(resolve => setTimeout(resolve, 50)).then(poll);
    });
  }
  return page.goto("http://127.0.0.1:" + server.address().port + "/test/?" + querystring.stringify(argv)).then(poll);
}).then(passed => {
  if (!passed) process.exitCode = 1;
}).catch(error => {
  console.error(error);
  process.exitCode = 1;
}).then(() => browser ? browser.close() : undefined).then(() => {
  if (listening) return new Promise(resolve => server.close(resolve));
});

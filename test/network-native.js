"use strict";

const assert = require("assert");
const crypto = require("crypto");
const fs = require("fs");
const http = require("http");
const https = require("https");
const net = require("net");
const zlib = require("zlib");
const jsdom = require("../lib/jsdom");
const download = require("../lib/jsdom/browser/resource-loader").download;
const CookieJar = require("tough-cookie").CookieJar;
const nativeRequest = require("../lib/jsdom/http-request");

const servers = [];
let port;
let corsPort;
let securePort;
let proxyPort;
let calls = [];

function listen(server) {
  servers.push(server);
  return new Promise(resolve => server.listen(0, "127.0.0.1", () => resolve(server.address().port)));
}

function collect(client) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let response;
    client.on("response", res => { response = res; });
    client.on("data", chunk => chunks.push(chunk));
    client.on("error", reject);
    client.on("end", () => resolve({ response, body: Buffer.concat(chunks).toString() }));
  });
}

function resource(path, jar) {
  return new Promise((resolve, reject) => {
    download("http://127.0.0.1:" + port + path, {
      cookieJar: jar,
      userAgent: "integration",
      defaultEncoding: "UTF-8"
    }, (error, data, response) => error ? reject(error) : resolve({ data, response }));
  });
}

function xhr(window, path, options) {
  options = options || {};
  return new Promise(resolve => {
    const client = new window.XMLHttpRequest();
    const events = [];
    const uploadEvents = [];
    ["loadstart", "progress", "load", "error", "abort", "timeout", "loadend"].forEach(type => {
      client.upload.addEventListener(type, () => uploadEvents.push(type));
    });
    let aborted = false;
    ["loadstart", "progress", "load", "error", "abort", "timeout", "loadend"].forEach(type => {
      client.addEventListener(type, () => {
        events.push(type);
        if (type === "progress" && options.abort && !aborted) {
          aborted = true;
          client.abort();
        }
        if (type === "loadend") {
          resolve({ client, events, uploadEvents });
        }
      });
    });
    client.open(options.method || "GET", path, true, options.user, options.password);
    if (options.credentials) {
      client.withCredentials = true;
    }
    if (options.timeout) {
      client.timeout = options.timeout;
    }
    Object.keys(options.headers || {}).forEach(key => client.setRequestHeader(key, options.headers[key]));
    client.send(options.body);
  });
}

function handler(req, res) {
  const chunks = [];
  req.on("data", chunk => chunks.push(chunk));
  req.on("end", () => {
    const body = Buffer.concat(chunks);
    calls.push({ method: req.method, url: req.url, headers: req.headers, body });
    const cors = req.headers.origin;
    if (cors) {
      res.setHeader("Access-Control-Allow-Origin", cors);
      res.setHeader("Access-Control-Allow-Credentials", "true");
    }
    if (req.method === "OPTIONS") {
      res.setHeader("Access-Control-Allow-Methods", "PUT, POST");
      res.setHeader("Access-Control-Allow-Headers", req.url === "/cors-denied" ? "x-other" : "x-test");
      res.end();
    } else if (req.url === "/redirect") {
      res.writeHead(302, { Location: "/cookie", "Set-Cookie": "hop=one; Path=/" });
      res.end();
    } else if (req.url === "/cross-redirect") {
      res.writeHead(302, { Location: "http://127.0.0.1:" + corsPort + "/cookie" });
      res.end();
    } else if (/^\/redirect-(301|302|303|307|308)$/.test(req.url)) {
      res.writeHead(Number(req.url.slice(-3)), { Location: "/method" });
      res.end();
    } else if (req.url === "/method") {
      res.end(req.method + ":" + body.toString());
    } else if (req.url === "/cookie") {
      res.end(req.headers.cookie || "");
    } else if (req.url === "/gzip" || req.url === "/deflate") {
      const bytes = Buffer.from([0x63, 0x61, 0x66, 0xe9]);
      res.setHeader("Content-Type", "text/plain; charset=windows-1252");
      res.setHeader("Content-Encoding", req.url.slice(1));
      res.end(req.url === "/gzip" ? zlib.gzipSync(bytes) : zlib.deflateSync(bytes));
    } else if (req.url === "/auth" && !req.headers.authorization) {
      res.writeHead(401, { "WWW-Authenticate": "Basic realm=\"loopback\"" });
      res.end();
    } else if (req.url === "/auth") {
      res.end(req.headers.authorization);
    } else if (req.url === "/auth-digest" && !req.headers.authorization) {
      res.writeHead(401, { "WWW-Authenticate": "Digest realm=\"loopback\", nonce=\"nonce\", qop=\"auth\"" });
      res.end();
    } else if (req.url === "/auth-digest") {
      res.end(req.headers.authorization);
    } else if (req.url === "/slow") {
      res.writeHead(200, { "Content-Type": "text/plain" });
      res.write("first");
      setTimeout(() => res.end("second"), 100);
    } else if (req.url === "/timeout") {
      setTimeout(() => res.end("late"), 200);
    } else if (req.url === "/drop") {
      req.socket.destroy();
    } else if (req.url === "/multipart") {
      res.end(body.toString());
    } else {
      res.end("ok");
    }
  });
}

const plain = http.createServer(handler);
const corsServer = http.createServer(handler);
const secure = https.createServer({ key: fs.readFileSync(process.env.JSDOM_TEST_KEY),
  cert: fs.readFileSync(process.env.JSDOM_TEST_CERT) }, handler);
const proxy = http.createServer((req, res) => {
  calls.push({ method: "PROXY", url: req.url, headers: req.headers });
  const parsed = require("url").parse(req.url);
  const outgoing = http.request({ hostname: parsed.hostname, port: parsed.port, path: parsed.path,
    method: req.method, headers: req.headers }, upstream => {
    res.writeHead(upstream.statusCode, upstream.headers);
    upstream.pipe(res);
  });
  req.pipe(outgoing);
});
proxy.on("connect", (req, socket, head) => {
  calls.push({ method: "CONNECT", url: req.url, headers: req.headers });
  const pair = req.url.split(":");
  const upstream = net.connect(Number(pair[1]), pair[0], () => {
    socket.write("HTTP/1.1 200 Connection Established\r\n\r\n");
    if (head.length) {
      upstream.write(head);
    }
    socket.pipe(upstream);
    upstream.pipe(socket);
  });
});

Promise.all([listen(plain), listen(secure), listen(proxy), listen(corsServer)]).then(ports => {
  port = ports[0];
  securePort = ports[1];
  proxyPort = ports[2];
  corsPort = ports[3];
  const base = "http://127.0.0.1:" + port;
  const jar = new CookieJar();
  const doc = jsdom.jsdom("", { url: base + "/", cookieJar: jar });
  const window = doc.defaultView;
  window._virtualConsole.on("jsdomError", () => {});
  return resource("/redirect", jar).then(result => {
    assert.strictEqual(result.data, "hop=one");
    return resource("/gzip", jar);
  }).then(result => {
    assert.strictEqual(result.data, "café");
    return resource("/deflate", jar);
  }).then(result => {
    assert.strictEqual(result.data, "café");
    return [301, 302, 303, 307, 308].reduce((promise, status) => promise.then(() => {
      return collect(nativeRequest({ uri: base + "/redirect-" + status, method: "POST", body: "payload",
        followAllRedirects: true }))
        .then(response => {
          assert.strictEqual(response.body, status === 307 ? "POST:payload" : "GET:");
        });
    }), Promise.resolve());
  }).then(() => {
    return xhr(window, base + "/redirect");
  }).then(result => {
    assert.strictEqual(result.client.responseText, "hop=one");
    return xhr(window, base + "/cross-redirect", { credentials: true });
  }).then(result => {
    assert.strictEqual(result.client.responseText, "hop=one");
    return xhr(window, base + "/cross-redirect");
  }).then(result => {
    assert.strictEqual(result.client.responseText, "");
    return xhr(window, base + "/gzip");
  }).then(result => {
    assert.strictEqual(result.client.responseText, "café");
    return xhr(window, base + "/slow");
  }).then(result => {
    assert.strictEqual(result.client.responseText, "firstsecond");
    assert.strictEqual(result.events[0], "loadstart");
    assert.deepStrictEqual(result.events.slice(-2), ["load", "loadend"]);
    assert(result.events.filter(type => type === "progress").length >= 2);
    return xhr(window, base + "/slow", { abort: true });
  }).then(result => {
    assert(result.events.indexOf("abort") > result.events.indexOf("progress"));
    assert.deepStrictEqual(result.events.slice(-2), ["abort", "loadend"]);
    assert.strictEqual(result.client.readyState, 0);
    return xhr(window, base + "/drop", { timeout: 30 });
  }).then(result => {
    assert.deepStrictEqual(result.events.slice(-3), ["progress", "error", "loadend"]);
    return new Promise(resolve => setTimeout(resolve, 60)).then(() => {
      assert.strictEqual(result.client.readyState, 4);
      assert.deepStrictEqual(result.events.slice(-3), ["progress", "error", "loadend"]);
      return xhr(window, base + "/timeout", { timeout: 20 });
    });
  }).then(result => {
    assert.deepStrictEqual(result.events.slice(-3), ["progress", "timeout", "loadend"]);
    return xhr(window, base + "/auth", { user: "user", password: "pass" });
  }).then(result => {
    assert.strictEqual(result.client.responseText, "Basic dXNlcjpwYXNz");
    const auth = calls.filter(call => call.url === "/auth");
    assert.strictEqual(auth.length, 2);
    assert.strictEqual(auth[0].headers.authorization, undefined);
    return xhr(window, base + "/auth-digest", { user: "user", password: "pass" });
  }).then(result => {
    const authorization = result.client.responseText;
    const cnonce = /cnonce="([^"]+)"/.exec(authorization)[1];
    const hash = value => crypto.createHash("md5").update(value).digest("hex");
    const expected = hash(hash("user:loopback:pass") + ":nonce:00000001:" + cnonce + ":auth:" +
      hash("GET:/auth-digest"));
    assert(authorization.indexOf("response=\"" + expected + "\"") !== -1);
    const auth = calls.filter(call => call.url === "/auth-digest");
    assert.strictEqual(auth.length, 2);
    assert.strictEqual(auth[0].headers.authorization, undefined);
    const form = new window.FormData();
    form.append("field", "value");
    form.append("file", new window.Blob(["bytes"], { type: "text/plain" }), "file.txt");
    return xhr(window, base + "/multipart", { method: "POST", body: form });
  }).then(result => {
    const sent = calls.filter(call => call.url === "/multipart").pop();
    assert(/multipart\/form-data; boundary=/.test(sent.headers["content-type"]));
    assert.strictEqual(Number(sent.headers["content-length"]), sent.body.length);
    assert(result.client.responseText.indexOf("name=\"field\"") !== -1);
    assert(result.client.responseText.indexOf("filename=\"file.txt\"\r\nContent-Type: text/plain") !== -1);
    assert(result.client.responseText.indexOf("\r\n\r\nbytes\r\n") !== -1);
    assert.deepStrictEqual(result.uploadEvents, ["loadstart", "progress", "load", "loadend"]);
    return xhr(window, "http://127.0.0.1:" + corsPort + "/cookie", {
      method: "PUT", credentials: true, headers: { "X-Test": "yes" }, body: "hi"
    });
  }).then(result => {
    assert.strictEqual(result.client.status, 200);
    assert.strictEqual(result.client.responseText, "hop=one");
    assert(calls.some(call => call.method === "OPTIONS" && call.headers["access-control-request-method"] === "PUT"));
    return xhr(window, "http://127.0.0.1:" + corsPort + "/cookie");
  }).then(result => {
    assert.strictEqual(result.client.responseText, "");
    return xhr(window, "http://127.0.0.1:" + corsPort + "/cors-denied", {
      method: "PUT", headers: { "X-Test": "yes" }, body: "hi"
    });
  }).then(result => {
    assert.deepStrictEqual(result.events.slice(-2), ["error", "loadend"]);
    assert(!calls.some(call => call.url === "/cors-denied" && call.method === "PUT"));
    const environment = process.env;
    environment.http_proxy = "http://127.0.0.1:" + proxyPort;
    environment.https_proxy = environment.http_proxy;
    environment.HTTP_PROXY = environment.http_proxy;
    environment.HTTPS_PROXY = environment.https_proxy;
    environment.no_proxy = "";
    environment.NO_PROXY = "";
    return collect(nativeRequest({ uri: base + "/" }));
  }).then(result => {
    assert.strictEqual(result.body, "ok");
    assert(calls.some(call => call.method === "PROXY"));
    return collect(nativeRequest({ uri: "https://127.0.0.1:" + securePort + "/",
      agentOptions: { ca: fs.readFileSync(process.env.JSDOM_TEST_CERT), checkServerIdentity: () => undefined } }));
  }).then(result => {
    assert.strictEqual(result.body, "ok");
    assert(calls.some(call => call.method === "CONNECT"));
    window.close();
  });
}).then(() => {
  servers.forEach(server => server.close());
  console.log("Native network integration passed");
}, error => {
  servers.forEach(server => server.close());
  console.error(error.stack || error);
  process.exitCode = 1;
});

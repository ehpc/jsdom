"use strict";

const request = require("../http-request");
const EventEmitter = require("events").EventEmitter;
const crypto = require("crypto");
const fs = require("fs");
const URL = require("whatwg-url").URL;

const utils = require("../utils");
const xhrSymbols = require("./xmlhttprequest-symbols");

function getRequestHeader(requestHeaders, header) {
  const lcHeader = header.toLowerCase();
  const keys = Object.keys(requestHeaders);
  let n = keys.length;
  while (n--) {
    const key = keys[n];
    if (key.toLowerCase() === lcHeader) {
      return requestHeaders[key];
    }
  }
  return null;
}

const simpleMethods = new Set(["GET", "HEAD", "POST"]);
const simpleHeaders = new Set(["accept", "accept-language", "content-language", "content-type"]);

exports.getRequestHeader = getRequestHeader;
exports.simpleHeaders = simpleHeaders;

// return a "request" client object or an event emitter matching the same behaviour for unsupported protocols
// the callback should be called with a "request" response object or an event emitter matching the same behaviour too
exports.createClient = function createClient(xhr) {
  const flag = xhr[xhrSymbols.flag];
  const properties = xhr[xhrSymbols.properties];
  const urlObj = new URL(flag.uri);
  const uri = urlObj.href;
  const ucMethod = flag.method.toUpperCase();

  const requestManager = flag.requestManager;

  if (urlObj.protocol === "file:") {
    const response = new EventEmitter();
    response.statusCode = 200;
    response.rawHeaders = [];
    response.headers = {};
    response.request = { uri: urlObj };
    const filePath = urlObj.pathname
      .replace(/^file:\/\//, "")
      .replace(/^\/([a-z]):\//i, "$1:/")
      .replace(/%20/g, " ");

    const client = new EventEmitter();

    const readableStream = fs.createReadStream(filePath, { encoding: null });

    readableStream.on("data", chunk => {
      response.emit("data", chunk);
      client.emit("data", chunk);
    });

    readableStream.on("end", () => {
      response.emit("end");
      client.emit("end");
    });

    readableStream.on("error", err => {
      response.emit("error", err);
      client.emit("error", err);
    });

    client.abort = function () {
      readableStream.destroy();
      client.emit("abort");
    };

    if (requestManager) {
      const req = {
        abort() {
          properties.abortError = true;
          xhr.abort();
        }
      };
      requestManager.add(req);
      const rmReq = requestManager.remove.bind(requestManager, req);
      client.on("abort", rmReq);
      client.on("error", rmReq);
      client.on("end", rmReq);
    }

    process.nextTick(() => client.emit("response", response));

    return client;
  }

  if (urlObj.protocol === "data:") {
    const response = new EventEmitter();

    response.request = { uri: urlObj };

    const client = new EventEmitter();

    let buffer;
    if (ucMethod === "GET") {
      try {
        const dataUrlContent = utils.parseDataUrl(uri);
        buffer = dataUrlContent.buffer;
        response.statusCode = 200;
        response.rawHeaders = dataUrlContent.type ? ["Content-Type", dataUrlContent.type] : [];
        response.headers = dataUrlContent.type ? { "content-type": dataUrlContent.type } : {};
      } catch (err) {
        process.nextTick(() => client.emit("error", err));
        return client;
      }
    } else {
      buffer = new Buffer("");
      response.statusCode = 0;
      response.rawHeaders = {};
      response.headers = {};
    }

    client.abort = () => {
      // do nothing
    };

    process.nextTick(() => {
      client.emit("response", response);
      process.nextTick(() => {
        response.emit("data", buffer);
        client.emit("data", buffer);
        response.emit("end");
        client.emit("end");
      });
    });

    return client;
  }

  const requestHeaders = {};

  for (const header in flag.requestHeaders) {
    requestHeaders[header] = flag.requestHeaders[header];
  }

  if (!getRequestHeader(flag.requestHeaders, "referer")) {
    requestHeaders.Referer = flag.referrer;
  }
  if (!getRequestHeader(flag.requestHeaders, "user-agent")) {
    requestHeaders["User-Agent"] = flag.userAgent;
  }
  if (!getRequestHeader(flag.requestHeaders, "accept-language")) {
    requestHeaders["Accept-Language"] = "en";
  }
  if (!getRequestHeader(flag.requestHeaders, "accept")) {
    requestHeaders.Accept = "*/*";
  }

  const crossOrigin = flag.origin !== urlObj.origin;
  if (crossOrigin) {
    requestHeaders.Origin = flag.origin;
  }

  const options = {
    uri,
    method: flag.method,
    headers: requestHeaders,
    gzip: true,
    maxRedirects: 21,
    followAllRedirects: true,
    encoding: null,
    pool: flag.pool,
    agentOptions: flag.agentOptions,
    strictSSL: flag.strictSSL
  };
  if (flag.auth) {
    options.auth = {
      user: flag.auth.user || "",
      pass: flag.auth.pass || "",
      sendImmediately: false
    };
  }
  if (flag.cookieJar) {
    options.jar = flag.cookieJar;
    if (!flag.withCredentials) {
      options.cookieAllowed = target => new URL(target).origin === flag.origin;
    }
  }

  if (flag.proxy) {
    options.proxy = flag.proxy;
  }

  const body = flag.body;
  const hasBody = body !== undefined &&
    body !== null &&
    body !== "" &&
    !(ucMethod === "HEAD" || ucMethod === "GET");

  if (hasBody && !flag.formData) {
    options.body = body;
  }

  if (hasBody && !flag.formData && !getRequestHeader(flag.requestHeaders, "content-type")) {
    requestHeaders["Content-Type"] = "text/plain;charset=UTF-8";
  }

  if (hasBody && flag.formData) {
    const boundary = "--------------------------" + crypto.randomBytes(12).toString("hex");
    const parts = [];
    for (const entry of body) {
      const name = String(entry.name).replace(/["\r\n]/g, char => encodeURIComponent(char));
      const entryOptions = entry.options || {};
      let disposition = "Content-Disposition: form-data; name=\"" + name + "\"";
      if (entryOptions.filename !== undefined) {
        disposition += "; filename=\"" +
          String(entryOptions.filename).replace(/["\r\n]/g, char => encodeURIComponent(char)) + "\"";
      }
      let partHeaders = "--" + boundary + "\r\n" + disposition + "\r\n";
      if (entryOptions.contentType || Buffer.isBuffer(entry.value)) {
        partHeaders += "Content-Type: " + (entryOptions.contentType || "application/octet-stream") + "\r\n";
      }
      parts.push(new Buffer(partHeaders + "\r\n"));
      parts.push(Buffer.isBuffer(entry.value) ? entry.value : new Buffer(String(entry.value)));
      parts.push(new Buffer("\r\n"));
    }
    parts.push(new Buffer("--" + boundary + "--\r\n"));
    options.body = Buffer.concat(parts);
    requestHeaders["Content-Type"] = "multipart/form-data; boundary=" + boundary;
  }
  if (hasBody) {
    requestHeaders["Content-Length"] = Buffer.byteLength(options.body);
  }

  function doRequest() {
    return request(options);
  }

  let client;

  const nonSimpleHeaders = Object.keys(flag.requestHeaders).filter(header => {
    const lower = header.toLowerCase();
    if (!simpleHeaders.has(lower)) {
      return true;
    }
    if (lower === "content-type") {
      return !/^(application\/x-www-form-urlencoded|multipart\/form-data|text\/plain)(\s*;|$)/i
        .test(flag.requestHeaders[header]);
    }
    return false;
  });

  if (crossOrigin && (!simpleMethods.has(ucMethod) || nonSimpleHeaders.length > 0)) {
    client = new EventEmitter();

    const preflightRequestHeaders = {
      Origin: flag.origin,
      Referer: flag.referrer,
      "User-Agent": flag.userAgent,
      "Accept-Language": "en",
      Accept: "*/*"
    };

    preflightRequestHeaders["Access-Control-Request-Method"] = flag.method;
    if (nonSimpleHeaders.length > 0) {
      preflightRequestHeaders["Access-Control-Request-Headers"] = nonSimpleHeaders.join(", ");
    }

    flag.preflight = true;

    const preflightOptions = {
      uri,
      method: "OPTIONS",
      headers: preflightRequestHeaders,
      followRedirect: false,
      encoding: null,
      pool: flag.pool,
      agentOptions: flag.agentOptions,
      strictSSL: flag.strictSSL
    };

    if (flag.proxy) {
      preflightOptions.proxy = flag.proxy;
    }

    const preflightClient = request(preflightOptions);

    preflightClient.on("response", resp => {
      if (resp.statusCode >= 200 && resp.statusCode <= 299) {
        const allowOrigin = (resp.headers["access-control-allow-origin"] || "").trim();
        const allowCredentials = (resp.headers["access-control-allow-credentials"] || "").trim();
        const allowMethods = (resp.headers["access-control-allow-methods"] || "").toUpperCase().split(/\s*,\s*/);
        const allowHeaders = (resp.headers["access-control-allow-headers"] || "").toLowerCase().split(/\s*,\s*/);
        if ((allowOrigin !== flag.origin && (allowOrigin !== "*" || flag.withCredentials)) ||
            (flag.withCredentials && allowCredentials !== "true") ||
            (!simpleMethods.has(ucMethod) && allowMethods.indexOf(ucMethod) === -1) ||
            nonSimpleHeaders.some(header => allowHeaders.indexOf(header.toLowerCase()) === -1 &&
              (flag.withCredentials || allowHeaders.indexOf("*") === -1))) {
          client.emit("error", new Error("CORS preflight denied"));
          return;
        }
        const realClient = doRequest();
        realClient.on("response", res => client.emit("response", res));
        realClient.on("data", chunk => client.emit("data", chunk));
        realClient.on("end", () => client.emit("end"));
        realClient.on("abort", () => client.emit("abort"));
        realClient.on("request", req => {
          client.headers = realClient.headers;
          client.emit("request", req);
        });
        realClient.on("redirect", () => {
          client.response = realClient.response;
          client.emit("redirect");
        });
        realClient.on("error", err => client.emit("error", err));
        client.abort = () => {
          realClient.abort();
        };
      } else {
        client.emit("error", new Error("Response for preflight has invalid HTTP status code " + resp.statusCode));
      }
    });

    preflightClient.on("error", err => client.emit("error", err));

    client.abort = () => {
      preflightClient.abort();
    };
  } else {
    client = doRequest();
  }

  if (requestManager) {
    const req = {
      abort() {
        properties.abortError = true;
        xhr.abort();
      }
    };
    requestManager.add(req);
    const rmReq = requestManager.remove.bind(requestManager, req);
    client.on("abort", rmReq);
    client.on("error", rmReq);
    client.on("end", rmReq);
  }

  return client;
};



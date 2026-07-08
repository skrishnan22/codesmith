import { createRequire } from "node:module";
import { AsyncLocalStorage } from "node:async_hooks";
import { format } from "node:util";
import { local, sqlite } from "@flue/runtime/node";
import { Bash, InMemoryFs, admitDetachedWorkflow, assertWorkflowDefinition, bashFactoryToSessionEnv, configureFlueRuntime, createFlueContext, createInstrumentationOwner, createNodeAgentCoordinator, createNodeDispatchQueue, createRuntimeActivityGate, installDevLifecycleLogger, resolveModel, runWithInstrumentationOwner } from "@flue/runtime/internal";
import { defineAgent, defineWorkflow } from "@flue/runtime";
import * as v from "valibot";
import { Octokit } from "@octokit/rest";
import { z } from "zod";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { parse } from "yaml";
//#region \0rolldown/runtime.js
var __defProp = Object.defineProperty;
var __commonJSMin = (cb, mod) => () => (mod || (cb((mod = { exports: {} }).exports, mod), cb = null), mod.exports);
var __exportAll = (all, no_symbols) => {
	let target = {};
	for (var name in all) __defProp(target, name, {
		get: all[name],
		enumerable: true
	});
	if (!no_symbols) __defProp(target, Symbol.toStringTag, { value: "Module" });
	return target;
};
var __require = /* #__PURE__ */ (() => createRequire(import.meta.url))();
//#endregion
//#region node_modules/.pnpm/@hono+node-server@2.0.8_hono@4.12.27/node_modules/@hono/node-server/dist/constants-BXAKTxRC.cjs
var require_constants_BXAKTxRC = /* @__PURE__ */ __commonJSMin(((exports) => {
	var X_ALREADY_SENT = "x-hono-already-sent";
	Object.defineProperty(exports, "X_ALREADY_SENT", {
		enumerable: true,
		get: function() {
			return X_ALREADY_SENT;
		}
	});
}));
//#endregion
//#region node_modules/.pnpm/hono@4.12.27/node_modules/hono/dist/cjs/helper/websocket/index.js
var require_websocket = /* @__PURE__ */ __commonJSMin(((exports, module) => {
	var __defProp = Object.defineProperty;
	var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
	var __getOwnPropNames = Object.getOwnPropertyNames;
	var __hasOwnProp = Object.prototype.hasOwnProperty;
	var __export = (target, all) => {
		for (var name in all) __defProp(target, name, {
			get: all[name],
			enumerable: true
		});
	};
	var __copyProps = (to, from, except, desc) => {
		if (from && typeof from === "object" || typeof from === "function") {
			for (let key of __getOwnPropNames(from)) if (!__hasOwnProp.call(to, key) && key !== except) __defProp(to, key, {
				get: () => from[key],
				enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable
			});
		}
		return to;
	};
	var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);
	var websocket_exports = {};
	__export(websocket_exports, {
		WSContext: () => WSContext,
		createWSMessageEvent: () => createWSMessageEvent,
		defineWebSocketHelper: () => defineWebSocketHelper
	});
	module.exports = __toCommonJS(websocket_exports);
	var WSContext = class {
		#init;
		constructor(init) {
			this.#init = init;
			this.raw = init.raw;
			this.url = init.url ? new URL(init.url) : null;
			this.protocol = init.protocol ?? null;
		}
		send(source, options) {
			this.#init.send(source, options ?? {});
		}
		raw;
		binaryType = "arraybuffer";
		get readyState() {
			return this.#init.readyState;
		}
		url;
		protocol;
		close(code, reason) {
			this.#init.close(code, reason);
		}
	};
	var createWSMessageEvent = (source) => {
		return new MessageEvent("message", { data: source });
	};
	var defineWebSocketHelper = (handler) => {
		return ((...args) => {
			if (typeof args[0] === "function") {
				const [createEvents, options] = args;
				return async function upgradeWebSocket(c, next) {
					const result = await handler(c, await createEvents(c), options);
					if (result) return result;
					await next();
				};
			} else {
				const [c, events, options] = args;
				return (async () => {
					const upgraded = await handler(c, events, options);
					if (!upgraded) throw new Error("Failed to upgrade WebSocket");
					return upgraded;
				})();
			}
		});
	};
	0 && (module.exports = {
		WSContext,
		createWSMessageEvent,
		defineWebSocketHelper
	});
}));
//#endregion
//#region src/workflows/post-merge-learn.ts
var import_dist = (/* @__PURE__ */ __commonJSMin(((exports) => {
	Object.defineProperty(exports, Symbol.toStringTag, { value: "Module" });
	var require_constants = require_constants_BXAKTxRC();
	var node_http = __require("node:http");
	var node_http2 = __require("node:http2");
	var node_stream = __require("node:stream");
	var hono_ws = require_websocket();
	var RequestError = class extends Error {
		constructor(message, options) {
			super(message, options);
			this.name = "RequestError";
		}
	};
	var reValidRequestUrl = /^\/[!#$&-;=?-\[\]_a-z~]*$/;
	var reDotSegment = /\/\.\.?(?:[/?#]|$)/;
	var reValidHost = /^[a-z0-9._-]+(?::(?:[1-5]\d{3,4}|[6-9]\d{3}))?$/;
	var buildUrl = (scheme, host, incomingUrl) => {
		const url = `${scheme}://${host}${incomingUrl}`;
		if (!reValidHost.test(host)) {
			const urlObj = new URL(url);
			if (urlObj.hostname.length !== host.length && urlObj.hostname !== (host.includes(":") ? host.replace(/:\d+$/, "") : host).toLowerCase()) throw new RequestError("Invalid host header");
			return urlObj.href;
		} else if (incomingUrl.length === 0) return url + "/";
		else {
			if (incomingUrl.charCodeAt(0) !== 47) throw new RequestError("Invalid URL");
			if (!reValidRequestUrl.test(incomingUrl) || reDotSegment.test(incomingUrl)) return new URL(url).href;
			return url;
		}
	};
	var toRequestError = (e) => {
		if (e instanceof RequestError) return e;
		return new RequestError(e.message, { cause: e });
	};
	var GlobalRequest = global.Request;
	var Request$1 = class extends GlobalRequest {
		constructor(input, options) {
			if (typeof input === "object" && getRequestCache in input) {
				const hasReplacementBody = options !== void 0 && "body" in options && options.body != null;
				if (input[bodyConsumedDirectlyKey] && !hasReplacementBody) throw new TypeError("Cannot construct a Request with a Request object that has already been used.");
				input = input[getRequestCache]();
			}
			if (typeof (options?.body)?.getReader !== "undefined") options.duplex ??= "half";
			super(input, options);
		}
	};
	var newHeadersFromIncoming = (incoming) => {
		const headerRecord = [];
		const rawHeaders = incoming.rawHeaders;
		for (let i = 0, len = rawHeaders.length; i < len; i += 2) {
			const key = rawHeaders[i];
			if (key.charCodeAt(0) !== 58) headerRecord.push([key, rawHeaders[i + 1]]);
		}
		return new Headers(headerRecord);
	};
	var wrapBodyStream = Symbol("wrapBodyStream");
	var newRequestFromIncoming = (method, url, headers, incoming, abortController) => {
		const init = {
			method,
			headers,
			signal: abortController.signal
		};
		if (method === "TRACE") {
			init.method = "GET";
			const req = new Request$1(url, init);
			Object.defineProperty(req, "method", { get() {
				return "TRACE";
			} });
			return req;
		}
		if (!(method === "GET" || method === "HEAD")) if ("rawBody" in incoming && incoming.rawBody instanceof Buffer) init.body = new ReadableStream({ start(controller) {
			controller.enqueue(incoming.rawBody);
			controller.close();
		} });
		else if (incoming[wrapBodyStream]) {
			let reader;
			init.body = new ReadableStream({ async pull(controller) {
				try {
					reader ||= node_stream.Readable.toWeb(incoming).getReader();
					const { done, value } = await reader.read();
					if (done) controller.close();
					else controller.enqueue(value);
				} catch (error) {
					controller.error(error);
				}
			} });
		} else init.body = node_stream.Readable.toWeb(incoming);
		return new Request$1(url, init);
	};
	var getRequestCache = Symbol("getRequestCache");
	var requestCache = Symbol("requestCache");
	var incomingKey = Symbol("incomingKey");
	var urlKey = Symbol("urlKey");
	var methodKey = Symbol("methodKey");
	var headersKey = Symbol("headersKey");
	var abortControllerKey = Symbol("abortControllerKey");
	var getAbortController = Symbol("getAbortController");
	var abortRequest = Symbol("abortRequest");
	var bodyBufferKey = Symbol("bodyBuffer");
	var bodyReadPromiseKey = Symbol("bodyReadPromise");
	var bodyConsumedDirectlyKey = Symbol("bodyConsumedDirectly");
	var bodyLockReaderKey = Symbol("bodyLockReader");
	var abortReasonKey = Symbol("abortReason");
	var newBodyUnusableError = () => {
		return /* @__PURE__ */ new TypeError("Body is unusable");
	};
	var rejectBodyUnusable = () => {
		return Promise.reject(newBodyUnusableError());
	};
	var textDecoder = new TextDecoder();
	var consumeBodyDirectOnce = (request) => {
		if (request[bodyConsumedDirectlyKey]) return rejectBodyUnusable();
		request[bodyConsumedDirectlyKey] = true;
	};
	var toArrayBuffer = (buf) => {
		return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
	};
	var contentType = (request) => {
		return (request[headersKey] ||= newHeadersFromIncoming(request[incomingKey])).get("content-type") || "";
	};
	var methodTokenRegExp = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/;
	var normalizeIncomingMethod = (method) => {
		if (typeof method !== "string" || method.length === 0) return "GET";
		switch (method) {
			case "DELETE":
			case "GET":
			case "HEAD":
			case "OPTIONS":
			case "POST":
			case "PUT": return method;
		}
		const upper = method.toUpperCase();
		switch (upper) {
			case "DELETE":
			case "GET":
			case "HEAD":
			case "OPTIONS":
			case "POST":
			case "PUT": return upper;
			default: return method;
		}
	};
	var validateDirectReadMethod = (method) => {
		if (!methodTokenRegExp.test(method)) return /* @__PURE__ */ new TypeError(`'${method}' is not a valid HTTP method.`);
		const normalized = method.toUpperCase();
		if (normalized === "CONNECT" || normalized === "TRACK" || normalized === "TRACE" && method !== "TRACE") return /* @__PURE__ */ new TypeError(`'${method}' HTTP method is unsupported.`);
	};
	var readBodyWithFastPath = (request, method, fromBuffer) => {
		if (request[bodyConsumedDirectlyKey]) return rejectBodyUnusable();
		const methodName = request.method;
		if (methodName === "GET" || methodName === "HEAD") return request[getRequestCache]()[method]();
		const methodValidationError = validateDirectReadMethod(methodName);
		if (methodValidationError) return Promise.reject(methodValidationError);
		if (request[requestCache]) {
			if (methodName !== "TRACE") return request[requestCache][method]();
		}
		const alreadyUsedError = consumeBodyDirectOnce(request);
		if (alreadyUsedError) return alreadyUsedError;
		const raw = readRawBodyIfAvailable(request);
		if (raw) {
			const result = Promise.resolve(fromBuffer(raw, request));
			request[bodyBufferKey] = void 0;
			return result;
		}
		return readBodyDirect(request).then((buf) => {
			const result = fromBuffer(buf, request);
			request[bodyBufferKey] = void 0;
			return result;
		});
	};
	var readRawBodyIfAvailable = (request) => {
		const incoming = request[incomingKey];
		if ("rawBody" in incoming && incoming.rawBody instanceof Buffer) return incoming.rawBody;
	};
	var readBodyDirect = (request) => {
		if (request[bodyBufferKey]) return Promise.resolve(request[bodyBufferKey]);
		if (request[bodyReadPromiseKey]) return request[bodyReadPromiseKey];
		const incoming = request[incomingKey];
		if (node_stream.Readable.isDisturbed(incoming)) return rejectBodyUnusable();
		const promise = new Promise((resolve, reject) => {
			const chunks = [];
			let settled = false;
			const finish = (callback) => {
				if (settled) return;
				settled = true;
				cleanup();
				callback();
			};
			const onData = (chunk) => {
				chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
			};
			const onEnd = () => {
				finish(() => {
					const buffer = chunks.length === 1 ? chunks[0] : Buffer.concat(chunks);
					request[bodyBufferKey] = buffer;
					resolve(buffer);
				});
			};
			const onError = (error) => {
				finish(() => {
					reject(error);
				});
			};
			const onClose = () => {
				if (incoming.readableEnded) {
					onEnd();
					return;
				}
				finish(() => {
					if (incoming.errored) {
						reject(incoming.errored);
						return;
					}
					const reason = request[abortReasonKey];
					if (reason !== void 0) {
						reject(reason instanceof Error ? reason : new Error(String(reason)));
						return;
					}
					reject(/* @__PURE__ */ new Error("Client connection prematurely closed."));
				});
			};
			const cleanup = () => {
				incoming.off("data", onData);
				incoming.off("end", onEnd);
				incoming.off("error", onError);
				incoming.off("close", onClose);
				request[bodyReadPromiseKey] = void 0;
			};
			incoming.on("data", onData);
			incoming.on("end", onEnd);
			incoming.on("error", onError);
			incoming.on("close", onClose);
			queueMicrotask(() => {
				if (settled) return;
				if (incoming.readableEnded) onEnd();
				else if (incoming.errored) onError(incoming.errored);
				else if (incoming.destroyed) onClose();
			});
		});
		request[bodyReadPromiseKey] = promise;
		return promise;
	};
	var requestPrototype = {
		get method() {
			return this[methodKey];
		},
		get url() {
			return this[urlKey];
		},
		get headers() {
			return this[headersKey] ||= newHeadersFromIncoming(this[incomingKey]);
		},
		[abortRequest](reason) {
			if (this[abortReasonKey] === void 0) this[abortReasonKey] = reason;
			const abortController = this[abortControllerKey];
			if (abortController && !abortController.signal.aborted) abortController.abort(reason);
		},
		[getAbortController]() {
			this[abortControllerKey] ||= new AbortController();
			if (this[abortReasonKey] !== void 0 && !this[abortControllerKey].signal.aborted) this[abortControllerKey].abort(this[abortReasonKey]);
			return this[abortControllerKey];
		},
		[getRequestCache]() {
			const abortController = this[getAbortController]();
			if (this[requestCache]) return this[requestCache];
			const method = this.method;
			if (this[bodyConsumedDirectlyKey] && !(method === "GET" || method === "HEAD")) {
				this[bodyBufferKey] = void 0;
				const init = {
					method: method === "TRACE" ? "GET" : method,
					headers: this.headers,
					signal: abortController.signal
				};
				if (method !== "TRACE") {
					init.body = new ReadableStream({ start(c) {
						c.close();
					} });
					init.duplex = "half";
				}
				const req = new Request$1(this[urlKey], init);
				if (method === "TRACE") Object.defineProperty(req, "method", { get() {
					return "TRACE";
				} });
				return this[requestCache] = req;
			}
			return this[requestCache] = newRequestFromIncoming(this.method, this[urlKey], this.headers, this[incomingKey], abortController);
		},
		get body() {
			if (!this[bodyConsumedDirectlyKey]) return this[getRequestCache]().body;
			const request = this[getRequestCache]();
			if (!this[bodyLockReaderKey] && request.body) this[bodyLockReaderKey] = request.body.getReader();
			return request.body;
		},
		get bodyUsed() {
			if (this[bodyConsumedDirectlyKey]) return true;
			if (this[requestCache]) return this[requestCache].bodyUsed;
			return false;
		}
	};
	Object.defineProperty(requestPrototype, "signal", { get() {
		return this[getAbortController]().signal;
	} });
	[
		"cache",
		"credentials",
		"destination",
		"integrity",
		"mode",
		"redirect",
		"referrer",
		"referrerPolicy",
		"keepalive"
	].forEach((k) => {
		Object.defineProperty(requestPrototype, k, { get() {
			return this[getRequestCache]()[k];
		} });
	});
	["clone", "formData"].forEach((k) => {
		Object.defineProperty(requestPrototype, k, { value: function() {
			if (this[bodyConsumedDirectlyKey]) {
				if (k === "clone") throw newBodyUnusableError();
				return rejectBodyUnusable();
			}
			return this[getRequestCache]()[k]();
		} });
	});
	Object.defineProperty(requestPrototype, "text", { value: function() {
		return readBodyWithFastPath(this, "text", (buf) => textDecoder.decode(buf));
	} });
	Object.defineProperty(requestPrototype, "arrayBuffer", { value: function() {
		return readBodyWithFastPath(this, "arrayBuffer", (buf) => toArrayBuffer(buf));
	} });
	Object.defineProperty(requestPrototype, "blob", { value: function() {
		return readBodyWithFastPath(this, "blob", (buf, request) => {
			const type = contentType(request);
			return new Response(buf, type ? { headers: { "content-type": type } } : void 0).blob();
		});
	} });
	Object.defineProperty(requestPrototype, "json", { value: function() {
		if (this[bodyConsumedDirectlyKey]) return rejectBodyUnusable();
		return this.text().then(JSON.parse);
	} });
	Object.defineProperty(requestPrototype, Symbol.for("nodejs.util.inspect.custom"), { value: function(depth, options, inspectFn) {
		return `Request (lightweight) ${inspectFn({
			method: this.method,
			url: this.url,
			headers: this.headers,
			nativeRequest: this[requestCache]
		}, {
			...options,
			depth: depth == null ? null : depth - 1
		})}`;
	} });
	Object.setPrototypeOf(requestPrototype, Request$1.prototype);
	var newRequest = (incoming, defaultHostname) => {
		const req = Object.create(requestPrototype);
		req[incomingKey] = incoming;
		req[methodKey] = normalizeIncomingMethod(incoming.method);
		const incomingUrl = incoming.url || "";
		if (incomingUrl[0] !== "/" && (incomingUrl.startsWith("http://") || incomingUrl.startsWith("https://"))) {
			if (incoming instanceof node_http2.Http2ServerRequest) throw new RequestError("Absolute URL for :path is not allowed in HTTP/2");
			try {
				req[urlKey] = new URL(incomingUrl).href;
			} catch (e) {
				throw new RequestError("Invalid absolute URL", { cause: e });
			}
			return req;
		}
		const host = (incoming instanceof node_http2.Http2ServerRequest ? incoming.authority : incoming.headers.host) || defaultHostname;
		if (!host) throw new RequestError("Missing host header");
		let scheme;
		if (incoming instanceof node_http2.Http2ServerRequest) {
			scheme = incoming.scheme;
			if (!(scheme === "http" || scheme === "https")) throw new RequestError("Unsupported scheme");
		} else scheme = incoming.socket && incoming.socket.encrypted ? "https" : "http";
		try {
			req[urlKey] = buildUrl(scheme, host, incomingUrl);
		} catch (e) {
			if (e instanceof RequestError) throw e;
			else throw new RequestError("Invalid URL", { cause: e });
		}
		return req;
	};
	var defaultContentType = "text/plain; charset=UTF-8";
	var responseCache = Symbol("responseCache");
	var getResponseCache = Symbol("getResponseCache");
	var cacheKey = Symbol("cache");
	var GlobalResponse = global.Response;
	var Response$1 = class Response$1 {
		#body;
		#init;
		[getResponseCache]() {
			const cache = this[cacheKey];
			const liveHeaders = cache && cache[2] instanceof Headers ? cache[2] : void 0;
			delete this[cacheKey];
			return this[responseCache] ||= new GlobalResponse(this.#body, liveHeaders ? {
				status: this.#init?.status,
				statusText: this.#init?.statusText,
				headers: liveHeaders
			} : this.#init);
		}
		constructor(body, init) {
			let headers;
			this.#body = body;
			if (init instanceof Response$1) {
				const cachedGlobalResponse = init[responseCache];
				if (cachedGlobalResponse) {
					this.#init = cachedGlobalResponse;
					this[getResponseCache]();
					return;
				} else {
					this.#init = init.#init;
					headers = new Headers(init.headers);
				}
			} else this.#init = init;
			if (body == null || typeof body === "string" || typeof body?.getReader !== "undefined" || body instanceof Blob || body instanceof Uint8Array) this[cacheKey] = [
				init?.status || 200,
				body ?? null,
				headers || init?.headers
			];
		}
		get headers() {
			const cache = this[cacheKey];
			if (cache) {
				if (!(cache[2] instanceof Headers)) cache[2] = new Headers(cache[2] || (cache[1] === null ? void 0 : { "content-type": defaultContentType }));
				return cache[2];
			}
			return this[getResponseCache]().headers;
		}
		get status() {
			return this[cacheKey]?.[0] ?? this[getResponseCache]().status;
		}
		get ok() {
			const status = this.status;
			return status >= 200 && status < 300;
		}
	};
	[
		"body",
		"bodyUsed",
		"redirected",
		"statusText",
		"trailers",
		"type",
		"url"
	].forEach((k) => {
		Object.defineProperty(Response$1.prototype, k, { get() {
			return this[getResponseCache]()[k];
		} });
	});
	[
		"arrayBuffer",
		"blob",
		"clone",
		"formData",
		"json",
		"text"
	].forEach((k) => {
		Object.defineProperty(Response$1.prototype, k, { value: function() {
			return this[getResponseCache]()[k]();
		} });
	});
	Object.defineProperty(Response$1.prototype, Symbol.for("nodejs.util.inspect.custom"), { value: function(depth, options, inspectFn) {
		return `Response (lightweight) ${inspectFn({
			status: this.status,
			headers: this.headers,
			ok: this.ok,
			nativeResponse: this[responseCache]
		}, {
			...options,
			depth: depth == null ? null : depth - 1
		})}`;
	} });
	Object.setPrototypeOf(Response$1, GlobalResponse);
	Object.setPrototypeOf(Response$1.prototype, GlobalResponse.prototype);
	var validRedirectUrl = /^https?:\/\/[!#-;=?-[\]_a-z~A-Z]+$/;
	var parseRedirectUrl = (url) => {
		if (url instanceof URL) return url.href;
		if (validRedirectUrl.test(url)) return url;
		return new URL(url).href;
	};
	var validRedirectStatuses = /* @__PURE__ */ new Set([
		301,
		302,
		303,
		307,
		308
	]);
	Object.defineProperty(Response$1, "redirect", {
		value: function redirect(url, status = 302) {
			if (!validRedirectStatuses.has(status)) throw new RangeError("Invalid status code");
			return new Response$1(null, {
				status,
				headers: { location: parseRedirectUrl(url) }
			});
		},
		writable: true,
		configurable: true
	});
	Object.defineProperty(Response$1, "json", {
		value: function json(data, init) {
			const body = JSON.stringify(data);
			if (body === void 0) throw new TypeError("The data is not JSON serializable");
			const initHeaders = init?.headers;
			let headers;
			if (initHeaders) {
				headers = new Headers(initHeaders);
				if (!headers.has("content-type")) headers.set("content-type", "application/json");
			} else headers = { "content-type": "application/json" };
			return new Response$1(body, {
				status: init?.status ?? 200,
				statusText: init?.statusText,
				headers
			});
		},
		writable: true,
		configurable: true
	});
	async function readWithoutBlocking(readPromise) {
		return Promise.race([readPromise, Promise.resolve().then(() => Promise.resolve(void 0))]);
	}
	function writeFromReadableStreamDefaultReader(reader, writable, currentReadPromise) {
		const cancel = (error) => {
			reader.cancel(error).catch(() => {});
		};
		writable.on("close", cancel);
		writable.on("error", cancel);
		(currentReadPromise ?? reader.read()).then(flow, handleStreamError);
		return reader.closed.finally(() => {
			writable.off("close", cancel);
			writable.off("error", cancel);
		});
		function handleStreamError(error) {
			if (error) writable.destroy(error);
		}
		function onDrain() {
			reader.read().then(flow, handleStreamError);
		}
		function flow({ done, value }) {
			try {
				if (done) writable.end();
				else if (!writable.write(value)) writable.once("drain", onDrain);
				else return reader.read().then(flow, handleStreamError);
			} catch (e) {
				handleStreamError(e);
			}
		}
	}
	function writeFromReadableStream(stream, writable) {
		if (stream.locked) throw new TypeError("ReadableStream is locked.");
		else if (writable.destroyed) return;
		return writeFromReadableStreamDefaultReader(stream.getReader(), writable);
	}
	var buildOutgoingHttpHeaders = (headers, defaultContentType) => {
		const res = {};
		if (!(headers instanceof Headers)) headers = new Headers(headers ?? void 0);
		if (headers.has("set-cookie")) {
			const cookies = [];
			for (const [k, v] of headers) if (k === "set-cookie") cookies.push(v);
			else res[k] = v;
			if (cookies.length > 0) res["set-cookie"] = cookies;
		} else for (const [k, v] of headers) res[k] = v;
		if (defaultContentType) res["content-type"] ??= defaultContentType;
		return res;
	};
	var outgoingEnded = Symbol("outgoingEnded");
	var incomingDraining = Symbol("incomingDraining");
	var DRAIN_TIMEOUT_MS = 500;
	var MAX_DRAIN_BYTES = 64 * 1024 * 1024;
	var drainIncoming = (incoming) => {
		const incomingWithDrainState = incoming;
		if (incoming.destroyed || incomingWithDrainState[incomingDraining]) return;
		incomingWithDrainState[incomingDraining] = true;
		if (incoming instanceof node_http2.Http2ServerRequest) {
			try {
				incoming.stream?.close?.(node_http2.constants.NGHTTP2_NO_ERROR);
			} catch {}
			return;
		}
		let bytesRead = 0;
		const cleanup = () => {
			clearTimeout(timer);
			incoming.off("data", onData);
			incoming.off("end", cleanup);
			incoming.off("error", cleanup);
		};
		const forceClose = () => {
			cleanup();
			const socket = incoming.socket;
			if (socket && !socket.destroyed) socket.destroySoon();
		};
		const timer = setTimeout(forceClose, DRAIN_TIMEOUT_MS);
		timer.unref?.();
		const onData = (chunk) => {
			bytesRead += chunk.length;
			if (bytesRead > MAX_DRAIN_BYTES) forceClose();
		};
		incoming.on("data", onData);
		incoming.on("end", cleanup);
		incoming.on("error", cleanup);
		incoming.resume();
	};
	var makeCloseHandler = (req, incoming, outgoing, needsBodyCleanup) => () => {
		if (incoming.errored) req[abortRequest](incoming.errored.toString());
		else if (!outgoing.writableFinished) req[abortRequest]("Client connection prematurely closed.");
		if (needsBodyCleanup && !incoming.readableEnded) setTimeout(() => {
			if (!incoming.readableEnded) setTimeout(() => {
				drainIncoming(incoming);
			});
		});
	};
	var isImmediateCacheableResponse = (res) => {
		if (!(cacheKey in res)) return false;
		const body = res[cacheKey][1];
		return body === null || typeof body === "string" || body instanceof Uint8Array;
	};
	var handleRequestError = () => new Response(null, { status: 400 });
	var handleFetchError = (e) => new Response(null, { status: e instanceof Error && (e.name === "TimeoutError" || e.constructor.name === "TimeoutError") ? 504 : 500 });
	var handleResponseError = (e, outgoing) => {
		const err = e instanceof Error ? e : new Error("unknown error", { cause: e });
		if (err.code === "ERR_STREAM_PREMATURE_CLOSE") console.info("The user aborted a request.");
		else {
			console.error(e);
			if (!outgoing.headersSent) outgoing.writeHead(500, { "Content-Type": "text/plain" });
			outgoing.end(`Error: ${err.message}`);
			outgoing.destroy(err);
		}
	};
	var flushHeaders = (outgoing) => {
		if ("flushHeaders" in outgoing && outgoing.writable) outgoing.flushHeaders();
	};
	var responseViaCache = async (res, outgoing) => {
		let [status, body, header] = res[cacheKey];
		if (!header) {
			if (body === null) {
				outgoing.writeHead(status);
				outgoing.end();
			} else if (typeof body === "string") {
				outgoing.writeHead(status, {
					"Content-Type": defaultContentType,
					"Content-Length": Buffer.byteLength(body)
				});
				outgoing.end(body);
			} else if (body instanceof Uint8Array) {
				outgoing.writeHead(status, {
					"Content-Type": defaultContentType,
					"Content-Length": body.byteLength
				});
				outgoing.end(body);
			} else if (body instanceof Blob) {
				outgoing.writeHead(status, {
					"Content-Type": defaultContentType,
					"Content-Length": body.size
				});
				outgoing.end(new Uint8Array(await body.arrayBuffer()));
			} else {
				outgoing.writeHead(status, { "Content-Type": defaultContentType });
				flushHeaders(outgoing);
				await writeFromReadableStream(body, outgoing)?.catch((e) => handleResponseError(e, outgoing));
			}
			outgoing[outgoingEnded]?.();
			return;
		}
		let hasContentLength = false;
		if (header instanceof Headers) {
			hasContentLength = header.has("content-length");
			header = buildOutgoingHttpHeaders(header, body === null ? void 0 : defaultContentType);
		} else if (Array.isArray(header)) {
			const headerObj = new Headers(header);
			hasContentLength = headerObj.has("content-length");
			header = buildOutgoingHttpHeaders(headerObj, body === null ? void 0 : defaultContentType);
		} else for (const key in header) if (key.length === 14 && key.toLowerCase() === "content-length") {
			hasContentLength = true;
			break;
		}
		if (!hasContentLength) {
			if (typeof body === "string") header["Content-Length"] = Buffer.byteLength(body);
			else if (body instanceof Uint8Array) header["Content-Length"] = body.byteLength;
			else if (body instanceof Blob) header["Content-Length"] = body.size;
		}
		outgoing.writeHead(status, header);
		if (body == null) outgoing.end();
		else if (typeof body === "string" || body instanceof Uint8Array) outgoing.end(body);
		else if (body instanceof Blob) outgoing.end(new Uint8Array(await body.arrayBuffer()));
		else {
			flushHeaders(outgoing);
			await writeFromReadableStream(body, outgoing)?.catch((e) => handleResponseError(e, outgoing));
		}
		outgoing[outgoingEnded]?.();
	};
	var isPromise = (res) => typeof res.then === "function";
	var responseViaResponseObject = async (res, outgoing, options = {}) => {
		if (isPromise(res)) if (options.errorHandler) try {
			res = await res;
		} catch (err) {
			const errRes = await options.errorHandler(err);
			if (!errRes) return;
			res = errRes;
		}
		else res = await res.catch(handleFetchError);
		if (cacheKey in res) return responseViaCache(res, outgoing);
		const resHeaderRecord = buildOutgoingHttpHeaders(res.headers, res.body === null ? void 0 : defaultContentType);
		if (res.body) {
			const reader = res.body.getReader();
			const values = [];
			let done = false;
			let currentReadPromise = void 0;
			if (resHeaderRecord["transfer-encoding"] !== "chunked") {
				let maxReadCount = 2;
				for (let i = 0; i < maxReadCount; i++) {
					currentReadPromise ||= reader.read();
					const chunk = await readWithoutBlocking(currentReadPromise).catch((e) => {
						console.error(e);
						done = true;
					});
					if (!chunk) {
						if (i === 1) {
							await new Promise((resolve) => setTimeout(resolve));
							maxReadCount = 3;
							continue;
						}
						break;
					}
					currentReadPromise = void 0;
					if (chunk.value) values.push(chunk.value);
					if (chunk.done) {
						done = true;
						break;
					}
				}
				if (done && !("content-length" in resHeaderRecord)) resHeaderRecord["content-length"] = values.reduce((acc, value) => acc + value.length, 0);
			}
			outgoing.writeHead(res.status, resHeaderRecord);
			values.forEach((value) => {
				outgoing.write(value);
			});
			if (done) outgoing.end();
			else {
				if (values.length === 0) flushHeaders(outgoing);
				await writeFromReadableStreamDefaultReader(reader, outgoing, currentReadPromise);
			}
		} else if (resHeaderRecord[require_constants.X_ALREADY_SENT]) {} else {
			outgoing.writeHead(res.status, resHeaderRecord);
			outgoing.end();
		}
		outgoing[outgoingEnded]?.();
	};
	var getRequestListener = (fetchCallback, options = {}) => {
		const autoCleanupIncoming = options.autoCleanupIncoming ?? true;
		if (options.overrideGlobalObjects !== false && global.Request !== Request$1) {
			Object.defineProperty(global, "Request", { value: Request$1 });
			Object.defineProperty(global, "Response", { value: Response$1 });
		}
		return async (incoming, outgoing) => {
			let res, req;
			let needsBodyCleanup = false;
			let closeHandlerAttached = false;
			const ensureCloseHandler = () => {
				if (!req || closeHandlerAttached) return;
				closeHandlerAttached = true;
				outgoing.on("close", makeCloseHandler(req, incoming, outgoing, needsBodyCleanup));
			};
			try {
				req = newRequest(incoming, options.hostname);
				needsBodyCleanup = autoCleanupIncoming && !(incoming.method === "GET" || incoming.method === "HEAD");
				if (needsBodyCleanup) {
					incoming[wrapBodyStream] = true;
					if (incoming instanceof node_http2.Http2ServerRequest) outgoing[outgoingEnded] = () => {
						if (!incoming.readableEnded) setTimeout(() => {
							if (!incoming.readableEnded) setTimeout(() => {
								incoming.destroy();
								outgoing.destroy();
							});
						});
					};
				}
				res = fetchCallback(req, {
					incoming,
					outgoing
				});
				if (!isPromise(res) && isImmediateCacheableResponse(res)) {
					if (needsBodyCleanup && !incoming.readableEnded) outgoing.once("finish", () => {
						if (!incoming.readableEnded) drainIncoming(incoming);
					});
					return responseViaCache(res, outgoing);
				}
				ensureCloseHandler();
			} catch (e) {
				if (!res) if (options.errorHandler) {
					ensureCloseHandler();
					res = await options.errorHandler(req ? e : toRequestError(e));
					if (!res) return;
				} else if (!req) res = handleRequestError();
				else res = handleFetchError(e);
				else return handleResponseError(e, outgoing);
			}
			try {
				return await responseViaResponseObject(res, outgoing, options);
			} catch (e) {
				return handleResponseError(e, outgoing);
			}
		};
	};
	/**
	* @link https://developer.mozilla.org/en-US/docs/Web/API/CloseEvent
	*/
	var CloseEvent = globalThis.CloseEvent ?? class extends Event {
		#eventInitDict;
		constructor(type, eventInitDict = {}) {
			super(type, eventInitDict);
			this.#eventInitDict = eventInitDict;
		}
		get wasClean() {
			return this.#eventInitDict.wasClean ?? false;
		}
		get code() {
			return this.#eventInitDict.code ?? 0;
		}
		get reason() {
			return this.#eventInitDict.reason ?? "";
		}
	};
	var generateConnectionSymbol = () => Symbol("connection");
	var CONNECTION_SYMBOL_KEY = Symbol("CONNECTION_SYMBOL_KEY");
	var WAIT_FOR_WEBSOCKET_SYMBOL = Symbol("WAIT_FOR_WEBSOCKET_SYMBOL");
	var responseHeadersToSkip = /* @__PURE__ */ new Set([
		"connection",
		"content-length",
		"keep-alive",
		"proxy-authenticate",
		"proxy-authorization",
		"te",
		"trailer",
		"transfer-encoding",
		"upgrade",
		"sec-websocket-accept",
		"sec-websocket-extensions",
		"sec-websocket-protocol"
	]);
	var appendResponseHeaders = (headers, responseHeaders) => {
		if (!responseHeaders) return;
		responseHeaders.forEach((value, key) => {
			if (responseHeadersToSkip.has(key.toLowerCase())) return;
			headers.push(`${key}: ${value}`);
		});
	};
	var rejectUpgradeRequest = (socket, status, responseHeaders) => {
		const responseLines = ["Connection: close", "Content-Length: 0"];
		appendResponseHeaders(responseLines, responseHeaders);
		socket.end(`HTTP/1.1 ${status.toString()} ${node_http.STATUS_CODES[status] ?? ""}\r\n${responseLines.join("\r\n")}\r\n\r
`);
	};
	var createUpgradeRequest = (request) => {
		const protocol = request.socket.encrypted ? "https" : "http";
		const url = new URL(request.url ?? "/", `${protocol}://${request.headers.host ?? "localhost"}`);
		const headers = new Headers();
		for (const key in request.headers) {
			const value = request.headers[key];
			if (!value) continue;
			headers.append(key, Array.isArray(value) ? value[0] : value);
		}
		return new Request(url, { headers });
	};
	var setupWebSocket = (options) => {
		const { server, fetchCallback, wss } = options;
		const waiterMap = /* @__PURE__ */ new Map();
		wss.on("connection", (ws, request) => {
			const waiter = waiterMap.get(request);
			if (waiter) {
				waiter.resolve(ws);
				waiterMap.delete(request);
			}
		});
		const waitForWebSocket = (request, connectionSymbol) => {
			return new Promise((resolve) => {
				waiterMap.set(request, {
					resolve,
					connectionSymbol
				});
			});
		};
		server.on("upgrade", async (request, socket, head) => {
			if (request.headers.upgrade?.toLowerCase() !== "websocket") return;
			const env = {
				incoming: request,
				outgoing: void 0,
				wss,
				[WAIT_FOR_WEBSOCKET_SYMBOL]: waitForWebSocket
			};
			let status = 400;
			let responseHeaders;
			try {
				const response = await fetchCallback(createUpgradeRequest(request), env);
				if (response instanceof Response) {
					status = response.status;
					responseHeaders = response.headers;
				}
			} catch {
				if (server.listenerCount("upgrade") === 1) rejectUpgradeRequest(socket, 500);
				return;
			}
			const waiter = waiterMap.get(request);
			if (!waiter || waiter.connectionSymbol !== env[CONNECTION_SYMBOL_KEY]) {
				waiterMap.delete(request);
				if (server.listenerCount("upgrade") === 1) rejectUpgradeRequest(socket, status, responseHeaders);
				return;
			}
			const addResponseHeaders = (headers) => {
				appendResponseHeaders(headers, responseHeaders);
			};
			wss.on("headers", addResponseHeaders);
			try {
				wss.handleUpgrade(request, socket, head, (ws) => {
					wss.emit("connection", ws, request);
				});
			} finally {
				wss.off("headers", addResponseHeaders);
			}
		});
		server.on("close", () => {
			wss.close();
		});
	};
	var upgradeWebSocket = (0, hono_ws.defineWebSocketHelper)(async (c, events, options) => {
		if (c.req.header("upgrade")?.toLowerCase() !== "websocket") return;
		const env = c.env;
		const waitForWebSocket = env[WAIT_FOR_WEBSOCKET_SYMBOL];
		if (!waitForWebSocket || !env.incoming) return new Response(null, { status: 500 });
		const connectionSymbol = generateConnectionSymbol();
		env[CONNECTION_SYMBOL_KEY] = connectionSymbol;
		(async () => {
			const ws = await waitForWebSocket(env.incoming, connectionSymbol);
			const messagesReceivedInStarting = [];
			const bufferMessage = (data, isBinary) => {
				messagesReceivedInStarting.push([data, isBinary]);
			};
			ws.on("message", bufferMessage);
			const ctx = {
				binaryType: "arraybuffer",
				close(code, reason) {
					ws.close(code, reason);
				},
				protocol: ws.protocol,
				raw: ws,
				get readyState() {
					return ws.readyState;
				},
				send(source, opts) {
					ws.send(source, { compress: opts?.compress });
				},
				url: new URL(c.req.url)
			};
			try {
				events?.onOpen?.(new Event("open"), ctx);
			} catch (e) {
				(options?.onError ?? console.error)(e);
			}
			const handleMessage = (data, isBinary) => {
				const datas = Array.isArray(data) ? data : [data];
				for (const data of datas) try {
					events?.onMessage?.(new MessageEvent("message", { data: isBinary ? data instanceof ArrayBuffer ? data : data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) : typeof data === "string" ? data : Buffer.from(data).toString("utf-8") }), ctx);
				} catch (e) {
					(options?.onError ?? console.error)(e);
				}
			};
			ws.off("message", bufferMessage);
			for (const message of messagesReceivedInStarting) handleMessage(...message);
			ws.on("message", (data, isBinary) => {
				handleMessage(data, isBinary);
			});
			ws.on("close", (code, reason) => {
				try {
					events?.onClose?.(new CloseEvent("close", {
						code,
						reason: reason.toString()
					}), ctx);
				} catch (e) {
					(options?.onError ?? console.error)(e);
				}
			});
			ws.on("error", (error) => {
				try {
					events?.onError?.(new ErrorEvent("error", { error }), ctx);
				} catch (e) {
					(options?.onError ?? console.error)(e);
				}
			});
		})();
		return new Response();
	});
	var createAdaptorServer = (options) => {
		const fetchCallback = options.fetch;
		const requestListener = getRequestListener(fetchCallback, {
			hostname: options.hostname,
			overrideGlobalObjects: options.overrideGlobalObjects,
			autoCleanupIncoming: options.autoCleanupIncoming
		});
		const server = (options.createServer || node_http.createServer)(options.serverOptions || {}, requestListener);
		if (options.websocket && options.websocket.server) {
			if (options.websocket.server.options.noServer !== true) throw new Error("WebSocket server must be created with { noServer: true } option");
			setupWebSocket({
				server,
				fetchCallback,
				wss: options.websocket.server
			});
		}
		return server;
	};
	var serve = (options, listeningListener) => {
		const server = createAdaptorServer(options);
		server.listen(options?.port ?? 3e3, options.hostname, () => {
			const serverInfo = server.address();
			listeningListener && listeningListener(serverInfo);
		});
		return server;
	};
	exports.RequestError = RequestError;
	exports.createAdaptorServer = createAdaptorServer;
	exports.getRequestListener = getRequestListener;
	exports.serve = serve;
	exports.upgradeWebSocket = upgradeWebSocket;
})))();
var post_merge_learn_exports = /* @__PURE__ */ __exportAll({ default: () => post_merge_learn_default });
var post_merge_learn_default = defineWorkflow({
	agent: defineAgent(() => ({
		model: process.env.AGENT_MODEL ?? "opencode/qwen/qwen3-coder",
		sandbox: local({ cwd: process.env.AGENT_WORKSPACE ?? process.cwd() })
	})),
	input: v.object({}),
	output: v.object({
		status: v.literal("stub"),
		workflow: v.literal("post-merge-learn")
	}),
	async run() {
		return {
			status: "stub",
			workflow: "post-merge-learn"
		};
	}
});
//#endregion
//#region src/lib/diff.ts
var HUNK_HEADER = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/;
function parseUnifiedDiff(source) {
	const files = [];
	let currentFile;
	let currentHunk;
	let oldLine = 0;
	let newLine = 0;
	for (const line of source.split("\n")) {
		if (line.startsWith("diff --git ")) {
			currentFile = void 0;
			currentHunk = void 0;
			continue;
		}
		if (line.startsWith("--- ")) {
			if (!currentFile) {
				currentFile = {
					path: "",
					hunks: []
				};
				files.push(currentFile);
			}
			currentFile.oldPath = cleanDiffPath(line.slice(4));
			continue;
		}
		if (line.startsWith("+++ ")) {
			if (!currentFile) {
				currentFile = {
					path: "",
					hunks: []
				};
				files.push(currentFile);
			}
			currentFile.path = cleanDiffPath(line.slice(4));
			continue;
		}
		const hunkMatch = line.match(HUNK_HEADER);
		if (hunkMatch && currentFile) {
			oldLine = Number(hunkMatch[1]);
			newLine = Number(hunkMatch[3]);
			currentHunk = {
				oldStart: oldLine,
				oldCount: Number(hunkMatch[2] ?? "1"),
				newStart: newLine,
				newCount: Number(hunkMatch[4] ?? "1"),
				lines: []
			};
			currentFile.hunks.push(currentHunk);
			continue;
		}
		if (!currentHunk) continue;
		if (line.startsWith("+") && !line.startsWith("+++")) {
			currentHunk.lines.push({
				type: "add",
				content: line.slice(1),
				newLine
			});
			newLine += 1;
			continue;
		}
		if (line.startsWith("-") && !line.startsWith("---")) {
			currentHunk.lines.push({
				type: "remove",
				content: line.slice(1),
				oldLine
			});
			oldLine += 1;
			continue;
		}
		if (line.startsWith(" ")) {
			currentHunk.lines.push({
				type: "context",
				content: line.slice(1),
				oldLine,
				newLine
			});
			oldLine += 1;
			newLine += 1;
		}
	}
	return { files: files.filter((file) => file.path !== "") };
}
function computePatchId(source) {
	const normalized = source.split("\n").map((line) => line.trimEnd()).join("\n").trimEnd();
	return createHash("sha256").update(normalized).digest("hex");
}
function cleanDiffPath(path) {
	const withoutPrefix = path.replace(/^a\//, "").replace(/^b\//, "");
	return withoutPrefix === "/dev/null" ? withoutPrefix : withoutPrefix;
}
//#endregion
//#region src/lib/detectors.ts
var TRUSTED_AUTHOR_ASSOCIATIONS = /* @__PURE__ */ new Set([
	"OWNER",
	"MEMBER",
	"COLLABORATOR"
]);
function isTrustedSource(pr, options) {
	const headRepo = pr.head?.repo?.full_name;
	const baseRepo = pr.base?.repo?.full_name;
	const login = pr.user?.login ?? "";
	const authorAssociation = pr.author_association ?? "";
	if (!headRepo || !baseRepo || headRepo !== baseRepo) return false;
	if (!TRUSTED_AUTHOR_ASSOCIATIONS.has(authorAssociation)) return false;
	if (isBotLogin(login) && !options.allowedBots.includes(login)) return false;
	return true;
}
function isBotLogin(login) {
	return login.endsWith("[bot]") || login.includes("bot");
}
function isDraftPR(pr) {
	return pr.draft === true;
}
function isPathExcluded(path, patterns) {
	return patterns.some((pattern) => matchesPathPattern(path, pattern));
}
function matchesPathPattern(path, pattern) {
	if (pattern.endsWith("/**")) return path.startsWith(pattern.slice(0, -3));
	if (pattern.startsWith("**/*.")) return path.endsWith(pattern.slice(4));
	if (pattern.includes("*")) {
		const escaped = pattern.split("*").map((part) => part.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join(".*");
		return new RegExp(`^${escaped}$`).test(path);
	}
	return path === pattern;
}
//#endregion
//#region src/lib/state.ts
var SUMMARY_START = "<!-- github-agent:v1:summary";
var SUMMARY_END = "-->";
function renderSummaryState(state) {
	return `${SUMMARY_START}\n${JSON.stringify(state)}\n${SUMMARY_END}`;
}
function parseSummaryState(markdown) {
	const start = markdown.indexOf(SUMMARY_START);
	if (start === -1) return null;
	const jsonStart = start + 28;
	const end = markdown.indexOf(SUMMARY_END, jsonStart);
	if (end === -1) return null;
	const rawJson = markdown.slice(jsonStart, end).trim();
	try {
		const parsed = JSON.parse(rawJson);
		if (typeof parsed.patchId !== "string") return null;
		if (typeof parsed.headSha !== "string") return null;
		if (typeof parsed.version !== "string") return null;
		return {
			patchId: parsed.patchId,
			headSha: parsed.headSha,
			version: parsed.version
		};
	} catch {
		return null;
	}
}
//#endregion
//#region src/lib/github.ts
var CommentBodySchema = z.object({ body: z.string().nullable().optional() });
var CommentWithIdSchema = z.object({
	id: z.number().int(),
	body: z.string().nullable().optional()
});
function fingerprintComment(input) {
	return `<!-- github-agent:v1:hash=${createHash("sha256").update(JSON.stringify(input)).digest("hex")} -->`;
}
async function fetchPullRequestDiff(github, input) {
	const response = await github.pulls.get({
		owner: input.owner,
		repo: input.repo,
		pull_number: input.pullNumber,
		mediaType: { format: "diff" }
	});
	if (typeof response.data !== "string") throw new Error("GitHub pull request diff response was not a string");
	return response.data;
}
async function getPreviousSummaryStateFromGitHub(github, input) {
	const comments = await listIssueComments(github, input);
	for (const comment of comments) {
		const body = CommentBodySchema.parse(comment).body;
		if (!body) continue;
		const state = parseSummaryState(body);
		if (state) return state;
	}
	return null;
}
function createGitHubReviewAdapter(github) {
	return {
		async createReview(payload) {
			await github.pulls.createReview(payload);
		},
		async upsertSummaryComment(payload) {
			const summaryComment = (await listIssueComments(github, {
				owner: payload.owner,
				repo: payload.repo,
				pullNumber: payload.issue_number
			})).map((comment) => CommentWithIdSchema.safeParse(comment)).filter((result) => result.success).map((result) => result.data).find((comment) => comment.body && parseSummaryState(comment.body));
			if (summaryComment) {
				await github.issues.updateComment({
					owner: payload.owner,
					repo: payload.repo,
					comment_id: summaryComment.id,
					body: payload.body
				});
				return;
			}
			await github.issues.createComment(payload);
		}
	};
}
async function listIssueComments(github, input) {
	const response = await github.issues.listComments({
		owner: input.owner,
		repo: input.repo,
		issue_number: input.pullNumber,
		per_page: 100
	});
	if (!Array.isArray(response.data)) throw new Error("GitHub issue comments response was not an array");
	return response.data;
}
//#endregion
//#region src/lib/precheck.ts
var JS_TS_EXTENSIONS = /* @__PURE__ */ new Set([
	".js",
	".jsx",
	".ts",
	".tsx"
]);
async function runJsPrecheck(input) {
	const files = input.files.filter(isJsOrTsFile);
	if (files.length === 0) return [];
	const checks = buildChecks(files, input.config);
	const findings = [];
	for (const check of checks) {
		const result = await input.shell(check.command, { cwd: input.workspace });
		if (result.exitCode === 0) continue;
		findings.push({
			target: { summaryOnly: true },
			severity: "error",
			title: `${check.name} failed`,
			body: formatToolOutput(result),
			confidence: 1,
			evidence: check.command,
			lens: check.lens
		});
	}
	return findings;
}
function buildChecks(files, config) {
	const checks = [];
	const quotedFiles = files.map(quoteShellArg).join(" ");
	if (config.review.precheck.js.eslint) checks.push({
		name: "eslint",
		command: `pnpm exec eslint -- ${quotedFiles}`,
		lens: "maintainability"
	});
	if (config.review.precheck.js.prettier) checks.push({
		name: "prettier",
		command: `pnpm exec prettier --check -- ${quotedFiles}`,
		lens: "maintainability"
	});
	if (config.review.precheck.js.tsc && files.some((file) => file.endsWith(".ts") || file.endsWith(".tsx"))) checks.push({
		name: "tsc",
		command: "pnpm exec tsc --noEmit",
		lens: "correctness"
	});
	if (config.review.precheck.js.semgrep) checks.push({
		name: "semgrep",
		command: `pnpm exec semgrep --config auto -- ${quotedFiles}`,
		lens: "security"
	});
	return checks;
}
function isJsOrTsFile(path) {
	for (const extension of JS_TS_EXTENSIONS) if (path.endsWith(extension)) return true;
	return false;
}
function quoteShellArg(value) {
	return `'${value.replaceAll("'", "'\\''")}'`;
}
function formatToolOutput(result) {
	return `${result.stderr}\n${result.stdout}`.trim() || `Command exited with status ${result.exitCode}.`;
}
//#endregion
//#region src/schemas.ts
var ReviewLensSchema = z.enum([
	"security",
	"correctness",
	"maintainability",
	"tests",
	"docs"
]);
var InlineTargetSchema = z.object({
	path: z.string(),
	line: z.number().int().min(1),
	side: z.enum(["LEFT", "RIGHT"]),
	startLine: z.number().int().min(1).optional(),
	startSide: z.enum(["LEFT", "RIGHT"]).optional()
});
var SummaryTargetSchema = z.object({
	summaryOnly: z.literal(true),
	path: z.string().optional()
});
var FindingSchema = z.object({
	target: z.union([InlineTargetSchema, SummaryTargetSchema]),
	severity: z.enum([
		"error",
		"warning",
		"info",
		"suggestion"
	]),
	title: z.string().min(1),
	body: z.string().min(1),
	confidence: z.number().min(0).max(1),
	evidence: z.string().min(1),
	lens: ReviewLensSchema,
	suggestion: z.string().optional()
});
var AgentConfigSchema = z.object({
	model: z.object({
		orchestrator: z.string(),
		judge: z.string(),
		perLens: z.object({
			security: z.string(),
			correctness: z.string(),
			maintainability: z.string(),
			tests: z.string(),
			docs: z.string()
		})
	}),
	providers: z.record(z.string(), z.object({
		baseUrl: z.string(),
		apiKeyEnv: z.string()
	})).optional(),
	review: z.object({
		enabled: z.boolean(),
		lenses: z.array(ReviewLensSchema),
		minConfidence: z.number().min(0).max(1),
		maxComments: z.number().int().min(0),
		maxConcurrentLensTasks: z.number().int().min(1),
		lensTimeoutMs: z.number().int().min(1),
		paths: z.object({
			include: z.array(z.string()),
			exclude: z.array(z.string())
		}),
		respectLinguistGenerated: z.boolean(),
		event: z.enum(["COMMENT", "REQUEST_CHANGES"]),
		judge: z.object({
			enabled: z.boolean(),
			failOpen: z.boolean()
		}),
		oversized: z.object({
			threshold: z.object({
				loc: z.number().int().min(1),
				files: z.number().int().min(1)
			}),
			strategy: z.literal("file-group")
		}),
		precheck: z.object({ js: z.object({
			eslint: z.boolean(),
			prettier: z.boolean(),
			tsc: z.boolean(),
			semgrep: z.boolean()
		}) })
	}),
	trust: z.object({
		trustedSource: z.literal("same-repo-collaborator"),
		runProjectToolsForUntrusted: z.boolean(),
		allowedBots: z.array(z.string())
	}),
	learning: z.object({
		enabled: z.boolean(),
		minSignalConfidence: z.number().min(0).max(1),
		maxProposals: z.number().int().min(0),
		scope: z.enum([
			"global",
			"path",
			"file"
		]),
		analyst: z.string(),
		prLabel: z.string(),
		allowUpdates: z.array(z.string())
	}),
	docs: z.object({
		include: z.array(z.string()),
		onlyIfDocInPR: z.boolean()
	})
});
//#endregion
//#region src/lib/config.ts
var DEFAULT_CONFIG = {
	model: {
		orchestrator: "opencode/moonshotai/kimi-k2",
		judge: "opencode/zai-org/glm-4.6",
		perLens: {
			security: "opencode/zai-org/glm-4.6",
			correctness: "opencode/zai-org/glm-4.6",
			maintainability: "opencode/moonshotai/kimi-k2",
			tests: "opencode/moonshotai/kimi-k2",
			docs: "opencode/moonshotai/kimi-k2"
		}
	},
	review: {
		enabled: true,
		lenses: [
			"security",
			"correctness",
			"maintainability",
			"tests",
			"docs"
		],
		minConfidence: .7,
		maxComments: 20,
		maxConcurrentLensTasks: 5,
		lensTimeoutMs: 18e4,
		paths: {
			include: ["**/*"],
			exclude: [
				"dist/**",
				"vendor/**",
				"**/*.snap",
				"**/__generated__/**"
			]
		},
		respectLinguistGenerated: true,
		event: "COMMENT",
		judge: {
			enabled: true,
			failOpen: false
		},
		oversized: {
			threshold: {
				loc: 800,
				files: 30
			},
			strategy: "file-group"
		},
		precheck: { js: {
			eslint: true,
			prettier: true,
			tsc: true,
			semgrep: false
		} }
	},
	trust: {
		trustedSource: "same-repo-collaborator",
		runProjectToolsForUntrusted: false,
		allowedBots: []
	},
	learning: {
		enabled: true,
		minSignalConfidence: .8,
		maxProposals: 10,
		scope: "path",
		analyst: "opencode/qwen/qwen3-coder",
		prLabel: "agent-learning",
		allowUpdates: [
			".agents/skills/**",
			"AGENTS.md",
			"CLAUDE.md"
		]
	},
	docs: {
		include: [
			"README.md",
			"docs/**/*.md",
			"AGENTS.md",
			"CLAUDE.md"
		],
		onlyIfDocInPR: false
	}
};
var ConfigOverrideSchema = z.object({
	model: z.object({
		orchestrator: z.string().optional(),
		judge: z.string().optional(),
		perLens: z.object({
			security: z.string().optional(),
			correctness: z.string().optional(),
			maintainability: z.string().optional(),
			tests: z.string().optional(),
			docs: z.string().optional()
		}).strict().optional()
	}).strict().optional(),
	providers: z.record(z.string(), z.object({
		baseUrl: z.string(),
		apiKeyEnv: z.string()
	})).optional(),
	review: z.object({
		enabled: z.boolean().optional(),
		lenses: z.array(ReviewLensSchema).optional(),
		minConfidence: z.number().min(0).max(1).optional(),
		maxComments: z.number().int().min(0).optional(),
		maxConcurrentLensTasks: z.number().int().min(1).optional(),
		lensTimeoutMs: z.number().int().min(1).optional(),
		paths: z.object({
			include: z.array(z.string()).optional(),
			exclude: z.array(z.string()).optional()
		}).strict().optional(),
		respectLinguistGenerated: z.boolean().optional(),
		event: z.enum(["COMMENT", "REQUEST_CHANGES"]).optional(),
		judge: z.object({
			enabled: z.boolean().optional(),
			failOpen: z.boolean().optional()
		}).strict().optional(),
		oversized: z.object({
			threshold: z.object({
				loc: z.number().int().min(1).optional(),
				files: z.number().int().min(1).optional()
			}).strict().optional(),
			strategy: z.literal("file-group").optional()
		}).strict().optional(),
		precheck: z.object({ js: z.object({
			eslint: z.boolean().optional(),
			prettier: z.boolean().optional(),
			tsc: z.boolean().optional(),
			semgrep: z.boolean().optional()
		}).strict().optional() }).strict().optional()
	}).strict().optional(),
	trust: z.object({
		trustedSource: z.literal("same-repo-collaborator").optional(),
		runProjectToolsForUntrusted: z.boolean().optional(),
		allowedBots: z.array(z.string()).optional()
	}).strict().optional(),
	learning: z.object({
		enabled: z.boolean().optional(),
		minSignalConfidence: z.number().min(0).max(1).optional(),
		maxProposals: z.number().int().min(0).optional(),
		scope: z.enum([
			"global",
			"path",
			"file"
		]).optional(),
		analyst: z.string().optional(),
		prLabel: z.string().optional(),
		allowUpdates: z.array(z.string()).optional()
	}).strict().optional(),
	docs: z.object({
		include: z.array(z.string()).optional(),
		onlyIfDocInPR: z.boolean().optional()
	}).strict().optional()
}).strict();
function loadConfigFromString(source) {
	const rawConfig = parse(source) ?? {};
	const override = ConfigOverrideSchema.parse(rawConfig);
	const config = AgentConfigSchema.parse(applyConfigOverride(DEFAULT_CONFIG, override));
	assertModelSeparation(config);
	return config;
}
function applyConfigOverride(base, override) {
	return {
		model: {
			orchestrator: override.model?.orchestrator ?? base.model.orchestrator,
			judge: override.model?.judge ?? base.model.judge,
			perLens: {
				security: override.model?.perLens?.security ?? base.model.perLens.security,
				correctness: override.model?.perLens?.correctness ?? base.model.perLens.correctness,
				maintainability: override.model?.perLens?.maintainability ?? base.model.perLens.maintainability,
				tests: override.model?.perLens?.tests ?? base.model.perLens.tests,
				docs: override.model?.perLens?.docs ?? base.model.perLens.docs
			}
		},
		...override.providers !== void 0 ? { providers: override.providers } : {},
		review: {
			enabled: override.review?.enabled ?? base.review.enabled,
			lenses: override.review?.lenses ?? base.review.lenses,
			minConfidence: override.review?.minConfidence ?? base.review.minConfidence,
			maxComments: override.review?.maxComments ?? base.review.maxComments,
			maxConcurrentLensTasks: override.review?.maxConcurrentLensTasks ?? base.review.maxConcurrentLensTasks,
			lensTimeoutMs: override.review?.lensTimeoutMs ?? base.review.lensTimeoutMs,
			paths: {
				include: override.review?.paths?.include ?? base.review.paths.include,
				exclude: override.review?.paths?.exclude ?? base.review.paths.exclude
			},
			respectLinguistGenerated: override.review?.respectLinguistGenerated ?? base.review.respectLinguistGenerated,
			event: override.review?.event ?? base.review.event,
			judge: {
				enabled: override.review?.judge?.enabled ?? base.review.judge.enabled,
				failOpen: override.review?.judge?.failOpen ?? base.review.judge.failOpen
			},
			oversized: {
				threshold: {
					loc: override.review?.oversized?.threshold?.loc ?? base.review.oversized.threshold.loc,
					files: override.review?.oversized?.threshold?.files ?? base.review.oversized.threshold.files
				},
				strategy: override.review?.oversized?.strategy ?? base.review.oversized.strategy
			},
			precheck: { js: {
				eslint: override.review?.precheck?.js?.eslint ?? base.review.precheck.js.eslint,
				prettier: override.review?.precheck?.js?.prettier ?? base.review.precheck.js.prettier,
				tsc: override.review?.precheck?.js?.tsc ?? base.review.precheck.js.tsc,
				semgrep: override.review?.precheck?.js?.semgrep ?? base.review.precheck.js.semgrep
			} }
		},
		trust: {
			trustedSource: override.trust?.trustedSource ?? base.trust.trustedSource,
			runProjectToolsForUntrusted: override.trust?.runProjectToolsForUntrusted ?? base.trust.runProjectToolsForUntrusted,
			allowedBots: override.trust?.allowedBots ?? base.trust.allowedBots
		},
		learning: {
			enabled: override.learning?.enabled ?? base.learning.enabled,
			minSignalConfidence: override.learning?.minSignalConfidence ?? base.learning.minSignalConfidence,
			maxProposals: override.learning?.maxProposals ?? base.learning.maxProposals,
			scope: override.learning?.scope ?? base.learning.scope,
			analyst: override.learning?.analyst ?? base.learning.analyst,
			prLabel: override.learning?.prLabel ?? base.learning.prLabel,
			allowUpdates: override.learning?.allowUpdates ?? base.learning.allowUpdates
		},
		docs: {
			include: override.docs?.include ?? base.docs.include,
			onlyIfDocInPR: override.docs?.onlyIfDocInPR ?? base.docs.onlyIfDocInPR
		}
	};
}
function assertModelSeparation(config) {
	if ((/* @__PURE__ */ new Set([
		config.model.orchestrator,
		config.model.judge,
		...Object.values(config.model.perLens)
	])).has(config.learning.analyst)) throw new Error("learning.analyst must differ from all reviewer and judge models");
}
//#endregion
//#region src/lib/tools.ts
async function readAgentConfig(workspace) {
	const configPath = join(workspace, ".github", "agent.yml");
	try {
		return loadConfigFromString(await readFile(configPath, "utf8"));
	} catch (error) {
		if (isNotFoundError(error)) return loadConfigFromString("");
		throw error;
	}
}
async function postReview(input) {
	const inlineComments = [];
	const summaryFindings = [];
	for (const finding of input.findings) {
		if ("summaryOnly" in finding.target || !isValidInlineTarget(input.parsedDiff, finding.target)) {
			summaryFindings.push(finding);
			continue;
		}
		inlineComments.push({
			path: finding.target.path,
			line: finding.target.line,
			side: finding.target.side,
			...finding.target.startLine ? { start_line: finding.target.startLine } : {},
			...finding.target.startSide ? { start_side: finding.target.startSide } : {},
			body: `${fingerprintComment({
				path: finding.target.path,
				line: finding.target.line,
				side: finding.target.side,
				lens: finding.lens,
				body: finding.body
			})}\n\n${formatFindingBody(finding)}`
		});
	}
	await input.github.createReview({
		owner: input.owner,
		repo: input.repo,
		pull_number: input.pullNumber,
		commit_id: input.commitId,
		event: input.event,
		body: renderReviewBody(input.findings),
		comments: inlineComments
	});
	await input.github.upsertSummaryComment({
		owner: input.owner,
		repo: input.repo,
		issue_number: input.pullNumber,
		body: renderSummaryComment(input.findings, summaryFindings, input.summaryState)
	});
}
function isValidInlineTarget(parsedDiff, target) {
	const file = parsedDiff.files.find((candidate) => candidate.path === target.path);
	if (!file) return false;
	return file.hunks.some((hunk) => hunk.lines.some((line) => {
		if (target.side === "RIGHT") return line.newLine === target.line && (line.type === "add" || line.type === "context");
		return line.oldLine === target.line && (line.type === "remove" || line.type === "context");
	}));
}
function renderReviewBody(findings) {
	return `GitHub Agent found ${findings.length} finding${findings.length === 1 ? "" : "s"}.`;
}
function renderSummaryComment(findings, summaryFindings, state) {
	const lines = [
		renderSummaryState(state),
		"",
		"## GitHub Agent Review Summary",
		"",
		`Total findings: ${findings.length}`,
		`Summary-only findings: ${summaryFindings.length}`
	];
	if (summaryFindings.length > 0) {
		lines.push("", "### Summary-only findings");
		for (const finding of summaryFindings) lines.push("", `- **${finding.title}** (${finding.lens}, ${finding.severity}): ${finding.body}`);
	}
	return lines.join("\n");
}
function formatFindingBody(finding) {
	const lines = [
		`**${finding.title}**`,
		"",
		finding.body
	];
	if (finding.suggestion) lines.push("", "```suggestion", finding.suggestion, "```");
	lines.push("", `Evidence: ${finding.evidence}`);
	return lines.join("\n");
}
function isNotFoundError(error) {
	return typeof error === "object" && error !== null && "code" in error && error.code === "ENOENT";
}
//#endregion
//#region src/schemas/dispatcher-valibot.ts
/** Valibot mirror of WorkflowInputSchema for Flue workflow registration. */
var WorkflowInputValibotSchema = v.object({
	eventName: v.string(),
	action: v.nullable(v.string()),
	mode: v.picklist([
		"auto",
		"review",
		"learn",
		"docs"
	]),
	repository: v.object({
		owner: v.string(),
		repo: v.string(),
		fullName: v.string()
	}),
	pullRequest: v.object({
		number: v.pipe(v.number(), v.integer(), v.minValue(1)),
		draft: v.boolean(),
		merged: v.boolean(),
		headSha: v.string(),
		baseSha: v.nullable(v.string()),
		headRepo: v.nullable(v.string()),
		baseRepo: v.nullable(v.string()),
		authorAssociation: v.nullable(v.string()),
		userLogin: v.nullable(v.string())
	}),
	workspace: v.string(),
	actionPath: v.string(),
	configPath: v.string()
});
//#endregion
//#region src/workflows/pr-review.ts
var pr_review_exports = /* @__PURE__ */ __exportAll({
	PrReviewInputSchema: () => PrReviewInputSchema,
	buildLensTaskPrompt: () => buildLensTaskPrompt,
	createCorrectnessReviewer: () => createCorrectnessReviewer,
	createDefaultPrReviewDeps: () => createDefaultPrReviewDeps,
	createJudgeReviewer: () => createJudgeReviewer,
	createLensReviewer: () => createLensReviewer,
	default: () => pr_review_default,
	runPrReview: () => runPrReview,
	runSingleLensReview: () => runSingleLensReview
});
var pr_review_default = defineWorkflow({
	agent: defineAgent(() => ({
		model: process.env.AGENT_MODEL ?? "opencode/moonshotai/kimi-k2",
		sandbox: local({ cwd: process.env.AGENT_WORKSPACE ?? process.cwd() })
	})),
	input: WorkflowInputValibotSchema,
	output: v.union([v.object({
		status: v.literal("posted"),
		findings: v.number()
	}), v.object({
		status: v.literal("skipped"),
		reason: v.string()
	})]),
	async run({ input, harness }) {
		const session = await harness.session();
		return await runPrReview(input, {
			...createDefaultPrReviewDeps({
				github: new Octokit({ auth: process.env.GH_TOKEN ?? process.env.GITHUB_TOKEN }),
				reviewLens: createLensReviewer(session),
				judgeFindings: createJudgeReviewer(session)
			}),
			runPrecheck: (precheckInput) => runJsPrecheck({
				...precheckInput,
				shell: (command, options) => harness.shell(command, options)
			}),
			hasModelCredentials: () => Boolean(process.env.OPENCODE_API_KEY)
		});
	}
});
function buildLensTaskPrompt(input) {
	return [
		`Review this PR through the ${input.lens} lens.`,
		"",
		"You have the Full PR diff below and read/grep/glob tool access rooted at AGENT_WORKSPACE.",
		"Do an impact sweep before emitting non-trivial findings: identify changed symbols, grep for callers/tests/docs/config, read the smallest relevant files, and cite impacted paths in evidence.",
		"",
		"Focus areas:",
		...input.focusAreas.map((focus) => `- ${focus}`),
		"",
		"Full PR diff:",
		input.diff
	].join("\n");
}
var PrReviewInputSchema = z.object({
	eventName: z.string(),
	action: z.string().nullable(),
	mode: z.enum([
		"auto",
		"review",
		"learn",
		"docs"
	]),
	repository: z.object({
		owner: z.string().min(1),
		repo: z.string().min(1),
		fullName: z.string().min(1)
	}),
	pullRequest: z.object({
		number: z.number().int().min(1),
		draft: z.boolean(),
		merged: z.boolean(),
		headSha: z.string().min(1),
		baseSha: z.string().nullable(),
		headRepo: z.string().nullable(),
		baseRepo: z.string().nullable(),
		authorAssociation: z.string().nullable(),
		userLogin: z.string().nullable()
	}),
	workspace: z.string().min(1),
	actionPath: z.string().min(1),
	configPath: z.string().min(1)
});
var CorrectnessReviewResultSchema = v.object({ findings: v.array(v.unknown()) });
async function runSingleLensReview(input) {
	const patchId = (input.computePatchId ?? computePatchId)(input.diff);
	if (input.previousState?.patchId === patchId) return {
		status: "skipped",
		reason: "identical-patch"
	};
	const parsedDiff = parseUnifiedDiff(input.diff);
	const lens = input.lens ?? "correctness";
	const prompt = buildLensTaskPrompt({
		lens,
		diff: input.diff,
		focusAreas: focusAreasForLens(lens)
	});
	const precheckFindings = input.precheckFindings ?? [];
	const judgedLensFindings = await judgeLensFindings(await input.reviewer(prompt), {
		diff: input.diff,
		...input.judge ? { judge: input.judge } : {}
	});
	const findings = selectPostableFindings(dedupeFindings([...precheckFindings, ...judgedLensFindings]), {
		minConfidence: input.minConfidence ?? 0,
		maxFindings: input.maxFindings ?? Number.POSITIVE_INFINITY
	});
	const summaryState = {
		patchId,
		headSha: input.commitId,
		version: "0.1.0"
	};
	await input.postReview({
		owner: input.owner,
		repo: input.repo,
		pullNumber: input.pullNumber,
		commitId: input.commitId,
		event: input.event,
		parsedDiff,
		findings,
		summaryState
	});
	return {
		status: "posted",
		findings: findings.length
	};
}
async function runReviewLenses(input) {
	return (await mapWithConcurrency(input.lenses, input.concurrency, async (lens) => {
		const prompt = buildLensTaskPrompt({
			lens,
			diff: input.diff,
			focusAreas: focusAreasForLens(lens)
		});
		return await input.reviewLens(lens, prompt, input.models[lens]);
	})).flat();
}
async function runPrReview(rawInput, deps) {
	const input = PrReviewInputSchema.parse(rawInput);
	if (isDraftPR(input.pullRequest)) return {
		status: "skipped",
		reason: "draft-pr"
	};
	const config = await deps.loadConfig(input.workspace);
	if (!config.review.enabled) return {
		status: "skipped",
		reason: "review-disabled"
	};
	if (config.review.lenses.length === 0) return {
		status: "skipped",
		reason: "correctness-lens-disabled"
	};
	const trustedSource = isTrustedSource({
		head: { repo: { full_name: input.pullRequest.headRepo } },
		base: { repo: { full_name: input.pullRequest.baseRepo } },
		author_association: input.pullRequest.authorAssociation,
		user: { login: input.pullRequest.userLogin }
	}, { allowedBots: config.trust.allowedBots });
	if (!trustedSource && deps.hasModelCredentials?.() === false) return {
		status: "skipped",
		reason: "missing-llm-credentials"
	};
	const pullRequest = {
		owner: input.repository.owner,
		repo: input.repository.repo,
		pullNumber: input.pullRequest.number
	};
	const diff = await deps.getPullRequestDiff(pullRequest);
	const parsedDiff = parseUnifiedDiff(diff);
	if (parsedDiff.files.length > 0 && parsedDiff.files.every((file) => isPathExcluded(file.path, config.review.paths.exclude))) return {
		status: "skipped",
		reason: "excluded-paths-only"
	};
	if (parsedDiff.files.length > 0 && parsedDiff.files.every((file) => !config.review.paths.include.some((pattern) => matchesPathPattern(file.path, pattern)))) return {
		status: "skipped",
		reason: "no-included-paths"
	};
	const files = parsedDiff.files.map((file) => file.path);
	const precheckFindings = (trustedSource || config.trust.runProjectToolsForUntrusted) && deps.runPrecheck ? await deps.runPrecheck({
		workspace: input.workspace,
		files,
		config,
		trustedSource
	}) : [];
	const previousState = await deps.getPreviousSummaryState(pullRequest);
	const reviewLens = deps.reviewLens ?? (async (lens, prompt) => {
		if (lens === "correctness") return await deps.reviewCorrectness(prompt);
		return [];
	});
	return await runSingleLensReview({
		owner: input.repository.owner,
		repo: input.repository.repo,
		pullNumber: input.pullRequest.number,
		commitId: input.pullRequest.headSha,
		diff,
		event: config.review.event,
		previousState,
		precheckFindings,
		judge: {
			enabled: config.review.judge.enabled,
			failOpen: config.review.judge.failOpen,
			run: deps.judgeFindings ?? (async ({ findings }) => findings),
			model: config.model.judge
		},
		minConfidence: config.review.minConfidence,
		maxFindings: config.review.maxComments,
		...deps.computePatchId ? { computePatchId: deps.computePatchId } : {},
		reviewer: async () => runReviewLenses({
			lenses: config.review.lenses,
			diff,
			models: config.model.perLens,
			concurrency: config.review.maxConcurrentLensTasks,
			reviewLens
		}),
		postReview: deps.postReview
	});
}
function createDefaultPrReviewDeps(options) {
	const reviewAdapter = createGitHubReviewAdapter(options.github);
	const reviewLens = typeof options.reviewLens === "function" ? options.reviewLens : async (lens, prompt) => lens === "correctness" ? await options.reviewCorrectness(prompt) : [];
	return {
		loadConfig: readAgentConfig,
		getPullRequestDiff: (input) => fetchPullRequestDiff(options.github, input),
		getPreviousSummaryState: (input) => getPreviousSummaryStateFromGitHub(options.github, input),
		reviewCorrectness: (prompt) => reviewLens("correctness", prompt, ""),
		reviewLens,
		...options.judgeFindings ? { judgeFindings: options.judgeFindings } : {},
		postReview: (input) => postReview({
			...input,
			github: reviewAdapter
		})
	};
}
function createCorrectnessReviewer(session, options = {}) {
	const reviewLens = createLensReviewer(session, options);
	return (prompt) => reviewLens("correctness", prompt);
}
function createLensReviewer(session, options = {}) {
	return async (lens, prompt) => {
		const model = options.perLensModel?.[lens] ?? options.model;
		return (await session.prompt(prompt, {
			result: CorrectnessReviewResultSchema,
			...model ? { model } : {}
		})).data.findings.map((finding) => FindingSchema.parse(finding));
	};
}
function createJudgeReviewer(session) {
	return async (input) => {
		return (await session.prompt(buildJudgePrompt(input), {
			result: CorrectnessReviewResultSchema,
			model: input.model
		})).data.findings.map((finding) => FindingSchema.parse(finding));
	};
}
function selectPostableFindings(findings, options) {
	return findings.filter((finding) => finding.confidence >= options.minConfidence).slice(0, options.maxFindings);
}
async function judgeLensFindings(findings, options) {
	if (!options.judge?.enabled || findings.length === 0) return findings;
	try {
		return await options.judge.run({
			findings,
			diff: options.diff,
			model: options.judge.model
		});
	} catch (error) {
		if (options.judge.failOpen) return findings;
		return [];
	}
}
function dedupeFindings(findings) {
	const seen = /* @__PURE__ */ new Set();
	const deduped = [];
	for (const finding of findings) {
		const key = findingKey(finding);
		if (seen.has(key)) continue;
		seen.add(key);
		deduped.push(finding);
	}
	return deduped;
}
function findingKey(finding) {
	return JSON.stringify({
		target: finding.target,
		title: finding.title,
		body: finding.body,
		lens: finding.lens
	});
}
function focusAreasForLens(lens) {
	switch (lens) {
		case "security": return [
			"authorization and authentication",
			"secret exposure",
			"unsafe inputs"
		];
		case "correctness": return [
			"correctness defects",
			"caller impact",
			"related tests"
		];
		case "maintainability": return [
			"local conventions",
			"ownership boundaries",
			"unnecessary complexity"
		];
		case "tests": return [
			"missing regression coverage",
			"test reliability",
			"changed behavior without assertions"
		];
		case "docs": return [
			"documentation drift",
			"README/API examples",
			"configuration references"
		];
	}
}
async function mapWithConcurrency(values, concurrency, mapper) {
	const results = new Array(values.length);
	let nextIndex = 0;
	const workerCount = Math.min(Math.max(concurrency, 1), values.length);
	await Promise.all(Array.from({ length: workerCount }, async () => {
		while (nextIndex < values.length) {
			const index = nextIndex;
			nextIndex += 1;
			const value = values[index];
			if (value === void 0) continue;
			results[index] = await mapper(value);
		}
	}));
	return results;
}
function buildJudgePrompt(input) {
	return [
		"Judge these PR review findings before posting.",
		"",
		"Return only findings that are specific, grounded in the diff or cited evidence, non-duplicative, and worth posting.",
		"Drop weak, speculative, stylistic, or duplicate findings. Keep deterministic tool findings only when evidence is clear.",
		"",
		"Findings JSON:",
		JSON.stringify(input.findings, null, 2),
		"",
		"Full PR diff:",
		input.diff
	].join("\n");
}
//#endregion
//#region .flue-vite/_entry_server.ts
function normalizeBuiltModules(agentModules, workflowModules, channelModules = {}) {
	const agents = [];
	const workflows = [];
	const channelHandlers = {};
	for (const [name, mod] of Object.entries(agentModules)) {
		if (!mod.default || mod.default.__flueAgentDefinition !== true || typeof mod.default.initialize !== "function") throw new Error("[flue] Agent \"" + name + "\" must default-export defineAgent(...).");
		if (mod.route !== void 0 && typeof mod.route !== "function") throw new Error("[flue] Agent \"" + name + "\" route export must be a callable Hono middleware value.");
		if (mod.attachments !== void 0 && typeof mod.attachments !== "function") throw new Error("[flue] Agent \"" + name + "\" attachments export must be a callable Hono middleware value.");
		if (mod.description !== void 0 && (typeof mod.description !== "string" || mod.description.trim().length === 0)) throw new Error("[flue] Agent \"" + name + "\" description export must be a non-empty string.");
		const previous = agents.find((agent) => agent.definition === mod.default);
		if (previous) throw new Error("[flue] Agents \"" + previous.name + "\" and \"" + name + "\" default-export the same agent definition value. Use distinct defineAgent(...) values for dispatchable agent modules.");
		const agent = {
			name,
			definition: mod.default
		};
		if (mod.description !== void 0) agent.description = mod.description;
		if (typeof mod.route === "function") agent.route = mod.route;
		if (typeof mod.attachments === "function") agent.attachments = mod.attachments;
		agents.push(agent);
	}
	for (const [name, mod] of Object.entries(workflowModules)) {
		assertWorkflowDefinition(mod.default, name);
		if (mod.route !== void 0 && typeof mod.route !== "function") throw new Error("[flue] Workflow \"" + name + "\" route export must be a callable Hono middleware value.");
		if (mod.runs !== void 0 && typeof mod.runs !== "function") throw new Error("[flue] Workflow \"" + name + "\" runs export must be a callable Hono middleware value.");
		const previous = workflows.find((workflow) => workflow.definition === mod.default);
		if (previous) throw new Error("[flue] Workflows \"" + previous.name + "\" and \"" + name + "\" default-export the same workflow definition value. Use distinct defineWorkflow(...) values for workflow modules.");
		const workflow = {
			name,
			definition: mod.default
		};
		if (typeof mod.route === "function") workflow.route = mod.route;
		if (typeof mod.runs === "function") workflow.runs = mod.runs;
		workflows.push(workflow);
	}
	for (const [name, mod] of Object.entries(channelModules)) {
		const channel = mod.channel;
		if (!channel || typeof channel !== "object" || Array.isArray(channel)) throw new Error("[flue] Channel \"" + name + "\" must export a created channel as the named \"channel\" binding.");
		if (!Array.isArray(channel.routes) || channel.routes.length === 0) throw new Error("[flue] Channel \"" + name + "\" must declare at least one route.");
		const routes = {};
		for (const route of channel.routes) {
			if (!route || typeof route !== "object" || Array.isArray(route)) throw new Error("[flue] Channel \"" + name + "\" contains an invalid route declaration.");
			if (typeof route.method !== "string" || !/^[A-Z]+$/.test(route.method)) throw new Error("[flue] Channel \"" + name + "\" route method must contain only uppercase ASCII letters.");
			if (typeof route.path !== "string" || route.path.length < 2 || !route.path.startsWith("/") || route.path.startsWith("//") || route.path.includes("?") || route.path.includes("#")) throw new Error("[flue] Channel \"" + name + "\" route path must be a non-empty absolute suffix without a query or fragment.");
			if (route.path.split("/").some((segment) => segment === "." || segment === "..")) throw new Error("[flue] Channel \"" + name + "\" route path must remain beneath its channel namespace.");
			if (typeof route.handler !== "function") throw new Error("[flue] Channel \"" + name + "\" route handler must be callable.");
			const key = route.method + " " + route.path;
			if (routes[key] !== void 0) throw new Error("[flue] Channel \"" + name + "\" declares duplicate route \"" + key + "\".");
			routes[key] = route.handler;
		}
		channelHandlers[name] = routes;
	}
	return {
		agents,
		workflows,
		channelHandlers
	};
}
var { agents, workflows, channelHandlers } = normalizeBuiltModules({}, {
	"post-merge-learn": post_merge_learn_exports,
	"pr-review": pr_review_exports
}, {});
/**
* Create an empty in-memory sandbox (default).
* Uses InMemoryFs (no real filesystem access) with sensible defaults:
* cwd = /home/user, /tmp exists, /bin and /usr/bin exist.
*/
async function createDefaultEnv() {
	const fs = new InMemoryFs();
	return bashFactoryToSessionEnv(() => new Bash({
		fs,
		network: { dangerouslyAllowFullInternetAccess: true }
	}));
}
async function loadFlueNodeApplication(options = {}) {
	const runtimeEnv = options.env ?? process.env;
	const isLocalMode = options.local === true;
	const outputContext = new AsyncLocalStorage();
	const originalConsole = /* @__PURE__ */ new Map();
	let outputRestored = false;
	const restoreOutput = () => {
		if (outputRestored) return;
		outputRestored = true;
		for (const [method, original] of originalConsole) console[method] = original;
	};
	if (options.onOutput) for (const method of [
		"log",
		"info",
		"debug",
		"warn",
		"error"
	]) {
		const original = console[method];
		originalConsole.set(method, original);
		console[method] = (...args) => {
			if (!outputContext.getStore()) return original.apply(console, args);
			outputContext.exit(() => options.onOutput({
				stream: method === "warn" || method === "error" ? "stderr" : "stdout",
				line: format(...args)
			}));
		};
	}
	const runInRuntime = (fn) => outputContext.run(true, fn);
	const instrumentationOwner = createInstrumentationOwner();
	let devLifecycle;
	let persistenceAdapter;
	let agentCoordinator;
	try {
		return await runInRuntime(() => runWithInstrumentationOwner(instrumentationOwner, async () => {
			devLifecycle = isLocalMode && options.internalDevLogs === true ? installDevLifecycleLogger() : void 0;
			const { default: userApp } = await import("./assets/app-BreI0IC5.js");
			const defaultAdapter = sqlite(isLocalMode && runtimeEnv.FLUE_DEV_SQLITE_PATH ? runtimeEnv.FLUE_DEV_SQLITE_PATH : void 0);
			if (defaultAdapter.migrate) await defaultAdapter.migrate();
			const { executionStore, runStore, eventStreamStore, conversationStreamStore, attachmentStore } = await defaultAdapter.connect();
			persistenceAdapter = defaultAdapter;
			const activityGate = createRuntimeActivityGate();
			agentCoordinator = createNodeAgentCoordinator({
				submissions: executionStore.submissions,
				agents,
				createContext: createAgentContextForRequest,
				conversationStreamStore,
				attachmentStore,
				onInteractionStart: devLifecycle?.onAgentInteractionStart,
				activityGate
			});
			const dispatchQueue = createNodeDispatchQueue(agentCoordinator);
			function createAgentContextForRequest({ id, agentName, request, initialEventIndex, dispatchId }) {
				return createFlueContext({
					id,
					agentName,
					dispatchId,
					initialEventIndex,
					env: runtimeEnv,
					req: request,
					agentConfig: { resolveModel },
					createDefaultEnv,
					submissionStore: executionStore.submissions
				});
			}
			function createWorkflowContextForRequest({ runId, request, initialEventIndex }) {
				return createFlueContext({
					id: runId,
					runId,
					initialEventIndex,
					env: runtimeEnv,
					req: request,
					agentConfig: { resolveModel },
					createDefaultEnv,
					submissionStore: executionStore.submissions
				});
			}
			configureFlueRuntime({
				target: "node",
				devMode: isLocalMode,
				temporaryLocalExposure: false,
				agents,
				workflows,
				createAgentAdmission: (agentName, instanceId) => agentCoordinator.createAdmission(agentName, instanceId),
				abortAgentInstance: (agentName, instanceId) => agentCoordinator.abortInstance(agentName, instanceId),
				dispatchQueue,
				activityGate,
				admitWorkflow: ({ workflowName, input }) => {
					const workflow = workflows.find((record) => record.name === workflowName)?.definition;
					if (!workflow) throw new Error("[flue] Internal workflow admission target is not registered.");
					return admitDetachedWorkflow({
						workflowName,
						workflow,
						input,
						request: new Request("https://flue.invalid/_internal/workflows/" + encodeURIComponent(workflowName), { method: "POST" }),
						createContext: createWorkflowContextForRequest,
						runStore,
						eventStreamStore,
						activityGate
					});
				},
				channelHandlers,
				createWorkflowContext: createWorkflowContextForRequest,
				runStore,
				eventStreamStore,
				conversationStreamStore,
				attachmentStore
			});
			try {
				await runInRuntime(() => agentCoordinator.reconcileSubmissions());
			} catch (error) {
				runInRuntime(() => console.error("[flue] Startup submission reconciliation failed:", error));
			}
			const flueApp = userApp;
			if (!flueApp || typeof flueApp.fetch !== "function") throw new Error("[flue] app.ts default export must be a Hono app or an object with a fetch(request) method.");
			let disposing;
			return {
				fetch: (request, env) => runInRuntime(() => flueApp.fetch(request, env)),
				enterActivity() {
					return activityGate.enter();
				},
				pauseAdmissions() {
					activityGate.pause();
				},
				waitForIdle() {
					return activityGate.waitForIdle();
				},
				async stop(timeoutMs = 3e4) {
					if (disposing) return disposing;
					disposing = runInRuntime(async () => {
						const errors = [];
						try {
							await agentCoordinator.shutdown(timeoutMs);
						} catch (error) {
							errors.push(error);
						}
						try {
							await instrumentationOwner.dispose();
						} catch (error) {
							errors.push(error);
						}
						try {
							if (persistenceAdapter.close) await persistenceAdapter.close();
						} catch (error) {
							errors.push(error);
						}
						devLifecycle?.dispose();
						restoreOutput();
						if (errors.length === 1) throw errors[0];
						if (errors.length > 1) throw new AggregateError(errors, "[flue] Node application shutdown failed.");
					});
					return disposing;
				},
				closeSync() {
					devLifecycle?.dispose();
					restoreOutput();
				}
			};
		}));
	} catch (error) {
		const cleanupErrors = [];
		try {
			if (agentCoordinator) await agentCoordinator.shutdown(3e4);
		} catch (cleanupError) {
			cleanupErrors.push(cleanupError);
		}
		try {
			if (persistenceAdapter?.close) await persistenceAdapter.close();
		} catch (cleanupError) {
			cleanupErrors.push(cleanupError);
		}
		try {
			await instrumentationOwner.dispose();
		} catch (cleanupError) {
			cleanupErrors.push(cleanupError);
		}
		devLifecycle?.dispose();
		restoreOutput();
		if (cleanupErrors.length) throw new AggregateError([error, ...cleanupErrors], "[flue] Node application startup failed.");
		throw error;
	}
}
async function startFlueNodeServer(options = {}) {
	const application = await loadFlueNodeApplication(options);
	const port = options.port ?? 3e3;
	let resolveReady;
	let rejectReady;
	const ready = new Promise((resolve, reject) => {
		resolveReady = resolve;
		rejectReady = reject;
	});
	const server = (0, import_dist.serve)({
		fetch: application.fetch,
		port,
		...options.hostname ? { hostname: options.hostname } : {},
		serverOptions: { requestTimeout: 0 }
	}, () => {
		if (!options.quiet) console.log("[flue] Server listening on http://localhost:" + port);
		options.onReady?.();
		resolveReady();
	});
	const onServerError = (error) => rejectReady(error);
	const onAbort = () => {
		server.closeAllConnections();
		server.close();
		rejectReady(options.signal?.reason ?? new DOMException("Aborted", "AbortError"));
	};
	server.once("error", onServerError);
	options.signal?.addEventListener("abort", onAbort, { once: true });
	if (options.signal?.aborted) onAbort();
	try {
		await ready;
	} catch (error) {
		server.closeAllConnections();
		server.close();
		await application.stop();
		throw error;
	} finally {
		server.off("error", onServerError);
		options.signal?.removeEventListener("abort", onAbort);
	}
	let stopping;
	return {
		async stop() {
			if (stopping) return stopping;
			stopping = (async () => {
				const errors = [];
				const httpClosed = new Promise((resolve) => server.close((error) => {
					if (error) errors.push(error);
					resolve();
				}));
				try {
					await application.stop();
				} catch (error) {
					errors.push(error);
				}
				server.closeAllConnections();
				await httpClosed;
				if (errors.length === 1) throw errors[0];
				if (errors.length > 1) throw new AggregateError(errors, "[flue] Node server shutdown failed.");
			})();
			return stopping;
		},
		closeSync() {
			server.closeAllConnections();
			server.close();
			application.closeSync();
		}
	};
}
var lifecycle = await startFlueNodeServer({ port: parseInt(process.env.PORT || "3000", 10) });
async function stop(exitCode) {
	setTimeout(() => {
		console.error("[flue] Shutdown timed out, exiting.");
		process.exit(exitCode);
	}, 6e4).unref();
	await lifecycle.stop();
	process.exit(exitCode);
}
process.on("SIGINT", () => {
	stop(130);
});
process.on("SIGTERM", () => {
	stop(143);
});
process.on("disconnect", () => {
	stop(0);
});
//#endregion
export { loadFlueNodeApplication, startFlueNodeServer };

//# sourceMappingURL=server.mjs.map
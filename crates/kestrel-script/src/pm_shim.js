// Kestrel Postman-compatible `pm.*` JavaScript runtime shim executed inside Boa Engine.
(function initKestrelRuntime() {
  const _jsonParse = JSON.parse;
  const _jsonStringify = JSON.stringify;
  const ctx = _jsonParse(globalThis.__KESTREL_INPUT_JSON__);
  delete globalThis.__KESTREL_INPUT_JSON__;

  const state = {
    tests: [],
    console: [],
    env_mutations: Object.create(null),
    collection_mutations: Object.create(null),
    global_mutations: Object.create(null),
    local_mutations: Object.create(null),
    header_mutations: Object.create(null),
    url_override: null,
  };

  const envMap = Object.assign(Object.create(null), ctx.env_vars || {});
  const colMap = Object.assign(Object.create(null), ctx.collection_vars || {});
  const globalMap = Object.assign(Object.create(null), ctx.global_vars || {});
  const localMap = Object.assign(Object.create(null), ctx.local_vars || {});

  function stringifyArg(val) {
    if (val === undefined) return "undefined";
    if (val === null) return "null";
    if (typeof val === "string") return val;
    try {
      return JSON.stringify(val);
    } catch (_) {
      return String(val);
    }
  }

  function pushLog(level, args) {
    const parts = [];
    for (let i = 0; i < args.length; i++) {
      parts.push(stringifyArg(args[i]));
    }
    state.console.push({
      level: level,
      message: parts.join(" "),
      phase: ctx.phase,
    });
  }

  globalThis.console = {
    log: function () { pushLog("log", arguments); },
    info: function () { pushLog("info", arguments); },
    warn: function () { pushLog("warn", arguments); },
    error: function () { pushLog("error", arguments); },
  };

  // Minimal RFC 4648 base64 helpers (btoa / atob) commonly used in Postman scripts.
  const B64_CHARS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  globalThis.btoa = function (input) {
    const str = String(input);
    let out = "";
    let i = 0;
    while (i < str.length) {
      const c1 = str.charCodeAt(i++) & 0xff;
      if (i === str.length) {
        out += B64_CHARS.charAt(c1 >> 2);
        out += B64_CHARS.charAt((c1 & 0x3) << 4);
        out += "==";
        break;
      }
      const c2 = str.charCodeAt(i++) & 0xff;
      if (i === str.length) {
        out += B64_CHARS.charAt(c1 >> 2);
        out += B64_CHARS.charAt(((c1 & 0x3) << 4) | ((c2 & 0xf0) >> 4));
        out += B64_CHARS.charAt((c2 & 0xf) << 2);
        out += "=";
        break;
      }
      const c3 = str.charCodeAt(i++) & 0xff;
      out += B64_CHARS.charAt(c1 >> 2);
      out += B64_CHARS.charAt(((c1 & 0x3) << 4) | ((c2 & 0xf0) >> 4));
      out += B64_CHARS.charAt(((c2 & 0xf) << 2) | ((c3 & 0xc0) >> 6));
      out += B64_CHARS.charAt(c3 & 0x3f);
    }
    return out;
  };

  globalThis.atob = function (input) {
    const str = String(input).replace(/=+$/, "");
    let out = "";
    let bc = 0;
    let bs = 0;
    for (let i = 0; i < str.length; i++) {
      const idx = B64_CHARS.indexOf(str.charAt(i));
      if (idx === -1) continue;
      bs = bc % 4 ? bs * 64 + idx : idx;
      if (bc++ % 4) {
        out += String.fromCharCode(255 & (bs >> ((-2 * bc) & 6)));
      }
    }
    return out;
  };

  function makeVarStore(backing, mutationLog) {
    return {
      get: function (key) {
        return Object.prototype.hasOwnProperty.call(backing, key) ? backing[key] : undefined;
      },
      set: function (key, value) {
        const strVal = value === undefined || value === null ? "" : String(value);
        backing[key] = strVal;
        mutationLog[key] = strVal;
      },
      unset: function (key) {
        delete backing[key];
        mutationLog[key] = null;
      },
      has: function (key) {
        return Object.prototype.hasOwnProperty.call(backing, key);
      },
      toObject: function () {
        return Object.assign({}, backing);
      },
    };
  }

  function deepEqual(a, b) {
    if (a === b) return true;
    if (a === null || b === null || typeof a !== "object" || typeof b !== "object") {
      return false;
    }
    if (Array.isArray(a) !== Array.isArray(b)) return false;
    const keysA = Object.keys(a);
    const keysB = Object.keys(b);
    if (keysA.length !== keysB.length) return false;
    for (let i = 0; i < keysA.length; i++) {
      const k = keysA[i];
      if (!Object.prototype.hasOwnProperty.call(b, k)) return false;
      if (!deepEqual(a[k], b[k])) return false;
    }
    return true;
  }

  function createExpect(actual, negated) {
    const neg = Boolean(negated);
    function assertCond(cond, msg, negMsg) {
      const ok = neg ? !cond : cond;
      if (!ok) {
        throw new Error(neg ? (negMsg || ("Not expected: " + msg)) : msg);
      }
      return api;
    }

    const api = {
      equal: function (expected) {
        return assertCond(
          actual === expected,
          "expected " + stringifyArg(actual) + " to equal " + stringifyArg(expected),
          "expected " + stringifyArg(actual) + " not to equal " + stringifyArg(expected)
        );
      },
      eql: function (expected) {
        return assertCond(
          deepEqual(actual, expected),
          "expected " + stringifyArg(actual) + " to deeply equal " + stringifyArg(expected),
          "expected " + stringifyArg(actual) + " not to deeply equal " + stringifyArg(expected)
        );
      },
      include: function (needle) {
        let found = false;
        if (typeof actual === "string") {
          found = actual.indexOf(String(needle)) !== -1;
        } else if (Array.isArray(actual)) {
          found = actual.indexOf(needle) !== -1;
        } else if (actual && typeof actual === "object") {
          found = Object.prototype.hasOwnProperty.call(actual, needle);
        }
        return assertCond(
          found,
          "expected " + stringifyArg(actual) + " to include " + stringifyArg(needle),
          "expected " + stringifyArg(actual) + " not to include " + stringifyArg(needle)
        );
      },
      property: function (name, val) {
        const hasProp = actual !== null && actual !== undefined && Object.prototype.hasOwnProperty.call(actual, name);
        if (arguments.length >= 2) {
          return assertCond(
            hasProp && actual[name] === val,
            "expected object to have property '" + name + "' equal to " + stringifyArg(val),
            "expected object not to have property '" + name + "' equal to " + stringifyArg(val)
          );
        }
        return assertCond(
          hasProp,
          "expected object to have property '" + name + "'",
          "expected object not to have property '" + name + "'"
        );
      },
      a: function (typeName) {
        const t = String(typeName).toLowerCase();
        const actualType = Array.isArray(actual) ? "array" : (actual === null ? "null" : typeof actual);
        return assertCond(
          actualType === t,
          "expected " + stringifyArg(actual) + " to be a " + t + " (got " + actualType + ")",
          "expected " + stringifyArg(actual) + " not to be a " + t
        );
      },
      an: function (typeName) { return api.a(typeName); },
      above: function (n) {
        return assertCond(actual > n, "expected " + actual + " to be above " + n);
      },
      below: function (n) {
        return assertCond(actual < n, "expected " + actual + " to be below " + n);
      },
      least: function (n) {
        return assertCond(actual >= n, "expected " + actual + " to be at least " + n);
      },
      most: function (n) {
        return assertCond(actual <= n, "expected " + actual + " to be at most " + n);
      },
      lengthOf: function (n) {
        const len = actual && typeof actual.length === "number" ? actual.length : -1;
        return assertCond(len === n, "expected length " + len + " to equal " + n);
      },
      match: function (regex) {
        const re = regex instanceof RegExp ? regex : new RegExp(regex);
        return assertCond(re.test(String(actual)), "expected " + stringifyArg(actual) + " to match " + String(re));
      },
      oneOf: function (list) {
        const ok = Array.isArray(list) && list.indexOf(actual) !== -1;
        return assertCond(ok, "expected " + stringifyArg(actual) + " to be one of " + stringifyArg(list));
      },
    };

    Object.defineProperties(api, {
      to: { get: function () { return api; } },
      be: { get: function () { return api; } },
      been: { get: function () { return api; } },
      is: { get: function () { return api; } },
      that: { get: function () { return api; } },
      which: { get: function () { return api; } },
      and: { get: function () { return api; } },
      has: { get: function () { return api; } },
      have: { get: function () { return api; } },
      with: { get: function () { return api; } },
      at: { get: function () { return api; } },
      of: { get: function () { return api; } },
      not: { get: function () { return createExpect(actual, !neg); } },
      ok: {
        get: function () {
          return assertCond(Boolean(actual), "expected " + stringifyArg(actual) + " to be truthy");
        },
      },
      true: {
        get: function () {
          return assertCond(actual === true, "expected " + stringifyArg(actual) + " to be true");
        },
      },
      false: {
        get: function () {
          return assertCond(actual === false, "expected " + stringifyArg(actual) + " to be false");
        },
      },
      null: {
        get: function () {
          return assertCond(actual === null, "expected " + stringifyArg(actual) + " to be null");
        },
      },
      undefined: {
        get: function () {
          return assertCond(actual === undefined, "expected " + stringifyArg(actual) + " to be undefined");
        },
      },
      empty: {
        get: function () {
          const isEmpty =
            actual === "" ||
            (Array.isArray(actual) && actual.length === 0) ||
            (actual && typeof actual === "object" && Object.keys(actual).length === 0);
          return assertCond(isEmpty, "expected " + stringifyArg(actual) + " to be empty");
        },
      },
      exist: {
        get: function () {
          return assertCond(actual !== null && actual !== undefined, "expected value to exist");
        },
      },
    });

    return api;
  }

  const reqHeaders = Object.create(null);
  (ctx.request.headers || []).forEach(function (kv) {
    if (kv.enabled) reqHeaders[kv.key] = kv.value;
  });

  const pmRequest = {
    url: ctx.request.url,
    method: ctx.request.method,
    headers: {
      get: function (k) {
        const lower = String(k).toLowerCase();
        for (const key in reqHeaders) {
          if (key.toLowerCase() === lower) return reqHeaders[key];
        }
        return undefined;
      },
      add: function (item) {
        if (item && item.key) {
          reqHeaders[item.key] = String(item.value || "");
          state.header_mutations[item.key] = String(item.value || "");
        }
      },
      upsert: function (item) {
        pmRequest.headers.add(item);
      },
      remove: function (key) {
        delete reqHeaders[key];
        state.header_mutations[key] = null;
      },
    },
    setUrl: function (newUrl) {
      pmRequest.url = String(newUrl);
      state.url_override = String(newUrl);
    },
  };

  let pmResponse = undefined;
  if (ctx.response) {
    const resp = ctx.response;
    const headerLookup = function (name) {
      const lower = String(name).toLowerCase();
      for (let i = 0; i < resp.headers.length; i++) {
        if (resp.headers[i].name.toLowerCase() === lower) {
          return resp.headers[i].value;
        }
      }
      return undefined;
    };

    pmResponse = {
      code: resp.status,
      status: resp.status_text,
      responseTime: resp.timings ? resp.timings.total_ms : 0,
      responseSize: resp.size ? resp.size.total_bytes : 0,
      headers: {
        get: headerLookup,
        has: function (name) { return headerLookup(name) !== undefined; },
        all: function () { return resp.headers; },
      },
      text: function () {
        return resp.body_text || "";
      },
      json: function () {
        return JSON.parse(resp.body_text || "null");
      },
      to: {
        have: {
          status: function (expected) {
            if (typeof expected === "number") {
              if (resp.status !== expected) {
                throw new Error("expected response status " + resp.status + " to equal " + expected);
              }
            } else if (typeof expected === "string") {
              if (resp.status_text.toLowerCase() !== expected.toLowerCase()) {
                throw new Error("expected response status text '" + resp.status_text + "' to equal '" + expected + "'");
              }
            }
          },
          header: function (name, expectedVal) {
            const actualVal = headerLookup(name);
            if (actualVal === undefined) {
              throw new Error("expected response to have header '" + name + "'");
            }
            if (expectedVal !== undefined && actualVal !== expectedVal) {
              throw new Error("expected header '" + name + "' to equal '" + expectedVal + "' (got '" + actualVal + "')");
            }
          },
          jsonBody: function (path) {
            const parsed = JSON.parse(resp.body_text || "null");
            if (path && (parsed === null || typeof parsed !== "object" || !(path in parsed))) {
              throw new Error("expected JSON body to contain property '" + path + "'");
            }
          },
        },
        be: {
          ok: function () {
            if (resp.status < 200 || resp.status >= 300) {
              throw new Error("expected 2xx status, got " + resp.status);
            }
          },
        },
      },
    };
  }

  const environment = makeVarStore(envMap, state.env_mutations);
  const collectionVariables = makeVarStore(colMap, state.collection_mutations);
  const globals = makeVarStore(globalMap, state.global_mutations);
  const variables = {
    get: function (key) {
      if (Object.prototype.hasOwnProperty.call(localMap, key)) return localMap[key];
      if (Object.prototype.hasOwnProperty.call(envMap, key)) return envMap[key];
      if (Object.prototype.hasOwnProperty.call(colMap, key)) return colMap[key];
      if (Object.prototype.hasOwnProperty.call(globalMap, key)) return globalMap[key];
      return undefined;
    },
    set: function (key, value) {
      const strVal = value === undefined || value === null ? "" : String(value);
      localMap[key] = strVal;
      state.local_mutations[key] = strVal;
    },
    unset: function (key) {
      delete localMap[key];
      state.local_mutations[key] = null;
    },
    has: function (key) {
      return variables.get(key) !== undefined;
    },
  };

  globalThis.pm = {
    info: {
      eventName: ctx.phase === "pre_request" ? "prerequest" : "test",
      requestName: ctx.request_name,
    },
    environment: environment,
    collectionVariables: collectionVariables,
    globals: globals,
    variables: variables,
    request: pmRequest,
    response: pmResponse,
    expect: function (actual) {
      return createExpect(actual, false);
    },
    test: function (name, fn) {
      const start = Date.now();
      try {
        fn();
        state.tests.push({
          name: String(name),
          passed: true,
          error: null,
          duration_ms: Math.max(0, Date.now() - start),
        });
      } catch (err) {
        state.tests.push({
          name: String(name),
          passed: false,
          error: err && err.message ? String(err.message) : String(err),
          duration_ms: Math.max(0, Date.now() - start),
        });
      }
    },
  };

  Object.defineProperty(globalThis, "__KESTREL_COLLECT_RESULT__", {
    value: function () {
      return _jsonStringify(state);
    },
    writable: false,
    configurable: false,
    enumerable: false,
  });
})();

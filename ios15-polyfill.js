/*
 * Paseo iOS 15.0.2 (Safari 15.0 / WebKit 15.0) Compatibility Polyfill Layer
 * Loaded before the Paseo web bundle to fill APIs introduced in Safari 15.4 - 17.4
 * and provide lookbehind-free regex matchers + safe RegExp fallback.
 */
(function (global) {
  "use strict";

  // 1. Object.hasOwn (Safari 15.4+)
  if (typeof Object.hasOwn !== "function") {
    Object.defineProperty(Object, "hasOwn", {
      configurable: true,
      writable: true,
      value: function hasOwn(obj, prop) {
        if (obj === null || obj === undefined) {
          throw new TypeError("Cannot convert undefined or null to object");
        }
        return Object.prototype.hasOwnProperty.call(Object(obj), prop);
      },
    });
  }

  // 2. .at() on Array, String, TypedArray (Safari 15.4+)
  function atPolyfill(n) {
    var len = this.length >>> 0;
    var k = Math.trunc(n) || 0;
    if (k < 0) k += len;
    if (k < 0 || k >= len) return undefined;
    return this[k];
  }
  if (typeof Array.prototype.at !== "function") {
    Object.defineProperty(Array.prototype, "at", {
      configurable: true,
      writable: true,
      value: atPolyfill,
    });
  }
  if (typeof String.prototype.at !== "function") {
    Object.defineProperty(String.prototype, "at", {
      configurable: true,
      writable: true,
      value: function at(n) {
        var str = String(this);
        var len = str.length;
        var k = Math.trunc(n) || 0;
        if (k < 0) k += len;
        if (k < 0 || k >= len) return undefined;
        return str.charAt(k);
      },
    });
  }

  // 3. Array.prototype.findLast & findLastIndex (Safari 15.4+)
  function findLastPolyfill(predicate, thisArg) {
    if (typeof predicate !== "function") {
      throw new TypeError("predicate must be a function");
    }
    var arr = Object(this);
    var len = arr.length >>> 0;
    for (var i = len - 1; i >= 0; i--) {
      var val = arr[i];
      if (predicate.call(thisArg, val, i, arr)) return val;
    }
    return undefined;
  }
  function findLastIndexPolyfill(predicate, thisArg) {
    if (typeof predicate !== "function") {
      throw new TypeError("predicate must be a function");
    }
    var arr = Object(this);
    var len = arr.length >>> 0;
    for (var i = len - 1; i >= 0; i--) {
      if (predicate.call(thisArg, arr[i], i, arr)) return i;
    }
    return -1;
  }
  if (typeof Array.prototype.findLast !== "function") {
    Object.defineProperty(Array.prototype, "findLast", {
      configurable: true,
      writable: true,
      value: findLastPolyfill,
    });
  }
  if (typeof Array.prototype.findLastIndex !== "function") {
    Object.defineProperty(Array.prototype, "findLastIndex", {
      configurable: true,
      writable: true,
      value: findLastIndexPolyfill,
    });
  }

  // 4. Array immutable methods: toReversed, toSorted, toSpliced, with (Safari 16.0+)
  if (typeof Array.prototype.toReversed !== "function") {
    Object.defineProperty(Array.prototype, "toReversed", {
      configurable: true,
      writable: true,
      value: function toReversed() {
        return Array.prototype.slice.call(this).reverse();
      },
    });
  }
  if (typeof Array.prototype.toSorted !== "function") {
    Object.defineProperty(Array.prototype, "toSorted", {
      configurable: true,
      writable: true,
      value: function toSorted(compareFn) {
        return Array.prototype.slice.call(this).sort(compareFn);
      },
    });
  }
  if (typeof Array.prototype.toSpliced !== "function") {
    Object.defineProperty(Array.prototype, "toSpliced", {
      configurable: true,
      writable: true,
      value: function toSpliced(start, deleteCount) {
        var copy = Array.prototype.slice.call(this);
        var args = Array.prototype.slice.call(arguments);
        Array.prototype.splice.apply(copy, args);
        return copy;
      },
    });
  }
  if (typeof Array.prototype.with !== "function") {
    Object.defineProperty(Array.prototype, "with", {
      configurable: true,
      writable: true,
      value: function arrayWith(index, value) {
        var copy = Array.prototype.slice.call(this);
        var len = copy.length;
        var k = Math.trunc(index) || 0;
        if (k < 0) k += len;
        if (k < 0 || k >= len) throw new RangeError("Invalid index: " + index);
        copy[k] = value;
        return copy;
      },
    });
  }

  // Patch TypedArray.prototype (at, findLast, findLastIndex, toReversed, toSorted, with)
  var TypedArrayProto = Object.getPrototypeOf(Uint8Array.prototype);
  if (TypedArrayProto && TypedArrayProto !== Object.prototype) {
    if (typeof TypedArrayProto.at !== "function") {
      Object.defineProperty(TypedArrayProto, "at", {
        configurable: true,
        writable: true,
        value: atPolyfill,
      });
    }
    if (typeof TypedArrayProto.findLast !== "function") {
      Object.defineProperty(TypedArrayProto, "findLast", {
        configurable: true,
        writable: true,
        value: findLastPolyfill,
      });
    }
    if (typeof TypedArrayProto.findLastIndex !== "function") {
      Object.defineProperty(TypedArrayProto, "findLastIndex", {
        configurable: true,
        writable: true,
        value: findLastIndexPolyfill,
      });
    }
    if (typeof TypedArrayProto.toReversed !== "function") {
      Object.defineProperty(TypedArrayProto, "toReversed", {
        configurable: true,
        writable: true,
        value: function toReversed() {
          return new this.constructor(this).reverse();
        },
      });
    }
    if (typeof TypedArrayProto.toSorted !== "function") {
      Object.defineProperty(TypedArrayProto, "toSorted", {
        configurable: true,
        writable: true,
        value: function toSorted(compareFn) {
          return new this.constructor(this).sort(compareFn);
        },
      });
    }
    if (typeof TypedArrayProto.with !== "function") {
      Object.defineProperty(TypedArrayProto, "with", {
        configurable: true,
        writable: true,
        value: function typedWith(index, value) {
          var copy = new this.constructor(this);
          var k = Math.trunc(index) || 0;
          if (k < 0) k += copy.length;
          if (k < 0 || k >= copy.length) throw new RangeError("Invalid index");
          copy[k] = value;
          return copy;
        },
      });
    }
  }

  // 5. crypto.randomUUID (Safari 15.4+, and works even on non-HTTPS LAN HTTP!)
  var cryptoObj = global.crypto;
  if (!cryptoObj) {
    try {
      cryptoObj = {};
      global.crypto = cryptoObj;
    } catch (_) {}
  }
  if (cryptoObj && typeof cryptoObj.randomUUID !== "function") {
    var randomUUIDImpl = function randomUUID() {
      var bytes = new Uint8Array(16);
      if (typeof cryptoObj.getRandomValues === "function") {
        cryptoObj.getRandomValues(bytes);
      } else {
        for (var i = 0; i < 16; i++) bytes[i] = (Math.random() * 256) | 0;
      }
      bytes[6] = (bytes[6] & 0x0f) | 0x40;
      bytes[8] = (bytes[8] & 0x3f) | 0x80;
      var hex = [];
      for (var j = 0; j < 16; j++) {
        hex.push((bytes[j] + 0x100).toString(16).slice(1));
      }
      return (
        hex[0] + hex[1] + hex[2] + hex[3] + "-" +
        hex[4] + hex[5] + "-" +
        hex[6] + hex[7] + "-" +
        hex[8] + hex[9] + "-" +
        hex[10] + hex[11] + hex[12] + hex[13] + hex[14] + hex[15]
      );
    };
    try {
      Object.defineProperty(cryptoObj, "randomUUID", {
        configurable: true,
        writable: true,
        value: randomUUIDImpl,
      });
    } catch (_) {
      try {
        cryptoObj.randomUUID = randomUUIDImpl;
      } catch (__) {}
    }
  }

  // 6. structuredClone (Safari 15.4+)
  if (typeof global.structuredClone !== "function") {
    global.structuredClone = function structuredClone(value) {
      var seen = new WeakMap();
      function clone(val) {
        if (val === null || typeof val !== "object") return val;
        if (seen.has(val)) return seen.get(val);
        if (val instanceof Date) return new Date(val.getTime());
        if (val instanceof RegExp) return new RegExp(val.source, val.flags);
        if (val instanceof ArrayBuffer) return val.slice(0);
        if (ArrayBuffer.isView(val)) {
          if (val instanceof DataView) {
            return new DataView(val.buffer.slice(val.byteOffset, val.byteOffset + val.byteLength));
          }
          return new val.constructor(val.buffer.slice(val.byteOffset, val.byteOffset + val.byteLength));
        }
        if (val instanceof Map) {
          var outMap = new Map();
          seen.set(val, outMap);
          val.forEach(function (v, k) {
            outMap.set(clone(k), clone(v));
          });
          return outMap;
        }
        if (val instanceof Set) {
          var outSet = new Set();
          seen.set(val, outSet);
          val.forEach(function (v) {
            outSet.add(clone(v));
          });
          return outSet;
        }
        if (val instanceof Error) {
          var err = new val.constructor(val.message);
          err.stack = val.stack;
          return err;
        }
        if (Array.isArray(val)) {
          var arr = new Array(val.length);
          seen.set(val, arr);
          for (var i = 0; i < val.length; i++) {
            if (i in val) arr[i] = clone(val[i]);
          }
          return arr;
        }
        var obj = Object.create(Object.getPrototypeOf(val) === null ? null : Object.prototype);
        seen.set(val, obj);
        var keys = Object.keys(val);
        for (var j = 0; j < keys.length; j++) {
          var key = keys[j];
          obj[key] = clone(val[key]);
        }
        return obj;
      }
      return clone(value);
    };
  }

  // 7. URL.canParse (Safari 17.0+)
  if (typeof global.URL === "function" && typeof global.URL.canParse !== "function") {
    global.URL.canParse = function canParse(url, base) {
      try {
        if (arguments.length >= 2 && base !== undefined) {
          new global.URL(url, base);
        } else {
          new global.URL(url);
        }
        return true;
      } catch (_) {
        return false;
      }
    };
  }

  // 8. Object.groupBy & Map.groupBy (Safari 17.4+)
  if (typeof Object.groupBy !== "function") {
    Object.groupBy = function groupBy(items, callbackFn) {
      var res = Object.create(null);
      var i = 0;
      for (var item of items) {
        var key = String(callbackFn(item, i++));
        if (!res[key]) res[key] = [];
        res[key].push(item);
      }
      return res;
    };
  }
  if (typeof Map.groupBy !== "function") {
    Map.groupBy = function groupBy(items, callbackFn) {
      var res = new Map();
      var i = 0;
      for (var item of items) {
        var key = callbackFn(item, i++);
        var bucket = res.get(key);
        if (!bucket) {
          bucket = [];
          res.set(key, bucket);
        }
        bucket.push(item);
      }
      return res;
    };
  }

  // 9. Promise.withResolvers (Safari 17.4+)
  if (typeof Promise.withResolvers !== "function") {
    Promise.withResolvers = function withResolvers() {
      var resolve, reject;
      var promise = new Promise(function (res, rej) {
        resolve = res;
        reject = rej;
      });
      return { promise: promise, resolve: resolve, reject: reject };
    };
  }

  // 10. AbortSignal.timeout & AbortSignal.any (Safari 16.0 / 17.4+)
  if (typeof global.AbortSignal === "function") {
    if (typeof global.AbortSignal.timeout !== "function") {
      global.AbortSignal.timeout = function timeout(ms) {
        var ctrl = new global.AbortController();
        setTimeout(function () {
          var err = new Error("The operation timed out.");
          err.name = "TimeoutError";
          ctrl.abort(err);
        }, ms);
        return ctrl.signal;
      };
    }
    if (typeof global.AbortSignal.any !== "function") {
      global.AbortSignal.any = function any(signals) {
        var ctrl = new global.AbortController();
        var list = Array.from(signals);
        for (var i = 0; i < list.length; i++) {
          var s = list[i];
          if (s && s.aborted) {
            ctrl.abort(s.reason);
            return ctrl.signal;
          }
        }
        var onAbort = function (evt) {
          ctrl.abort(evt && evt.target ? evt.target.reason : undefined);
          for (var j = 0; j < list.length; j++) {
            if (list[j]) list[j].removeEventListener("abort", onAbort);
          }
        };
        for (var k = 0; k < list.length; k++) {
          if (list[k]) list[k].addEventListener("abort", onAbort, { once: true });
        }
        return ctrl.signal;
      };
    }
  }

  // 11. Set methods (Safari 17.0+)
  if (typeof Set === "function") {
    var sp = Set.prototype;
    if (typeof sp.union !== "function") {
      sp.union = function union(other) {
        var res = new Set(this);
        for (var v of other) res.add(v);
        return res;
      };
    }
    if (typeof sp.intersection !== "function") {
      sp.intersection = function intersection(other) {
        var res = new Set();
        var has = typeof other.has === "function" ? function (x) { return other.has(x); } : null;
        if (has) {
          this.forEach(function (v) { if (has(v)) res.add(v); });
        } else {
          for (var v of other) { if (this.has(v)) res.add(v); }
        }
        return res;
      };
    }
    if (typeof sp.difference !== "function") {
      sp.difference = function difference(other) {
        var res = new Set(this);
        for (var v of other) res.delete(v);
        return res;
      };
    }
    if (typeof sp.symmetricDifference !== "function") {
      sp.symmetricDifference = function symmetricDifference(other) {
        var res = new Set(this);
        for (var v of other) {
          if (res.has(v)) res.delete(v);
          else res.add(v);
        }
        return res;
      };
    }
    if (typeof sp.isSubsetOf !== "function") {
      sp.isSubsetOf = function isSubsetOf(other) {
        for (var v of this) {
          if (!other.has(v)) return false;
        }
        return true;
      };
    }
    if (typeof sp.isSupersetOf !== "function") {
      sp.isSupersetOf = function isSupersetOf(other) {
        for (var v of other) {
          if (!this.has(v)) return false;
        }
        return true;
      };
    }
    if (typeof sp.isDisjointFrom !== "function") {
      sp.isDisjointFrom = function isDisjointFrom(other) {
        for (var v of this) {
          if (other.has(v)) return false;
        }
        return true;
      };
    }
  }

  // 12. String.prototype.isWellFormed / toWellFormed (Safari 16.4+)
  if (typeof String.prototype.isWellFormed !== "function") {
    String.prototype.isWellFormed = function isWellFormed() {
      var s = String(this);
      for (var i = 0; i < s.length; i++) {
        var c = s.charCodeAt(i);
        if (c >= 0xd800 && c <= 0xdbff) {
          var next = s.charCodeAt(i + 1);
          if (!(next >= 0xdc00 && next <= 0xdfff)) return false;
          i++;
        } else if (c >= 0xdc00 && c <= 0xdfff) {
          return false;
        }
      }
      return true;
    };
  }
  if (typeof String.prototype.toWellFormed !== "function") {
    String.prototype.toWellFormed = function toWellFormed() {
      var s = String(this);
      var out = "";
      for (var i = 0; i < s.length; i++) {
        var c = s.charCodeAt(i);
        if (c >= 0xd800 && c <= 0xdbff) {
          var next = s.charCodeAt(i + 1);
          if (next >= 0xdc00 && next <= 0xdfff) {
            out += s[i] + s[i + 1];
            i++;
          } else {
            out += "\uFFFD";
          }
        } else if (c >= 0xdc00 && c <= 0xdfff) {
          out += "\uFFFD";
        } else {
          out += s[i];
        }
      }
      return out;
    };
  }

  // 13. Element.prototype.checkVisibility (Safari 17.4+)
  if (typeof global.Element === "function" && typeof global.Element.prototype.checkVisibility !== "function") {
    global.Element.prototype.checkVisibility = function checkVisibility(opts) {
      if (!this.isConnected) return false;
      var style = global.getComputedStyle ? global.getComputedStyle(this) : null;
      if (!style) return true;
      if (style.display === "none") return false;
      if (opts && opts.checkVisibilityCSS && (style.visibility === "hidden" || style.visibility === "collapse")) {
        return false;
      }
      if (opts && opts.checkOpacity && parseFloat(style.opacity) === 0) return false;
      return true;
    };
  }

  // 14. BroadcastChannel fallback (Safari 15.4+)
  if (typeof global.BroadcastChannel !== "function") {
    global.BroadcastChannel = function BroadcastChannel(name) {
      this.name = String(name);
      this.onmessage = null;
      this.onmessageerror = null;
    };
    global.BroadcastChannel.prototype.postMessage = function () {};
    global.BroadcastChannel.prototype.close = function () {};
    global.BroadcastChannel.prototype.addEventListener = function () {};
    global.BroadcastChannel.prototype.removeEventListener = function () {};
  }

  // 15. Lookbehind-free exact matcher for /(?<!\\)<pattern>/g
  // Uses Symbol.matchAll and Symbol.replace so match.index and replacer args match native RegExp 100%.
  function createNotEscapedMatcher(source, flags) {
    var cleanFlags = (flags || "g").indexOf("g") >= 0 ? flags : (flags || "") + "g";
    var baseRe = new RegExp(source, cleanFlags);

    function collectMatches(str) {
      var s = String(str);
      var re = new RegExp(baseRe.source, baseRe.flags);
      var results = [];
      var m;
      while ((m = re.exec(s)) !== null) {
        if (m.index === 0 || s.charCodeAt(m.index - 1) !== 92 /* '\\' */) {
          results.push(m);
        }
        if (m[0].length === 0) {
          re.lastIndex++;
        }
      }
      return results;
    }

    var matcher = {
      source: "(?<!\\\\)" + source,
      flags: cleanFlags,
      global: true,
    };

    matcher[Symbol.matchAll] = function (str) {
      var matches = collectMatches(str);
      var idx = 0;
      return {
        [Symbol.iterator]: function () {
          return this;
        },
        next: function () {
          if (idx < matches.length) {
            return { value: matches[idx++], done: false };
          }
          return { value: undefined, done: true };
        },
      };
    };

    matcher[Symbol.replace] = function (str, replaceValue) {
      var s = String(str);
      var matches = collectMatches(s);
      if (matches.length === 0) return s;
      var out = "";
      var lastEnd = 0;
      var isFn = typeof replaceValue === "function";
      for (var i = 0; i < matches.length; i++) {
        var m = matches[i];
        out += s.slice(lastEnd, m.index);
        if (isFn) {
          var fnArgs = [];
          for (var g = 0; g < m.length; g++) fnArgs.push(m[g]);
          fnArgs.push(m.index, s);
          if (m.groups !== undefined) fnArgs.push(m.groups);
          out += String(replaceValue.apply(undefined, fnArgs));
        } else {
          var rep = String(replaceValue);
          // Standard replacement patterns: $$, $&, $`, $', $1..$99
          var expanded = rep.replace(/\$([$&`']|\d\d?)/g, function (token, code) {
            if (code === "$") return "$";
            if (code === "&") return m[0];
            if (code === "`") return s.slice(0, m.index);
            if (code === "'") return s.slice(m.index + m[0].length);
            var n = parseInt(code, 10);
            if (n > 0 && n < m.length) return m[n] === undefined ? "" : m[n];
            return token;
          });
          out += expanded;
        }
        lastEnd = m.index + m[0].length;
      }
      out += s.slice(lastEnd);
      return out;
    };

    return matcher;
  }

  // Strip unsupported lookbehind groups (?<=...) and (?<!...) from dynamic RegExp patterns safely
  function stripLookbehindGroups(pattern) {
    var s = String(pattern);
    var out = "";
    var i = 0;
    var inCharClass = false;
    while (i < s.length) {
      var ch = s[i];
      if (ch === "\\") {
        out += s.slice(i, i + 2);
        i += 2;
        continue;
      }
      if (inCharClass) {
        if (ch === "]") inCharClass = false;
        out += ch;
        i++;
        continue;
      }
      if (ch === "[") {
        inCharClass = true;
        out += ch;
        i++;
        continue;
      }
      if (
        ch === "(" &&
        s[i + 1] === "?" &&
        s[i + 2] === "<" &&
        (s[i + 3] === "=" || s[i + 3] === "!")
      ) {
        // Skip balanced group
        var depth = 1;
        var j = i + 4;
        var subClass = false;
        while (j < s.length && depth > 0) {
          var c = s[j];
          if (c === "\\") {
            j += 2;
            continue;
          }
          if (subClass) {
            if (c === "]") subClass = false;
          } else {
            if (c === "[") subClass = true;
            else if (c === "(") depth++;
            else if (c === ")") depth--;
          }
          j++;
        }
        i = j;
        continue;
      }
      out += ch;
      i++;
    }
    return out;
  }

  // Wrap global RegExp ONLY when native lookbehind is unsupported (Safari < 16.4)
  var supportsLookbehind = (function () {
    try {
      new RegExp("(?<=1)(?<!1)");
      return true;
    } catch (_) {
      return false;
    }
  })();

  if (!supportsLookbehind) {
    var NativeRegExp = global.RegExp;
    var SafeRegExp = function RegExp(pattern, flags) {
      try {
        return new NativeRegExp(pattern, flags);
      } catch (err) {
        var patStr = typeof pattern === "string" ? pattern : String(pattern);
        // Preserve intentional feature-detection probes so libraries use their built-in fallbacks
        if (
          patStr === "(?<=1)(?<!1)" ||
          patStr === "(^|(?<!\\n))\\n+(?!\\n|$)" ||
          patStr.indexOf("(?<![ \\t])[ \\t]*\\r?\\n") >= 0
        ) {
          throw err;
        }
        if (patStr.indexOf("(?<=") >= 0 || patStr.indexOf("(?<!") >= 0) {
          var stripped = stripLookbehindGroups(patStr);
          return new NativeRegExp(stripped, flags);
        }
        throw err;
      }
    };
    SafeRegExp.prototype = NativeRegExp.prototype;
    Object.setPrototypeOf(SafeRegExp, NativeRegExp);
    try {
      global.RegExp = SafeRegExp;
    } catch (_) {}
  }

  global.__paseoIos15 = {
    version: "0.1.0",
    supportsLookbehind: supportsLookbehind,
    reNotEscaped: createNotEscapedMatcher,
    stripLookbehindGroups: stripLookbehindGroups,
  };

  // 16. Non-intrusive on-screen error overlay (only appears if an uncaught JS error fires on mobile)
  if (typeof global.addEventListener === "function" && typeof global.document !== "undefined") {
    var showError = function (label, detail) {
      try {
        var id = "__paseo_ios15_err_box";
        var box = global.document.getElementById(id);
        if (!box) {
          box = global.document.createElement("div");
          box.id = id;
          box.style.cssText =
            "position:fixed;left:8px;right:8px;bottom:8px;z-index:2147483647;" +
            "background:rgba(120,20,20,0.95);color:#fff;font:12px/1.4 monospace;" +
            "padding:10px;border-radius:8px;max-height:40vh;overflow:auto;" +
            "white-space:pre-wrap;word-break:break-word;box-shadow:0 4px 16px rgba(0,0,0,0.4);";
          var closeBtn = global.document.createElement("button");
          closeBtn.textContent = "Close";
          closeBtn.style.cssText =
            "float:right;margin-left:8px;background:#fff;color:#000;border:0;border-radius:4px;padding:2px 6px;";
          closeBtn.onclick = function () {
            box.remove();
          };
          box.appendChild(closeBtn);
          var pre = global.document.createElement("div");
          pre.id = id + "_text";
          box.appendChild(pre);
          (global.document.body || global.document.documentElement).appendChild(box);
        }
        var textEl = global.document.getElementById(id + "_text");
        if (textEl) {
          textEl.textContent += "[" + label + "] " + detail + "\n";
        }
      } catch (_) {}
    };
    global.addEventListener("error", function (e) {
      var msg = (e && e.message) || String(e);
      var loc = e && e.filename ? " (" + e.filename.split("/").pop() + ":" + e.lineno + ":" + e.colno + ")" : "";
      showError("ERR", msg + loc);
    });
    global.addEventListener("unhandledrejection", function (e) {
      var r = e && e.reason;
      var msg = r && r.stack ? r.stack : String(r);
      showError("PROMISE", msg);
    });
  }
})(typeof globalThis !== "undefined" ? globalThis : window);

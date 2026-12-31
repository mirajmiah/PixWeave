/**
 * Lightweight browser compatibility polyfills for modern ES2024-ES2026 APIs
 * used by pdfjs-dist v6 so older Microsoft Edge / Chrome / Safari builds never crash.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */

const mapProto = Map.prototype as any;
if (typeof mapProto.getOrInsert !== 'function') {
  mapProto.getOrInsert = function (key: any, defaultValue: any) {
    if (this.has(key)) return this.get(key);
    this.set(key, defaultValue);
    return defaultValue;
  };
}
if (typeof mapProto.getOrInsertComputed !== 'function') {
  mapProto.getOrInsertComputed = function (key: any, callbackFn: (k: any) => any) {
    if (this.has(key)) return this.get(key);
    const val = callbackFn(key);
    this.set(key, val);
    return val;
  };
}

const promiseCtor = Promise as any;
if (typeof promiseCtor.withResolvers !== 'function') {
  promiseCtor.withResolvers = function () {
    let resolve!: (value: any) => void;
    let reject!: (reason?: any) => void;
    const promise = new Promise((res, rej) => {
      resolve = res;
      reject = rej;
    });
    return { promise, resolve, reject };
  };
}
if (typeof promiseCtor.try !== 'function') {
  promiseCtor.try = function (fn: (...args: any[]) => any, ...args: any[]) {
    return new Promise((resolve) => resolve(fn(...args)));
  };
}

const mathObj = Math as any;
if (typeof mathObj.sumPrecise !== 'function') {
  mathObj.sumPrecise = function (items: Iterable<number>) {
    let sum = 0;
    for (const v of items) sum += Number(v);
    return sum;
  };
}

const u8Ctor = Uint8Array as any;
if (typeof u8Ctor.fromBase64 !== 'function') {
  u8Ctor.fromBase64 = function (b64: string) {
    const clean = String(b64).replace(/\s+/g, '');
    const bin = atob(clean);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  };
}

const arrProto = Array.prototype as any;
if (typeof arrProto.findLast !== 'function') {
  arrProto.findLast = function (predicate: (v: any, i: number, a: any[]) => boolean, thisArg?: any) {
    for (let i = this.length - 1; i >= 0; i--) {
      if (predicate.call(thisArg, this[i], i, this)) return this[i];
    }
    return undefined;
  };
}

export {};

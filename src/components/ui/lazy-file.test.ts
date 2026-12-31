import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { lazyFile } from "./lazy-file";

// A page with script tags, and Turbopack's way with them: one promise per file for the life of the page,
// rejected by the onerror it set, resolved when any tag for the file runs.
class Script {
  onerror: () => void = () => {};
  src = "";
  setAttribute(_: string, src: string) {
    this.src = src;
  }
  getAttribute() {
    return this.src;
  }
  replaceWith(next: Script) {
    scripts.splice(scripts.indexOf(this), 1, next);
    added++;
  }
}
let scripts: Script[];
let added: number;
let land: () => void;
let remembered: Promise<string> | undefined;
const FILE = "/_next/static/chunks/form.js?dpl=1";
function importFile() {
  return (remembered ??= new Promise<string>((resolve, reject) => {
    const script = new Script();
    script.src = FILE;
    script.onerror = () => reject(new Error("remembered"));
    land = () => resolve("form");
    scripts.push(script);
    added++;
  }));
}
const last = () => scripts[scripts.length - 1];

beforeEach(() => {
  vi.useFakeTimers();
  [scripts, added, remembered] = [[new Script()], 0, undefined];
  vi.stubGlobal("document", { get scripts() { return scripts; }, createElement: () => new Script() });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("asks for the file once, however many callers", async () => {
  const load = lazyFile(importFile);
  const calls = [load(), load(), load()];
  land();
  expect(await Promise.all(calls)).toEqual(["form", "form", "form"]);
  await load();
  expect(added).toBe(1);
});

it("tries again once by itself, with a new tag for the same file", async () => {
  const loaded = lazyFile(importFile)();
  last().onerror();
  await vi.advanceTimersByTimeAsync(1000);
  expect(added).toBe(2);
  expect(last().src).toBe(FILE);
  land();
  expect(await loaded).toBe("form");
});

it("rejects after the second failure, asks for nothing more by itself, and a later call still gets the file", async () => {
  const load = lazyFile(importFile);
  for (let round = 1; round <= 2; round++) {
    const outcome = load().catch(() => "failed");
    last().onerror();
    await vi.advanceTimersByTimeAsync(1000);
    last().onerror();
    expect(await outcome).toBe("failed");
    await vi.advanceTimersByTimeAsync(60_000);
    expect(added).toBe(2 * round);
  }
  const loaded = load();
  expect(added).toBe(5);
  land();
  expect(await loaded).toBe("form");
});

it("imports from scratch when the import itself gave up", async () => {
  const importer = vi.fn().mockRejectedValueOnce(new Error("time limit")).mockResolvedValueOnce("form");
  const loaded = lazyFile(importer)();
  await vi.advanceTimersByTimeAsync(1000);
  expect(await loaded).toBe("form");
});

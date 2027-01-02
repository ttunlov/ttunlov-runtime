/**
 * Tests for `ttunlov:platform/path` constants, path manipulation, and containment checks.
 */
import { getOperatingSystem, OPERATING_SYSTEM } from "ttunlov:platform/operating-system";
import {
  APPLICATION_DIRECTORIES,
  basename,
  DELIMITER,
  dirname,
  extname,
  format,
  isAbsolute,
  isSubPath,
  join,
  normalize,
  normalizeRelativePath,
  NULL_DEVICE_PATH,
  parse,
  PathError,
  relative,
  relativeSegments,
  resolve,
  SEPARATOR,
  splitSegments,
  TEMPORARY_DIRECTORY,
  USER_DIRECTORIES,
} from "ttunlov:platform/path";
import { assertThrows } from "ttunlov:test/asserts";
import { expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";

const isWindows = getOperatingSystem() === OPERATING_SYSTEM.windows;

describe("ttunlov:platform/path", () => {
  test("platform constants and standard directory objects are populated and frozen", () => {
    expect(SEPARATOR).toBe(isWindows ? "\\" : "/");
    expect(DELIMITER).toBe(isWindows ? ";" : ":");
    expect(NULL_DEVICE_PATH).toBe(isWindows ? "\\\\.\\nul" : "/dev/null");
    expect(TEMPORARY_DIRECTORY.length).toBeGreaterThan(0);

    expect(Object.isFrozen(APPLICATION_DIRECTORIES)).toBe(true);
    expect(APPLICATION_DIRECTORIES.data.length).toBeGreaterThan(0);
    expect(APPLICATION_DIRECTORIES.config.length).toBeGreaterThan(0);
    expect(APPLICATION_DIRECTORIES.state.length).toBeGreaterThan(0);
    expect(APPLICATION_DIRECTORIES.cache.length).toBeGreaterThan(0);

    expect(Object.isFrozen(USER_DIRECTORIES)).toBe(true);
  });

  test("isAbsolute distinguishes absolute and relative paths", () => {
    expect(isAbsolute("")).toBe(false);
    expect(isAbsolute("relative/file.txt")).toBe(false);
    expect(isAbsolute("./file.txt")).toBe(false);
    expect(isAbsolute("../file.txt")).toBe(false);
    expect(isAbsolute("/tmp/file.txt")).toBe(true);
  });

  test("normalize collapses repeated separators and resolves dot segments", () => {
    expect(normalize("")).toBe(".");
    expect(normalize(".")).toBe(".");
    expect(normalize("a//b/./c/../d")).toBe(join("a", "b", "d"));
    expect(normalize("/a/b/../../c")).toBe(isWindows ? "\\c" : "/c");
    expect(normalize("../../a")).toBe(join("..", "..", "a"));
    if (!isWindows) {
      expect(normalize("/a/b/")).toBe("/a/b/");
      expect(normalize("///")).toBe("/");
    }
  });

  test("normalizeRelativePath validates and converts relative paths to POSIX form", () => {
    expect(normalizeRelativePath("icons/./logo.png")).toBe("icons/logo.png");
    expect(normalizeRelativePath("assets\\images\\hero.webp")).toBe("assets/images/hero.webp");
    expect(normalizeRelativePath("a//b/c")).toBe("a/b/c");

    assertThrows(() => normalizeRelativePath(""), PathError);
    assertThrows(() => normalizeRelativePath("."), PathError);
    assertThrows(() => normalizeRelativePath("/absolute/path.txt"), PathError);
    assertThrows(() => normalizeRelativePath("a/../b"), PathError);
    assertThrows(() => normalizeRelativePath("../escape.txt"), PathError);
  });

  test("join, resolve, and relative compute normalized paths", () => {
    expect(join()).toBe(".");
    expect(join("", "")).toBe(".");
    expect(join("alpha", "beta", "..", "gamma")).toBe(`alpha${SEPARATOR}gamma`);

    const resolvedFromEmpty = resolve();
    expect(isAbsolute(resolvedFromEmpty)).toBe(true);

    const absoluteRoot = isWindows ? "C:\\srv\\app" : "/srv/app";
    const absoluteChild = isWindows ? "C:\\srv\\app\\logs\\app.log" : "/srv/app/logs/app.log";
    const absoluteSibling = isWindows ? "C:\\srv\\other\\file.txt" : "/srv/other/file.txt";

    expect(resolve(absoluteRoot, "logs", "app.log")).toBe(absoluteChild);
    expect(relative(absoluteRoot, absoluteRoot)).toBe("");
    expect(relative(absoluteRoot, absoluteChild)).toBe(`logs${SEPARATOR}app.log`);
    expect(relative(absoluteRoot, absoluteSibling)).toBe(`..${SEPARATOR}other${SEPARATOR}file.txt`);
  });

  test("dirname, basename, extname, parse, and format round-trip components", () => {
    expect(dirname("")).toBe(".");
    expect(dirname("file.txt")).toBe(".");
    expect(basename("")).toBe("");
    expect(basename("/tmp/logs/app.log")).toBe("app.log");
    expect(basename("/tmp/logs/app.log", ".log")).toBe("app");
    expect(extname("README.md")).toBe(".md");
    expect(extname("archive.tar.gz")).toBe(".gz");
    expect(extname(".hidden")).toBe("");
    expect(extname("no-extension")).toBe("");

    if (!isWindows) {
      expect(dirname("/")).toBe("/");
      expect(dirname("/tmp/logs/app.log")).toBe("/tmp/logs");
      expect(dirname("/tmp/logs/")).toBe("/tmp");
      expect(basename("/")).toBe("");

      const parsed = parse("/tmp/notes.txt");
      expect(parsed).toEqual({
        root: "/",
        directory: "/tmp",
        base: "notes.txt",
        name: "notes",
        extension: ".txt",
      });
      expect(format(parsed)).toBe("/tmp/notes.txt");
      expect(format({ directory: "/tmp", name: "draft", extension: ".md" })).toBe("/tmp/draft.md");
      expect(format({ root: "/", base: "etc" })).toBe("/etc");
    }

    expect(parse("")).toEqual({ root: "", directory: "", base: "", name: "", extension: "" });
  });

  test("splitSegments, relativeSegments, and isSubPath enforce segment boundaries", () => {
    expect(splitSegments("/var/app//assets/../icons/logo.png")).toEqual([
      "var",
      "app",
      "icons",
      "logo.png",
    ]);
    expect(splitSegments(".")).toEqual([]);

    const parent = isWindows ? "C:\\srv\\app" : "/srv/app";
    const child = isWindows ? "C:\\srv\\app\\assets\\logo.png" : "/srv/app/assets/logo.png";
    const prefixCollision = isWindows ? "C:\\srv\\app-other\\logo.png" : "/srv/app-other/logo.png";

    expect(relativeSegments(parent, parent)).toEqual([]);
    expect(relativeSegments(parent, child)).toEqual(["assets", "logo.png"]);
    expect(relativeSegments(parent, prefixCollision)).toBeNull();
    expect(isSubPath(parent, child)).toBe(true);
    expect(isSubPath(parent, prefixCollision)).toBe(false);
  });
});

import type { DirectoryHandleLike } from "ttunlov:shared/assets";
import {
  AssetError,
  createAssetStore,
  createDirectoryAssetStore,
  createFetchAssetStore,
} from "ttunlov:shared/assets";
import { assertRejects, assertThrows, expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";

describe("AssetError", () => {
  test("sets name, message, and optional cause", () => {
    const underlyingError = new Error("disk failure");
    const assetError = new AssetError("load failed", { cause: underlyingError });
    expect(assetError).toBeInstanceOf(Error);
    expect(assetError).toBeInstanceOf(AssetError);
    expect(assetError.name).toBe("AssetError");
    expect(assetError.message).toBe("load failed");
    expect(assetError.cause).toBe(underlyingError);
  });
});

describe("createAssetStore", () => {
  test("validates options.load", () => {
    assertThrows(() => {
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- intentional invalid-type input for runtime validation test
      createAssetStore({ load: undefined as unknown as () => Promise<Blob> });
    }, AssetError);
  });

  test("deduplicates concurrent loads, caches, reference counts, and revokes on disposal", async () => {
    let loadCallCount = 0;
    using store = createAssetStore({
      async load(assetPath: string): Promise<Blob> {
        loadCallCount += 1;
        await Promise.resolve();
        return new Blob([`content:${assetPath}`], { type: "text/plain" });
      },
    });

    expect(store.disposed).toBe(false);
    expect(store.has("icons/logo.txt")).toBe(false);

    const [firstHandle, secondHandle] = await Promise.all([
      store.acquire("icons/logo.txt"),
      store.acquire("./icons/logo.txt"),
    ]);

    expect(loadCallCount).toBe(1);
    expect(store.has("icons/logo.txt")).toBe(true);
    expect(firstHandle.path).toBe("icons/logo.txt");
    expect(firstHandle.size).toBe("content:icons/logo.txt".length);
    expect(firstHandle.type).toBe("text/plain");
    expect(firstHandle.url).toBe(secondHandle.url);
    expect(firstHandle.disposed).toBe(false);

    firstHandle[Symbol.dispose]();
    firstHandle[Symbol.dispose]();
    expect(firstHandle.disposed).toBe(true);
    expect(store.has("icons/logo.txt")).toBe(true);

    secondHandle[Symbol.dispose]();
    expect(secondHandle.disposed).toBe(true);
    expect(store.has("icons/logo.txt")).toBe(false);
  });

  test("pins preloaded assets until evicted", async () => {
    let loadCallCount = 0;
    using store = createAssetStore({
      load(): Promise<Blob> {
        loadCallCount += 1;
        return Promise.resolve(new Blob(["pinned"], { type: "text/plain" }));
      },
    });

    await store.preload("banner.txt");
    expect(loadCallCount).toBe(1);
    expect(store.has("banner.txt")).toBe(true);

    const handle = await store.acquire("banner.txt");
    handle[Symbol.dispose]();
    expect(store.has("banner.txt")).toBe(true);

    store.evict("banner.txt");
    expect(store.has("banner.txt")).toBe(false);

    await store.preload("first.txt");
    await store.preload("second.txt");
    store.evict();
    expect(store.has("first.txt")).toBe(false);
    expect(store.has("second.txt")).toBe(false);
  });

  test("rejects invalid paths, traversal attempts, and disposed stores", async () => {
    const store = createAssetStore({
      load(): Promise<Blob> {
        return Promise.resolve(new Blob(["ok"], { type: "text/plain" }));
      },
    });

    expect(store.has("")).toBe(false);
    expect(store.has("../escape.txt")).toBe(false);

    await assertRejects(() => store.acquire(""), AssetError);
    await assertRejects(() => store.acquire("/absolute.txt"), AssetError);
    await assertRejects(() => store.acquire("dir\\file.txt"), AssetError);
    await assertRejects(() => store.acquire("../escape.txt"), AssetError);

    store[Symbol.dispose]();
    expect(store.disposed).toBe(true);
    store[Symbol.dispose]();
    await assertRejects(() => store.acquire("after.txt"), AssetError);
    await assertRejects(() => store.preload("after.txt"), AssetError);
  });

  test("wraps non-AssetError loader failures in AssetError with cause", async () => {
    using store = createAssetStore({
      load(): Promise<Blob> {
        return Promise.reject(new RangeError("loader boom"));
      },
    });

    const caughtError = await assertRejects(() => store.acquire("fail.txt"), AssetError);
    expect(caughtError).toBeInstanceOf(AssetError);
    if (caughtError instanceof AssetError) {
      expect(caughtError.cause).toBeInstanceOf(RangeError);
    }
  });
});

describe("createDirectoryAssetStore", () => {
  test("validates directory option and loads nested files", async () => {
    assertThrows(() => {
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- intentional invalid-type input for runtime validation test
      createDirectoryAssetStore({ directory: undefined as unknown as DirectoryHandleLike });
    }, AssetError);

    const mockDirectory: DirectoryHandleLike = {
      getDirectoryHandle(name: string): Promise<DirectoryHandleLike> {
        if (name !== "icons") {
          return Promise.reject(new Error(`Missing directory: ${name}`));
        }
        return Promise.resolve({
          getDirectoryHandle(): Promise<unknown> {
            return Promise.reject(new Error("No further nesting"));
          },
          getFileHandle(filename: string) {
            return Promise.resolve({
              getFile(): Promise<File> {
                return Promise.resolve(
                  new File([`svg:${filename}`], filename, { type: "image/svg+xml" }),
                );
              },
            });
          },
        });
      },
      getFileHandle(filename: string) {
        return Promise.resolve({
          getFile(): Promise<File> {
            return Promise.resolve(
              new File([`root:${filename}`], filename, { type: "text/plain" }),
            );
          },
        });
      },
    };

    using store = createDirectoryAssetStore({ directory: mockDirectory });
    using iconAsset = await store.acquire("icons/logo.svg");
    expect(iconAsset.path).toBe("icons/logo.svg");
    expect(iconAsset.type).toBe("image/svg+xml");
    expect(iconAsset.size).toBe("svg:logo.svg".length);
  });
});

describe("createFetchAssetStore", () => {
  test("validates baseURL and rejects origin/path escapes", async () => {
    assertThrows(() => {
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- intentional invalid-type input for runtime validation test
      createFetchAssetStore({ baseURL: undefined as unknown as string });
    }, AssetError);

    using store = createFetchAssetStore({
      baseURL: "https://example.com/assets/",
    });
    await assertRejects(() => store.acquire("https://evil.example/a.txt"), AssetError);
  });
});

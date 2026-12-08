import { describe, expect, it } from "vitest";
import { buildCollectionFolderTree, listAllFolderPaths } from "../folderTree";
import { createBlankRequest } from "../tabsReducer";
import type { Collection } from "../types";

function makeCollection(): Collection {
  const health = { ...createBlankRequest(null), id: "r1", name: "Health Check", sort_order: 1 };
  const login = {
    ...createBlankRequest("auth/oauth"),
    id: "r2",
    name: "OAuth Login",
    sort_order: 1,
  };
  const createOrder = {
    ...createBlankRequest("orders"),
    id: "r3",
    name: "Create Order",
    sort_order: 2,
  };

  return {
    version: 1,
    id: "col-1",
    slug: "proj1",
    name: "Proj 1 API",
    auth: { type: "none" },
    variables: [],
    scripts: {},
    folders: ["empty-folder", "auth/oauth", "orders"],
    requests: [health, login, createOrder],
  };
}

describe("folderTree builder", () => {
  it("merges explicit empty folders and nested request folder paths", () => {
    const tree = buildCollectionFolderTree(makeCollection());
    expect(tree.rootRequests.map((r) => r.name)).toEqual(["Health Check"]);
    expect(tree.folders.map((f) => f.name)).toEqual(["auth", "empty-folder", "orders"]);

    const auth = tree.folders[0];
    expect(auth.fullPath).toBe("auth");
    expect(auth.totalRequests).toBe(1);
    expect(auth.folders[0].fullPath).toBe("auth/oauth");
    expect(auth.folders[0].requests[0].name).toBe("OAuth Login");

    const empty = tree.folders[1];
    expect(empty.fullPath).toBe("empty-folder");
    expect(empty.totalRequests).toBe(0);
  });

  it("filters nested folders and requests by search query", () => {
    const tree = buildCollectionFolderTree(makeCollection(), "oauth");
    expect(tree.rootRequests).toHaveLength(0);
    expect(tree.folders).toHaveLength(1);
    expect(tree.folders[0].name).toBe("auth");
    expect(tree.folders[0].folders[0].name).toBe("oauth");
    expect(tree.totalMatched).toBe(1);
  });

  it("lists all unique sorted folder paths including parent folders", () => {
    const paths = listAllFolderPaths(makeCollection());
    expect(paths).toEqual(["auth", "auth/oauth", "empty-folder", "orders"]);
  });
});

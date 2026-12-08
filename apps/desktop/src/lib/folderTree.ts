import type { Collection, SavedRequest } from "./types";

export interface FolderTreeNode {
  name: string;
  fullPath: string;
  folders: FolderTreeNode[];
  requests: SavedRequest[];
  totalRequests: number;
}

export interface BuiltCollectionTree {
  rootRequests: SavedRequest[];
  folders: FolderTreeNode[];
  totalMatched: number;
  matchesCollectionName: boolean;
}

function normalizeFolderPath(raw: string | null | undefined): string {
  if (!raw) return "";
  return raw
    .replace(/\\/g, "/")
    .split("/")
    .map((s) => s.trim())
    .filter(Boolean)
    .join("/");
}

function requestMatchesQuery(req: SavedRequest, folderPath: string, terms: string[]): boolean {
  if (terms.length === 0) return true;
  const haystack = [
    req.name,
    req.http?.method ?? req.protocol,
    req.http?.url ?? "",
    folderPath,
    ...(req.tags ?? []),
  ]
    .join(" ")
    .toLowerCase();
  return terms.every((t) => haystack.includes(t));
}

function countTreeRequests(node: FolderTreeNode): number {
  let total = node.requests.length;
  for (const child of node.folders) {
    total += countTreeRequests(child);
  }
  node.totalRequests = total;
  return total;
}

function sortTree(node: FolderTreeNode): void {
  node.folders.sort((a, b) => a.name.localeCompare(b.name));
  node.requests.sort(
    (a, b) => a.sort_order - b.sort_order || a.name.localeCompare(b.name)
  );
  for (const child of node.folders) {
    sortTree(child);
  }
}

function pruneTreeForSearch(node: FolderTreeNode, terms: string[]): FolderTreeNode | null {
  const folderMatches = terms.every((t) => node.fullPath.toLowerCase().includes(t));
  if (folderMatches) {
    countTreeRequests(node);
    return node;
  }
  const keptChildren: FolderTreeNode[] = [];
  for (const child of node.folders) {
    const pruned = pruneTreeForSearch(child, terms);
    if (pruned) keptChildren.push(pruned);
  }
  if (node.requests.length === 0 && keptChildren.length === 0) {
    return null;
  }
  const next: FolderTreeNode = {
    ...node,
    folders: keptChildren,
  };
  countTreeRequests(next);
  return next;
}

/**
 * Builds a nested folder + request tree for a Collection, merging explicit disk folders
 * (including empty folders) with every request's `folder_path`.
 */
export function buildCollectionFolderTree(
  collection: Collection,
  searchQuery = ""
): BuiltCollectionTree {
  const trimmed = searchQuery.trim().toLowerCase();
  const terms = trimmed ? trimmed.split(/\s+/).filter(Boolean) : [];
  const matchesCollectionName =
    terms.length > 0 &&
    terms.every(
      (t) =>
        collection.name.toLowerCase().includes(t) ||
        collection.slug.toLowerCase().includes(t)
    );

  const effectiveTerms = matchesCollectionName ? [] : terms;

  const root: FolderTreeNode = {
    name: "",
    fullPath: "",
    folders: [],
    requests: [],
    totalRequests: 0,
  };

  const folderIndex = new Map<string, FolderTreeNode>();
  folderIndex.set("", root);

  const ensureFolder = (folderPath: string): FolderTreeNode => {
    const clean = normalizeFolderPath(folderPath);
    if (!clean) return root;
    const existing = folderIndex.get(clean);
    if (existing) return existing;

    const segments = clean.split("/");
    let currentPath = "";
    let parent = root;
    for (const seg of segments) {
      currentPath = currentPath ? `${currentPath}/${seg}` : seg;
      let node = folderIndex.get(currentPath);
      if (!node) {
        node = {
          name: seg,
          fullPath: currentPath,
          folders: [],
          requests: [],
          totalRequests: 0,
        };
        folderIndex.set(currentPath, node);
        parent.folders.push(node);
      }
      parent = node;
    }
    return parent;
  };

  for (const folder of collection.folders ?? []) {
    ensureFolder(folder);
  }

  for (const req of collection.requests ?? []) {
    const fp = normalizeFolderPath(req.folder_path);
    if (!requestMatchesQuery(req, fp, effectiveTerms)) {
      continue;
    }
    const target = ensureFolder(fp);
    target.requests.push(req);
  }

  sortTree(root);

  if (effectiveTerms.length > 0) {
    const prunedFolders: FolderTreeNode[] = [];
    for (const child of root.folders) {
      const kept = pruneTreeForSearch(child, effectiveTerms);
      if (kept) prunedFolders.push(kept);
    }
    root.folders = prunedFolders;
  }

  const totalMatched = countTreeRequests(root);
  return {
    rootRequests: root.requests,
    folders: root.folders,
    totalMatched,
    matchesCollectionName,
  };
}

/**
 * Returns all unique sorted folder paths across a collection (both explicit empty folders and request folder paths).
 */
export function listAllFolderPaths(collection: Collection): string[] {
  const set = new Set<string>();
  const addWithAncestors = (raw: string | null | undefined) => {
    const clean = normalizeFolderPath(raw);
    if (!clean) return;
    const parts = clean.split("/");
    let cur = "";
    for (const p of parts) {
      cur = cur ? `${cur}/${p}` : p;
      set.add(cur);
    }
  };
  for (const f of collection.folders ?? []) addWithAncestors(f);
  for (const r of collection.requests ?? []) addWithAncestors(r.folder_path);
  return [...set].sort((a, b) => a.localeCompare(b));
}

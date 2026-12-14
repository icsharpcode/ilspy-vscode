import { beforeEach, describe, expect, it, vi } from "vitest";

let activeEditorCallback: ((editor: unknown) => void) | undefined;

vi.mock("vscode", () => {
  return {
    commands: {
      registerCommand: vi.fn(),
      executeCommand: vi.fn(),
    },
    window: {
      onDidChangeActiveTextEditor: vi.fn((callback: unknown) => {
        activeEditorCallback = callback as (editor: unknown) => void;
        return { dispose: vi.fn() };
      }),
    },
    Uri: {
      file: (fsPath: string) => {
        const uri = {
          fsPath,
          scheme: "file",
          query: "",
          with(opts: Record<string, unknown>) {
            return Object.assign(uri, opts);
          },
        };
        return uri;
      },
    },
  };
});

import {
  AvailableNodeCommands,
  NodeType,
} from "../extension-types";
import { nodeDataToUri } from "./nodeUri";
import { registerRevealActiveDecompiledNodeInTree } from "./revealActiveDecompiledNodeInTree";

function createTreeView() {
  return { reveal: vi.fn(async () => undefined) };
}

function createEditor(scheme: string, query = "") {
  const node = {
    metadata: {
      assemblyPath: "/tmp/MyAssembly.dll",
      type: NodeType.Class,
      name: "MyType",
      symbolToken: 123,
      parentSymbolToken: 45,
      availableCommands: AvailableNodeCommands.Decompile,
    },
    displayName: "MyType",
    description: "",
    mayHaveChildren: true,
    modifiers: 0,
    flags: 0,
  };
  const uri =
    scheme === "ilspy"
      ? nodeDataToUri(node)
      : { scheme, fsPath: "/tmp/file.cs", query };
  return { document: { uri } };
}

describe("registerRevealActiveDecompiledNodeInTree", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    activeEditorCallback = undefined;
  });

  it("reveals the node of an activated ilspy document in the tree", () => {
    const treeView = createTreeView();
    registerRevealActiveDecompiledNodeInTree(treeView as never);

    expect(activeEditorCallback).toBeDefined();
    activeEditorCallback!(createEditor("ilspy"));

    expect(treeView.reveal).toHaveBeenCalledWith(
      expect.objectContaining({
        metadata: expect.objectContaining({ symbolToken: 123 }),
      }),
      { expand: true, select: true, focus: true },
    );
  });

  it("ignores editors with other schemes", () => {
    const treeView = createTreeView();
    registerRevealActiveDecompiledNodeInTree(treeView as never);

    activeEditorCallback!(createEditor("file"));
    activeEditorCallback!(undefined);

    expect(treeView.reveal).not.toHaveBeenCalled();
  });
});

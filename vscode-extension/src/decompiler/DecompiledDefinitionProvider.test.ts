import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("vscode", () => {
  class Position {
    constructor(
      public line: number,
      public character: number,
    ) {}
  }

  class Location {
    constructor(
      public uri: unknown,
      public rangeOrPosition: unknown,
    ) {}
  }

  return {
    Position,
    Location,
    languages: {
      registerDefinitionProvider: vi.fn(),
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

import type { CancellationToken, TextDocument } from "vscode";
import * as vscode from "vscode";
import {
  AvailableNodeCommands,
  Node,
  NodeMetadata,
  NodeType,
  SymbolReference,
} from "../extension-types";
import {
  DecompiledDefinitionProvider,
  registerDecompiledDefinitionProvider,
} from "./DecompiledDefinitionProvider";
import { ILSPY_URI_SCHEME, nodeDataToUri } from "./nodeUri";

function createNodeMetadata(overrides?: Partial<NodeMetadata>): NodeMetadata {
  return {
    assemblyPath: "/tmp/MyAssembly.dll",
    type: NodeType.Class,
    name: "MyType",
    symbolToken: 123,
    parentSymbolToken: 45,
    availableCommands: AvailableNodeCommands.Decompile,
    ...overrides,
  };
}

function createNode(overrides?: Partial<Node>): Node {
  return {
    displayName: "MyType",
    description: "class",
    mayHaveChildren: true,
    modifiers: 0,
    flags: 0,
    metadata: createNodeMetadata(),
    ...overrides,
  };
}

function createDocument(node: Node): TextDocument {
  return {
    uri: nodeDataToUri(node),
  } as TextDocument;
}

function createReference(overrides?: Partial<SymbolReference>): SymbolReference {
  return {
    startLine: 7,
    startCharacter: 10,
    endLine: 7,
    endCharacter: 17,
    target: createNodeMetadata({
      name: "_ProgId",
      type: NodeType.Field,
      symbolToken: 300,
      parentSymbolToken: 123,
    }),
    ...overrides,
  };
}

describe("DecompiledDefinitionProvider", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("returns a location for the symbol reference at the position", async () => {
    const provider = new DecompiledDefinitionProvider(() => [createReference()]);

    const definition = await provider.provideDefinition(
      createDocument(createNode()),
      new vscode.Position(7, 12),
      { isCancellationRequested: false } as CancellationToken,
    );

    expect(definition).toBeDefined();
    const location = definition as vscode.Location;
    expect(location.uri.scheme).toBe(ILSPY_URI_SCHEME);
    expect(location.uri.query).toContain("300");
  });

  it("prefers the innermost of overlapping references", async () => {
    const outer = createReference({
      startCharacter: 4,
      endCharacter: 30,
      target: createNodeMetadata({ name: "Outer", symbolToken: 400 }),
    });
    const inner = createReference({
      target: createNodeMetadata({ name: "Inner", symbolToken: 401 }),
    });

    const provider = new DecompiledDefinitionProvider(() => [outer, inner]);

    const definition = await provider.provideDefinition(
      createDocument(createNode()),
      new vscode.Position(7, 12),
      { isCancellationRequested: false } as CancellationToken,
    );

    expect((definition as vscode.Location).uri.query).toContain("401");
  });

  it("returns undefined when no reference covers the position", async () => {
    const provider = new DecompiledDefinitionProvider(() => [
      createReference({ startLine: 1, endLine: 1, startCharacter: 0, endCharacter: 5 }),
    ]);

    const definition = await provider.provideDefinition(
      createDocument(createNode()),
      new vscode.Position(7, 12),
      { isCancellationRequested: false } as CancellationToken,
    );

    expect(definition).toBeUndefined();
  });

  it("returns undefined when no references are cached", async () => {
    const provider = new DecompiledDefinitionProvider(() => undefined);

    const definition = await provider.provideDefinition(
      createDocument(createNode()),
      new vscode.Position(7, 12),
      { isCancellationRequested: false } as CancellationToken,
    );

    expect(definition).toBeUndefined();
  });

  it("returns undefined for non-ilspy documents", async () => {
    const getSymbolReferences = vi.fn(() => [createReference()]);
    const provider = new DecompiledDefinitionProvider(getSymbolReferences);
    const document = {
      uri: { scheme: "file" },
    } as unknown as TextDocument;

    const definition = await provider.provideDefinition(
      document,
      new vscode.Position(7, 12),
      { isCancellationRequested: false } as CancellationToken,
    );

    expect(definition).toBeUndefined();
    expect(getSymbolReferences).not.toHaveBeenCalled();
  });

  it("registers a definition provider for the ilspy scheme", () => {
    registerDecompiledDefinitionProvider(() => undefined);
    expect(vscode.languages.registerDefinitionProvider).toHaveBeenCalledWith(
      { scheme: ILSPY_URI_SCHEME },
      expect.any(DecompiledDefinitionProvider),
    );
  });
});

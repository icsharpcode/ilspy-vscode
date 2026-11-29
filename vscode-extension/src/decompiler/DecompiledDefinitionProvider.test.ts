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
    commands: {
      executeCommand: vi.fn(),
    },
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
import type IILSpyBackend from "./IILSpyBackend";
import {
  AvailableNodeCommands,
  LanguageName,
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
import type {
  AddAssemblyParams,
  AddAssemblyResponse,
} from "../protocol/addAssembly";
import type { AnalyzeParams, AnalyzeResponse } from "../protocol/analyze";
import type DecompileResponse from "../protocol/DecompileResponse";
import type { DecompileNodeParams } from "../protocol/decompileNode";
import type ExportNodeResponse from "../protocol/exportNode";
import type { ExportNodeParams } from "../protocol/exportNode";
import type { GetNodesParams, GetNodesResponse } from "../protocol/getNodes";
import type {
  GetNodeAtPositionParams,
  GetNodeAtPositionResponse,
} from "../protocol/getNodeAtPosition";
import type {
  GetNodePositionsParams,
  GetNodePositionsResponse,
} from "../protocol/getNodePositions";
import type {
  InitWithAssembliesParams,
  InitWithAssembliesResponse,
} from "../protocol/initWithAssemblies";
import type {
  RemoveAssemblyParams,
  RemoveAssemblyResponse,
} from "../protocol/removeAssembly";
import type { SearchParams, SearchResponse } from "../protocol/search";
import type {
  ResolveNodePathParams,
  ResolveNodePathResponse,
} from "../protocol/resolveNodePath";

function createBackend(): IILSpyBackend {
  return {
    sendInitWithAssemblies: vi.fn(
      async (_params: InitWithAssembliesParams) =>
        null as InitWithAssembliesResponse | null,
    ),
    sendAddAssembly: vi.fn(
      async (_params: AddAssemblyParams) => null as AddAssemblyResponse | null,
    ),
    sendRemoveAssembly: vi.fn(
      async (_params: RemoveAssemblyParams) =>
        null as RemoveAssemblyResponse | null,
    ),
    sendDecompileNode: vi.fn(
      async (_params: DecompileNodeParams) => null as DecompileResponse | null,
    ),
    sendGetNodes: vi.fn(
      async (_params: GetNodesParams) => null as GetNodesResponse | null,
    ),
    sendGetNodePositions: vi.fn(
      async (_params: GetNodePositionsParams) =>
        null as GetNodePositionsResponse | null,
    ),
    sendGetNodeAtPosition: vi.fn(
      async (_params: GetNodeAtPositionParams) =>
        null as GetNodeAtPositionResponse | null,
    ),
    sendResolveNodePath: vi.fn(
      async (_params: ResolveNodePathParams) =>
        null as ResolveNodePathResponse | null,
    ),
    sendSearch: vi.fn(
      async (_params: SearchParams) => null as SearchResponse | null,
    ),
    sendAnalyze: vi.fn(
      async (_params: AnalyzeParams) => null as AnalyzeResponse | null,
    ),
    sendExportAssembly: vi.fn(
      async (_params: ExportNodeParams, _token?: CancellationToken) =>
        null as ExportNodeResponse | null,
    ),
  };
}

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

describe("DecompiledDefinitionProvider", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("returns a location for the resolved node without navigating (VS Code peeks on hover, navigates on Ctrl/Cmd+Click)", async () => {
    const backend = createBackend();
    const sourceNode = createNode();
    const targetNode = createNode({
      displayName: "_ProgId",
      metadata: createNodeMetadata({
        name: "_ProgId",
        type: NodeType.Field,
        symbolToken: 300,
        parentSymbolToken: 123,
      }),
    });
    vi.mocked(backend.sendGetNodeAtPosition).mockResolvedValue({
      node: targetNode,
      shouldUpdateAssemblyList: false,
    });

    const provider = new DecompiledDefinitionProvider(
      backend,
      () => LanguageName.CSharp_14,
    );
    const document = createDocument(sourceNode);
    const position = new vscode.Position(7, 12);

    const definition = await provider.provideDefinition(
      document,
      position,
      { isCancellationRequested: false } as CancellationToken,
    );

    expect(backend.sendGetNodeAtPosition).toHaveBeenCalledWith({
      nodeMetadata: expect.objectContaining({ symbolToken: 123 }),
      outputLanguage: LanguageName.CSharp_14,
      line: 7,
      character: 12,
    });
    expect(vscode.commands.executeCommand).not.toHaveBeenCalledWith(
      "ilspy.decompileNode",
      expect.anything(),
      expect.anything(),
    );
    expect(definition).toBeDefined();
    const location = definition as vscode.Location;
    expect(location.uri.scheme).toBe(ILSPY_URI_SCHEME);
    expect(location.uri.query).toContain("300");
  });

  it("returns undefined when no symbol is resolved at the position", async () => {
    const backend = createBackend();
    vi.mocked(backend.sendGetNodeAtPosition).mockResolvedValue({
      node: undefined,
      shouldUpdateAssemblyList: false,
    });

    const provider = new DecompiledDefinitionProvider(
      backend,
      () => LanguageName.CSharp_14,
    );

    const definition = await provider.provideDefinition(
      createDocument(createNode()),
      new vscode.Position(0, 0),
      { isCancellationRequested: false } as CancellationToken,
    );

    expect(definition).toBeUndefined();
    expect(vscode.commands.executeCommand).not.toHaveBeenCalled();
  });

  it("returns undefined for non-ilspy documents", async () => {
    const backend = createBackend();
    const provider = new DecompiledDefinitionProvider(
      backend,
      () => LanguageName.CSharp_14,
    );
    const document = {
      uri: { scheme: "file" },
    } as unknown as TextDocument;

    const definition = await provider.provideDefinition(
      document,
      new vscode.Position(0, 0),
      { isCancellationRequested: false } as CancellationToken,
    );

    expect(definition).toBeUndefined();
    expect(backend.sendGetNodeAtPosition).not.toHaveBeenCalled();
  });

  it("refreshes the assembly list when the backend reports auto-loaded assemblies", async () => {
    const backend = createBackend();
    vi.mocked(backend.sendGetNodeAtPosition).mockResolvedValue({
      node: createNode(),
      shouldUpdateAssemblyList: true,
    });

    const provider = new DecompiledDefinitionProvider(
      backend,
      () => LanguageName.CSharp_14,
    );

    await provider.provideDefinition(
      createDocument(createNode()),
      new vscode.Position(1, 2),
      { isCancellationRequested: false } as CancellationToken,
    );

    expect(vscode.commands.executeCommand).toHaveBeenCalledWith(
      "ilspy.refreshAssemblyList",
    );
  });

  it("resolves from cached symbol references without a backend round-trip", async () => {
    const backend = createBackend();
    const sourceNode = createNode();
    const cachedReference: SymbolReference = {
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
    };

    const provider = new DecompiledDefinitionProvider(
      backend,
      () => LanguageName.CSharp_14,
      () => [cachedReference],
    );

    const definition = await provider.provideDefinition(
      createDocument(sourceNode),
      new vscode.Position(7, 12),
      { isCancellationRequested: false } as CancellationToken,
    );

    expect(backend.sendGetNodeAtPosition).not.toHaveBeenCalled();
    expect(definition).toBeDefined();
    const location = definition as vscode.Location;
    expect(location.uri.scheme).toBe(ILSPY_URI_SCHEME);
    expect(location.uri.query).toContain("300");
  });

  it("prefers the innermost of overlapping cached references", async () => {
    const backend = createBackend();
    const outer: SymbolReference = {
      startLine: 7,
      startCharacter: 4,
      endLine: 7,
      endCharacter: 30,
      target: createNodeMetadata({ name: "Outer", symbolToken: 400 }),
    };
    const inner: SymbolReference = {
      startLine: 7,
      startCharacter: 10,
      endLine: 7,
      endCharacter: 17,
      target: createNodeMetadata({ name: "Inner", symbolToken: 401 }),
    };

    const provider = new DecompiledDefinitionProvider(
      backend,
      () => LanguageName.CSharp_14,
      () => [outer, inner],
    );

    const definition = await provider.provideDefinition(
      createDocument(createNode()),
      new vscode.Position(7, 12),
      { isCancellationRequested: false } as CancellationToken,
    );

    expect(backend.sendGetNodeAtPosition).not.toHaveBeenCalled();
    expect((definition as vscode.Location).uri.query).toContain("401");
  });

  it("falls back to the backend when no cached reference covers the position", async () => {
    const backend = createBackend();
    const targetNode = createNode({
      metadata: createNodeMetadata({ name: "_ProgId", symbolToken: 300 }),
    });
    vi.mocked(backend.sendGetNodeAtPosition).mockResolvedValue({
      node: targetNode,
      shouldUpdateAssemblyList: false,
    });
    const cachedReference: SymbolReference = {
      startLine: 1,
      startCharacter: 0,
      endLine: 1,
      endCharacter: 5,
      target: createNodeMetadata({ name: "Other", symbolToken: 500 }),
    };

    const provider = new DecompiledDefinitionProvider(
      backend,
      () => LanguageName.CSharp_14,
      () => [cachedReference],
    );

    const definition = await provider.provideDefinition(
      createDocument(createNode()),
      new vscode.Position(7, 12),
      { isCancellationRequested: false } as CancellationToken,
    );

    expect(backend.sendGetNodeAtPosition).toHaveBeenCalledWith(
      expect.objectContaining({ line: 7, character: 12 }),
    );
    expect((definition as vscode.Location).uri.query).toContain("300");
  });

  it("registers a definition provider for the ilspy scheme", () => {
    const backend = createBackend();
    registerDecompiledDefinitionProvider(backend);
    expect(vscode.languages.registerDefinitionProvider).toHaveBeenCalledWith(
      { scheme: ILSPY_URI_SCHEME },
      expect.any(DecompiledDefinitionProvider),
    );
  });
});

import { beforeEach, describe, expect, it, vi } from "vitest";

let openDocumentCallback: ((document: unknown) => void) | undefined;

vi.mock("vscode", () => {
  class EventEmitter {
    event = vi.fn();
    fire = vi.fn();
  }

  return {
    EventEmitter,
    commands: {
      executeCommand: vi.fn(),
    },
    languages: {
      setTextDocumentLanguage: vi.fn(async () => undefined),
    },
    workspace: {
      registerTextDocumentContentProvider: vi.fn(),
      onDidOpenTextDocument: vi.fn((callback: unknown) => {
        openDocumentCallback = callback as (document: unknown) => void;
        return { dispose: vi.fn() };
      }),
      getConfiguration: vi.fn(() => ({ get: vi.fn() })),
      textDocuments: [] as unknown[],
    },
    Uri: {
      file: (fsPath: string) => {
        const uri = {
          fsPath,
          scheme: "file",
          query: "",
          toString() {
            return `${this.scheme}://${this.fsPath}?${this.query}`;
          },
          with(opts: Record<string, unknown>) {
            return Object.assign(uri, opts);
          },
        };
        return uri;
      },
    },
  };
});

import * as vscode from "vscode";
import { languageInfos, LATEST_OUTPUT_LANGUAGE } from "./languageInfos";
import {
  DecompilerTextDocumentContentProvider,
  registerDecompiledDocumentLanguageAssigner,
} from "./DecompilerTextDocumentContentProvider";
import { ILSPY_URI_SCHEME, nodeDataToUri } from "./nodeUri";
import {
  AvailableNodeCommands,
  LanguageName,
  NodeType,
  SymbolReference,
} from "../extension-types";

describe("registerDecompiledDocumentLanguageAssigner", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    openDocumentCallback = undefined;
    (vscode.workspace.textDocuments as unknown[]).length = 0;
  });

  it("sets the output language mode when an open ilspy document is opened", () => {
    const contentProvider = {
      getDocumentOutputLanguage: vi.fn(() => LATEST_OUTPUT_LANGUAGE),
    };
    registerDecompiledDocumentLanguageAssigner(contentProvider as never);

    expect(openDocumentCallback).toBeDefined();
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
    const document = { uri: nodeDataToUri(node) };
    (vscode.workspace.textDocuments as unknown[]).push(document);
    openDocumentCallback!(document);

    expect(contentProvider.getDocumentOutputLanguage).toHaveBeenCalledWith(
      document.uri,
    );
    expect(vscode.languages.setTextDocumentLanguage).toHaveBeenCalledWith(
      document,
      languageInfos[LATEST_OUTPUT_LANGUAGE].vsLanguageMode,
    );
    expect(ILSPY_URI_SCHEME).toBe("ilspy");
  });

  it("skips documents that are not open (e.g. transient definition peeks)", () => {
    const contentProvider = {
      getDocumentOutputLanguage: vi.fn(() => LATEST_OUTPUT_LANGUAGE),
    };
    registerDecompiledDocumentLanguageAssigner(contentProvider as never);

    // Not added to workspace.textDocuments: setTextDocumentLanguage would throw
    // "document NOT found" for it.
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
    openDocumentCallback!({ uri: nodeDataToUri(node) });

    expect(vscode.languages.setTextDocumentLanguage).not.toHaveBeenCalled();
  });

  it("swallows language-change rejections for documents closed in the meantime", async () => {
    const contentProvider = {
      getDocumentOutputLanguage: vi.fn(() => LATEST_OUTPUT_LANGUAGE),
    };
    registerDecompiledDocumentLanguageAssigner(contentProvider as never);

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
    const document = { uri: nodeDataToUri(node) };
    (vscode.workspace.textDocuments as unknown[]).push(document);
    // VS Code reports "document NOT found" when the (peek) document is already closed.
    vi.mocked(vscode.languages.setTextDocumentLanguage).mockRejectedValueOnce(
      new Error("document NOT found"),
    );

    openDocumentCallback!(document);
    // Let the rejected promise settle; the handler must have attached a rejection handler.
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(vscode.languages.setTextDocumentLanguage).toHaveBeenCalled();
  });

  it("ignores documents with other schemes", () => {
    const contentProvider = {
      getDocumentOutputLanguage: vi.fn(() => LATEST_OUTPUT_LANGUAGE),
    };
    registerDecompiledDocumentLanguageAssigner(contentProvider as never);

    const document = { uri: { scheme: "file", fsPath: "/tmp/f.cs" } };
    (vscode.workspace.textDocuments as unknown[]).push(document);
    openDocumentCallback!(document);

    expect(vscode.languages.setTextDocumentLanguage).not.toHaveBeenCalled();
  });
});

describe("DecompilerTextDocumentContentProvider symbol reference cache", () => {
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
  const references: SymbolReference[] = [
    {
      startLine: 2,
      startCharacter: 4,
      endLine: 2,
      endCharacter: 10,
      target: {
        assemblyPath: "/tmp/MyAssembly.dll",
        type: NodeType.Field,
        name: "_field",
        symbolToken: 300,
        parentSymbolToken: 123,
        availableCommands: AvailableNodeCommands.Decompile,
      },
    },
  ];

  function createProvider() {
    const backend = {
      sendDecompileNode: vi.fn(async () => ({
        decompiledCode: "class MyType {}",
        isError: false,
        shouldUpdateAssemblyList: false,
        symbolReferences: references,
      })),
    };
    return new DecompilerTextDocumentContentProvider(backend as never);
  }

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("caches the symbol references delivered with the decompiled code", async () => {
    const provider = createProvider();
    const uri = nodeDataToUri(node);

    const code = await provider.provideTextDocumentContent(
      uri as never,
      {} as never,
    );

    expect(code).toBe("class MyType {}");
    await expect(
      provider.getDocumentSymbolReferences(uri as never),
    ).resolves.toEqual(references);
  });

  it("serves warm cache entries without another backend call", async () => {
    const provider = createProvider();
    const uri = nodeDataToUri(node);
    await provider.provideTextDocumentContent(uri as never, {} as never);
    const backend = (provider as never as { backend: { sendDecompileNode: ReturnType<typeof vi.fn> } }).backend;
    backend.sendDecompileNode.mockClear();

    await expect(
      provider.getDocumentSymbolReferences(uri as never),
    ).resolves.toEqual(references);
    expect(backend.sendDecompileNode).not.toHaveBeenCalled();
  });

  it("refetches the references on a cache miss", async () => {
    const provider = createProvider();
    const uri = nodeDataToUri(node);
    // No provideTextDocumentContent call: cache starts empty.
    const backend = (provider as never as { backend: { sendDecompileNode: ReturnType<typeof vi.fn> } }).backend;

    await expect(
      provider.getDocumentSymbolReferences(uri as never),
    ).resolves.toEqual(references);
    expect(backend.sendDecompileNode).toHaveBeenCalledTimes(1);

    // Second lookup is served from the cache.
    await expect(
      provider.getDocumentSymbolReferences(uri as never),
    ).resolves.toEqual(references);
    expect(backend.sendDecompileNode).toHaveBeenCalledTimes(1);
  });

  it("invalidates the cached references when the output language changes", async () => {
    const provider = createProvider();
    const uri = nodeDataToUri(node);
    await provider.provideTextDocumentContent(uri as never, {} as never);
    const backend = (provider as never as { backend: { sendDecompileNode: ReturnType<typeof vi.fn> } }).backend;
    backend.sendDecompileNode.mockClear();

    provider.setDocumentOutputLanguage(uri as never, LanguageName.IL);

    // The stale entry must not be served; references are fetched again.
    await expect(
      provider.getDocumentSymbolReferences(uri as never),
    ).resolves.toEqual(references);
    expect(backend.sendDecompileNode).toHaveBeenCalledTimes(1);
  });

  it("clears the cached references on demand", async () => {
    const provider = createProvider();
    const uri = nodeDataToUri(node);
    await provider.provideTextDocumentContent(uri as never, {} as never);
    const backend = (provider as never as { backend: { sendDecompileNode: ReturnType<typeof vi.fn> } }).backend;
    backend.sendDecompileNode.mockClear();

    provider.clearDocumentSymbolReferences(uri as never);

    await expect(
      provider.getDocumentSymbolReferences(uri as never),
    ).resolves.toEqual(references);
    expect(backend.sendDecompileNode).toHaveBeenCalledTimes(1);
  });
});

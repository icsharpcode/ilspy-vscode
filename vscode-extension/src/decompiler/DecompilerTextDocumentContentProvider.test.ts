import { beforeEach, describe, expect, it, vi } from "vitest";

let openDocumentCallback: ((document: unknown) => void) | undefined;

vi.mock("vscode", () => {
  return {
    commands: {
      executeCommand: vi.fn(),
    },
    languages: {
      setTextDocumentLanguage: vi.fn(),
    },
    workspace: {
      registerTextDocumentContentProvider: vi.fn(),
      onDidOpenTextDocument: vi.fn((callback: unknown) => {
        openDocumentCallback = callback as (document: unknown) => void;
        return { dispose: vi.fn() };
      }),
      getConfiguration: vi.fn(() => ({ get: vi.fn() })),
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

import * as vscode from "vscode";
import { languageInfos, LATEST_OUTPUT_LANGUAGE } from "./languageInfos";
import { registerDecompiledDocumentLanguageAssigner } from "./DecompilerTextDocumentContentProvider";
import { ILSPY_URI_SCHEME, nodeDataToUri } from "./nodeUri";
import { AvailableNodeCommands, NodeType } from "../extension-types";

describe("registerDecompiledDocumentLanguageAssigner", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    openDocumentCallback = undefined;
  });

  it("sets the output language mode when an ilspy document is opened", () => {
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

  it("ignores documents with other schemes", () => {
    const contentProvider = {
      getDocumentOutputLanguage: vi.fn(() => LATEST_OUTPUT_LANGUAGE),
    };
    registerDecompiledDocumentLanguageAssigner(contentProvider as never);

    openDocumentCallback!({ uri: { scheme: "file", fsPath: "/tmp/f.cs" } });

    expect(vscode.languages.setTextDocumentLanguage).not.toHaveBeenCalled();
  });
});

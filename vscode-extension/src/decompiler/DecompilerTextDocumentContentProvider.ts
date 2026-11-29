/*------------------------------------------------------------------------------------------------
 *  Copyright (c) 2021 ICSharpCode
 *  Licensed under the MIT License. See LICENSE.TXT in the project root for license information.
 *-----------------------------------------------------------------------------------------------*/

import * as vscode from "vscode";
import { getDefaultOutputLanguage } from "./settings";
import IILSpyBackend from "./IILSpyBackend";
import { ILSPY_URI_SCHEME, uriToNode } from "./nodeUri";
import { LanguageName, NodeMetadata, SymbolReference } from "../extension-types";
import { executeILSpyCommand } from "../commands/commandUtils";
import { languageInfos } from "./languageInfos";
import DecompileResponse from "../protocol/DecompileResponse";

export class DecompilerTextDocumentContentProvider
  implements vscode.TextDocumentContentProvider
{
  onDidChangeEmitter = new vscode.EventEmitter<vscode.Uri>();
  onDidChange = this.onDidChangeEmitter.event;

  private documentLanguages: { [url: string]: LanguageName } = {};
  private documentSymbolReferences: {
    [url: string]: { language: LanguageName; references?: SymbolReference[] };
  } = {};

  constructor(private backend: IILSpyBackend) {}

  async provideTextDocumentContent(
    uri: vscode.Uri,
    token: vscode.CancellationToken
  ): Promise<string> {
    if (uri.scheme === ILSPY_URI_SCHEME) {
      const nodeMetadata = uriToNode(uri);
      if (!nodeMetadata) {
        return "// Invalid URI";
      }
      const language = this.getDocumentOutputLanguage(uri);
      const decompileResponse = await this.getCodeFromNode(
        nodeMetadata,
        language
      );
      this.documentSymbolReferences[uri.toString()] = {
        language,
        references: decompileResponse?.symbolReferences,
      };
      return decompileResponse?.decompiledCode ?? "// No code available";
    }

    return "";
  }

  private async getCodeFromNode(
    nodeMetadata: NodeMetadata,
    outputLanguage: string
  ): Promise<DecompileResponse | undefined> {
    const decompileResponse = await this.backend.sendDecompileNode({
      nodeMetadata,
      outputLanguage,
    });

    if (decompileResponse?.shouldUpdateAssemblyList) {
      await executeILSpyCommand("ilspy.refreshAssemblyList");
    }

    return decompileResponse ?? undefined;
  }

  setDocumentOutputLanguage(uri: vscode.Uri, language: LanguageName) {
    this.documentLanguages[uri.toString()] = language;
    delete this.documentSymbolReferences[uri.toString()];
    this.onDidChangeEmitter.fire(uri);
  }

  getDocumentOutputLanguage(uri: vscode.Uri | undefined): LanguageName {
    if (uri === undefined) {
      return getDefaultOutputLanguage();
    }
    return this.documentLanguages[uri.toString()] ?? getDefaultOutputLanguage();
  }

  getDocumentSymbolReferences(
    uri: vscode.Uri | undefined
  ): SymbolReference[] | undefined {
    if (uri === undefined) {
      return undefined;
    }
    const cached = this.documentSymbolReferences[uri.toString()];
    // Only use the cache if the document has not been re-rendered in another language.
    if (cached && cached.language === this.getDocumentOutputLanguage(uri)) {
      return cached.references;
    }
    return undefined;
  }

  clearDocumentSymbolReferences(uri: vscode.Uri) {
    delete this.documentSymbolReferences[uri.toString()];
  }
}

export function registerDecompilerTextDocumentContentProvider(
  ilspyBackend: IILSpyBackend
) {
  return vscode.workspace.registerTextDocumentContentProvider(
    ILSPY_URI_SCHEME,
    new DecompilerTextDocumentContentProvider(ilspyBackend)
  );
}

/**
 * Assigns the proper language mode to decompiled documents when they are opened, so that
 * documents opened by navigating to a definition (instead of via the decompile command)
 * still get syntax highlighting.
 */
export function registerDecompiledDocumentLanguageAssigner(
  contentProvider: DecompilerTextDocumentContentProvider
) {
  return vscode.workspace.onDidOpenTextDocument((document) => {
    if (document.uri.scheme === ILSPY_URI_SCHEME) {
      const language = contentProvider.getDocumentOutputLanguage(document.uri);
      void vscode.languages.setTextDocumentLanguage(
        document,
        languageInfos[language].vsLanguageMode
      );
    }
  });
}

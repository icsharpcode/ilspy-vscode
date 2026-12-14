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

  /**
   * Returns the symbol references for the given decompiled document. Served from the cache
   * populated in provideTextDocumentContent; on a cache miss (e.g. the document content was
   * loaded before references were available) the references are fetched once and cached,
   * without re-rendering the document.
   */
  async getDocumentSymbolReferences(
    uri: vscode.Uri | undefined
  ): Promise<SymbolReference[] | undefined> {
    if (uri === undefined) {
      return undefined;
    }
    const key = uri.toString();
    const language = this.getDocumentOutputLanguage(uri);
    const cached = this.documentSymbolReferences[key];
    // Only use the cache if the document has not been re-rendered in another language.
    if (cached && cached.language === language) {
      return cached.references;
    }

    const nodeMetadata = uriToNode(uri);
    if (!nodeMetadata) {
      return undefined;
    }
    const decompileResponse = await this.getCodeFromNode(nodeMetadata, language);
    this.documentSymbolReferences[key] = {
      language,
      references: decompileResponse?.symbolReferences,
    };
    return decompileResponse?.symbolReferences;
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
    if (document.uri.scheme !== ILSPY_URI_SCHEME) {
      return;
    }
    const openDocument = vscode.workspace.textDocuments.find(
      (d) => d.uri.toString() === document.uri.toString(),
    );
    if (!openDocument) {
      return;
    }
    const language = contentProvider.getDocumentOutputLanguage(
      openDocument.uri,
    );
    void vscode.languages
      .setTextDocumentLanguage(openDocument, languageInfos[language].vsLanguageMode)
      .then(undefined, () => {
        // The document may have been closed again before the language change was
        // applied (e.g. a definition peek that was dismissed) - nothing to do then.
      });
  });
}

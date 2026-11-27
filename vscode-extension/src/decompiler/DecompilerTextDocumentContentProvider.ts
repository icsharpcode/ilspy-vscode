/*------------------------------------------------------------------------------------------------
 *  Copyright (c) 2021 ICSharpCode
 *  Licensed under the MIT License. See LICENSE.TXT in the project root for license information.
 *-----------------------------------------------------------------------------------------------*/

import * as vscode from "vscode";
import { getDefaultOutputLanguage } from "./settings";
import IILSpyBackend from "./IILSpyBackend";
import { ILSPY_URI_SCHEME, uriToNode } from "./nodeUri";
import { LanguageName, NodeMetadata } from "../extension-types";
import { executeILSpyCommand } from "../commands/commandUtils";
import { languageInfos } from "./languageInfos";

export class DecompilerTextDocumentContentProvider
  implements vscode.TextDocumentContentProvider
{
  onDidChangeEmitter = new vscode.EventEmitter<vscode.Uri>();
  onDidChange = this.onDidChangeEmitter.event;

  private documentLanguages: { [url: string]: LanguageName } = {};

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
      const code = await this.getCodeFromNode(
        nodeMetadata,
        this.getDocumentOutputLanguage(uri)
      );
      return code ?? "// No code available";
    }

    return "";
  }

  private async getCodeFromNode(
    nodeMetadata: NodeMetadata,
    outputLanguage: string
  ): Promise<string | undefined> {
    const decompileResponse = await this.backend.sendDecompileNode({
      nodeMetadata,
      outputLanguage,
    });

    if (decompileResponse?.shouldUpdateAssemblyList) {
      await executeILSpyCommand("ilspy.refreshAssemblyList");
    }

    return decompileResponse?.decompiledCode;
  }

  setDocumentOutputLanguage(uri: vscode.Uri, language: LanguageName) {
    this.documentLanguages[uri.toString()] = language;
    this.onDidChangeEmitter.fire(uri);
  }

  getDocumentOutputLanguage(uri: vscode.Uri | undefined): LanguageName {
    if (uri === undefined) {
      return getDefaultOutputLanguage();
    }
    return this.documentLanguages[uri.toString()] ?? getDefaultOutputLanguage();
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

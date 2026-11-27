/*------------------------------------------------------------------------------------------------
 *  Copyright (c) ICSharpCode
 *  Licensed under the MIT License. See LICENSE.TXT in the project root for license information.
 *-----------------------------------------------------------------------------------------------*/

import * as vscode from "vscode";
import { executeILSpyCommand } from "../commands/commandUtils";
import { LanguageName } from "../extension-types";
import IILSpyBackend from "./IILSpyBackend";
import { ILSPY_URI_SCHEME, nodeDataToUri, uriToNode } from "./nodeUri";
import { getDefaultOutputLanguage } from "./settings";

/**
 * Resolves the symbol at the cursor position in decompiled code to a definition location.
 */
export class DecompiledDefinitionProvider implements vscode.DefinitionProvider {
  constructor(
    private backend: IILSpyBackend,
    private getOutputLanguage: (uri: vscode.Uri) => LanguageName = () =>
      getDefaultOutputLanguage(),
  ) {}

  async provideDefinition(
    document: vscode.TextDocument,
    position: vscode.Position,
    token: vscode.CancellationToken,
  ): Promise<vscode.Definition | undefined> {
    if (document.uri.scheme !== ILSPY_URI_SCHEME) {
      return undefined;
    }

    const nodeMetadata = uriToNode(document.uri);
    if (!nodeMetadata || token.isCancellationRequested) {
      return undefined;
    }

    const response = await this.backend.sendGetNodeAtPosition({
      nodeMetadata,
      outputLanguage: this.getOutputLanguage(document.uri),
      line: position.line,
      character: position.character,
    });
    if (token.isCancellationRequested) {
      return undefined;
    }

    if (response?.shouldUpdateAssemblyList) {
      await executeILSpyCommand("ilspy.refreshAssemblyList");
    }

    const node = response?.node;
    if (!node?.metadata) {
      return undefined;
    }

    return new vscode.Location(nodeDataToUri(node), new vscode.Position(0, 0));
  }
}

export function registerDecompiledDefinitionProvider(
  ilspyBackend: IILSpyBackend,
  getOutputLanguage?: (uri: vscode.Uri) => LanguageName,
) {
  return vscode.languages.registerDefinitionProvider(
    { scheme: ILSPY_URI_SCHEME },
    new DecompiledDefinitionProvider(ilspyBackend, getOutputLanguage),
  );
}

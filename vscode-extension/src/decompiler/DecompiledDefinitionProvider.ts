/*------------------------------------------------------------------------------------------------
 *  Copyright (c) ICSharpCode
 *  Licensed under the MIT License. See LICENSE.TXT in the project root for license information.
 *-----------------------------------------------------------------------------------------------*/

import * as vscode from "vscode";
import { executeILSpyCommand } from "../commands/commandUtils";
import { LanguageName, Node, SymbolReference } from "../extension-types";
import IILSpyBackend from "./IILSpyBackend";
import { ILSPY_URI_SCHEME, nodeDataToUri, uriToNode } from "./nodeUri";
import { getDefaultOutputLanguage } from "./settings";

function containsPosition(
  reference: SymbolReference,
  position: vscode.Position,
): boolean {
  const afterStart =
    position.line > reference.startLine ||
    (position.line === reference.startLine &&
      position.character >= reference.startCharacter);
  const beforeEnd =
    position.line < reference.endLine ||
    (position.line === reference.endLine &&
      position.character <= reference.endCharacter);
  return afterStart && beforeEnd;
}

/**
 * Finds the innermost symbol reference covering the position, so that nested references
 * (e.g. an invocation and its identifier) resolve to the most specific target.
 */
function findSymbolReferenceAt(
  references: SymbolReference[] | undefined,
  position: vscode.Position,
): SymbolReference | undefined {
  return (references ?? [])
    .filter((reference) => containsPosition(reference, position))
    .sort(
      (a, b) =>
        a.endLine - a.startLine - (b.endLine - b.startLine) ||
        a.endCharacter - a.startCharacter - (b.endCharacter - b.startCharacter),
    )[0];
}

/**
 * Resolves the symbol at the cursor position in decompiled code to a definition location.
 *
 * Symbol references delivered with the decompiled code are used first, so the common case
 * needs no backend round-trip; the backend is only queried as a fallback.
 */
export class DecompiledDefinitionProvider implements vscode.DefinitionProvider {
  constructor(
    private backend: IILSpyBackend,
    private getOutputLanguage: (uri: vscode.Uri) => LanguageName = () =>
      getDefaultOutputLanguage(),
    private getSymbolReferences: (
      uri: vscode.Uri,
    ) => SymbolReference[] | undefined = () => undefined,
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

    const cachedReference = findSymbolReferenceAt(
      this.getSymbolReferences(document.uri),
      position,
    );
    if (cachedReference) {
      return new vscode.Location(
        nodeDataToUri({ metadata: cachedReference.target } as Node),
        new vscode.Position(0, 0),
      );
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
  getSymbolReferences?: (uri: vscode.Uri) => SymbolReference[] | undefined,
) {
  return vscode.languages.registerDefinitionProvider(
    { scheme: ILSPY_URI_SCHEME },
    new DecompiledDefinitionProvider(
      ilspyBackend,
      getOutputLanguage,
      getSymbolReferences,
    ),
  );
}

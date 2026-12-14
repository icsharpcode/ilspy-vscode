/*------------------------------------------------------------------------------------------------
 *  Copyright (c) ICSharpCode
 *  Licensed under the MIT License. See LICENSE.TXT in the project root for license information.
 *-----------------------------------------------------------------------------------------------*/

import * as vscode from "vscode";
import { Node, SymbolReference } from "../extension-types";
import { ILSPY_URI_SCHEME, nodeDataToUri } from "./nodeUri";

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
 * Resolves the symbol at the cursor position in decompiled code to a definition location,
 * using the symbol references delivered with the decompiled code - no backend round-trip.
 * The provider is side-effect free on purpose: VS Code also calls it for the Ctrl/Cmd+hover
 * peek preview, so navigating (which would jump to the code on mere hover) must be left to
 * VS Code's standard handling of the returned location - Ctrl/Cmd+Click navigates, hover peeks.
 */
export class DecompiledDefinitionProvider implements vscode.DefinitionProvider {
  constructor(
    private getSymbolReferences: (
      uri: vscode.Uri,
    ) => Promise<SymbolReference[] | undefined> | SymbolReference[] | undefined = () =>
      undefined,
  ) {}

  async provideDefinition(
    document: vscode.TextDocument,
    position: vscode.Position,
    token: vscode.CancellationToken,
  ): Promise<vscode.Definition | undefined> {
    if (document.uri.scheme !== ILSPY_URI_SCHEME || token.isCancellationRequested) {
      return undefined;
    }

    const reference = findSymbolReferenceAt(
      await this.getSymbolReferences(document.uri),
      position,
    );
    if (!reference) {
      return undefined;
    }

    return new vscode.Location(
      nodeDataToUri({ metadata: reference.target } as Node),
      new vscode.Position(0, 0),
    );
  }
}

export function registerDecompiledDefinitionProvider(
  getSymbolReferences?: (
    uri: vscode.Uri,
  ) => Promise<SymbolReference[] | undefined> | SymbolReference[] | undefined,
) {
  return vscode.languages.registerDefinitionProvider(
    { scheme: ILSPY_URI_SCHEME },
    new DecompiledDefinitionProvider(getSymbolReferences),
  );
}

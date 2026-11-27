/*------------------------------------------------------------------------------------------------
 *  Copyright (c) ICSharpCode
 *  Licensed under the MIT License. See LICENSE.TXT in the project root for license information.
 *-----------------------------------------------------------------------------------------------*/

import * as vscode from "vscode";
import { Node } from "../extension-types";
import { ILSPY_URI_SCHEME, uriToNode } from "./nodeUri";

/**
 * Reveals the node of the active decompiled document in the assembly tree. This only fires
 * when a decompiled document actually becomes the active editor (e.g. via Ctrl/Cmd+Click on
 * a definition), not for hover peek previews.
 */
export function registerRevealActiveDecompiledNodeInTree(
  decompiledTreeView: vscode.TreeView<Node>,
) {
  return vscode.window.onDidChangeActiveTextEditor((editor) => {
    if (editor?.document.uri.scheme !== ILSPY_URI_SCHEME) {
      return;
    }

    const metadata = uriToNode(editor.document.uri);
    if (!metadata) {
      return;
    }

    const node: Node = {
      metadata,
      displayName: metadata.name,
      description: "",
      mayHaveChildren: false,
      modifiers: 0,
      flags: 0,
    };
    void decompiledTreeView.reveal(node, {
      expand: true,
      select: true,
      focus: true,
    });
  });
}

/*------------------------------------------------------------------------------------------------
 *  Copyright (c) ICSharpCode
 *  Licensed under the MIT License. See LICENSE.TXT in the project root for license information.
 *-----------------------------------------------------------------------------------------------*/

import * as vscode from "vscode";
import { registerILSpyCommand } from "./commandUtils";
import { Node } from "../extension-types";

export function registerRevealNodeCommand(
  decompiledTreeView: vscode.TreeView<Node>,
) {
  return registerILSpyCommand("ilspy.revealNode", async (node: Node) => {
    // reveal() is silently dropped by VS Code if the tree view has not been
    // materialized in the UI yet (e.g. its activity bar container was never
    // opened). Make sure the view is visible first, then reveal.
    if (!decompiledTreeView.visible) {
      await vscode.commands.executeCommand("ilspyDecompiledMembers.focus");
      if (!decompiledTreeView.visible) {
        await new Promise<void>((resolve) => {
          const subscription = decompiledTreeView.onDidChangeVisibility(() => {
            if (decompiledTreeView.visible) {
              subscription.dispose();
              resolve();
            }
          });
        });
      }
    }

    await decompiledTreeView.reveal(node, {
      expand: true,
      select: true,
      focus: true,
    });
  });
}

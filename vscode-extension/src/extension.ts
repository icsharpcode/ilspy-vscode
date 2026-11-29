/*------------------------------------------------------------------------------------------------
 *  Copyright (c) 2021 ICSharpCode
 *  Licensed under the MIT License. See LICENSE.TXT in the project root for license information.
 *-----------------------------------------------------------------------------------------------*/

import {
  LanguageClient,
  LanguageClientOptions,
  ServerOptions,
  State,
  Trace,
} from "vscode-languageclient/node";
import ILSpyBackend from "./decompiler/ILSpyBackend";
import { DecompiledTreeProvider } from "./decompiler/DecompiledTreeProvider";
import { registerDecompileAssemblyInWorkspaceCommand } from "./commands/decompileAssemblyInWorkspaceCommand";
import { registerDecompileAssemblyViaDialogCommand } from "./commands/decompileAssemblyViaDialogCommand";
import { registerDecompileSelectedAssemblyCommand } from "./commands/decompileSelectedAssemblyCommand";
import { registerReloadAssemblyCommand } from "./commands/reloadAssemblyCommand";
import { registerUnloadAssemblyCommand } from "./commands/unloadAssemblyCommand";
import { resolveDotnetRuntime } from "./dotnet-acquire/resolveDotnetRuntime";
import OutputWindowLogger from "./OutputWindowLogger";
import {
  commands,
  Disposable,
  ExtensionContext,
  window,
  workspace,
} from "vscode";
import {
  DecompilerTextDocumentContentProvider,
  registerDecompiledDocumentLanguageAssigner,
} from "./decompiler/DecompilerTextDocumentContentProvider";
import {
  registerSelectOutputLanguageCommand,
  registerSelectOutputLanguageStatusBarItem,
} from "./commands/selectOutputLanguageCommand";
import { ILSPY_URI_SCHEME } from "./decompiler/nodeUri";
import { registerSearchCommand } from "./commands/searchCommand";
import { SearchResultTreeProvider } from "./decompiler/search/SearchResultTreeProvider";
import { registerDecompileNodeCommand } from "./commands/decompileNodeCommand";
import {
  createAnalyzeResultTreeView,
  createDecompiledTreeView,
  createSearchResultTreeView,
} from "./view/treeViews";
import { registerSearchEditorSelectionCommand } from "./commands/searchEditorSelectionCommand";
import { AnalyzeResultTreeProvider } from "./decompiler/analyze/AnalyzeResultTreeProvider";
import { registerAnalyzeCommand } from "./commands/analyzeCommand";
import { registerRefreshAssemblyListCommand } from "./commands/refreshAssemblyListCommand";
import { AssemblyNodeDecorationProvider } from "./decompiler/AssemblyNodeDecorationProvider";
import { registerAddAssemblyByPathCommand } from "./commands/addAssemblyByPathCommand";
import { registerExportDecompiledAssemblyCommand } from "./commands/exportDecompiledAssemblyCommand";
import { registerExportDecompiledAssemblyToSingleFileCommand } from "./commands/exportDecompiledAssemblyToSingleFileCommand";
import { registerLMTools } from "./lm-tools/registerLMTools";
import { registerRevealNodeCommand } from "./commands/revealNodeCommand";
import { registerRevealActiveDecompiledNodeInTree } from "./decompiler/revealActiveDecompiledNodeInTree";
import { ILSpyExtensionApi } from "./extension-api";
import { executeILSpyCommand } from "./commands/commandUtils";
import { registerDecompiledDocumentSymbolProvider } from "./decompiler/DecompiledDocumentSymbolProvider";
import { registerDecompiledDefinitionProvider } from "./decompiler/DecompiledDefinitionProvider";

let client: LanguageClient;

export async function activate(
  context: ExtensionContext,
): Promise<ILSpyExtensionApi> {
  const disposables: Disposable[] = [];

  const logger = new OutputWindowLogger();

  setBackendAvailable(false);

  const { dotnetPath: dotnetCli, refreshRuntimeInBackground } =
    await resolveDotnetRuntime(context, logger);
  if (dotnetCli) {
    const backendExecutable = ILSpyBackend.getExecutable(context);
    const serverOptions: ServerOptions = {
      run: { command: dotnetCli, args: [backendExecutable], options: {} },
      debug: { command: dotnetCli, args: [backendExecutable] },
    };

    const clientOptions: LanguageClientOptions = {};

    client = new LanguageClient(
      "ilspy-backend",
      "ILSpy Backend",
      serverOptions,
      clientOptions,
    );
    await client.setTrace(Trace.Verbose);

    let runtimeRefreshStarted = false;
    const startRuntimeRefresh = () => {
      if (!refreshRuntimeInBackground || runtimeRefreshStarted) {
        return;
      }

      runtimeRefreshStarted = true;
      void refreshRuntimeInBackground();
    };

    client.onDidChangeState((e) => {
      switch (e.newState) {
        case State.Running:
          logger.writeLine("ILSpy LSP Backend is running");
          setBackendAvailable(true);
          startRuntimeRefresh();
          break;
        case State.Starting:
          logger.writeLine("ILSpy LSP Backend is starting...");
          setBackendAvailable(false);
          break;
        case State.Stopped:
          logger.writeLine("ILSpy LSP Backend has stopped");
          setBackendAvailable(false);
          break;
      }
    });

    logger.writeLine(`ILSpy Backend: ${backendExecutable}`);
    logger.writeLine(`Starting LSP client...`);
    client.start();
    logger.writeLine(`Started LSP client`);
  }

  const ilspyBackend = new ILSpyBackend(client);
  const decompiledTreeProvider = new DecompiledTreeProvider(
    context,
    ilspyBackend,
    logger,
  );
  const decompiledTreeView = createDecompiledTreeView(decompiledTreeProvider);
  disposables.push(decompiledTreeView);
  decompiledTreeProvider.initWithAssemblies();

  const assemblyNodeDecorationProvider = new AssemblyNodeDecorationProvider();
  disposables.push(
    window.registerFileDecorationProvider(assemblyNodeDecorationProvider),
  );

  disposables.push(
    registerAddAssemblyByPathCommand(
      decompiledTreeProvider,
      decompiledTreeView,
    ),
  );
  disposables.push(
    registerDecompileAssemblyInWorkspaceCommand(
      decompiledTreeProvider,
      decompiledTreeView,
    ),
  );
  disposables.push(
    registerDecompileAssemblyViaDialogCommand(
      decompiledTreeProvider,
      decompiledTreeView,
    ),
  );
  disposables.push(
    registerDecompileSelectedAssemblyCommand(
      decompiledTreeProvider,
      decompiledTreeView,
    ),
  );

  const decompilerTextDocumentContentProvider =
    new DecompilerTextDocumentContentProvider(ilspyBackend);

  const searchResultTreeProvider = new SearchResultTreeProvider(ilspyBackend);
  const searchResultTreeView = createSearchResultTreeView(
    searchResultTreeProvider,
  );
  disposables.push(searchResultTreeView);
  disposables.push(registerSearchCommand(searchResultTreeProvider));

  const analyzeResultTreeProvider = new AnalyzeResultTreeProvider(ilspyBackend);
  const analyzeResultTreeView = createAnalyzeResultTreeView(
    analyzeResultTreeProvider,
  );
  disposables.push(analyzeResultTreeView);
  disposables.push(
    registerAnalyzeCommand(analyzeResultTreeProvider, analyzeResultTreeView),
  );

  disposables.push(
    workspace.registerTextDocumentContentProvider(
      ILSPY_URI_SCHEME,
      decompilerTextDocumentContentProvider,
    ),
  );
  disposables.push(
    registerDecompiledDocumentLanguageAssigner(
      decompilerTextDocumentContentProvider,
    ),
  );
  disposables.push(
    registerDecompiledDocumentSymbolProvider(ilspyBackend, (uri) =>
      decompilerTextDocumentContentProvider.getDocumentOutputLanguage(uri),
    ),
  );
  disposables.push(
    registerDecompiledDefinitionProvider(
      ilspyBackend,
      (uri) => decompilerTextDocumentContentProvider.getDocumentOutputLanguage(uri),
      (uri) => decompilerTextDocumentContentProvider.getDocumentSymbolReferences(uri),
    ),
  );
  disposables.push(
    workspace.onDidCloseTextDocument((document) => {
      decompilerTextDocumentContentProvider.clearDocumentSymbolReferences(
        document.uri,
      );
    }),
  );

  disposables.push(
    registerDecompileNodeCommand(decompilerTextDocumentContentProvider),
  );

  disposables.push(
    registerSelectOutputLanguageCommand(decompilerTextDocumentContentProvider),
  );
  disposables.push(
    ...registerSelectOutputLanguageStatusBarItem(
      decompilerTextDocumentContentProvider,
    ),
  );

  disposables.push(registerRevealNodeCommand(decompiledTreeView));
  disposables.push(
    registerRevealActiveDecompiledNodeInTree(decompiledTreeView),
  );
  disposables.push(registerReloadAssemblyCommand(decompiledTreeProvider));
  disposables.push(registerUnloadAssemblyCommand(decompiledTreeProvider));
  disposables.push(registerRefreshAssemblyListCommand(decompiledTreeProvider));
  disposables.push(
    registerExportDecompiledAssemblyCommand(
      decompiledTreeProvider,
      ilspyBackend,
    ),
  );
  disposables.push(
    registerExportDecompiledAssemblyToSingleFileCommand(
      decompiledTreeProvider,
      ilspyBackend,
    ),
  );

  disposables.push(registerSearchEditorSelectionCommand());

  disposables.push(...registerLMTools(ilspyBackend));

  context.subscriptions.push(...disposables);

  return {
    executeILSpyCommand: executeILSpyCommand,
  };
}

export function deactivate(): Thenable<void> | undefined {
  if (!client) {
    return undefined;
  }
  return client.stop();
}

function setBackendAvailable(available: boolean) {
  commands.executeCommand("setContext", "ilspy.backendAvailable", available);
}

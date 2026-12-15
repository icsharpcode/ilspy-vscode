# ILSpy VS Code ↔ Backend LSP Message Protocol

This document describes the custom LSP (JSON-RPC) requests used between the VS Code extension (`vscode-extension`) and the backend language server (`ILSpyX.Backend.LSP`).

## Transport and conventions

- Transport: Language Server Protocol over stdio.
- Message kind: custom **requests** (client → server), no custom notifications are currently defined.
- Method namespace: all custom methods are prefixed with `ilspy/`.
- Parameter encoding: named-object parameters (`ParameterStructures.byName`), not positional arrays.

## Custom requests

| Method | Request params | Response | Description |
| --- | --- | --- | --- |
| `ilspy/initWithAssemblies` | `assemblyPaths: string[]` | `loadedAssemblies?: AssemblyData[]` | Preloads a list of assemblies for assembly list (e.g. as loaded from configuration) |
| `ilspy/addAssembly` | `assemblyPath: string` | `added: boolean`, `assemblyData?: AssemblyData` | Adds a single assembly or NuGet package to assembly list. |
| `ilspy/removeAssembly` | `assemblyPath: string` | `removed: boolean` | Removes a single assembly from assembly list. |
| `ilspy/getNodes` | `nodeMetadata?: NodeMetadata` | `nodes?: Node[]`, `shouldUpdateAssemblyList: boolean` | Retrieves a list of child nodes of a node - or root nodes, if `nodeMetadata === null` |
| `ilspy/getNodePositions` | `nodeMetadata: NodeMetadata`, `outputLanguage: string` | `positions?: NodePosition[]`, `shouldUpdateAssemblyList: boolean` | Retrieves the positions of a node's child declarations within the node's decompiled code (as produced by `ilspy/decompileNode` with the same `outputLanguage`), keyed by `symbolToken`. Only type nodes have child declarations in their decompiled code (C# output languages only; for IL the list is empty). Child members without a declaration in the decompiled code (e.g. implicit constructors or hidden compiler-generated members) fall back to the position of the enclosing type declaration. For any non-type node (e.g. a namespace or a single member), `positions` contains a single entry for the node itself at the start of the code (0,0). |
| `ilspy/resolveNodePath` | `nodeMetadata?: NodeMetadata` | `nodePath?: Node[]`, `leafNode?: NodeMetadata`, `shouldUpdateAssemblyList: boolean` | Resolves the path of parent nodes leading to a node. |
| `ilspy/decompileNode` | `nodeMetadata: NodeMetadata`, `outputLanguage: string` | `decompiledCode?: string`, `isError: boolean`, `errorMessage?: string`, `shouldUpdateAssemblyList: boolean` | Retrieves the (decompiled) code behind a node. |
| `ilspy/exportNode` | `nodeMetadata: NodeMetadata`, `outputLanguage: string`, `outputTarget: string`, `includeCompilerGenerated: boolean`, `exportOutputType?: ExportOutputType` (defaults to `Project`) | `succeeded: boolean`, `outputTarget?: string`, `filesWritten: number`, `errorCount: number`, `errorMessage?: string`, `shouldUpdateAssemblyList: boolean` | Exports node contents to the file system. `exportOutputType` selects the output mode: `Project` writes a directory tree into `outputTarget`; `SingleFile` writes one file and interprets `outputTarget` as the target file path (the response's `outputTarget` then carries the written file path, `filesWritten` is 1). |
| `ilspy/search` | `term: string` | `results: Node[]`, `shouldUpdateAssemblyList: boolean` | Searches for nodes in loaded assemblies using a free-text term. |
| `ilspy/analyze` | `nodeMetadata?: NodeMetadata` | `results: Node[]`, `shouldUpdateAssemblyList: boolean` | Analyzes a node and gets the list of related nodes (like types implementing a specific interface, callers of a method etc.) |

## Shared payload types

### `AssemblyData`

- `name: string`
- `filePath: string`
- `isAutoLoaded: boolean`
- `version?: string`
- `targetFramework?: string`

### `NodeMetadata`

- `assemblyPath: string` \
  Path and file name of assembly or NuGet package containing the node
- `bundledAssemblyName?: string` \
  If the node originates from an assembly bundled in a NuGet package file, this field contains the name of the assembly file.
- `type: NodeType` \
  Type of node metadata. Determines the node icon in frontends.
- `name: string` \
  Node/symbol name.
- `symbolToken: number` \
  Token handle of the symbol represented by the node. Usually set and used by backend.
- `parentSymbolToken: number` \
  Token handle of the parent symbol (usually references the type symbol for type member nodes)
- `subType?: string` \
  Additional (domain-specific) free-text type classifying the node.
- `availableCommands: AvailableNodeCommands` \
  Bit-flag set describing which commands are available for the node.

### `AvailableNodeCommands`

- `None = 0`
- `Decompile = 1`
- `Analyze = 2`
- `Export = 4`
- `ManageRootEntries = 8`

### `ExportOutputType`

- `Project = 0`
- `SingleFile = 1`

### `Node`

- `metadata?: NodeMetadata`
- `displayName: string`
- `description: string`
- `mayHaveChildren: boolean`
- `modifiers: SymbolModifiers`
- `flags: NodeFlags`

### `NodePosition`

- `symbolToken: number` \
  Token handle of the symbol whose declaration this position refers to; matches `NodeMetadata.symbolToken` of the corresponding child node.
- `startLine: number` \
  Zero-based line of the start of the declaration in the decompiled code.
- `startCharacter: number` \
  Zero-based character offset within `startLine`.
- `endLine: number` \
  Zero-based line of the end of the declaration in the decompiled code.
- `endCharacter: number` \
  Zero-based character offset within `endLine`.

### `SymbolReference`

- `startLine: number` \
  Zero-based line of the start of the reference in the decompiled code.
- `startCharacter: number` \
  Zero-based character offset within `startLine`.
- `endLine: number` \
  Zero-based line of the end of the reference in the decompiled code.
- `endCharacter: number` \
  Zero-based character offset within `endLine`.
- `target: NodeMetadata` \
  Metadata of the node the reference points to.

### `DecompileResponse`

- `decompiledCode?: string`
- `isError: boolean`
- `errorMessage?: string`
- `shouldUpdateAssemblyList: boolean`
- `symbolReferences?: SymbolReference[]` \
  Zero-based ranges of symbol references within the decompiled code, each pointing to the `NodeMetadata` of the referenced node.

### `ResolveNodePathResponse`

- `nodePath?: Node[]` \
  Parent nodes of the requested node, ordered from root to direct parent.
- `leafNode?: NodeMetadata` \
  Metadata of the requested node at the end of the resolved path.
- `shouldUpdateAssemblyList: boolean`

### `ExportNodeResponse`

- `succeeded: boolean`
- `outputTarget?: string` \
  Output directory (`Project` mode) or written file path (`SingleFile` mode).
- `filesWritten: number`
- `errorCount: number`
- `errorMessage?: string`
- `shouldUpdateAssemblyList: boolean`

## Behavior notes

- `shouldUpdateAssemblyList` becomes `true` when executing the request causes a change in the count of auto-loaded assemblies (for example, dependency auto-load while expanding/decompiling/searching/analyzing).
- `outputLanguage` for `ilspy/decompileNode` and `ilspy/getNodePositions` supports values used by backend language settings (for example `il`, `cs-1` … `cs-14`). Positions returned by `ilspy/getNodePositions` refer to the code produced by `ilspy/decompileNode` with the same `outputLanguage`; child declaration positions are only available for type nodes in C# output, while non-type nodes always get a single self position at (0,0).

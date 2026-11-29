// Copyright (c) 2021 ICSharpCode
// Licensed under the MIT license. See the LICENSE file in the project root for more information.

using ILSpyX.Backend.Decompiler;
using ILSpyX.Backend.Model;
using MediatR;
using OmniSharp.Extensions.JsonRpc;
using System.Collections.Generic;

namespace ILSpyX.Backend.LSP.Protocol
{
    #region initWithAssemblies

    [Serial, Method("ilspy/initWithAssemblies", Direction.ClientToServer)]
    public record InitWithAssembliesRequest(string[] AssemblyPaths)
        : IRequest<InitWithAssembliesResponse>;

    public record InitWithAssembliesResponse(AssemblyData[]? LoadedAssemblies);

    #endregion

    #region addAssembly

    [Serial, Method("ilspy/addAssembly", Direction.ClientToServer)]
    public record AddAssemblyRequest(string? AssemblyPath)
        : IRequest<AddAssemblyResponse>;

    public record AddAssemblyResponse(bool Added, AssemblyData? AssemblyData);

    #endregion

    #region removeAssembly

    [Serial, Method("ilspy/removeAssembly", Direction.ClientToServer)]
    public record RemoveAssemblyRequest(string? AssemblyPath)
        : IRequest<RemoveAssemblyResponse>;

    public record RemoveAssemblyResponse(bool Removed);

    #endregion

    #region decompileNode

    [Serial, Method("ilspy/decompileNode", Direction.ClientToServer)]
    public record DecompileNodeRequest(NodeMetadata NodeMetadata, string OutputLanguage)
        : IRequest<DecompileResponse>;

    public record DecompileResponse(
        string? DecompiledCode,
        bool IsError,
        string? ErrorMessage,
        bool ShouldUpdateAssemblyList,
        IEnumerable<SymbolReference>? SymbolReferences = null
    )
    {
        public DecompileResponse(DecompileResult decompileResult, bool shouldUpdateAssemblyList) :
            this(decompileResult.DecompiledCode, decompileResult.IsError, decompileResult.ErrorMessage,
                shouldUpdateAssemblyList, decompileResult.SymbolReferences)
        { }
    }

    #endregion

    #region exportNode

    [Serial, Method("ilspy/exportNode", Direction.ClientToServer)]
    public record ExportNodeRequest(
        NodeMetadata NodeMetadata,
        string OutputLanguage,
        string OutputTarget,
        bool IncludeCompilerGenerated,
        ExportOutputType ExportOutputType = ExportOutputType.Project)
        : IRequest<ExportNodeResponse>;

    public record ExportNodeResponse(
        bool Succeeded,
        string? OutputTarget,
        int FilesWritten,
        int ErrorCount,
        string? ErrorMessage,
        bool ShouldUpdateAssemblyList);

    #endregion

    #region getNodes

    [Serial, Method("ilspy/getNodes", Direction.ClientToServer)]
    public record GetNodesRequest(NodeMetadata? NodeMetadata)
        : IRequest<GetNodesResponse>;

    public record GetNodesResponse(IEnumerable<Node>? Nodes, bool ShouldUpdateAssemblyList);

    #endregion

    #region getNodePositions

    [Serial, Method("ilspy/getNodePositions", Direction.ClientToServer)]
    public record GetNodePositionsRequest(NodeMetadata NodeMetadata, string OutputLanguage)
        : IRequest<GetNodePositionsResponse>;

    public record GetNodePositionsResponse(IEnumerable<NodePosition>? Positions, bool ShouldUpdateAssemblyList);

    #endregion

    #region getNodeAtPosition

    [Serial, Method("ilspy/getNodeAtPosition", Direction.ClientToServer)]
    public record GetNodeAtPositionRequest(NodeMetadata NodeMetadata, string OutputLanguage, int Line, int Character)
        : IRequest<GetNodeAtPositionResponse>;

    public record GetNodeAtPositionResponse(Node? Node, bool ShouldUpdateAssemblyList);

    #endregion

    #region resolveNodePath

    [Serial, Method("ilspy/resolveNodePath", Direction.ClientToServer)]
    public record ResolveNodePathRequest(NodeMetadata? NodeMetadata)
        : IRequest<ResolveNodePathResponse>;

    public record ResolveNodePathResponse(
        IEnumerable<Node>? NodePath,
        NodeMetadata? LeafNode,
        bool ShouldUpdateAssemblyList);

    #endregion

    #region search

    [Serial, Method("ilspy/search", Direction.ClientToServer)]
    public record SearchRequest(string Term)
        : IRequest<SearchResponse>;

    public record SearchResponse(IEnumerable<Node>? Results, bool ShouldUpdateAssemblyList);

    #endregion

    #region analyze

    [Serial, Method("ilspy/analyze", Direction.ClientToServer)]
    public record AnalyzeRequest(NodeMetadata? NodeMetadata)
        : IRequest<AnalyzeResponse>;

    public record AnalyzeResponse(IEnumerable<Node>? Results, bool ShouldUpdateAssemblyList);

    #endregion
}

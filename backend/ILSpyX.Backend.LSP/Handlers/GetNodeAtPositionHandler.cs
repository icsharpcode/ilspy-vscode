// Copyright (c) ICSharpCode
// Licensed under the MIT license. See the LICENSE file in the project root for more information.

using ILSpyX.Backend.Decompiler;
using ILSpyX.Backend.LSP.Protocol;
using OmniSharp.Extensions.JsonRpc;
using System.Reflection.Metadata.Ecma335;
using System.Threading;
using System.Threading.Tasks;

namespace ILSpyX.Backend.LSP.Handlers;

[Serial, Method("ilspy/getNodeAtPosition", Direction.ClientToServer)]
public class GetNodeAtPositionHandler(DecompilerBackend decompilerBackend)
    : IJsonRpcRequestHandler<GetNodeAtPositionRequest, GetNodeAtPositionResponse>
{
    public async Task<GetNodeAtPositionResponse> Handle(GetNodeAtPositionRequest request,
        CancellationToken cancellationToken)
    {
        (var node, bool shouldUpdateAssemblyList) =
            await decompilerBackend.DetectAutoLoadedAssemblies(() =>
                decompilerBackend.GetNodeAtPosition(
                    request.NodeMetadata.GetAssemblyFileIdentifier(),
                    MetadataTokens.EntityHandle(request.NodeMetadata.SymbolToken),
                    request.OutputLanguage,
                    request.Line,
                    request.Character));
        return new GetNodeAtPositionResponse(node, shouldUpdateAssemblyList);
    }
}

// Copyright (c) ICSharpCode
// Licensed under the MIT license. See the LICENSE file in the project root for more information.

namespace ILSpyX.Backend.Model;

/// <summary>
/// Zero-based range of a symbol reference within decompiled code, along with the metadata
/// of the referenced tree node.
/// </summary>
public record SymbolReference(
    int StartLine,
    int StartCharacter,
    int EndLine,
    int EndCharacter,
    NodeMetadata Target);

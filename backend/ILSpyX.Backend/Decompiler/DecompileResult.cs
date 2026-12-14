using ILSpyX.Backend.Model;
using System.Collections.Generic;

namespace ILSpyX.Backend.Decompiler;

public class DecompileResult
{
    public string? DecompiledCode { get; init; }
    public bool IsError { get; init; }
    public string? ErrorMessage { get; init; }
    public IEnumerable<SymbolReference>? SymbolReferences { get; init; }

    private DecompileResult()
    {
    }

    public static DecompileResult Empty() => new()
    {
        DecompiledCode = null,
        IsError = false
    };

    public static DecompileResult WithCode(string? decompiledCode,
        IEnumerable<SymbolReference>? symbolReferences = null) => new()
    {
        DecompiledCode = decompiledCode,
        IsError = false,
        SymbolReferences = symbolReferences
    };

    public static DecompileResult WithError(string? errorMessage) => new()
    {
        IsError = true,
        ErrorMessage = errorMessage
    };
}
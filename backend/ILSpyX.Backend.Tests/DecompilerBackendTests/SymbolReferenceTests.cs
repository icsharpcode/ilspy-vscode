using ILSpyX.Backend.Decompiler;
using ILSpyX.Backend.Model;
using Microsoft.Extensions.DependencyInjection;
using System.Reflection.Metadata.Ecma335;

namespace ILSpyX.Backend.Tests.DecompilerBackendTests;

public class SymbolReferenceTests
{
    private static (int Line, int Character) FindPositionOf(string code, string marker, string? containing = null)
    {
        var lines = code.Split('\n');
        for (int i = 0; i < lines.Length; i++)
        {
            if (containing is not null && !lines[i].Contains(containing))
            {
                continue;
            }

            int character = lines[i].IndexOf(marker, StringComparison.Ordinal);
            if (character >= 0)
            {
                return (i, character);
            }
        }

        throw new InvalidOperationException($"Marker '{marker}' not found in decompiled code.");
    }

    private static bool Covers(SymbolReference reference, int line, int character) =>
        (line > reference.StartLine || (line == reference.StartLine && character >= reference.StartCharacter))
        && (line < reference.EndLine || (line == reference.EndLine && character <= reference.EndCharacter));

    [Fact]
    public async Task SymbolReferencesCoverFieldUsageAndMatchDecompiledCode()
    {
        var services = await TestHelper.CreateTestServicesWithAssembly();
        var decompilerBackend = services.GetRequiredService<DecompilerBackend>();
        var assemblyFile = new AssemblyFileIdentifier(TestHelper.AssemblyPath);
        var typeToken = await TestHelper.GetTypeToken(decompilerBackend, "TestAssembly", "SomeClass");
        var fieldToken = await TestHelper.GetMemberToken(decompilerBackend, typeToken, "_ProgId");
        Assert.NotEqual(0, fieldToken);

        var result = await decompilerBackend.GetCodeWithSymbolReferences(assemblyFile,
            MetadataTokens.EntityHandle(typeToken), LanguageName.CSharpLatest);

        Assert.NotNull(result.DecompiledCode);
        // The code must be identical to a plain decompilation, so cached ranges stay valid.
        var plainCode = (await decompilerBackend.GetCode(assemblyFile, MetadataTokens.EntityHandle(typeToken),
            LanguageName.CSharpLatest)).DecompiledCode;
        Assert.Equal(plainCode, result.DecompiledCode);

        var references = result.SymbolReferences?.ToList();
        Assert.NotNull(references);
        Assert.NotEmpty(references);

        // The "return _ProgId;" usage in the ProgId getter is covered by a reference to the field.
        var (line, character) = FindPositionOf(result.DecompiledCode!, "_ProgId", containing: "return");
        var fieldReference = references.FirstOrDefault(r =>
            r.Target.SymbolToken == fieldToken && Covers(r, line, character));
        Assert.NotNull(fieldReference);
        Assert.Equal(NodeType.Field, fieldReference.Target.Type);
        Assert.Equal(TestHelper.AssemblyPath, fieldReference.Target.AssemblyPath);
    }

    [Fact]
    public async Task SymbolReferencesIncludeFrameworkMembersAndExcludeSelf()
    {
        var services = await TestHelper.CreateTestServicesWithAssembly();
        var decompilerBackend = services.GetRequiredService<DecompilerBackend>();
        var assemblyFile = new AssemblyFileIdentifier(TestHelper.AssemblyPath);
        var typeToken = await TestHelper.GetTypeToken(decompilerBackend, "TestAssembly", "SomeClass");

        var result = await decompilerBackend.GetCodeWithSymbolReferences(assemblyFile,
            MetadataTokens.EntityHandle(typeToken), LanguageName.CSharpLatest);
        var references = result.SymbolReferences?.ToList();
        Assert.NotNull(references);

        // "string.Join(...)" in CallsFrameworkMethod references a method in a framework assembly.
        var (line, character) = FindPositionOf(result.DecompiledCode!, "Join", containing: "string.Join");
        var joinReference = references.FirstOrDefault(r =>
            r.Target.Type == NodeType.Method && r.Target.Name.Contains("Join") && Covers(r, line, character));
        Assert.NotNull(joinReference);
        Assert.NotEqual(TestHelper.AssemblyPath, joinReference.Target.AssemblyPath);

        // The node's own declaration is not reported as a reference to itself.
        Assert.DoesNotContain(references, r => r.Target.SymbolToken == typeToken);
    }

    [Fact]
    public async Task ILOutputHasNoSymbolReferences()
    {
        var services = await TestHelper.CreateTestServicesWithAssembly();
        var decompilerBackend = services.GetRequiredService<DecompilerBackend>();
        var assemblyFile = new AssemblyFileIdentifier(TestHelper.AssemblyPath);
        var typeToken = await TestHelper.GetTypeToken(decompilerBackend, "TestAssembly", "SomeClass");

        var result = await decompilerBackend.GetCodeWithSymbolReferences(assemblyFile,
            MetadataTokens.EntityHandle(typeToken), LanguageName.IL);

        Assert.NotNull(result.DecompiledCode);
        Assert.True(result.SymbolReferences is null || !result.SymbolReferences.Any());
    }
}

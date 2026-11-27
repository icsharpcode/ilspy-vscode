using ILSpyX.Backend.Decompiler;
using ILSpyX.Backend.Model;
using Microsoft.Extensions.DependencyInjection;
using System.Reflection.Metadata.Ecma335;

namespace ILSpyX.Backend.Tests.DecompilerBackendTests;

public class NodeAtPositionTests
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

    [Fact]
    public async Task FieldReferenceResolvesToFieldNode()
    {
        var services = await TestHelper.CreateTestServicesWithAssembly();
        var decompilerBackend = services.GetRequiredService<DecompilerBackend>();
        var assemblyFile = new AssemblyFileIdentifier(TestHelper.AssemblyPath);
        var typeToken = await TestHelper.GetTypeToken(decompilerBackend, "TestAssembly", "SomeClass");
        var fieldToken = await TestHelper.GetMemberToken(decompilerBackend, typeToken, "_ProgId");
        Assert.NotEqual(0, fieldToken);

        var code = (await decompilerBackend.GetCode(assemblyFile, MetadataTokens.EntityHandle(typeToken),
            LanguageName.CSharpLatest)).DecompiledCode;
        Assert.NotNull(code);

        // The getter body "return _ProgId;" references the field.
        var (line, character) = FindPositionOf(code!, "_ProgId", containing: "return");

        var node = await decompilerBackend.GetNodeAtPosition(assemblyFile,
            MetadataTokens.EntityHandle(typeToken), LanguageName.CSharpLatest, line, character);

        Assert.NotNull(node);
        Assert.NotNull(node.Metadata);
        Assert.Equal(fieldToken, node.Metadata.SymbolToken);
        Assert.Equal(NodeType.Field, node.Metadata.Type);
        Assert.Equal(TestHelper.AssemblyPath, node.Metadata.AssemblyPath);
        Assert.True(node.Metadata.AvailableCommands.HasFlag(AvailableNodeCommands.Decompile));
    }

    [Fact]
    public async Task FrameworkMethodCallResolvesToMethodInReferencedAssembly()
    {
        var services = await TestHelper.CreateTestServicesWithAssembly();
        var decompilerBackend = services.GetRequiredService<DecompilerBackend>();
        var assemblyFile = new AssemblyFileIdentifier(TestHelper.AssemblyPath);
        var typeToken = await TestHelper.GetTypeToken(decompilerBackend, "TestAssembly", "SomeClass");

        var code = (await decompilerBackend.GetCode(assemblyFile, MetadataTokens.EntityHandle(typeToken),
            LanguageName.CSharpLatest)).DecompiledCode;
        Assert.NotNull(code);

        var (line, character) = FindPositionOf(code!, "Join", containing: "string.Join");

        var node = await decompilerBackend.GetNodeAtPosition(assemblyFile,
            MetadataTokens.EntityHandle(typeToken), LanguageName.CSharpLatest, line, character);

        Assert.NotNull(node);
        Assert.NotNull(node.Metadata);
        Assert.Equal(NodeType.Method, node.Metadata.Type);
        Assert.Contains("Join", node.Metadata.Name);
        // string.Join lives in a framework assembly, not in the test assembly.
        Assert.NotEqual(TestHelper.AssemblyPath, node.Metadata.AssemblyPath);
        Assert.NotEqual(0, node.Metadata.SymbolToken);
    }

    [Fact]
    public async Task KeywordPositionResolvesToNull()
    {
        var services = await TestHelper.CreateTestServicesWithAssembly();
        var decompilerBackend = services.GetRequiredService<DecompilerBackend>();
        var assemblyFile = new AssemblyFileIdentifier(TestHelper.AssemblyPath);
        var typeToken = await TestHelper.GetTypeToken(decompilerBackend, "TestAssembly", "SomeClass");

        var code = (await decompilerBackend.GetCode(assemblyFile, MetadataTokens.EntityHandle(typeToken),
            LanguageName.CSharpLatest)).DecompiledCode;
        Assert.NotNull(code);

        var (line, character) = FindPositionOf(code!, "return", containing: "return");

        var node = await decompilerBackend.GetNodeAtPosition(assemblyFile,
            MetadataTokens.EntityHandle(typeToken), LanguageName.CSharpLatest, line, character);

        Assert.Null(node);
    }

    [Fact]
    public async Task OwnDeclarationResolvesToNull()
    {
        var services = await TestHelper.CreateTestServicesWithAssembly();
        var decompilerBackend = services.GetRequiredService<DecompilerBackend>();
        var assemblyFile = new AssemblyFileIdentifier(TestHelper.AssemblyPath);
        var typeToken = await TestHelper.GetTypeToken(decompilerBackend, "TestAssembly", "SomeClass");

        var code = (await decompilerBackend.GetCode(assemblyFile, MetadataTokens.EntityHandle(typeToken),
            LanguageName.CSharpLatest)).DecompiledCode;
        Assert.NotNull(code);

        var (line, character) = FindPositionOf(code!, "SomeClass", containing: "class SomeClass");

        var node = await decompilerBackend.GetNodeAtPosition(assemblyFile,
            MetadataTokens.EntityHandle(typeToken), LanguageName.CSharpLatest, line, character);

        Assert.Null(node);
    }

    [Fact]
    public async Task ILOutputResolvesToNull()
    {
        var services = await TestHelper.CreateTestServicesWithAssembly();
        var decompilerBackend = services.GetRequiredService<DecompilerBackend>();
        var assemblyFile = new AssemblyFileIdentifier(TestHelper.AssemblyPath);
        var typeToken = await TestHelper.GetTypeToken(decompilerBackend, "TestAssembly", "SomeClass");

        var node = await decompilerBackend.GetNodeAtPosition(assemblyFile,
            MetadataTokens.EntityHandle(typeToken), LanguageName.IL, 0, 0);

        Assert.Null(node);
    }
}

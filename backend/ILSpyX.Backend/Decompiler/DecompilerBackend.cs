// Copyright (c) ICSharpCode
// Licensed under the MIT license. See the LICENSE file in the project root for more information.

using ICSharpCode.Decompiler;
using ICSharpCode.Decompiler.CSharp;
using ICSharpCode.Decompiler.CSharp.OutputVisitor;
using ICSharpCode.Decompiler.CSharp.ProjectDecompiler;
using ICSharpCode.Decompiler.CSharp.Syntax;
using ICSharpCode.Decompiler.Disassembler;
using ICSharpCode.Decompiler.Metadata;
using ICSharpCode.Decompiler.TypeSystem;
using ICSharpCode.ILSpyX;
using ILSpyX.Backend.Application;
using ILSpyX.Backend.Model;
using ILSpyX.Backend.TreeProviders;
using Microsoft.Extensions.Logging;
using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Reflection.Metadata;
using System.Reflection.Metadata.Ecma335;
using System.Text;
using System.Threading;
using System.Threading.Tasks;

namespace ILSpyX.Backend.Decompiler;

public class DecompilerBackend(
    ILoggerFactory loggerFactory,
    ILSpyBackendSettings ilspyBackendSettings,
    SingleThreadAssemblyList assemblyList)
{
    private readonly ILogger logger = loggerFactory.CreateLogger<DecompilerBackend>();

    public async Task<AssemblyData?> AddAssemblyAsync(string? path)
    {
        if (path is null)
        {
            return null;
        }

        try
        {
            var loadedAssembly = await assemblyList.AddAssembly(path);
            if (loadedAssembly is not null)
            {
                return await AssemblyUtility.CreateAssemblyDataAsync(loadedAssembly);
            }
        }
        catch (Exception ex)
        {
            logger?.LogError("An exception occurred when reading assembly {assembly}: {exception}", path, ex);
        }

        return null;
    }

    public async Task<bool> RemoveAssemblyAsync(string? path)
    {
        if (path is null)
        {
            return false;
        }

        await assemblyList.RemoveAssembly(path);
        return true;
    }

    public async Task<(T Result, bool NewAutoLoadedAssemblies)> DetectAutoLoadedAssemblies<T>(Func<Task<T>> operation)
    {
        var autoLoadedAssembliesBefore = (await GetLoadedAssembliesAsync()).Where(assembly => assembly.IsAutoLoaded);
        var result = await operation();
        var autoLoadedAssembliesAfter = (await GetLoadedAssembliesAsync()).Where(assembly => assembly.IsAutoLoaded);
        return (result, autoLoadedAssembliesBefore.Count() != autoLoadedAssembliesAfter.Count());
    }

    public async Task<CSharpDecompiler?> CreateDecompiler(AssemblyFileIdentifier assemblyFile,
        string? outputLanguage = null)
    {
        var loadedAssembly = await assemblyList.FindAssembly(assemblyFile);
        if (loadedAssembly is null)
        {
            return null;
        }

        var metadataFile = await loadedAssembly.GetMetadataFileOrNullAsync();
        if (metadataFile is not null)
        {
            return new CSharpDecompiler(
                metadataFile,
                loadedAssembly.GetAssemblyResolver(true),
                ilspyBackendSettings.CreateDecompilerSettings(outputLanguage ?? LanguageName.CSharpLatest));
        }

        return null;
    }

    public async Task<IEnumerable<AssemblyData>> GetLoadedAssembliesAsync()
    {
        return (await Task.WhenAll(
                assemblyList.GetLoadedAssemblies()
                    .Select(async loadedAssembly => await AssemblyUtility.CreateAssemblyDataAsync(loadedAssembly))))
            .Where(data => data is not null)
            .Cast<AssemblyData>();
    }

    public async Task<IEnumerable<MemberData>> GetMembers(AssemblyFileIdentifier assemblyFile,
        TypeDefinitionHandle handle)
    {
        if (handle.IsNil)
        {
            return [];
        }

        var loadedAssembly = assemblyList.FindAssembly(assemblyFile.File);
        if (loadedAssembly is null)
        {
            return [];
        }

        var decompiler = await CreateDecompiler(assemblyFile);
        if (decompiler is null)
        {
            return [];
        }

        var typeSystem = decompiler.TypeSystem;
        var definition = typeSystem.MainModule.GetDefinition(handle);

        return definition == null
            ? new List<MemberData>()
            : definition.NestedTypes
                .Select(typeDefinition => new MemberData(
                    Name: typeDefinition.TypeToString(includeNamespace: false),
                    Token: MetadataTokens.GetToken(typeDefinition.MetadataToken),
                    SubKind: typeDefinition.Kind))
                .Union(definition.Fields.Select(GetMemberData).OrderBy(m => m.Name))
                .Union(definition.Properties.Select(GetMemberData).OrderBy(m => m.Name))
                .Union(definition.Events.Select(GetMemberData).OrderBy(m => m.Name))
                .Union(definition.Methods.Select(GetMemberData).OrderBy(m => m.Name));

        static MemberData GetMemberData(IMember member)
        {
            string memberName = member is IMethod method
                ? method.MethodToString(false, false, false)
                : member.Name;
            return new MemberData(
                Name: memberName,
                Token: MetadataTokens.GetToken(member.MetadataToken),
                SubKind: TypeKind.None);
        }
    }

    public async Task<DecompileResult> GetCode(AssemblyFileIdentifier assemblyFile, EntityHandle handle,
        string outputLanguage)
    {
        return outputLanguage switch
        {
            LanguageName.IL => DecompileResult.WithCode(await GetILCode(assemblyFile, handle)),
            _ => DecompileResult.WithCode(await GetCSharpCode(assemblyFile, handle, outputLanguage))
        };
    }

    /// <summary>
    /// Like <see cref="GetCode"/>, but for C# output additionally returns all symbol references
    /// in the decompiled code along with their ranges. The ranges are recorded by the same render
    /// pass that produces the returned code, so they are consistent with it by construction.
    /// IL output and assembly-level code carry no references.
    /// </summary>
    public async Task<DecompileResult> GetCodeWithSymbolReferences(AssemblyFileIdentifier assemblyFile,
        EntityHandle handle, string outputLanguage)
    {
        if (outputLanguage == LanguageName.IL || handle.Kind == HandleKind.AssemblyDefinition || handle.IsNil)
        {
            return await GetCode(assemblyFile, handle, outputLanguage);
        }

        var result = await DecompileToSyntaxTreeWithCode(assemblyFile, handle, outputLanguage);
        if (result is null)
        {
            return DecompileResult.WithCode(string.Empty);
        }

        var (syntaxTree, code) = result.Value;
        return DecompileResult.WithCode(code, GetSymbolReferences(syntaxTree, handle));
    }

    /// <summary>
    /// Decompiles the given entity and renders it exactly like DecompileTypesAsString/DecompileAsString,
    /// but with a token writer that records each node's position in the output text.
    /// </summary>
    private async Task<(SyntaxTree Tree, string Code)?> DecompileToSyntaxTreeWithCode(
        AssemblyFileIdentifier assemblyFile, EntityHandle handle, string outputLanguage)
    {
        var decompiler = await CreateDecompiler(assemblyFile, outputLanguage);
        if (decompiler is null)
        {
            return null;
        }

        var module = decompiler.TypeSystem.MainModule;
        SyntaxTree? syntaxTree = handle.Kind == HandleKind.TypeDefinition &&
            module.GetDefinition((TypeDefinitionHandle) handle) is { DeclaringType: null }
            ? decompiler.DecompileTypes([(TypeDefinitionHandle) handle])
            : decompiler.Decompile(handle);
        if (syntaxTree is null)
        {
            return null;
        }

        var settings = ilspyBackendSettings.CreateDecompilerSettings(outputLanguage);
        var writer = new StringWriter();
        var tokenWriter = TokenWriter.CreateWriterThatSetsLocationsInAST(writer,
            settings.CSharpFormattingOptions.IndentationString);
        syntaxTree.AcceptVisitor(new CSharpOutputVisitor(tokenWriter, settings.CSharpFormattingOptions));

        return (syntaxTree, writer.ToString());
    }

    private static IEnumerable<SymbolReference> GetSymbolReferences(SyntaxTree syntaxTree, EntityHandle handle)
    {
        var seen = new HashSet<SymbolReference>();
        foreach (var node in syntaxTree.DescendantNodes())
        {
            if (node.GetSymbol() is not IEntity entity
                || entity is not (ITypeDefinition or IMethod or IField or IProperty or IEvent)
                || entity.MetadataToken.IsNil
                || entity.MetadataToken == handle)
            {
                continue;
            }

            var target = CreateNodeFromEntity(entity)?.Metadata;
            if (target is null)
            {
                continue;
            }

            // Several nested AST nodes (e.g. an invocation, its member reference and identifier)
            // often carry the same symbol over the same range - report each distinct one only once.
            var reference = new SymbolReference(
                node.StartLocation.Line - 1,
                node.StartLocation.Column - 1,
                node.EndLocation.Line - 1,
                node.EndLocation.Column - 1,
                target);
            if (seen.Add(reference))
            {
                yield return reference;
            }
        }
    }

    /// <summary>
    /// Gets the positions of the child entity declarations within the decompiled code of the given node.
    /// Only type definitions have child declarations in their decompiled code; for any other node,
    /// a single position for the node itself at the start of the decompiled code is returned.
    /// For type definitions in IL output, an empty sequence is returned.
    /// </summary>
    public async Task<IEnumerable<NodePosition>> GetNodePositions(AssemblyFileIdentifier assemblyFile,
        EntityHandle handle, string outputLanguage)
    {
        if (handle.Kind != HandleKind.TypeDefinition)
        {
            return [new NodePosition(MetadataTokens.GetToken(handle), 0, 0, 0, 0)];
        }

        if (outputLanguage == LanguageName.IL)
        {
            return [];
        }

        var decompiler = await CreateDecompiler(assemblyFile, outputLanguage);
        if (decompiler is null)
        {
            return [];
        }

        var module = decompiler.TypeSystem.MainModule;
        var typeDefinition = module.GetDefinition((TypeDefinitionHandle) handle);
        if (typeDefinition is null)
        {
            return [];
        }

        SyntaxTree syntaxTree = typeDefinition.DeclaringType == null
            ? decompiler.DecompileTypes([(TypeDefinitionHandle) handle])
            : decompiler.Decompile(handle);

        // Render exactly like DecompileTypesAsString/DecompileAsString, but with a token writer
        // that records each node's position in the output text.
        var settings = ilspyBackendSettings.CreateDecompilerSettings(outputLanguage);
        var writer = new StringWriter();
        var tokenWriter = TokenWriter.CreateWriterThatSetsLocationsInAST(writer,
            settings.CSharpFormattingOptions.IndentationString);
        syntaxTree.AcceptVisitor(new CSharpOutputVisitor(tokenWriter, settings.CSharpFormattingOptions));

        var positions = syntaxTree.DescendantNodes().OfType<EntityDeclaration>()
            .Select(declaration => (declaration, entity: declaration.GetSymbol() as IEntity))
            .Where(x => x.entity is not null)
            .Select(x => new NodePosition(
                MetadataTokens.GetToken(x.entity!.MetadataToken),
                x.declaration.StartLocation.Line - 1,
                x.declaration.StartLocation.Column - 1,
                x.declaration.EndLocation.Line - 1,
                x.declaration.EndLocation.Column - 1))
            .ToList();

        // Members without a declaration in the decompiled output (e.g. implicit constructors or
        // compiler-generated members hidden by the decompiler) fall back to the position of the
        // enclosing type declaration.
        var typeDeclaration = syntaxTree.DescendantNodes().OfType<EntityDeclaration>()
            .FirstOrDefault(declaration => declaration.GetSymbol() is ITypeDefinition type &&
                type.MetadataToken == typeDefinition.MetadataToken);
        if (typeDeclaration is not null)
        {
            var positionTokens = positions.Select(p => p.SymbolToken).ToHashSet();
            foreach (var member in typeDefinition.Members.Concat<IEntity>(typeDefinition.NestedTypes))
            {
                if (positionTokens.Add(MetadataTokens.GetToken(member.MetadataToken)))
                {
                    positions.Add(new NodePosition(
                        MetadataTokens.GetToken(member.MetadataToken),
                        typeDeclaration.StartLocation.Line - 1,
                        typeDeclaration.StartLocation.Column - 1,
                        typeDeclaration.EndLocation.Line - 1,
                        typeDeclaration.EndLocation.Column - 1));
                }
            }
        }

        return positions;
    }

    /// <summary>
    /// Resolves the symbol referenced at the given zero-based line/character position within the
    /// decompiled code of the given node to a tree node that can be decompiled.
    /// Returns null when the position does not reference a type or member declaration
    /// (e.g. whitespace, comments, keywords, or the node's own declaration).
    /// IL output is not supported.
    /// </summary>
    public async Task<Node?> GetNodeAtPosition(AssemblyFileIdentifier assemblyFile, EntityHandle handle,
        string outputLanguage, int line, int character)
    {
        if (handle.IsNil || outputLanguage == LanguageName.IL || handle.Kind is not (HandleKind.TypeDefinition
                or HandleKind.FieldDefinition or HandleKind.MethodDefinition or HandleKind.PropertyDefinition
                or HandleKind.EventDefinition))
        {
            return null;
        }

        var decompiled = await DecompileToSyntaxTreeWithCode(assemblyFile, handle, outputLanguage);
        if (decompiled is null)
        {
            return null;
        }

        var syntaxTree = decompiled.Value.Tree;

        // AST locations are one-based; the request carries zero-based positions.
        var location = new TextLocation(line + 1, character + 1);
        var node = syntaxTree.DescendantNodes()
            .Where(n => n.StartLocation <= location && location <= n.EndLocation)
            .OrderBy(n => n.EndLocation.Line - n.StartLocation.Line)
            .ThenBy(n => n.EndLocation.Column - n.StartLocation.Column)
            .FirstOrDefault();

        // Walk up from the innermost node, but stop at the enclosing entity declaration so that
        // references resolve while the node's own declaration does not.
        while (node is not null && node is not EntityDeclaration)
        {
            if (node.GetSymbol() is IEntity entity
                and (ITypeDefinition or IMethod or IField or IProperty or IEvent)
                && !entity.MetadataToken.IsNil
                && entity.MetadataToken != handle)
            {
                return CreateNodeFromEntity(entity);
            }

            node = node.Parent;
        }

        return null;
    }

    private static Node? CreateNodeFromEntity(IEntity entity)
    {
        var assemblyFileIdentifier = entity.ParentModule?.MetadataFile?.GetAssemblyFileIdentifier();
        if (assemblyFileIdentifier is null)
        {
            return null;
        }

        string name = entity is IMethod method ? method.MethodToString(false, false, false) : entity.Name;
        return new Node
        {
            Metadata = new NodeMetadata
            {
                AssemblyPath = assemblyFileIdentifier.File,
                BundledAssemblyName = assemblyFileIdentifier.BundledAssemblyFile,
                Type = NodeTypeHelper.GetNodeTypeFromEntity(entity),
                Name = name,
                SymbolToken = MetadataTokens.GetToken(entity.MetadataToken),
                ParentSymbolToken = entity.DeclaringTypeDefinition is not null
                    ? MetadataTokens.GetToken(entity.DeclaringTypeDefinition.MetadataToken)
                    : 0,
                AvailableCommands = AvailableNodeCommands.Decompile | AvailableNodeCommands.Analyze
            },
            DisplayName = name,
            Description = "",
            MayHaveChildren = entity is ITypeDefinition,
            SymbolModifiers = NodeTypeHelper.GetSymbolModifiers(entity),
            Flags = NodeFlagsHelper.GetNodeFlags(entity)
        };
    }

    public async Task<IEntity?> GetEntityFromHandle(AssemblyFileIdentifier assemblyFile, EntityHandle handle)
    {
        if (!handle.IsNil)
        {
            var decompiler = await CreateDecompiler(assemblyFile);
            if (decompiler is not null)
            {
                var module = decompiler.TypeSystem.MainModule;
                return handle.Kind switch
                {
                    HandleKind.TypeDefinition => module.GetDefinition((TypeDefinitionHandle) handle),
                    HandleKind.FieldDefinition => module.GetDefinition((FieldDefinitionHandle) handle),
                    HandleKind.MethodDefinition => module.GetDefinition((MethodDefinitionHandle) handle),
                    HandleKind.PropertyDefinition => module.GetDefinition((PropertyDefinitionHandle) handle),
                    HandleKind.EventDefinition => module.GetDefinition((EventDefinitionHandle) handle),
                    _ => null,
                };
            }
        }

        return null;
    }

    private async Task<string> GetCSharpCode(AssemblyFileIdentifier assemblyFile, EntityHandle handle,
        string outputLanguage)
    {
        if (handle.IsNil)
        {
            return string.Empty;
        }

        var decompiler = await CreateDecompiler(assemblyFile, outputLanguage);
        if (decompiler is null)
        {
            return string.Empty;
        }

        var module = decompiler.TypeSystem.MainModule;

        switch (handle.Kind)
        {
            case HandleKind.AssemblyDefinition:
                return GetAssemblyCode(assemblyFile, decompiler);
            case HandleKind.TypeDefinition:
                var typeDefinition = module.GetDefinition((TypeDefinitionHandle) handle);
                return typeDefinition.DeclaringType == null
                    ? decompiler.DecompileTypesAsString([(TypeDefinitionHandle) handle])
                    : decompiler.DecompileAsString(handle);

            case HandleKind.FieldDefinition:
            case HandleKind.MethodDefinition:
            case HandleKind.PropertyDefinition:
            case HandleKind.EventDefinition:
                return decompiler.DecompileAsString(handle);
        }

        return string.Empty;
    }

    private async Task<string> GetILCode(AssemblyFileIdentifier assemblyFile, EntityHandle handle)
    {
        if (handle.IsNil)
        {
            return string.Empty;
        }

        var decompiler = await CreateDecompiler(assemblyFile);
        if (decompiler is null)
        {
            return string.Empty;
        }

        var module = decompiler.TypeSystem.MainModule;
        var textOutput = new PlainTextOutput();
        var disassembler = CreateDisassembler(assemblyFile.File, module, textOutput);

        switch (handle.Kind)
        {
            case HandleKind.AssemblyDefinition:
                GetAssemblyILCode(disassembler, assemblyFile.File, module, textOutput);
                return textOutput.ToString();
            case HandleKind.TypeDefinition:
                disassembler.DisassembleType(module.MetadataFile, (TypeDefinitionHandle) handle);
                return textOutput.ToString();
            case HandleKind.FieldDefinition:
                disassembler.DisassembleField(module.MetadataFile, (FieldDefinitionHandle) handle);
                return textOutput.ToString();
            case HandleKind.MethodDefinition:
                disassembler.DisassembleMethod(module.MetadataFile, (MethodDefinitionHandle) handle);
                return textOutput.ToString();
            case HandleKind.PropertyDefinition:
                disassembler.DisassembleProperty(module.MetadataFile, (PropertyDefinitionHandle) handle);
                return textOutput.ToString();
            case HandleKind.EventDefinition:
                disassembler.DisassembleEvent(module.MetadataFile, (EventDefinitionHandle) handle);
                return textOutput.ToString();
        }

        return string.Empty;
    }

    private static ReflectionDisassembler CreateDisassembler(string assemblyPath, MetadataModule module,
        ITextOutput textOutput)
    {
        var dis = new ReflectionDisassembler(textOutput, CancellationToken.None)
        {
            DetectControlStructure = true,
            ShowSequencePoints = false,
            ShowMetadataTokens = true,
            ExpandMemberDefinitions = true,
        };
        var resolver = new UniversalAssemblyResolver(assemblyPath,
            throwOnError: true,
            targetFramework: module.MetadataFile.DetectTargetFrameworkId());
        dis.AssemblyResolver = resolver;
        dis.DebugInfo = null;

        return dis;
    }

    private static void GetAssemblyILCode(ReflectionDisassembler disassembler, string assemblyPath,
        MetadataModule module, ITextOutput output)
    {
        output.WriteLine("// " + assemblyPath);
        output.WriteLine();
        var peFile = module.MetadataFile;
        var metadata = peFile.Metadata;

        disassembler.WriteAssemblyReferences(metadata);
        if (metadata.IsAssembly)
        {
            disassembler.WriteAssemblyHeader(peFile);
        }

        output.WriteLine();
        disassembler.WriteModuleHeader(peFile);
    }

    private string GetAssemblyCode(AssemblyFileIdentifier assemblyFile, CSharpDecompiler decompiler)
    {
        using var output = new StringWriter();
        WriteCommentLine(output, assemblyFile.BundledAssemblyFile ?? assemblyFile.File);
        var module = decompiler.TypeSystem.MainModule.MetadataFile;
        if (module is null)
        {
            return string.Empty;
        }

        var metadata = module.Metadata;
        if (metadata.IsAssembly)
        {
            var name = metadata.GetAssemblyDefinition();
            if ((name.Flags & System.Reflection.AssemblyFlags.WindowsRuntime) != 0)
            {
                WriteCommentLine(output, metadata.GetString(name.Name) + " [WinRT]");
            }
            else
            {
                WriteCommentLine(output, metadata.GetFullAssemblyName());
            }
        }
        else
        {
            WriteCommentLine(output, module.Name);
        }

        var mainModule = decompiler.TypeSystem.MainModule;
        var globalType = mainModule.TypeDefinitions.FirstOrDefault();
        if (globalType != null)
        {
            output.Write("// Global type: ");
            output.Write(globalType.FullName);
            output.WriteLine();
        }

        var corHeader = module.CorHeader;
        if (corHeader != null)
        {
            var entrypointHandle =
                MetadataTokenHelpers.EntityHandleOrNil(corHeader.EntryPointTokenOrRelativeVirtualAddress);
            if (!entrypointHandle.IsNil && entrypointHandle.Kind == HandleKind.MethodDefinition)
            {
                var entrypoint = mainModule.ResolveMethod(entrypointHandle,
                    new ICSharpCode.Decompiler.TypeSystem.GenericContext());
                if (entrypoint != null)
                {
                    output.Write("// Entry point: ");
                    output.Write(entrypoint.DeclaringType.FullName + "." + entrypoint.Name);
                    output.WriteLine();
                }
            }

            if (module is PEFile peFileModule)
            {
                output.WriteLine("// Architecture: " + peFileModule.GetPlatformDisplayName());
            }

            if ((corHeader.Flags & System.Reflection.PortableExecutable.CorFlags.ILOnly) == 0)
            {
                output.WriteLine("// This assembly contains unmanaged code.");
            }
        }

        if (module is PEFile peFile)
        {
            string runtimeName = peFile.GetRuntimeDisplayName();
            output.WriteLine("// Runtime: " + runtimeName);
        }

        output.WriteLine();

        output.Write(decompiler.DecompileModuleAndAssemblyAttributesToString());

        output.WriteLine();

        return output.ToString();
    }

    public async Task<DecompileResult> GetRootPackageCode(AssemblyFileIdentifier packageFile)
    {
        await using var output = new StringWriter();
        WriteCommentLine(output, packageFile.File);
        WriteCommentLine(output);

        var loadedAssembly = await assemblyList.FindAssembly(packageFile);
        if (loadedAssembly is not null)
        {
            var package = (await loadedAssembly.GetLoadResultAsync()).Package;
            if (package is not null)
            {
                switch (package.Kind)
                {
                    case LoadedPackage.PackageKind.Zip:
                        WriteCommentLine(output, "File format: .zip file");
                        break;
                    case LoadedPackage.PackageKind.Bundle:
                        var header = package.BundleHeader;
                        WriteCommentLine(output,
                            $"File format: .NET bundle {header.MajorVersion}.{header.MinorVersion}");
                        break;
                }

                WriteCommentLine(output);
                WriteCommentLine(output, "Entries:");
                foreach (var entry in package.Entries)
                {
                    WriteCommentLine(output, $" {entry.Name} ({entry.TryGetLength()} bytes)");
                }
            }
        }

        return DecompileResult.WithCode(output.ToString());
    }

    private static void WriteCommentLine(StringWriter output, string? s = null)
    {
        if (s is not null)
        {
            output.WriteLine($"// {s}");
        }
        else
        {
            output.WriteLine();
        }
    }

    public async Task<IEnumerable<MemberData>> ListTypes(AssemblyFileIdentifier assemblyFile, string? @namespace)
    {
        if (@namespace == null)
        {
            return [];
        }

        var loadedAssembly = await assemblyList.FindAssembly(assemblyFile);
        if (loadedAssembly is null)
        {
            return [];
        }

        var decompiler = await CreateDecompiler(assemblyFile);
        if (decompiler is null)
        {
            return [];
        }

        var currentNamespace = decompiler.TypeSystem.MainModule.RootNamespace;
        string[] parts = @namespace.Split('.');

        if (!(parts.Length == 1 && string.IsNullOrEmpty(parts[0])))
        {
            // not the global namespace
            foreach (string part in parts)
            {
                var nested = currentNamespace.GetChildNamespace(part);
                if (nested == null)
                {
                    break;
                }

                currentNamespace = nested;
            }
        }

        return currentNamespace.Types.OrderBy(t => t.FullName).Select(t =>
            new MemberData(Name: t.TypeToString(includeNamespace: false),
                Token: MetadataTokens.GetToken(t.MetadataToken), SubKind: t.Kind));
    }
}

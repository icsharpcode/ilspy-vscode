import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  executeCommand: vi.fn(async () => undefined),
  registeredHandler: undefined as unknown as (node: unknown) => Promise<void>,
}));

vi.mock("vscode", () => {
  return {
    commands: {
      registerCommand: vi.fn((_id: string, handler: unknown) => {
        mocks.registeredHandler = handler as (node: unknown) => Promise<void>;
        return { dispose: vi.fn() };
      }),
      executeCommand: mocks.executeCommand,
    },
  };
});

import { NodeType } from "../extension-types";
import { registerRevealNodeCommand } from "./revealNodeCommand";

function createNode() {
  return {
    metadata: {
      assemblyPath: "/tmp/MyAssembly.dll",
      type: NodeType.Class,
      name: "MyType",
      symbolToken: 123,
      parentSymbolToken: 45,
    },
    displayName: "MyType",
    description: "",
    mayHaveChildren: false,
    modifiers: 0,
    flags: 0,
  };
}

function createTreeView(visible: boolean) {
  let visibilityCallback: (() => void) | undefined;
  const treeView = {
    visible,
    reveal: vi.fn(async () => undefined),
    onDidChangeVisibility: vi.fn((callback: () => void) => {
      visibilityCallback = callback;
      return { dispose: vi.fn() };
    }),
    // test helper: simulate the view becoming visible
    setVisible(v: boolean) {
      treeView.visible = v;
      visibilityCallback?.();
    },
  };
  return treeView;
}

describe("registerRevealNodeCommand", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.registeredHandler = undefined as unknown as (node: unknown) => Promise<void>;
  });

  it("reveals immediately when the view is already visible", async () => {
    const treeView = createTreeView(true);
    registerRevealNodeCommand(treeView as never);

    await mocks.registeredHandler(createNode());

    expect(mocks.executeCommand).not.toHaveBeenCalledWith(
      "ilspyDecompiledMembers.focus"
    );
    expect(treeView.reveal).toHaveBeenCalledWith(expect.anything(), {
      expand: true,
      select: true,
      focus: true,
    });
  });

  it("waits for the view to become visible before revealing", async () => {
    const treeView = createTreeView(false);
    registerRevealNodeCommand(treeView as never);

    const promise = mocks.registeredHandler(createNode());

    // focus command was issued to materialize the view
    expect(mocks.executeCommand).toHaveBeenCalledWith("ilspyDecompiledMembers.focus");
    // reveal must not have happened yet while the view is not visible
    expect(treeView.reveal).not.toHaveBeenCalled();

    // simulate VS Code making the view visible after focus
    treeView.setVisible(true);
    await promise;

    expect(treeView.reveal).toHaveBeenCalledWith(expect.anything(), {
      expand: true,
      select: true,
      focus: true,
    });
  });
});

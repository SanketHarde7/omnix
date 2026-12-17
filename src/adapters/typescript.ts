import fs from "node:fs";
import path from "node:path";
import {
  API,
  SymbolFlags,
  type Checker,
  type Project,
  type Symbol as TsSymbol,
} from "typescript/unstable/sync";
import type {
  CallExpression,
  ClassDeclaration,
  Identifier,
  Node,
  SourceFile,
} from "typescript/unstable/ast";
import {
  isArrowFunction,
  isBindingElement,
  isBreakStatement,
  isCallExpression,
  isClassDeclaration,
  isContinueStatement,
  isEnumDeclaration,
  isEnumMember,
  isExportDeclaration,
  isFunctionDeclaration,
  isFunctionExpression,
  isGetAccessorDeclaration,
  isIdentifier,
  isImportDeclaration,
  isInterfaceDeclaration,
  isJSDoc,
  isLabeledStatement,
  isMethodDeclaration,
  isParameterDeclaration,
  isPropertyAccessExpression,
  isPropertyAssignment,
  isPropertyDeclaration,
  isSetAccessorDeclaration,
  isShorthandPropertyAssignment,
  isTypeAliasDeclaration,
  isTypeNode,
  isTypeParameterDeclaration,
  isVariableDeclaration,
  skipOuterExpressions,
} from "typescript/unstable/ast/is";
import type {
  EdgeKind,
  Graph,
  GraphEdge,
  GraphNode,
  LanguageAdapter,
  NodeKind,
} from "../core/types.js";

const IGNORED_DIRS = new Set(["node_modules", "dist", ".git"]);

function toPosix(filePath: string): string {
  return filePath.split(path.sep).join("/");
}

function toCanonicalPath(filePath: string): string {
  const normalized = path.resolve(filePath).replace(/\\/g, "/");
  return process.platform === "win32" ? normalized.toLowerCase() : normalized;
}

function collectSourceFiles(
  dir: string,
  extensions: readonly string[],
): string[] {
  const results: string[] = [];
  const entries = fs.readdirSync(dir, { withFileTypes: true });

  for (const entry of entries) {
    if (entry.isDirectory()) {
      if (!IGNORED_DIRS.has(entry.name)) {
        results.push(
          ...collectSourceFiles(path.join(dir, entry.name), extensions),
        );
      }
      continue;
    }

    if (!entry.isFile() || entry.name.endsWith(".d.ts")) {
      continue;
    }

    if (extensions.some((ext) => entry.name.endsWith(ext))) {
      results.push(path.resolve(dir, entry.name));
    }
  }

  return results.sort();
}

function resolveBaseDir(rootDir: string, files: readonly string[]): string {
  const srcDir = path.join(rootDir, "src");
  if (!fs.existsSync(srcDir) || !fs.statSync(srcDir).isDirectory()) {
    return rootDir;
  }

  const canonicalSrc = toCanonicalPath(srcDir) + "/";
  const allInsideSrc =
    files.length > 0 &&
    files.every((file) => toCanonicalPath(file).startsWith(canonicalSrc));

  return allInsideSrc ? srcDir : rootDir;
}

function declarationKey(sourceFile: SourceFile, node: Node): string {
  return `${toCanonicalPath(sourceFile.fileName)}:${node.getStart(sourceFile)}`;
}

function getLineNumber(sourceFile: SourceFile, node: Node): number {
  return (
    sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1
  );
}

function unwrapFunctionInitializer(decl: Node): Node {
  if (isVariableDeclaration(decl) && decl.initializer) {
    const init = skipOuterExpressions(decl.initializer);
    if (isArrowFunction(init) || isFunctionExpression(init)) {
      return init;
    }
  }
  return decl;
}

function resolveSymbolDeclaration(
  symbol: TsSymbol | undefined,
  checker: Checker,
  project: Project,
): Node | undefined {
  if (!symbol) {
    return undefined;
  }

  let resolved = symbol;
  if ((resolved.flags & SymbolFlags.Alias) !== 0) {
    const aliased = checker.getAliasedSymbol(resolved);
    if (!checker.isUnknownSymbol(aliased)) {
      resolved = aliased;
    }
  }

  const declHandle = resolved.valueDeclaration ?? resolved.declarations[0];
  const decl = declHandle?.resolve(project);
  return decl ? unwrapFunctionInitializer(decl) : undefined;
}

function resolveCallDeclaration(
  callExpr: CallExpression,
  checker: Checker,
  project: Project,
): Node | undefined {
  const signature = checker.getResolvedSignature(callExpr);
  const sigDecl = signature?.declaration?.resolve(project);
  if (sigDecl) {
    return sigDecl;
  }

  return resolveSymbolDeclaration(
    checker.getSymbolAtLocation(callExpr.expression),
    checker,
    project,
  );
}

function shouldSkipSubtree(node: Node): boolean {
  return (
    isTypeNode(node) ||
    isTypeAliasDeclaration(node) ||
    isInterfaceDeclaration(node) ||
    isTypeParameterDeclaration(node) ||
    isImportDeclaration(node) ||
    isExportDeclaration(node) ||
    isEnumDeclaration(node) ||
    isJSDoc(node)
  );
}

function isDeclarationName(ident: Identifier): boolean {
  const parent = ident.parent;
  if (!parent) {
    return false;
  }

  if (
    isFunctionDeclaration(parent) ||
    isClassDeclaration(parent) ||
    isMethodDeclaration(parent) ||
    isVariableDeclaration(parent) ||
    isParameterDeclaration(parent) ||
    isPropertyDeclaration(parent) ||
    isPropertyAssignment(parent) ||
    isGetAccessorDeclaration(parent) ||
    isSetAccessorDeclaration(parent) ||
    isEnumMember(parent)
  ) {
    return parent.name === ident;
  }

  if (isBindingElement(parent)) {
    return parent.name === ident || parent.propertyName === ident;
  }

  if (
    isLabeledStatement(parent) ||
    isBreakStatement(parent) ||
    isContinueStatement(parent)
  ) {
    return parent.label === ident;
  }

  return false;
}

function isExternalDeclaration(project: Project, decl: Node): boolean {
  const targetSf = decl.getSourceFile();
  return (
    project.program.isSourceFileDefaultLibrary(targetSf) ||
    project.program.isSourceFileFromExternalLibrary(targetSf)
  );
}

export class TypeScriptAdapter implements LanguageAdapter {
  readonly language = "typescript";
  readonly extensions = [".ts", ".tsx"];

  analyze(rootDir: string): Graph {
    const resolvedRoot = path.resolve(rootDir);
    const files = collectSourceFiles(resolvedRoot, this.extensions);
    if (files.length === 0) {
      return { nodes: [], edges: [] };
    }

    const baseDir = resolveBaseDir(resolvedRoot, files);
    const nodes: GraphNode[] = [];
    const declKeyToNode = new Map<string, GraphNode>();
    const edgeKeys = new Set<string>();
    const edges: GraphEdge[] = [];

    const api = new API();
    const snapshot = api.updateSnapshot({ openFiles: files });

    try {
      const fileEntries: Array<{
        project: Project;
        sourceFile: SourceFile;
        relFile: string;
        moduleNode: GraphNode;
      }> = [];

      for (const file of files) {
        const project = snapshot.getDefaultProjectForFile(file);
        if (!project) {
          continue;
        }
        const sourceFile = project.program.getSourceFile(file);
        if (!sourceFile) {
          continue;
        }
        const relFile = toPosix(path.relative(baseDir, file));
        const moduleNode: GraphNode = {
          id: `${relFile}#<module>`,
          name: "<module>",
          kind: "module",
          file: relFile,
          line: 1,
        };
        nodes.push(moduleNode);
        fileEntries.push({ project, sourceFile, relFile, moduleNode });
      }

      // Pass 1: collect all function, method, and class declarations.
      for (const { sourceFile, relFile, moduleNode } of fileEntries) {
        this.collectDeclarations(
          sourceFile,
          relFile,
          moduleNode.id,
          nodes,
          declKeyToNode,
        );
      }

      // Pass 2: resolve call expressions and function/method value references.
      for (const { project, sourceFile, moduleNode } of fileEntries) {
        this.collectCallsAndReferences(
          sourceFile,
          project,
          moduleNode.id,
          declKeyToNode,
          edges,
          edgeKeys,
        );
      }

      // Pass 3: mark dead functions/methods with zero incoming edges and not entry points.
      this.markDeadNodes(nodes, edges);

      return { nodes, edges };
    } finally {
      snapshot.dispose();
      api.close();
    }
  }

  private registerNode(
    declNode: Node,
    name: string,
    kind: NodeKind,
    relFile: string,
    sourceFile: SourceFile,
    nodes: GraphNode[],
    declKeyToNode: Map<string, GraphNode>,
    parent?: string,
  ): void {
    const key = declarationKey(sourceFile, declNode);
    if (declKeyToNode.has(key)) {
      return;
    }

    const node: GraphNode = {
      id: `${relFile}#${name}`,
      name,
      kind,
      file: relFile,
      line: getLineNumber(sourceFile, declNode),
      ...(parent ? { parent } : {}),
    };
    nodes.push(node);
    declKeyToNode.set(key, node);
  }

  private collectDeclarations(
    sourceFile: SourceFile,
    relFile: string,
    moduleId: string,
    nodes: GraphNode[],
    declKeyToNode: Map<string, GraphNode>,
  ): void {
    const visit = (node: Node, currentClass?: ClassDeclaration): void => {
      const parentId = currentClass?.name
        ? `${relFile}#${currentClass.name.text}`
        : moduleId;

      if (isFunctionDeclaration(node) && node.name && node.body) {
        this.registerNode(
          node,
          node.name.text,
          "function",
          relFile,
          sourceFile,
          nodes,
          declKeyToNode,
          parentId,
        );
      } else if (isClassDeclaration(node) && node.name) {
        this.registerNode(
          node,
          node.name.text,
          "class",
          relFile,
          sourceFile,
          nodes,
          declKeyToNode,
          moduleId,
        );
        node.forEachChild((child) => visit(child, node));
        return;
      } else if (
        isMethodDeclaration(node) &&
        node.body &&
        currentClass?.name
      ) {
        const methodName = isIdentifier(node.name)
          ? node.name.text
          : node.name.getText(sourceFile);
        this.registerNode(
          node,
          `${currentClass.name.text}.${methodName}`,
          "method",
          relFile,
          sourceFile,
          nodes,
          declKeyToNode,
          `${relFile}#${currentClass.name.text}`,
        );
      } else if (
        isVariableDeclaration(node) &&
        isIdentifier(node.name) &&
        node.initializer
      ) {
        const init = skipOuterExpressions(node.initializer);
        if (isArrowFunction(init) || isFunctionExpression(init)) {
          this.registerNode(
            init,
            node.name.text,
            "function",
            relFile,
            sourceFile,
            nodes,
            declKeyToNode,
            parentId,
          );
        }
      }

      node.forEachChild((child) => visit(child, currentClass));
    };

    sourceFile.forEachChild((child) => visit(child));
  }

  private addEdge(
    from: string,
    to: string,
    kind: EdgeKind,
    edges: GraphEdge[],
    edgeKeys: Set<string>,
  ): void {
    const edgeKey = `${from}->${to}:${kind}`;
    if (edgeKeys.has(edgeKey)) {
      return;
    }
    edgeKeys.add(edgeKey);
    edges.push({ from, to, kind });
  }

  private resolveTargetNode(
    decl: Node | undefined,
    project: Project,
    declKeyToNode: Map<string, GraphNode>,
  ): GraphNode | undefined {
    if (!decl || isExternalDeclaration(project, decl)) {
      return undefined;
    }
    const targetSf = decl.getSourceFile();
    return declKeyToNode.get(declarationKey(targetSf, decl));
  }

  private collectCallsAndReferences(
    sourceFile: SourceFile,
    project: Project,
    moduleId: string,
    declKeyToNode: Map<string, GraphNode>,
    edges: GraphEdge[],
    edgeKeys: Set<string>,
  ): void {
    const checker = project.checker;
    const skippedCalleeNodes = new Set<Node>();

    const visit = (node: Node, callerId: string): void => {
      if (shouldSkipSubtree(node)) {
        return;
      }

      let activeCallerId = callerId;
      const maybeDeclNode = declKeyToNode.get(declarationKey(sourceFile, node));
      if (
        maybeDeclNode &&
        maybeDeclNode.kind !== "class" &&
        maybeDeclNode.kind !== "module"
      ) {
        activeCallerId = maybeDeclNode.id;
      }

      if (isCallExpression(node)) {
        const callee = skipOuterExpressions(node.expression);
        skippedCalleeNodes.add(callee);
        if (isPropertyAccessExpression(callee)) {
          skippedCalleeNodes.add(callee.name);
        }

        const targetDecl = resolveCallDeclaration(node, checker, project);
        const targetNode = this.resolveTargetNode(
          targetDecl,
          project,
          declKeyToNode,
        );
        if (targetNode) {
          this.addEdge(activeCallerId, targetNode.id, "call", edges, edgeKeys);
        }
      } else if (isShorthandPropertyAssignment(node)) {
        skippedCalleeNodes.add(node.name);
        const targetDecl = resolveSymbolDeclaration(
          checker.getShorthandAssignmentValueSymbol(node),
          checker,
          project,
        );
        const targetNode = this.resolveTargetNode(
          targetDecl,
          project,
          declKeyToNode,
        );
        if (
          targetNode &&
          (targetNode.kind === "function" || targetNode.kind === "method")
        ) {
          this.addEdge(
            activeCallerId,
            targetNode.id,
            "reference",
            edges,
            edgeKeys,
          );
        }
      } else if (
        isIdentifier(node) &&
        !skippedCalleeNodes.has(node) &&
        !isDeclarationName(node)
      ) {
        const targetDecl = resolveSymbolDeclaration(
          checker.getSymbolAtLocation(node),
          checker,
          project,
        );
        const targetNode = this.resolveTargetNode(
          targetDecl,
          project,
          declKeyToNode,
        );
        if (
          targetNode &&
          (targetNode.kind === "function" || targetNode.kind === "method")
        ) {
          this.addEdge(
            activeCallerId,
            targetNode.id,
            "reference",
            edges,
            edgeKeys,
          );
        }
      }

      node.forEachChild((child) => visit(child, activeCallerId));
    };

    sourceFile.forEachChild((child) => visit(child, moduleId));
  }

  private markDeadNodes(
    nodes: GraphNode[],
    edges: readonly GraphEdge[],
  ): void {
    const incomingCount = new Map<string, number>();
    const moduleIds = new Set(
      nodes.filter((n) => n.kind === "module").map((n) => n.id),
    );
    const calledFromModuleIds = new Set<string>();

    for (const edge of edges) {
      incomingCount.set(edge.to, (incomingCount.get(edge.to) ?? 0) + 1);
      if (moduleIds.has(edge.from) && edge.kind === "call") {
        calledFromModuleIds.add(edge.to);
      }
    }

    for (const node of nodes) {
      if (node.kind === "class" || node.kind === "module") {
        continue;
      }

      const isEntryPoint =
        node.name === "main" || calledFromModuleIds.has(node.id);
      if ((incomingCount.get(node.id) ?? 0) === 0 && !isEntryPoint) {
        node.extra = { ...node.extra, dead: true };
      }
    }
  }
}

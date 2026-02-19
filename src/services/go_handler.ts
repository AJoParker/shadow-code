import {exec} from "child_process";
import {dirname} from "path";
import {Uri, window, workspace} from "vscode";
import {Logger} from "../utils/logger";
import {ILanguageHandler} from "./handler_interface";

export default class GoHandler implements ILanguageHandler {
  async buildUserPrompt(baseUserPrompt: string): Promise<{userPrompt: string; configFileUri?: Uri; config: string;}> {
    const goModUris = await workspace.findFiles("**/go.mod", "**/vendor/**");
    const goMod = goModUris.length > 0 ? (await workspace.openTextDocument(goModUris[0])).getText() : "";
    const userPrompt = baseUserPrompt.replace("{{go_mod}}", goMod);
    return {userPrompt, configFileUri: goModUris[0], config: goMod};
  }

  addMissingDependencies(configFileUri: Uri, config: string, output: string): void {
    const deps = this.parseGoModDependencies(config);
    const imports = this.extractImports(output);
    const required = Array.from(imports).filter((pkg) => !this.isSatisfiedByDeps(pkg, deps));
    if (required.length === 0) {
      return;
    }
    exec(`go get ${required.join(" ")}`, {cwd: dirname(configFileUri.fsPath)}, (err, _stdout, stderr) => {
      if (err) {
        Logger.error("Failed to install dependencies", err.message);
        window.showErrorMessage(`Failed to install deps: ${stderr}`);
        return;
      }
      window.showInformationMessage(`Shadow Code: Installed ${required.length} Missing Dependencies`);
    });
  }

  private parseGoModDependencies(config: string): Set<string> {
    const deps = new Set<string>();
    const blockMatches = config.matchAll(/require\s*\(([^)]*)\)/gms);
    for (const match of blockMatches) {
      const lines = match[1].split(/\r?\n/);
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith("//")) {
          continue;
        }
        const parts = trimmed.split(/\s+/);
        if (parts.length >= 2) {
          deps.add(parts[0]);
        }
      }
    }
    const singleMatches = config.matchAll(/^\s*require\s+([^\s]+)\s+([^\s]+)/gm);
    for (const match of singleMatches) {
      deps.add(match[1]);
    }
    return deps;
  }

  private extractImports(output: string): Set<string> {
    const packages = new Set<string>();
    const importMatches = output.matchAll(/import\s*(?:\(([^)]*)\)|"([^"]+)")/gms);
    for (const match of importMatches) {
      if (match[2]) {
        this.addImport(packages, match[2]);
        continue;
      }
      const block = match[1] ?? "";
      const blockImports = block.matchAll(/"([^"]+)"/g);
      for (const blockMatch of blockImports) {
        this.addImport(packages, blockMatch[1]);
      }
    }
    return packages;
  }

  private addImport(packages: Set<string>, importPath: string): void {
    if (!importPath || importPath.startsWith(".")) {
      return;
    }
    if (!importPath.includes(".")) {
      return;
    }
    packages.add(importPath);
  }

  private isSatisfiedByDeps(importPath: string, deps: Set<string>): boolean {
    for (const dep of deps) {
      if (importPath === dep || importPath.startsWith(`${dep}/`)) {
        return true;
      }
    }
    return false;
  }
}

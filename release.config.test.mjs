import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";

const workspace = import.meta.dirname;
// Every package the release script runs semantic-release from
const packageDirs = readdirSync(join(workspace, "packages"), {
  withFileTypes: true,
})
  .filter((entry) => entry.isDirectory())
  .map((entry) => join("packages", entry.name))
  .filter((packageDir) =>
    existsSync(join(workspace, packageDir, "package.json")),
  );

const gitEnv = {
  GIT_CONFIG_GLOBAL: "/dev/null",
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_AUTHOR_NAME: "Release Test",
  GIT_AUTHOR_EMAIL: "release-test@example.com",
  GIT_COMMITTER_NAME: "Release Test",
  GIT_COMMITTER_EMAIL: "release-test@example.com",
};

const upstreamReleaseNotes = [
  "Bumps the env group with 2 updates.",
  "<li><a",
  'href="https://github.com/capricorn86/happy-dom/commit/0a99c75"><code>0a99c75</code></a>',
  "BREAKING CHANGE: Disables CSS and IFrame loading by default (<a",
  "  indented continuation of the release notes",
].join("\n");

/**
 * A copy of the release setup in a throwaway repository, released from each
 * package directory like the release script does, with a local remote and
 * the release plugins that need no credentials.
 */
class ReleaseSandbox {
  constructor() {
    this.dir = mkdtempSync(join(tmpdir(), "release-config-test-"));
    this.remote = join(this.dir, "remote.git");
    this.repo = join(this.dir, "repo");

    this.git(
      this.dir,
      "init",
      "--quiet",
      "--bare",
      "--initial-branch=main",
      this.remote,
    );
    this.git(this.dir, "init", "--quiet", "--initial-branch=main", this.repo);
    this.git(this.repo, "remote", "add", "origin", this.remote);

    this.copyReleaseSetup();
    symlinkSync(
      join(workspace, "node_modules"),
      join(this.repo, "node_modules"),
    );
    writeFileSync(join(this.repo, ".gitignore"), "node_modules\n");

    this.git(this.repo, "add", ".");
    this.git(this.repo, "commit", "--quiet", "-m", "chore: initial commit");
    for (const packageDir of packageDirs) {
      this.git(this.repo, "tag", `${this.packageName(packageDir)}-v1.0.0`);
    }
    this.git(this.repo, "push", "--quiet", "--tags", "origin", "main");
    this.initialCommit = this.git(this.repo, "rev-parse", "HEAD");
  }

  copyReleaseSetup() {
    const files = ["release.config.mjs"];
    for (const packageDir of packageDirs) {
      files.push(join(packageDir, "package.json"));
      const packageConfig = join(packageDir, "release.config.mjs");
      if (existsSync(join(workspace, packageConfig))) files.push(packageConfig);
    }
    for (const file of files) {
      cpSync(join(workspace, file), join(this.repo, file));
    }
  }

  packageName(packageDir) {
    return JSON.parse(
      readFileSync(join(this.repo, packageDir, "package.json"), "utf8"),
    ).name;
  }

  /** Releases the package after a single commit with the given message on top of version 1.0.0. */
  releaseAfter(packageDir, message) {
    this.git(this.repo, "reset", "--quiet", "--hard", this.initialCommit);
    mkdirSync(join(this.repo, packageDir, "src"), { recursive: true });
    writeFileSync(join(this.repo, packageDir, "src", "change.txt"), message);
    this.git(this.repo, "add", ".");
    this.git(this.repo, "commit", "--quiet", "-m", message);
    this.git(this.repo, "push", "--quiet", "--force", "origin", "main");

    const output = execFileSync(
      join(workspace, "node_modules", ".bin", "semantic-release"),
      [
        "--dry-run",
        "--no-ci",
        "--extends",
        "semantic-release-monorepo",
        "--repository-url",
        `file://${this.remote}`,
        "--plugins",
        "@semantic-release/commit-analyzer,@semantic-release/release-notes-generator",
      ],
      {
        cwd: join(this.repo, packageDir),
        env: { PATH: process.env.PATH, ...gitEnv },
        encoding: "utf8",
      },
    );

    const version =
      output.match(/The next release version is (\S+)/)?.[1] ?? null;
    const notes = version
      ? output.slice(output.indexOf(`Release note for version ${version}`))
      : "";
    return { version, notes };
  }

  git(cwd, ...args) {
    return execFileSync("git", args, {
      cwd,
      env: { PATH: process.env.PATH, ...gitEnv },
      encoding: "utf8",
    }).trim();
  }

  remove() {
    rmSync(this.dir, { recursive: true, force: true });
  }
}

describe("release of version 1.0.0 after a squashed pull request", () => {
  let sandbox;
  before(() => (sandbox = new ReleaseSandbox()));
  after(() => sandbox.remove());

  for (const packageDir of packageDirs) {
    it(`${packageDir}: a breaking change in the title releases 2.0.0`, () => {
      const release = sandbox.releaseAfter(
        packageDir,
        "feat!: drop support for Qwik 1.12",
      );

      assert.equal(release.version, "2.0.0");
      assert.match(
        release.notes,
        /BREAKING CHANGES[\s\S]*drop support for Qwik 1\.12/,
      );
    });
  }

  const [packageDir] = packageDirs;

  it("a breaking change in a scoped title releases 2.0.0", () => {
    assert.equal(
      sandbox.releaseAfter(
        packageDir,
        "feat(adapter)!: drop support for Qwik 1.12",
      ).version,
      "2.0.0",
    );
  });

  it("a feature releases 1.1.0", () => {
    assert.equal(
      sandbox.releaseAfter(packageDir, "feat: support Qwik 2.0").version,
      "1.1.0",
    );
  });

  it("a fix releases 1.0.1", () => {
    assert.equal(
      sandbox.releaseAfter(packageDir, "fix: render into the same container")
        .version,
      "1.0.1",
    );
  });

  it("a breaking change mentioned in the body of a fix releases 1.0.1, without breaking change notes", () => {
    const release = sandbox.releaseAfter(
      packageDir,
      "fix: render twice\n\nBREAKING CHANGE: only in the body",
    );

    assert.equal(release.version, "1.0.1");
    assert.doesNotMatch(release.notes, /BREAKING/);
  });

  it("a dependency update quoting upstream breaking changes releases nothing", () => {
    const message = `build(deps-dev): bump the env group with 2 updates\n\n${upstreamReleaseNotes}`;

    assert.equal(sandbox.releaseAfter(packageDir, message).version, null);
  });

  it("documentation with an indented body releases nothing", () => {
    const message =
      "docs: describe the setup\n\n  indented line of the description";

    assert.equal(sandbox.releaseAfter(packageDir, message).version, null);
  });
});

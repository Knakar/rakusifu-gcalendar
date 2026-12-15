import { execFileSync } from "node:child_process"
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { delimiter, dirname, join } from "node:path"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { allowed, main, parseArgs, pickAgent } from "./run.mjs"

let root, bin

const write = (path, text) => {
  mkdirSync(dirname(join(root, path)), { recursive: true })
  writeFileSync(join(root, path), text)
}
const read = path => readFileSync(join(root, path), "utf8")
/** A stand-in for a role CLI: runs `script` in the workspace. */
const fakeCli = (name, script) => {
  writeFileSync(join(bin, name), `#!/bin/sh\ncat >/dev/null\n${script}\n`)
  chmodSync(join(bin, name), 0o755)
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "harness-test-"))
  bin = mkdtempSync(join(tmpdir(), "harness-bin-"))
  vi.stubEnv("TMPDIR", bin)
  vi.stubEnv("PATH", `${bin}${delimiter}${process.env.PATH}`)
  vi.spyOn(console, "log").mockImplementation(() => {})
  execFileSync("git", ["init", "-q"], { cwd: root })
  write(".gitignore", "dist/\n.harness/\n")
  write("package.json", JSON.stringify({ scripts: { test: "true", typecheck: "true", check: "true" } }))
  write("src/a.ts", "old source")
  write("tests/a.test.ts", "old test")
  write("dist/settings.html", "secret")
  write("docs/tasks/t1/task.md", "request")
  write("docs/tasks/t1/design.md", "design")
  write("docs/tasks/t2/design.md", "another task")
})

afterEach(() => {
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
  for (const dir of [root, bin]) rmSync(dir, { recursive: true, force: true })
})

describe("what a role sees", () => {
  it("gives the tester the design and the tests, but no source, task, or ignored file", () => {
    fakeCli("claude", "find . -type f | sort; echo new > tests/b.test.ts")
    main(["test", "t1", "--via", "claude:x"], root)
    expect(read(".harness/t1/test.md").trim().split("\n")).toEqual([
      "./docs/tasks/t1/design.md", "./package.json", "./tests/a.test.ts",
    ])
  })

  it("gives the reviewer the uncommitted diff and the names of new files", () => {
    execFileSync("git", ["add", "."], { cwd: root })
    execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", "commit", "-qm", "x"], { cwd: root })
    write("src/a.ts", "new source")
    write("src/b.ts", "added")
    fakeCli("claude", "cat CHANGES.diff; echo 'VERDICT: APPROVE'")
    expect(main(["review", "t1", "--via", "claude:x"], root)).toBe(0)
    expect(read(".harness/t1/review.md")).toMatch(/\+new source[\s\S]*src\/b\.ts/)
  })

  it("applies the last matching pattern", () => {
    const patterns = ["docs/", "!docs/tasks/", "docs/tasks/{task}/"]
    expect(["docs/a.md", "docs/tasks/t1/design.md", "docs/tasks/t2/design.md", "src/a.ts"].map(p => allowed(p, patterns, "t1")))
      .toEqual([true, true, false, false])
  })
})

describe("what a role can change", () => {
  it("applies source changes of the implementer and drops its test changes", () => {
    fakeCli("claude", "echo new > src/a.ts; echo added > src/b.ts; echo cheat > tests/a.test.ts; echo done")
    expect(main(["implement", "t1", "--via", "claude:x"], root)).toBe(0)
    expect([read("src/a.ts"), read("src/b.ts"), read("tests/a.test.ts")]).toEqual(["new\n", "added\n", "old test"])
  })

  it("applies nothing when the CLI fails", () => {
    fakeCli("claude", "echo new > src/a.ts; echo broken; exit 1")
    expect(() => main(["implement", "t1", "--via", "claude:x"], root)).toThrow("failed")
    expect(read("src/a.ts")).toBe("old source")
  })

  it("fails when the designer or the tester delivers nothing", () => {
    fakeCli("claude", "echo 'could not read the files'")
    for (const role of ["design", "test"]) expect(() => main([role, "t1", "--via", "claude:x"], root)).toThrow("delivered nothing")
  })

  it("treats a denied command in headless agy as a failure", () => {
    fakeCli("agy", "echo new > src/a.ts; echo 'tool call auto-denied'")
    expect(() => main(["implement", "t1", "--via", "agy:x"], root)).toThrow("failed")
    expect(read("src/a.ts")).toBe("old source")
  })

  it("applies nothing when the file changed in the repository meanwhile", () => {
    fakeCli("claude", `echo new > src/a.ts; echo mine > '${root}/src/a.ts'; echo done`)
    expect(() => main(["implement", "t1", "--via", "claude:x"], root)).toThrow("nothing applied")
    expect(read("src/a.ts")).toBe("mine\n")
  })

  it("reports a red check after implement", () => {
    write("package.json", JSON.stringify({ scripts: { check: "exit 1" } }))
    fakeCli("claude", "echo done")
    expect(main(["implement", "t1", "--via", "claude:x"], root)).not.toBe(0)
  })
})

describe("polish", () => {
  const skill = verify => {
    const dir = join(bin, "yomiyasu/scripts")
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, "yomiyasu_check.py"), `import sys\nsys.exit(${verify})\n`)
    fakeCli("agy", "echo polished > README.md; echo done")
    write("README.md", "draft")
  }

  it("applies the text when yomiyasu confirms its check record", () => {
    skill(0)
    expect(main(["polish", "README.md"], root, join(bin, "yomiyasu"))).toBe(0)
    expect(read("README.md")).toBe("polished\n")
  })

  it("applies nothing when yomiyasu has no matching record", () => {
    skill(1)
    expect(() => main(["polish", "README.md"], root, join(bin, "yomiyasu"))).toThrow("no matching check record")
    expect(read("README.md")).toBe("draft")
  })

  it("refuses ignored files and files outside the repository", () => {
    for (const file of ["dist/settings.html", "../x.md"]) expect(() => main(["polish", file], root)).toThrow("Not a Markdown file")
  })
})

describe("who runs a role", () => {
  it("takes the first installed CLI that is not excluded", () => {
    const via = ["codex:a", "agy:b", "claude:c"]
    expect(pickAgent(via, undefined, cli => cli !== "codex")).toBe("agy:b")
    expect(pickAgent(via, "codex", () => true)).toBe("agy:b")
    expect(() => pickAgent(via, undefined, () => false)).toThrow("No usable CLI")
  })

  it("skips Codex when its sandbox cannot start", () => {
    write("docs/tasks/t1/design.md", "old design")
    fakeCli("codex", "exit 1")
    fakeCli("claude", "echo new > docs/tasks/t1/design.md; echo done")
    expect(main(["design", "t1"], root)).toBe(0)
    expect(read("docs/tasks/t1/design.md")).toBe("new\n")
    expect(() => main(["design", "t1", "--via", "codex:x"], root)).toThrow("sandbox")
  })

  it("does not let the implementer's CLI review", () => {
    fakeCli("claude", "echo done")
    main(["implement", "t1", "--via", "claude:x"], root)
    expect(() => main(["review", "t1", "--via", "claude:y"], root)).toThrow("must not use claude")
  })

  it("fails the review unless the verdict is APPROVE", () => {
    execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", "commit", "-qm", "x", "--allow-empty"], { cwd: root })
    fakeCli("claude", "echo 'VERDICT: REQUEST_CHANGES'")
    expect(main(["review", "t1", "--via", "claude:x"], root)).toBe(1)
  })

  it("has a brief for every configured role and design.md before test", () => {
    const config = JSON.parse(readFileSync(new URL("config.json", import.meta.url), "utf8"))
    for (const role of Object.keys(config.roles)) expect(existsSync(new URL(`roles/${role}.md`, import.meta.url)), role).toBe(true)
    expect(() => main(["test", "t3"], root)).toThrow("Missing docs/tasks/t3/design.md")
  })

  it("rejects bad arguments", () => {
    for (const argv of [[], ["test"], ["test", "../x"], ["test", "a", "b"], ["test", "a", "--note"], ["test", "a", "--nope", "x"]]) {
      expect(() => parseArgs(argv), argv.join(" ")).toThrow()
    }
  })
})

#!/usr/bin/env node
// Runs one role of the workflow with the CLI and model set in config.json.
// The role works in a temporary directory that holds only the files it may read,
// and only changes to the files it may write are copied back.
import { spawnSync } from "node:child_process"
import {
  appendFileSync, cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync,
  symlinkSync, writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { delimiter, dirname, join, relative, resolve } from "node:path"
import { fileURLToPath } from "node:url"

const HARNESS = dirname(fileURLToPath(import.meta.url))
// Directories the runner adds to a workspace. They are never copied back.
const SUPPORT = new Set(["node_modules", "original", "yomiyasu", ".yomiyasu", "CHANGES.diff"])

/** Last matching pattern wins. "dir/" matches everything below it, "!" excludes. */
export function allowed(path, patterns, task = "") {
  let ok = false
  for (const raw of patterns) {
    const negated = raw.startsWith("!")
    const pattern = raw.slice(negated ? 1 : 0).replaceAll("{task}", task)
    if (pattern.endsWith("/") ? path.startsWith(pattern) : path === pattern) ok = !negated
  }
  return ok
}

/** Tracked and new files. Ignored files (dist/settings.html, .clasp.json, .env) never reach a role. */
function repoFiles(root) {
  const out = spawnSync("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard"], { cwd: root, encoding: "utf8" })
  if (out.status !== 0) throw new Error(out.stderr)
  return out.stdout.split("\0").filter(f => f && existsSync(join(root, f)) && lstatSync(join(root, f)).isFile())
}

function snapshot(dir) {
  const files = new Map()
  const walk = sub => {
    for (const entry of readdirSync(join(dir, sub), { withFileTypes: true })) {
      const path = sub ? `${sub}/${entry.name}` : entry.name
      if (SUPPORT.has(path)) continue
      if (entry.isDirectory()) walk(path)
      else if (entry.isFile()) files.set(path, readFileSync(join(dir, path)))
    }
  }
  walk("")
  return files
}

export function createWorkspace(root, patterns, task) {
  const dir = mkdtempSync(join(tmpdir(), "agent-role-"))
  for (const file of repoFiles(root)) {
    if (allowed(file, patterns, task)) cpSync(join(root, file), join(dir, file))
  }
  return { dir, before: snapshot(dir) }
}

/** Copy permitted changes back. Everything else the role changed is reported and dropped. */
export function applyChanges(root, { dir, before }, patterns, task) {
  const after = snapshot(dir)
  const changed = [...new Set([...before.keys(), ...after.keys()])].filter(path => {
    const [a, b] = [before.get(path), after.get(path)]
    return !(a && b && a.equals(b))
  })
  const applied = changed.filter(path => allowed(path, patterns, task))
  const rejected = changed.filter(path => !allowed(path, patterns, task))
  const conflicts = applied.filter(path => {
    const target = join(root, path)
    const current = existsSync(target) ? readFileSync(target) : undefined
    const original = before.get(path)
    return original ? !current?.equals(original) : current !== undefined
  })
  if (conflicts.length) throw new Error(`Changed in the repository while the role ran, nothing applied: ${conflicts.join(", ")}\nWorkspace: ${dir}`)
  for (const path of applied) {
    if (after.has(path)) {
      mkdirSync(dirname(join(root, path)), { recursive: true })
      writeFileSync(join(root, path), after.get(path))
    } else rmSync(join(root, path))
  }
  return { applied, rejected }
}

/** Installed, and for Codex also able to start its sandbox (Ubuntu's AppArmor can block it). */
function usable(cli) {
  if (!process.env.PATH.split(delimiter).some(dir => existsSync(join(dir, cli)))) return false
  if (cli !== "codex" || spawnSync("codex", ["sandbox", "--", "true"]).status === 0) return true
  console.log("[codex] skipped: its sandbox cannot start on this machine (see docs/harness.md)")
  return false
}

/** First usable candidate, skipping the CLI that must stay independent of this role. */
export function pickAgent(via, excludedCli, isUsable = usable) {
  const found = via.find(v => v.split(":")[0] !== excludedCli && isUsable(v.split(":")[0]))
  if (!found) throw new Error(`No usable CLI among: ${via.join(", ")}${excludedCli ? ` (excluded: ${excludedCli})` : ""}`)
  return found
}

function command(agent, prompt, dir, report) {
  const [cli, model] = agent.split(":")
  switch (cli) {
    case "codex":
      return { args: ["exec", "-m", model, "-s", "workspace-write", "--skip-git-repo-check", "--ephemeral", "-C", dir, "-o", report, "-"], input: prompt }
    case "claude":
      return {
        args: ["-p", "--model", model, "--permission-mode", "acceptEdits", "--setting-sources", "project", "--strict-mcp-config",
          "--disable-slash-commands", "--no-session-persistence", "--tools", "Read,Edit,Write,Grep,Glob,Bash",
          "--allowedTools", "Bash(npm test:*),Bash(npm run typecheck:*)"],
        input: prompt,
      }
    case "agy":
      return { args: ["-p", prompt, "--model", model, "--sandbox", "--mode", "accept-edits", "--settings", join(HARNESS, "agy.json")] }
    default:
      throw new Error(`Unknown CLI: ${cli}`)
  }
}

function runAgent(agent, prompt, dir, report, minutes) {
  const [cli] = agent.split(":")
  const { args, input } = command(agent, prompt, dir, report)
  const result = spawnSync(cli, args, {
    cwd: dir, encoding: "utf8", input: input ?? "", timeout: minutes * 60_000, maxBuffer: 64 * 1024 * 1024,
  })
  if (cli !== "codex" || !existsSync(report)) writeFileSync(report, result.stdout ?? "")
  const text = readFileSync(report, "utf8")
  // Headless agy exits 0 after a denied command, so an "auto-denied" line also counts as a failure.
  if (result.error || result.status !== 0 || !text.trim() || (cli === "agy" && /auto-denied/i.test(text))) {
    throw new Error(`${agent} failed (${result.error?.message ?? `exit ${result.status}`}). Nothing applied.\n${text.slice(-2000)}\n${(result.stderr ?? "").slice(-2000)}`)
  }
  return text
}

function changesFile(root, base, patterns, task) {
  const diff = spawnSync("git", ["diff", "--no-ext-diff", "--no-color", base], { cwd: root, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 })
  if (diff.status !== 0) throw new Error(diff.stderr)
  const visible = diff.stdout.split(/^(?=diff --git )/m).filter(part => {
    const path = /^diff --git a\/.+ b\/(.+)$/m.exec(part)?.[1]
    return path && allowed(path, patterns, task)
  })
  const untracked = spawnSync("git", ["ls-files", "--others", "--exclude-standard"], { cwd: root, encoding: "utf8" }).stdout
    .split("\n").filter(path => allowed(path, patterns, task))
  return `${visible.join("")}\nNew files, not in the diff above (read them in full):\n${untracked.join("\n") || "(none)"}\n`
}

const lastRun = (log, role) => existsSync(log)
  ? readFileSync(log, "utf8").trim().split("\n").map(line => JSON.parse(line)).findLast(entry => entry.role === role)
  : undefined

const USAGE = `Usage:
  npm run agent -- <design|test|implement|docs|review> <task-id> [--note TEXT] [--via CLI:MODEL] [--base REV]
  npm run agent -- polish <file.md>... [--note TEXT] [--via CLI:MODEL]`

export function parseArgs(argv) {
  const options = { positional: [] }
  for (let i = 0; i < argv.length; i++) {
    if (!argv[i].startsWith("--")) options.positional.push(argv[i])
    else if (["--note", "--via", "--base"].includes(argv[i]) && argv[i + 1]) options[argv[i].slice(2)] = argv[++i]
    else throw new Error(`Unknown or incomplete option: ${argv[i]}\n${USAGE}`)
  }
  const [role, ...rest] = options.positional
  if (!role || !rest.length || (role !== "polish" && rest.length > 1)) throw new Error(USAGE)
  if (role !== "polish" && !/^[A-Za-z0-9][\w-]*$/.test(rest[0])) throw new Error(`Invalid task id: ${rest[0]}`)
  return { role, rest, note: options.note, via: options.via, base: options.base ?? "HEAD" }
}

export function main(argv, root = process.cwd(), yomiyasu = join(HARNESS, "vendor/yomiyasu")) {
  const { role, rest, note, via, base } = parseArgs(argv)
  const config = JSON.parse(readFileSync(join(HARNESS, "config.json"), "utf8"))
  const spec = config.roles[role]
  if (!spec) throw new Error(USAGE)

  const polish = role === "polish"
  const task = polish ? "_polish" : rest[0]
  const targets = polish ? rest.map(file => relative(root, resolve(root, file))) : []
  const known = new Set(repoFiles(root))
  for (const file of targets) if (!known.has(file) || !file.endsWith(".md")) throw new Error(`Not a Markdown file of this repository: ${file}`)
  if (!polish) {
    const input = `docs/tasks/${task}/${role === "design" ? "task" : "design"}.md`
    if (!existsSync(join(root, input))) throw new Error(`Missing ${input}`)
  }
  const read = [...spec.read, ...targets]
  const write = [...spec.write, ...targets]

  const logDir = join(root, ".harness", task)
  const log = join(logDir, "log.jsonl")
  mkdirSync(logDir, { recursive: true })
  const excluded = spec.notSameCliAs && lastRun(log, spec.notSameCliAs)?.agent.split(":")[0]
  if (via && via.split(":")[0] === excluded) throw new Error(`${role} must not use ${excluded}, which ran ${spec.notSameCliAs}`)
  if (via && !usable(via.split(":")[0])) throw new Error(`${via} is not installed, or its sandbox cannot start`)
  const agent = via ?? pickAgent(spec.via, excluded)

  const workspace = createWorkspace(root, read, task)
  const { dir } = workspace
  if (polish) {
    cpSync(yomiyasu, join(dir, "yomiyasu"), { recursive: true })
    for (const file of targets) cpSync(join(root, file), join(dir, "original", file))
  } else if (existsSync(join(root, "node_modules"))) symlinkSync(join(root, "node_modules"), join(dir, "node_modules"))
  if (role === "review") writeFileSync(join(dir, "CHANGES.diff"), changesFile(root, base, read, task))

  const prompt = [
    readFileSync(join(HARNESS, "roles/_common.md"), "utf8"),
    readFileSync(join(HARNESS, `roles/${role}.md`), "utf8"),
    polish ? `Files to polish:\n${targets.join("\n")}` : `Task id: ${task}`,
    `Files you may change: ${write.map(p => p.replaceAll("{task}", task)).join(", ") || "none"}`,
    note && `Note from the main agent:\n${note}`,
  ].filter(Boolean).join("\n\n")

  console.log(`[${role}] ${agent} in ${dir}`)
  const report = join(logDir, `${role}.md`)
  rmSync(report, { force: true })
  const text = runAgent(agent, prompt, dir, report, config.timeoutMinutes)

  // Do not trust the report: ask yomiyasu whether the final text was really checked.
  for (const file of targets) {
    const check = spawnSync("python3", ["yomiyasu/scripts/yomiyasu_check.py", "verify", "--final", file, "--source", `original/${file}`], { cwd: dir, encoding: "utf8" })
    if (check.status !== 0) throw new Error(`yomiyasu has no matching check record for ${file}. Nothing applied.\n${check.stdout}${check.stderr}\nWorkspace: ${dir}`)
  }

  const { applied, rejected } = applyChanges(root, workspace, write, task)
  if (spec.mustDeliver && !applied.length) throw new Error(`${role} delivered nothing. Its report:\n${text}\nWorkspace: ${dir}`)
  rmSync(dir, { recursive: true })
  appendFileSync(log, `${JSON.stringify({ role, agent, at: new Date().toISOString(), applied, rejected })}\n`)
  console.log(`${text.trim()}\n\n[${role}] report: ${relative(root, report)}`)
  console.log(`[${role}] applied: ${applied.join(", ") || "none"}`)
  if (rejected.length) console.log(`[${role}] DROPPED, outside this role's files: ${rejected.join(", ")}`)

  if (role === "review") return /^\W*VERDICT: APPROVE\W*$/m.test(text) ? 0 : 1
  if (!spec.after) return 0
  // Run every step, so that the tester's type errors show up next to the red tests.
  const status = spec.after.map(step => spawnSync("npm", ["run", "--silent", step], { cwd: root, stdio: "inherit" }).status).findLast(code => code !== 0) ?? 0
  if (role === "test") {
    console.log(status === 0
      ? "[test] GREEN: no test fails yet. Expected only when the tests pin existing behavior."
      : "[test] RED: confirm above that the tests fail for the intended reason, and that type errors come only from code that does not exist yet.")
    return 0
  }
  console.log(`[${role}] ${status === 0 ? "GREEN" : "RED: run implement again with --note"}`)
  return status
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    process.exitCode = main(process.argv.slice(2))
  } catch (error) {
    console.error(error.message)
    process.exitCode = 2
  }
}

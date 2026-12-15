import { spawnSync } from "node:child_process"
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { resolve } from "node:path"
import vm from "node:vm"
import { describe, expect, it } from "vitest"

const root = resolve(import.meta.dirname, "..")
const outFile = resolve(root, "dist/main.js")

describe("dist/main.js bundle", () => {
  it("runs App() in a GAS-like global scope without module or require", () => {
    const existed = existsSync(outFile)
    const previous = existed ? readFileSync(outFile) : undefined
    try {
      const result = spawnSync(process.execPath, ["esbuild.js"], {
        cwd: root,
        encoding: "utf8",
      })
      expect(result.status, result.stderr).toBe(0)

      const code = readFileSync(outFile, "utf8")
      const context = vm.createContext({})
      vm.runInContext(code, context)

      expect(typeof context.App).toBe("function")
      expect(() => vm.runInContext("App()", context)).not.toThrow()
    } finally {
      if (existed && previous !== undefined) {
        writeFileSync(outFile, previous)
      } else {
        rmSync(outFile, { force: true })
      }
    }
  })
})

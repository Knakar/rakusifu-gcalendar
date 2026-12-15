import { copyFileSync, existsSync } from "node:fs";
import esbuild from "esbuild";
import { GasPlugin } from "esbuild-gas-plugin";

await esbuild.build({
  entryPoints: ["src/index.ts"],
  bundle: true,
  minify: true,
  outfile: "dist/main.js",
  platform: "browser",
  format: "iife",
  plugins: [GasPlugin],
  globalName: "__gas",
  footer: {
    js: "function App(){return __gas.main()};"
  }
});

if (!existsSync("dist/settings.html")) {
  copyFileSync("settings.example.html", "dist/settings.html");
}
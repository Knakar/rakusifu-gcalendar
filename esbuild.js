import esbuild from "esbuild";
import { GasPlugin } from "esbuild-google-apps-script";

esbuild.build({
  entryPoints: ["src/index.ts"],
  bundle: true,
  minify: true,
  outfile: "dist/main.js",
  platform: "node",
  plugins: [GasPlugin()],
  globalName: "__gas",
  footer: {
    js: "function App(){return __gas.main()};"
  }
});
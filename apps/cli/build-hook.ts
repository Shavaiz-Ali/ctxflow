import { fileURLToPath } from "node:url";
import { rolldown } from "rolldown";

const file = (path: string) => fileURLToPath(new URL(path, import.meta.url));
const bundle = await rolldown({
  input: file("./dist/hook-runtime.js"),
  platform: "node",
  external: ["better-sqlite3", "zod"],
});
try {
  await bundle.write({
    file: file("./dist/hook-runtime.js"),
    format: "esm",
    codeSplitting: false,
  });
} finally {
  await bundle.close();
}

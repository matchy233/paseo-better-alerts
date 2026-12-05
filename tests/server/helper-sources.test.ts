import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";
import { HELPER_PS1, MAC_HELPER_JS, OVERLAY_CORE_CSHARP, OVERLAY_VIEW_CSHARP } from "../../server/floating/helper-sources.generated";

const helperDirectory = join(dirname(fileURLToPath(import.meta.url)), "../../server/floating/helper");
const helper = (file: string) => readFileSync(join(helperDirectory, file), "utf8");

it.each([
  ["core.cs", OVERLAY_CORE_CSHARP],
  ["helper.ps1", HELPER_PS1],
  ["mac-card.js", MAC_HELPER_JS],
  ["view.cs", OVERLAY_VIEW_CSHARP],
])("keeps %s in sync with the generated sources", (file, generated) => {
  expect(helper(file)).toBe(generated);
});

import { RulesSection, type RuleKind } from "./rules-section";
import type { TabProps } from "./screen";
import { useSystemSounds } from "./system-sounds";

export function RulesTab({ kind, values, update, errorFor, runtime }: TabProps & { kind: RuleKind }) {
  const sounds = useSystemSounds(runtime.listSystemSounds);
  return (
    <RulesSection
      kind={kind}
      values={values}
      sounds={sounds}
      error={errorFor(kind === "provider" ? "providerRules" : "projectRules")}
      save={(key, rules) => update(key, { [key]: rules })}
    />
  );
}

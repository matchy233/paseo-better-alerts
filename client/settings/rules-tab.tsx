import { RulesSection, type RuleKind } from "./rules-section";
import type { TabProps } from "./screen";
import { useAvailableSounds } from "./system-sounds";

export function RulesTab({ kind, values, update, errorFor, runtime }: TabProps & { kind: RuleKind }) {
  const sounds = useAvailableSounds(runtime);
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

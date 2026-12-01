import { RulesSection, type RuleKind } from "./rules-section";
import type { TabProps } from "./screen";

export function RulesTab({ kind, values, update, errorFor }: TabProps & { kind: RuleKind }) {
  return (
    <RulesSection
      kind={kind}
      values={values}
      error={errorFor(kind === "provider" ? "providerRules" : "projectRules")}
      save={(key, rules) => update(key, { [key]: rules })}
    />
  );
}

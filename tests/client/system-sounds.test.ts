import { expect, it } from "vitest";
import { chosenPath, soundChoice } from "../../client/settings/system-sounds";

const SOUNDS = [
  { name: "Glass", path: "/System/Library/Sounds/Glass.aiff" },
  { name: "Tink", path: "/System/Library/Sounds/Tink.aiff" },
];

it("offers the default first, then every system sound", () => {
  expect(soundChoice(SOUNDS, "", "Built-in chime")).toEqual({
    value: "",
    options: [
      { label: "Built-in chime", value: "" },
      { label: "Glass", value: "/System/Library/Sounds/Glass.aiff" },
      { label: "Tink", value: "/System/Library/Sounds/Tink.aiff" },
    ],
  });
});

it("selects the system sound the saved path points at", () => {
  expect(soundChoice(SOUNDS, "/System/Library/Sounds/Tink.aiff", "Built-in chime").value).toBe(
    "/System/Library/Sounds/Tink.aiff",
  );
});

it("shows a typed file as a custom choice that saves nothing when picked", () => {
  const choice = soundChoice(SOUNDS, "/Users/me/ding.wav", "Event sound");
  expect(choice.options.at(-1)).toEqual({ label: "Custom file", value: choice.value });
  expect(chosenPath(choice.value)).toBeNull();
});

it("saves the picked system sound's path, or empty for the default", () => {
  expect(chosenPath("/System/Library/Sounds/Glass.aiff")).toBe("/System/Library/Sounds/Glass.aiff");
  expect(chosenPath("")).toBe("");
});

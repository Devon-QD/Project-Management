/**
 * Names of the what-if drafts that tools write (shown in reports as the
 * "what-if overlay"). Promote reads them to apply each tool's own rule:
 * levelling holds automatic tasks with a levelling delay, and Switch to
 * automatic turns the draft's tasks automatic.
 */
export const LEVEL_SCENARIO_NAME = "Resource levelling";
/** Clear levelling (1.41): Apply clears every levelling delay, then reschedules. */
export const CLEAR_LEVEL_SCENARIO_NAME = "Clear levelling";
export const SWITCH_AUTO_SCENARIO_NAME = "Switch to automatic";
/** The same, keeping tasks with nothing before them at their start. */
export const SWITCH_AUTO_KEEP_SCENARIO_NAME = "Switch to automatic (keep starts)";

export function isSwitchScenario(name: string | null | undefined) {
  return name === SWITCH_AUTO_SCENARIO_NAME || name === SWITCH_AUTO_KEEP_SCENARIO_NAME;
}

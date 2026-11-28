/** View and export stay readable for team viewers; every other action is a write. */
export function isWritePermissionKey(key: string) {
  const action = key.split(".")[1] ?? "";
  return action !== "" && action !== "view" && action !== "export";
}

/**
 * Writes a project Member/PM may do even when their org role is Viewer.
 * Delete/manage/approve still follow the org matrix.
 */
export function isTeamWriteKey(key: string) {
  const action = key.split(".")[1] ?? "";
  return action === "edit" || action === "create";
}

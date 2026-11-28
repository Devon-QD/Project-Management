/** View and export stay readable for team viewers; every other action is a write. */
export function isWritePermissionKey(key: string) {
  const action = key.split(".")[1] ?? "";
  return action !== "" && action !== "view" && action !== "export";
}

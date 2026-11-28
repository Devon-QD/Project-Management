"use client";

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { ChevronDown, RotateCcw, Search } from "lucide-react";

import { ConfirmDialog } from "@/components/confirm-dialog";
import { ProgressFill } from "@/components/progress-fill";
import { RoleAvatar, RoleDot } from "@/components/role-avatar";
import { Button } from "@/components/ui/button";
import {
  densePadClass,
  floatSurfaceClass,
} from "@/components/ui/card";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import {
  ADMIN_PROTECTED_KEYS,
  PERMISSION_CATALOGUE,
  allPermissionKeys,
} from "@/lib/permissions/catalogue";
import type { PermissionScope } from "@/lib/permissions";
import type { RolePermission } from "@/lib/permissions/matrix";
import { formFieldClass } from "@/lib/control-styles";
import { cn } from "@/lib/utils";
import {
  resetRoleAction,
  updateRoleAction,
} from "@/modules/users/actions";

export type RoleRow = {
  id: string;
  name: string;
  system_key: string;
  is_system: boolean;
  default_scope: PermissionScope;
  user_count: number;
  permissions: RolePermission[];
};

type Props = {
  initialRoles: RoleRow[];
  canEdit: boolean;
  canManage: boolean;
};

const ALL_KEYS = allPermissionKeys();

function coverage(role: RoleRow) {
  const granted = new Set(role.permissions.map((p) => p.key));
  const n = ALL_KEYS.filter((k) => granted.has(k)).length;
  return ALL_KEYS.length ? Math.round((n / ALL_KEYS.length) * 100) : 0;
}

export function RolesAdminClient({ initialRoles, canEdit, canManage }: Props) {
  const router = useRouter();
  const [roles, setRoles] = useState(initialRoles);
  const [selectedId, setSelectedId] = useState(initialRoles[0]?.id ?? "");
  const [query, setQuery] = useState("");
  const [name, setName] = useState(initialRoles[0]?.name ?? "");
  const [draft, setDraft] = useState<RolePermission[]>(
    initialRoles[0]?.permissions ?? []
  );
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [resetRole, setResetRole] = useState<RoleRow | null>(null);
  const [openModules, setOpenModules] = useState<Set<string>>(() => new Set());
  const [pending, start] = useTransition();

  const selected = roles.find((r) => r.id === selectedId) ?? roles[0] ?? null;

  function selectRole(role: RoleRow) {
    setSelectedId(role.id);
    setName(role.name);
    setDraft(role.permissions.map((p) => ({ ...p })));
    setError(null);
    setMessage(null);
  }

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return roles;
    return roles.filter(
      (r) =>
        r.name.toLowerCase().includes(q) ||
        r.system_key.toLowerCase().includes(q)
    );
  }, [roles, query]);

  const granted = useMemo(() => new Map(draft.map((p) => [p.key, p])), [draft]);
  const dirty =
    !!selected &&
    (name.trim() !== selected.name ||
      JSON.stringify(
        draft
          .map((p) => `${p.key}:${p.scope}:${p.max_amount_base ?? ""}`)
          .sort()
      ) !==
        JSON.stringify(
          selected.permissions
            .map((p) => `${p.key}:${p.scope}:${p.max_amount_base ?? ""}`)
            .sort()
        ));

  const visibleCatalogue = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return PERMISSION_CATALOGUE;
    return PERMISSION_CATALOGUE.filter(
      (m) =>
        m.label.toLowerCase().includes(q) ||
        m.id.includes(q) ||
        m.keys.some(
          (k) =>
            k.key.includes(q) || k.label.toLowerCase().includes(q)
        )
    );
  }, [query]);

  function setKey(key: string, on: boolean, scope?: PermissionScope) {
    setDraft((prev) => {
      const next = prev.filter((p) => p.key !== key);
      if (!on) return next;
      const existing = prev.find((p) => p.key === key);
      next.push({
        key,
        scope:
          scope ??
          existing?.scope ??
          selected?.default_scope ??
          "project",
        max_amount_base: existing?.max_amount_base ?? null,
      });
      return next;
    });
  }

  function setModuleAll(moduleId: string, on: boolean) {
    const mod = PERMISSION_CATALOGUE.find((m) => m.id === moduleId);
    if (!mod) return;
    setDraft((prev) => {
      const drop = new Set(mod.keys.map((k) => k.key));
      const next = prev.filter((p) => !drop.has(p.key));
      if (!on) return next;
      for (const k of mod.keys) {
        const existing = prev.find((p) => p.key === k.key);
        next.push({
          key: k.key,
          scope:
            existing?.scope ?? selected?.default_scope ?? "project",
          max_amount_base: existing?.max_amount_base ?? null,
        });
      }
      return next;
    });
  }

  function save() {
    if (!selected) return;
    start(async () => {
      setError(null);
      const res = await updateRoleAction({
        id: selected.id,
        name: name.trim(),
        permissions: draft,
      });
      if (!res.ok) {
        setError(res.error);
        return;
      }
      setRoles((list) =>
        list.map((r) => (r.id === res.role.id ? { ...r, ...res.role } : r))
      );
      setName(res.role.name);
      setDraft(res.role.permissions.map((p) => ({ ...p })));
      setMessage(`Saved ${res.role.name}. ${res.role.user_count} people keep this role.`);
      router.refresh();
    });
  }

  function confirmReset() {
    if (!resetRole) return;
    start(async () => {
      const id = resetRole.id;
      setResetRole(null);
      const res = await resetRoleAction(id);
      if (!res.ok) {
        setError(res.error);
        return;
      }
      setRoles((list) =>
        list.map((r) => (r.id === res.role.id ? { ...r, ...res.role } : r))
      );
      if (selectedId === res.role.id) {
        setName(res.role.name);
        setDraft(res.role.permissions.map((p) => ({ ...p })));
      }
      setMessage(`Reset ${res.role.name} to defaults.`);
      router.refresh();
    });
  }

  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(18rem,22rem)_minmax(0,1fr)] lg:items-start">
      <section
        data-testid="roles-list"
        className={cn(floatSurfaceClass, densePadClass, "flex min-w-0 flex-col")}
        aria-labelledby="roles-list-heading"
      >
        <div className="mb-3">
          <h2
            id="roles-list-heading"
            className="font-heading text-foreground text-base font-semibold"
          >
            Roles
          </h2>
          <p className="text-muted-foreground text-xs">
            {roles.length} system roles · people keep their role when you edit
            grants
          </p>
        </div>
        <div className="relative mb-3">
          <Search
            className="text-muted-foreground pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2"
            aria-hidden
          />
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search roles or features"
            aria-label="Search roles or features"
            className="rounded-none pl-8"
          />
        </div>
        <ul className="flex flex-col" role="listbox" aria-label="Roles">
          {filtered.map((role) => {
            const selectedRow = role.id === selectedId;
            const pct = coverage(role);
            return (
              <li
                key={role.id}
                className="border-border flex items-start gap-1 border-b last:border-0"
              >
                <button
                  type="button"
                  role="option"
                  aria-selected={selectedRow}
                  data-testid={`role-row-${role.system_key}`}
                  className={cn(
                    "flex min-w-0 flex-1 items-start gap-2.5 px-1.5 py-2.5 text-left transition-colors",
                    "hover:bg-muted/50 focus-visible:ring-ring focus-visible:ring-2 focus-visible:outline-none",
                    selectedRow && "bg-muted/70"
                  )}
                  onClick={() => selectRole(role)}
                >
                  <RoleAvatar
                    name={role.name}
                    role={role.system_key}
                    size="sm"
                    className="rounded-none"
                  />
                  <span className="min-w-0 flex-1">
                    <span className="text-foreground flex items-center gap-1.5 text-sm font-medium">
                      <RoleDot role={role.system_key} />
                      <span className="truncate">{role.name}</span>
                    </span>
                    <span className="text-muted-foreground mt-0.5 block text-xs">
                      {role.user_count}{" "}
                      {role.user_count === 1 ? "person" : "people"}
                    </span>
                    <ProgressFill
                      value={pct}
                      layout="inline"
                      className="mt-1.5"
                      label={`${role.name} coverage`}
                    />
                  </span>
                </button>
                {canEdit || canManage ? (
                  <RoleMenu
                    role={role}
                    canEdit={canEdit}
                    canManage={canManage}
                    onEdit={() => selectRole(role)}
                    onReset={() => setResetRole(role)}
                  />
                ) : null}
              </li>
            );
          })}
        </ul>
      </section>

      <section
        data-testid="roles-edit-panel"
        data-dirty={dirty ? "1" : "0"}
        className={cn(
          floatSurfaceClass,
          densePadClass,
          "flex min-w-0 flex-col lg:sticky lg:top-5"
        )}
      >
        {!selected ? (
          <p className="text-muted-foreground text-sm">Select a role.</p>
        ) : (
          <>
            <div className="mb-4 flex items-start gap-3">
              <RoleAvatar
                name={name || selected.name}
                role={selected.system_key}
                className="rounded-none"
              />
              <div className="min-w-0">
                <h2 className="font-heading text-foreground text-base font-semibold">
                  {name || selected.name}
                </h2>
                <p className="text-muted-foreground text-xs">
                  System key {selected.system_key} · {selected.user_count}{" "}
                  {selected.user_count === 1 ? "person" : "people"} keep this
                  role
                </p>
              </div>
            </div>

            {message ? (
              <p
                className="border-border bg-muted/40 mb-4 border px-3 py-2 text-sm"
                role="status"
              >
                {message}
              </p>
            ) : null}
            {error ? (
              <p className="text-destructive mb-4 text-sm" role="alert">
                {error}
              </p>
            ) : null}

            {canEdit ? (
              <div className={cn(formFieldClass, "mb-4")}>
                <Label htmlFor="role-name">Role name</Label>
                <Input
                  id="role-name"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  disabled={pending}
                  className="rounded-none"
                  aria-label="Role name"
                />
              </div>
            ) : null}

            <div className="mb-3 flex items-center justify-between gap-3">
              <p className="text-muted-foreground text-xs font-semibold tracking-wide uppercase">
                Features
              </p>
              <ProgressFill
                value={
                  ALL_KEYS.length
                    ? Math.round(
                        (draft.filter((p) => ALL_KEYS.includes(p.key)).length /
                          ALL_KEYS.length) *
                          100
                      )
                    : 0
                }
                layout="inline"
                className="max-w-48"
                label="Granted"
              />
            </div>

            <div className="flex max-h-[min(70vh,44rem)] flex-col gap-2 overflow-y-auto pr-1">
              {visibleCatalogue.map((mod) => {
                const pct = (() => {
                  if (mod.keys.length === 0) return 0;
                  const n = mod.keys.filter((k) => granted.has(k.key)).length;
                  return Math.round((n / mod.keys.length) * 100);
                })();
                const allOn = mod.keys.every((k) => granted.has(k.key));
                const open = openModules.has(mod.id);
                return (
                  <div
                    key={mod.id}
                    data-testid={`role-module-${mod.id}`}
                    className={cn(floatSurfaceClass, "border-border")}
                  >
                    <button
                      type="button"
                      aria-expanded={open}
                      className="hover:bg-muted/40 flex min-h-14 w-full items-center gap-2 px-3 py-2.5 text-left"
                      onClick={() =>
                        setOpenModules((prev) => {
                          const next = new Set(prev);
                          if (next.has(mod.id)) next.delete(mod.id);
                          else next.add(mod.id);
                          return next;
                        })
                      }
                    >
                      <ChevronDown
                        className={cn(
                          "text-muted-foreground size-4 shrink-0 transition-transform",
                          open && "rotate-180"
                        )}
                        aria-hidden
                      />
                      <span className="min-w-0 flex-1">
                        <span className="text-foreground block text-sm font-medium">
                          {mod.label}
                        </span>
                        <span className="text-muted-foreground block text-xs">
                          {mod.description}
                        </span>
                      </span>
                      <span className="w-28 shrink-0">
                        <ProgressFill
                          value={pct}
                          layout="inline"
                          showLabel
                          label={`${mod.label} coverage`}
                        />
                      </span>
                    </button>
                    {open ? (
                    <div className="border-border border-t px-3 py-2">
                      {canEdit ? (
                        <label className="text-muted-foreground mb-2 flex items-center gap-2 text-xs">
                          <input
                            type="checkbox"
                            className="border-input size-4 rounded-none accent-current"
                            checked={allOn}
                            onChange={(e) =>
                              setModuleAll(mod.id, e.target.checked)
                            }
                          />
                          All in {mod.label}
                        </label>
                      ) : null}
                      <ul className="grid gap-1.5">
                        {mod.keys.map((k) => {
                          const hit = granted.get(k.key);
                          const locked =
                            selected.system_key === "Admin" &&
                            (ADMIN_PROTECTED_KEYS as readonly string[]).includes(
                              k.key
                            );
                          return (
                            <li
                              key={k.key}
                              className="flex flex-wrap items-center gap-2 py-1"
                            >
                              <label className="flex min-w-0 flex-1 items-center gap-2 text-sm">
                                <input
                                  type="checkbox"
                                  className="border-input size-4 rounded-none accent-current"
                                  checked={Boolean(hit)}
                                  disabled={!canEdit || pending || locked}
                                  data-testid={`perm-${k.key}`}
                                  onChange={(e) =>
                                    setKey(k.key, e.target.checked)
                                  }
                                />
                                <span className="min-w-0">
                                  <span className="block">{k.label}</span>
                                  <span className="text-muted-foreground font-mono text-[10px]">
                                    {k.key}
                                  </span>
                                </span>
                              </label>
                              {hit && canEdit ? (
                                <Select
                                  value={hit.scope}
                                  aria-label={`Scope for ${k.key}`}
                                  className="w-28 rounded-none"
                                  disabled={pending || locked}
                                  onChange={(e) =>
                                    setKey(
                                      k.key,
                                      true,
                                      e.target.value as PermissionScope
                                    )
                                  }
                                >
                                  <option value="own">Own</option>
                                  <option value="project">Project</option>
                                  <option value="all">All</option>
                                </Select>
                              ) : hit ? (
                                <span className="text-muted-foreground text-xs">
                                  {hit.scope}
                                </span>
                              ) : null}
                            </li>
                          );
                        })}
                      </ul>
                    </div>
                    ) : null}
                  </div>
                );
              })}
            </div>

            {canEdit ? (
              <div className="border-border mt-4 flex flex-wrap items-center gap-2 border-t pt-4">
                <Button
                  type="button"
                  disabled={pending || !dirty || !name.trim()}
                  onClick={save}
                  data-testid="role-save"
                >
                  Save role
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  disabled={pending || !dirty}
                  onClick={() => selectRole(selected)}
                >
                  Discard
                </Button>
              </div>
            ) : null}
          </>
        )}
      </section>

      <ConfirmDialog
        open={Boolean(resetRole)}
        onOpenChange={(open) => {
          if (!open) setResetRole(null);
        }}
        title="Reset role to defaults?"
        description={
          resetRole
            ? `${resetRole.name} goes back to the ${resetRole.system_key} catalogue. ${resetRole.user_count} people keep this role — only grants and the display name reset.`
            : undefined
        }
        confirmLabel="Reset"
        destructive
        loading={pending}
        onConfirm={confirmReset}
      />
    </div>
  );
}

function RoleMenu({
  role,
  canEdit,
  canManage,
  onEdit,
  onReset,
}: {
  role: RoleRow;
  canEdit: boolean;
  canManage: boolean;
  onEdit: () => void;
  onReset: () => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <DropdownMenu open={open} onOpenChange={setOpen}>
      <DropdownMenuTrigger
        render={
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            aria-label={`Actions for ${role.name}`}
            data-testid={`role-menu-${role.system_key}`}
            data-row-action
          />
        }
      >
        <span aria-hidden className="text-base leading-none">
          ⋮
        </span>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        className="min-w-36 rounded-none"
        data-testid={`role-menu-${role.system_key}-content`}
      >
        {canEdit ? (
          <DropdownMenuItem
            className="rounded-none"
            data-testid={`role-menu-${role.system_key}-edit`}
            onClick={() => onEdit()}
          >
            Edit
          </DropdownMenuItem>
        ) : null}
        {canEdit && canManage ? <DropdownMenuSeparator /> : null}
        {canManage ? (
          <DropdownMenuItem
            className="rounded-none"
            data-testid={`role-menu-${role.system_key}-reset`}
            onClick={() => {
              onReset();
              setOpen(false);
            }}
          >
            <RotateCcw className="size-3.5" />
            Reset to defaults
          </DropdownMenuItem>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

"use client";

import { useMemo, useState, useTransition } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { createProjectAction } from "@/modules/projects/actions";
import { ProjectSiteFields } from "@/modules/projects/project-site-fields";
import { BLANK_TEMPLATE_ID } from "@/modules/projects/template-ids";
import type { CustomFieldDef, ProjectTemplate } from "@/modules/projects/store";

type Client = { id: string; name: string };

type Props = {
  templates: ProjectTemplate[];
  fieldDefs: CustomFieldDef[];
  clients: Client[];
};

const fieldClass = "grid gap-2";
const nativeControlClass =
  "border-input bg-background h-9 w-full rounded-md border px-3 text-sm";
const nativeTextareaClass =
  "border-input bg-background min-h-24 w-full rounded-md border px-3 py-2 text-sm";

export function ProjectWizard({ templates, fieldDefs, clients }: Props) {
  const [step, setStep] = useState(1);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const [templateId, setTemplateId] = useState("");
  const [starterTasks, setStarterTasks] = useState<string[]>([""]);

  const selectedTemplate = useMemo(
    () => templates.find((t) => t.id === templateId) ?? null,
    [templates, templateId]
  );
  const isBlank = templateId === BLANK_TEMPLATE_ID;

  function goToStep2(form: HTMLFormElement) {
    setError(null);
    const fd = new FormData(form);
    const id = String(fd.get("template_id") ?? "");
    if (!id) {
      setError("Pick a template to continue.");
      return;
    }
    setTemplateId(id);
    if (id === BLANK_TEMPLATE_ID && starterTasks.length === 0) {
      setStarterTasks([""]);
    }
    setStep(2);
  }

  function goToStep3(form: HTMLFormElement) {
    setError(null);
    const fd = new FormData(form);
    if (!String(fd.get("name") ?? "").trim()) {
      setError("Project name is required.");
      return;
    }
    setStep(3);
  }

  function updateStarterTask(index: number, value: string) {
    setStarterTasks((rows) => rows.map((t, i) => (i === index ? value : t)));
  }

  function addStarterTask() {
    setStarterTasks((rows) => [...rows, ""]);
  }

  function removeStarterTask(index: number) {
    setStarterTasks((rows) =>
      rows.length <= 1 ? [""] : rows.filter((_, i) => i !== index)
    );
  }

  return (
    <form
      className="flex w-full flex-col gap-6"
      action={(fd) =>
        start(async () => {
          const res = await createProjectAction(fd);
          if (!res.ok) {
            setError(res.error);
            return;
          }
          // Hard navigation so / and /projects cannot keep a stale RSC/SW shell.
          window.location.assign(`/projects/${res.project.id}/dashboard`);
        })
      }
    >
      <div className="text-muted-foreground text-sm">Step {step} of 3</div>
      {error && step < 3 ? (
        <p className="text-destructive text-sm">{error}</p>
      ) : null}

      {/* Keep every step mounted so submit FormData includes prior fields. */}
      <div className={step === 1 ? "grid gap-4" : "hidden"}>
        <h2 className="text-lg font-semibold">Template</h2>
        <div className="grid gap-2">
          {templates.map((t) => (
            <label
              key={t.id}
              className="hover:bg-muted/40 flex cursor-pointer gap-3 rounded-md border p-3"
            >
              <input
                type="radio"
                name="template_id"
                value={t.id}
                required={step === 1}
                checked={templateId === t.id}
                onChange={() => setTemplateId(t.id)}
              />
              <span>
                <span className="block font-medium">{t.name}</span>
                <span className="text-muted-foreground text-xs">
                  {t.description}
                  {t.default_tasks.length
                    ? ` · ${t.default_tasks.length} tasks`
                    : " · start empty"}
                </span>
              </span>
            </label>
          ))}
        </div>
        <Button type="button" onClick={(e) => goToStep2(e.currentTarget.form!)}>
          Continue
        </Button>
      </div>

      <div className={step === 2 ? "grid gap-4" : "hidden"}>
        <h2 className="text-lg font-semibold">Basics</h2>
        <div className={fieldClass}>
          <Label htmlFor="name">Project name</Label>
          <Input id="name" name="name" required={step === 2} />
        </div>
        <div className={fieldClass}>
          <Label htmlFor="code">Code (optional)</Label>
          <Input id="code" name="code" placeholder="PRJ-001" />
        </div>
        <div className={fieldClass}>
          <Label htmlFor="client_company_id">Client</Label>
          <select
            id="client_company_id"
            name="client_company_id"
            className={nativeControlClass}
          >
            <option value="">—</option>
            {clients.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </div>
        <label className="flex cursor-pointer items-start gap-2 rounded-md border p-3 text-sm">
          <input
            type="checkbox"
            name="procurement_enabled"
            value="on"
            defaultChecked
            className="accent-primary mt-0.5 size-4"
          />
          <span>
            <span className="font-medium">Enable procurement module</span>
            <span className="text-muted-foreground mt-0.5 block text-xs">
              Uncheck to hide procurement for this project. You can turn it on
              later under Project → Settings.
            </span>
          </span>
        </label>
        <div className="grid gap-2 sm:grid-cols-2">
          <div className={fieldClass}>
            <Label htmlFor="start_date">Start</Label>
            <Input id="start_date" name="start_date" type="date" />
          </div>
          <div className={fieldClass}>
            <Label htmlFor="end_date">End</Label>
            <Input id="end_date" name="end_date" type="date" />
          </div>
        </div>
        <ProjectSiteFields />
        <div className="flex gap-2">
          <Button type="button" variant="outline" onClick={() => setStep(1)}>
            Back
          </Button>
          <Button
            type="button"
            onClick={(e) => goToStep3(e.currentTarget.form!)}
          >
            Continue
          </Button>
        </div>
      </div>

      <div className={step === 3 ? "grid gap-4" : "hidden"}>
        <h2 className="text-lg font-semibold">Custom fields</h2>
        {fieldDefs.map((f) => (
          <div key={f.id} className={fieldClass}>
            <Label htmlFor={f.key}>{f.label}</Label>
            {f.field_type === "list" ? (
              <select id={f.key} name={`cf:${f.key}`} className={nativeControlClass} defaultValue="">
                <option value="">—</option>
                {(f.options ?? []).map((o) => (
                  <option key={o} value={o}>
                    {o}
                  </option>
                ))}
              </select>
            ) : f.field_type === "flag" ? (
              <select id={f.key} name={`cf:${f.key}`} className={nativeControlClass} defaultValue="0">
                <option value="0">No</option>
                <option value="1">Yes</option>
              </select>
            ) : (
              <Input
                id={f.key}
                name={f.key === "contract_no" || f.key === "ward" ? f.key : `cf:${f.key}`}
                type={f.field_type === "date" ? "date" : f.field_type === "number" || f.field_type === "cost" ? "number" : "text"}
                step={f.field_type === "number" || f.field_type === "cost" ? "any" : undefined}
              />
            )}
          </div>
        ))}
        <div className={fieldClass}>
          <Label htmlFor="description">Description</Label>
          <textarea
            id="description"
            name="description"
            className={nativeTextareaClass}
          />
        </div>

        {isBlank ? (
          <div className="grid gap-3 rounded-lg border p-3">
            <div>
              <h3 className="font-medium">Starter tasks</h3>
              <p className="text-muted-foreground text-xs">
                Optional. Add as many as you need now — you can add more after
                create.
              </p>
            </div>
            <div className="grid gap-2">
              {starterTasks.map((title, index) => (
                <div key={index} className="flex gap-2">
                  <Input
                    name="starter_task"
                    value={title}
                    onChange={(e) => updateStarterTask(index, e.target.value)}
                    placeholder={`Task ${index + 1}`}
                    aria-label={`Starter task ${index + 1}`}
                  />
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => removeStarterTask(index)}
                    disabled={starterTasks.length <= 1 && !title}
                  >
                    Remove
                  </Button>
                </div>
              ))}
            </div>
            <Button type="button" variant="secondary" onClick={addStarterTask}>
              Add another task
            </Button>
          </div>
        ) : selectedTemplate ? (
          <p className="text-muted-foreground text-sm">
            This template seeds {selectedTemplate.default_tasks.length} tasks.
            You can add more from the project Tasks page after create.
          </p>
        ) : null}

        {error ? <p className="text-destructive text-sm">{error}</p> : null}
        <div className="flex gap-2">
          <Button type="button" variant="outline" onClick={() => setStep(2)}>
            Back
          </Button>
          <Button type="submit" disabled={pending}>
            {pending ? "Creating…" : "New project"}
          </Button>
        </div>
      </div>
    </form>
  );
}

"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { createProjectAction } from "@/modules/projects/actions";
import type { CustomFieldDef, ProjectTemplate } from "@/modules/projects/store";

type Client = { id: string; name: string };

type Props = {
  templates: ProjectTemplate[];
  fieldDefs: CustomFieldDef[];
  clients: Client[];
};

export function ProjectWizard({ templates, fieldDefs, clients }: Props) {
  const router = useRouter();
  const [step, setStep] = useState(1);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  return (
    <form
      className="mx-auto flex w-full max-w-xl flex-col gap-6"
      action={(fd) =>
        start(async () => {
          const res = await createProjectAction(fd);
          if (!res.ok) {
            setError(res.error);
            return;
          }
          router.push(`/projects/${res.project.id}`);
        })
      }
    >
      <div className="text-muted-foreground text-sm">Step {step} of 3</div>

      {step === 1 ? (
        <div className="grid gap-4">
          <h2 className="text-lg font-semibold">Template</h2>
          <div className="grid gap-2">
            {templates.map((t) => (
              <label
                key={t.id}
                className="hover:bg-muted/40 flex cursor-pointer gap-3 rounded-md border p-3"
              >
                <input type="radio" name="template_id" value={t.id} required />
                <span>
                  <span className="block font-medium">{t.name}</span>
                  <span className="text-muted-foreground text-xs">
                    {t.description} · {t.default_tasks.length} tasks
                  </span>
                </span>
              </label>
            ))}
          </div>
          <Button type="button" onClick={() => setStep(2)}>
            Continue
          </Button>
        </div>
      ) : null}

      {step === 2 ? (
        <div className="grid gap-4">
          <h2 className="text-lg font-semibold">Basics</h2>
          <div className="grid gap-2">
            <Label htmlFor="name">Project name</Label>
            <Input id="name" name="name" required />
          </div>
          <div className="grid gap-2">
            <Label htmlFor="code">Code (optional)</Label>
            <Input id="code" name="code" placeholder="PRJ-001" />
          </div>
          <div className="grid gap-2">
            <Label htmlFor="client_company_id">Client</Label>
            <select
              id="client_company_id"
              name="client_company_id"
              className="border-input bg-background h-9 rounded-md border px-3 text-sm"
            >
              <option value="">—</option>
              {clients.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>
          <div className="grid gap-2 sm:grid-cols-2">
            <div className="grid gap-2">
              <Label htmlFor="start_date">Start</Label>
              <Input id="start_date" name="start_date" type="date" />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="end_date">End</Label>
              <Input id="end_date" name="end_date" type="date" />
            </div>
          </div>
          <div className="flex gap-2">
            <Button type="button" variant="outline" onClick={() => setStep(1)}>
              Back
            </Button>
            <Button type="button" onClick={() => setStep(3)}>
              Continue
            </Button>
          </div>
        </div>
      ) : null}

      {step === 3 ? (
        <div className="grid gap-4">
          <h2 className="text-lg font-semibold">Custom fields</h2>
          {fieldDefs.map((f) => (
            <div key={f.id} className="grid gap-2">
              <Label htmlFor={f.key}>{f.label}</Label>
              <Input id={f.key} name={f.key} />
            </div>
          ))}
          <div className="grid gap-2">
            <Label htmlFor="description">Description</Label>
            <textarea
              id="description"
              name="description"
              className="border-input bg-background min-h-24 rounded-md border p-3 text-sm"
            />
          </div>
          {error ? <p className="text-destructive text-sm">{error}</p> : null}
          <div className="flex gap-2">
            <Button type="button" variant="outline" onClick={() => setStep(2)}>
              Back
            </Button>
            <Button type="submit" disabled={pending}>
              Create project
            </Button>
          </div>
        </div>
      ) : null}
    </form>
  );
}

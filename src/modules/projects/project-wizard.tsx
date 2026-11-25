"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { formFieldClass } from "@/lib/control-styles";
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

  function goToStep2(form: HTMLFormElement) {
    setError(null);
    const fd = new FormData(form);
    if (!String(fd.get("template_id") ?? "")) {
      setError("Pick a template to continue.");
      return;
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
          router.push(`/projects/${res.project.id}/dashboard`);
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
              />
              <span>
                <span className="block font-medium">{t.name}</span>
                <span className="text-muted-foreground text-xs">
                  {t.description} · {t.default_tasks.length} tasks
                </span>
              </span>
            </label>
          ))}
        </div>
        <Button
          type="button"
          onClick={(e) => goToStep2(e.currentTarget.form!)}
        >
          Continue
        </Button>
      </div>

      <div className={step === 2 ? "grid gap-4" : "hidden"}>
        <h2 className="text-lg font-semibold">Basics</h2>
        <div className={formFieldClass}>
          <Label htmlFor="name">Project name</Label>
          <Input id="name" name="name" required={step === 2} />
        </div>
        <div className={formFieldClass}>
          <Label htmlFor="code">Code (optional)</Label>
          <Input id="code" name="code" placeholder="PRJ-001" />
        </div>
        <div className={formFieldClass}>
          <Label htmlFor="client_company_id">Client</Label>
          <Select id="client_company_id" name="client_company_id">
            <option value="">—</option>
            {clients.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </Select>
        </div>
        <div className="grid gap-2 sm:grid-cols-2">
          <div className={formFieldClass}>
            <Label htmlFor="start_date">Start</Label>
            <Input id="start_date" name="start_date" type="date" />
          </div>
          <div className={formFieldClass}>
            <Label htmlFor="end_date">End</Label>
            <Input id="end_date" name="end_date" type="date" />
          </div>
        </div>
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
          <div key={f.id} className={formFieldClass}>
            <Label htmlFor={f.key}>{f.label}</Label>
            <Input id={f.key} name={f.key} />
          </div>
        ))}
        <div className={formFieldClass}>
          <Label htmlFor="description">Description</Label>
          <Textarea
            id="description"
            name="description"
            className="min-h-24"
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
    </form>
  );
}

"use client";

import { useTransition } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  saveContractProfileAction,
  saveParameterOverrideAction,
} from "@/modules/contracts/actions";
import type { ProjectContract } from "@/modules/contracts/store";

type EditionOpt = { id: string; label: string };

export function ContractProfileClient({
  projectId,
  contract,
  editions,
  members,
}: {
  projectId: string;
  contract: ProjectContract | null;
  editions: EditionOpt[];
  members: { id: string; name: string }[];
}) {
  const [pending, start] = useTransition();

  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <form
        className="space-y-4 rounded-none border p-4"
        action={(fd) => {
          start(async () => {
            const res = await saveContractProfileAction(projectId, fd);
            if (!res.ok) toast.error("Could not save contract profile");
            else toast.success("Contract profile saved");
          });
        }}
      >
        <h3 className="text-sm font-semibold">Contract profile</h3>
        <p className="text-muted-foreground text-xs">
          Defaults are library seeds only — confirm against your Particular Conditions.
        </p>
        <Field label="Form & edition">
          <select
            className="border-input w-full rounded-none border px-2 py-1.5 text-sm"
            name="edition_id"
            defaultValue={contract?.edition_id ?? editions[0]?.id}
            required
          >
            {editions.map((e) => (
              <option key={e.id} value={e.id}>
                {e.label}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Our side (who we act for)">
          <select
            className="border-input w-full rounded-none border px-2 py-1.5 text-sm"
            name="our_side"
            defaultValue={contract?.our_side ?? "contractor"}
            required
          >
            <option value="contractor">Contractor</option>
            <option value="employer">Employer / client</option>
            <option value="engineer">Engineer / consultant</option>
          </select>
        </Field>
        <Field label="Reference">
          <Input name="reference" defaultValue={contract?.reference ?? "MC-01"} required />
        </Field>
        <Field label="Title">
          <Input name="title" defaultValue={contract?.title ?? "Main contract"} required />
        </Field>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="LoA date">
            <Input type="date" name="loa_date" defaultValue={contract?.loa_date ?? ""} />
          </Field>
          <Field label="Commencement">
            <Input
              type="date"
              name="commencement_date"
              defaultValue={contract?.commencement_date ?? ""}
            />
          </Field>
        </div>
        <Field label="Time for completion (calendar days)">
          <Input
            type="number"
            name="time_for_completion_days"
            defaultValue={contract?.time_for_completion_days ?? 120}
            min={1}
          />
        </Field>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Accepted contract amount">
            <Input
              type="number"
              name="accepted_contract_amount"
              defaultValue={contract?.accepted_contract_amount ?? ""}
              min={0}
              step="0.01"
            />
          </Field>
          <Field label="Currency">
            <Input name="currency" defaultValue={contract?.currency ?? "TTD"} maxLength={8} />
          </Field>
        </div>
        <Field label={'Contractor\u2019s Rep (task owner)'}>
          <select
            className="border-input w-full rounded-none border px-2 py-1.5 text-sm"
            name="contractors_rep_user_id"
            defaultValue={members[0]?.id ?? ""}
          >
            {members.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
              </option>
            ))}
          </select>
        </Field>
        <Button type="submit" disabled={pending}>
          Save profile
        </Button>
      </form>

      {contract ? (
        <form
          className="space-y-4 rounded-none border p-4"
          action={(fd) => {
            fd.set("contract_id", contract.id);
            start(async () => {
              const res = await saveParameterOverrideAction(contract.id, fd);
              if (!res.ok) toast.error("Override not saved");
              else toast.success("Particular Conditions override saved");
            });
          }}
        >
          <h3 className="text-sm font-semibold">Particular Conditions override</h3>
          <input type="hidden" name="contract_id" value={contract.id} />
          <Field label="Rule">
            <select
              className="border-input w-full rounded-none border px-2 py-1.5 text-sm"
              name="rule_key"
              defaultValue="claim.notice.contractor"
            >
              <option value="claim.notice.contractor">Notice of claim (Contractor)</option>
              <option value="claim.detailed.contractor">Detailed claim</option>
              <option value="claim.notice.employer">Employer claim notice</option>
              <option value="payment.ipc.engineer">IPC after Statement (14.6)</option>
              <option value="payment.pay.employer">Payment after Statement (14.7)</option>
            </select>
          </Field>
          <Field label="Days (calendar)">
            <Input type="number" name="value_number" defaultValue={28} min={1} required />
          </Field>
          <Field label="Source">
            <select
              className="border-input w-full rounded-none border px-2 py-1.5 text-sm"
              name="source"
              defaultValue="particular_conditions"
            >
              <option value="particular_conditions">Particular Conditions</option>
              <option value="contract_data">Contract Data</option>
              <option value="addendum">Addendum</option>
            </select>
          </Field>
          <Field label="PC reference">
            <Input name="pc_reference" placeholder="Cl. 20.2.1 as amended" />
          </Field>
          <Button type="submit" variant="secondary" disabled={pending}>
            Save override
          </Button>
        </form>
      ) : null}
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="space-y-1">
      <Label className="text-xs">{label}</Label>
      {children}
    </div>
  );
}
import { redirect } from "next/navigation";

/** Combined hub lives at `/settings`; keep `/admin` as a deep-link alias. */
export default function AdminHomePage() {
  redirect("/settings");
}

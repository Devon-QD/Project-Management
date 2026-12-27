/** Client-safe rows for procurement list + panel pages. */

export type SupplierListRow = {
  id: string;
  name: string;
  email: string | null;
  phone: string | null;
  city: string | null;
  rating: number;
  on_time_pct: number | null;
  spend_base: number;
  open_pos: number;
  late_deliveries: number;
};

export type PurchaseRequestRow = {
  id: string;
  title: string;
  project_id: string;
  status: string;
  items: {
    id: string;
    description: string;
    qty: number;
    unit: string;
    cost_code_id: string;
    est_unit_price_base: number;
  }[];
  /** This person may approve or reject it. */
  canApprove?: boolean;
  deleteBlock: string | null;
  updated_at?: string | null;
};

export type PurchaseOrderRow = {
  id: string;
  number: string;
  project_id: string;
  supplier_id: string;
  supplier_name: string;
  status: string;
  currency: string;
  fx_rate: number;
  total: number;
  total_base: number;
  expected_delivery: string | null;
  task_ids: string[];
  pr_id: string | null;
  lines: {
    id: string;
    description: string;
    qty: number;
    unit_price: number;
    cost_code_id: string;
    amount: number;
    amount_base: number;
  }[];
  deleteBlock: string | null;
  updateBlock: string | null;
  /** Open PO on a completed project — status unchanged, shown as close-out. */
  closeOut?: boolean;
  updated_at?: string | null;
};

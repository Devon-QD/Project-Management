import {
  getAnnouncement,
  registerAlertLiveCheck,
} from "@/modules/announcements/store";
import { registerNotificationLiveCheck } from "@/modules/notifications/store";
import { getCostEntry } from "@/modules/budget/cost-entries";
import { getBudgetLine } from "@/modules/budget/store";
import { getClaim, getDeadline } from "@/modules/contracts/store";
import { getCompany, getContact } from "@/modules/directory/store";
import { getDocument } from "@/modules/documents/store";
import { getDailyLog } from "@/modules/field/daily-logs";
import { getPhoto } from "@/modules/field/photos";
import { getFieldRecord, getPunch } from "@/modules/field-control/store";
import { findMentionBySource } from "@/modules/mentions/store";
import { canonicalEntityType } from "@/modules/notifications/entity-aliases";
import { getPackage } from "@/modules/procurement/packages/store";
import {
  getPO,
  getPRWithItems,
  listDeliveries,
} from "@/modules/procurement/store";
import { getProject } from "@/modules/projects/store";
import {
  getInterfaceLink,
  getMaster,
} from "@/modules/schedule/master-store";
import { getComment, getTask } from "@/modules/tasks/store";

export { canonicalEntityType, entityTypeAliases } from "@/modules/notifications/entity-aliases";

function projectLive(projectId: string | null | undefined): boolean {
  if (!projectId) return true;
  return getProject(projectId) != null;
}

function deliveryLive(id: string): boolean {
  return listDeliveries().some((d) => d.id === id);
}

/** True when the referenced record exists and is not soft-deleted. Unknown types stay visible. */
export function isEntityLive(entityType: string, entityId: string): boolean {
  if (!entityId) return true;
  const type = canonicalEntityType(entityType);
  switch (type) {
    case "project":
      return getProject(entityId) != null;
    case "task": {
      const task = getTask(entityId);
      return task != null && projectLive(task.project_id);
    }
    case "task_comment": {
      const comment = getComment(entityId);
      const parentId =
        comment?.task_id ?? findMentionBySource("task_comment", entityId)?.parent_id;
      if (!parentId) return true;
      const task = getTask(parentId);
      return task != null && projectLive(task.project_id);
    }
    case "purchase_request":
      return getPRWithItems(entityId) != null;
    case "purchase_order":
      return getPO(entityId) != null;
    case "procurement_package": {
      const pkg = getPackage(entityId);
      return pkg != null && projectLive(pkg.project_id);
    }
    case "punch": {
      const row = getPunch(entityId);
      return row != null && projectLive(row.project_id);
    }
    case "rfi":
    case "submittal":
    case "change_order":
    case "inspection":
    case "meeting":
    case "pin": {
      const row = getFieldRecord(type, entityId);
      return row != null && !row.deleted_at && projectLive(row.project_id);
    }
    case "document": {
      const doc = getDocument(entityId);
      return doc != null && projectLive(doc.project_id);
    }
    case "delivery":
      return deliveryLive(entityId);
    case "claim": {
      const claim = getClaim(entityId);
      return claim != null && projectLive(claim.project_id);
    }
    case "contract_deadline": {
      const d = getDeadline(entityId);
      return d != null && projectLive(d.project_id);
    }
    case "company":
    case "supplier":
      return getCompany(entityId) != null;
    case "contact":
      return getContact(entityId) != null;
    case "daily_log": {
      const log = getDailyLog(entityId);
      return log != null && projectLive(log.project_id);
    }
    case "site_photo": {
      const photo = getPhoto(entityId);
      return photo != null && projectLive(photo.project_id);
    }
    case "announcement":
      return getAnnouncement(entityId) != null;
    case "master_schedule":
      return getMaster(entityId) != null;
    case "master_interface_link":
      return getInterfaceLink(entityId) != null;
    case "budget_line":
      return getBudgetLine(entityId) != null;
    case "cost_entry":
      return getCostEntry(entityId) != null;
    default:
      return true;
  }
}

export function isLiveNotification(n: {
  project_id?: string | null;
  entity_type?: string | null;
  entity_id?: string | null;
}): boolean {
  if (!projectLive(n.project_id)) return false;
  if (!n.entity_type || !n.entity_id) return true;
  return isEntityLive(n.entity_type, n.entity_id);
}

export function isLiveAlert(a: {
  entity_type: string;
  entity_id: string;
}): boolean {
  return isEntityLive(a.entity_type, a.entity_id);
}

registerNotificationLiveCheck(isLiveNotification);
registerAlertLiveCheck(isLiveAlert);

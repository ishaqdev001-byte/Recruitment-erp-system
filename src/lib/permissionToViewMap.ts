/**
 * Permission-to-View Mapping
 *
 * Maps permission codes from the database to the frontend views they control.
 * This is the single source of truth for which permissions grant access to which views.
 *
 * Format: permission_code → Set<View>
 */

import type { View } from "../App"

const medicalOnlyPermissions = new Set([
  "candidates.view",
  "documents.view",
  "documents.upload",
  "documents.download",
  "medical_documents.view",
  "medical.view",
  "medical.update",
  "human_resources.view",
])
const medicalAccessPermissions = new Set(["medical.view", "medical.update"])

export function isMedicalOnlyUser(permissions: string[]): boolean {
  const hasMedicalAccess = permissions.some((permission) =>
    medicalAccessPermissions.has(permission),
  )
  if (!hasMedicalAccess) return false

  return permissions.every((permission) =>
    medicalOnlyPermissions.has(permission),
  )
}

/**
 * Maps each permission code to the views it grants access to.
 * Used to determine which views a user can access based on their role's permissions.
 *
 * Candidate-document permissions remain scoped to candidate records; they do
 * not grant access to the company-wide drive.
 */
export const PERMISSION_TO_VIEWS: Record<string, Set<View>> = {
  // Candidates permissions
  "candidates.view": new Set(["candidates"]),
  "reports.view": new Set(["reports"]),
  "candidates.create": new Set(["candidates"]),
  "candidates.register": new Set(["candidates"]),
  "candidate_inquiries.view": new Set(["candidate-inquiries"]),
  "candidate_inquiries.create": new Set(["candidate-inquiries"]),
  "candidates.edit": new Set(["candidates"]),
  "candidates.delete": new Set(["candidates"]),
  "candidates.case_handler.assign": new Set(["settings"]),
  "human_resources.view": new Set(["human-resources"]),

  // Company Drive permissions. Candidate document permissions remain scoped to
  // candidate records and must not grant access to the company-wide drive.
  "drive.view": new Set(["documents", "drive"]),
  "drive.finance.view": new Set(["documents", "drive"]),

  // Medical documents and examination permissions
  "medical.view": new Set([
    "medical-management",
    "hospital-management",
    "medical-appointments",
  ]),
  "medical.update": new Set([
    "medical-management",
    "hospital-management",
    "medical-appointments",
  ]),

  // Passport permissions
  "passport.view": new Set(["passport"]),
  "passport.edit": new Set(["passport"]),
  "passport.storage.manage": new Set(["settings"]),
  "passport.withdrawal.manage": new Set(["settings"]),

  // Finance permissions
  "finance.view": new Set([
    "finance",
    "accounts",
    "invoices",
    "payments",
    "paychecks",
    "medical-appointments",
  ]),
  "agent_finance.view": new Set(["agent-invoices"]),
  "finance.create": new Set([
    "finance",
    "accounts",
    "invoices",
    "payments",
    "paychecks",
    "requisitions",
  ]),
  "finance.edit": new Set([
    "finance",
    "accounts",
    "invoices",
    "payments",
    "paychecks",
  ]),
  "finance.approve": new Set(["finance", "approvals"]),

  // Users & Roles permissions
  "users.view": new Set(["users"]),
  "users.invite": new Set(["users"]),
  "users.edit": new Set(["users"]),
  "agents.manage": new Set(["agents"]),

  // Tasks permissions
  "tasks.view": new Set(["tasks"]),
  "tasks.create": new Set(["tasks"]),
  "tasks.edit": new Set(["tasks"]),
  "tasks.delete": new Set(["tasks"]),
  "tasks.reassign": new Set(["tasks"]),

  // Communications permissions
  "communications.email.read": new Set(["communications"]),
  "communications.email.send": new Set(["communications"]),
  "communications.sms.send": new Set(["communications"]),
  "communications.sms.credit.view": new Set(["communications"]),
  "communications.sms.credit.manage": new Set(["communications"]),
  "communications.whatsapp.read": new Set(["communications"]),
  "communications.whatsapp.send": new Set(["communications"]),
  "communications.whatsapp.manage": new Set(["communications"]),
  "communications.agent_notes.view": new Set(["communications"]),
  "communications.project_notes.view": new Set(["communications"]),

  // Roles management
  "roles.manage": new Set(["users", "settings"]),

  // Employers & Contractors
  "employers.view": new Set(["contractors", "projects"]),
  "employers.create": new Set(["contractors", "projects"]),
  "employers.edit": new Set(["contractors", "projects"]),
  "employers.delete": new Set(["contractors", "projects"]),

  // Partners (stored internally as suppliers)
  "suppliers.view": new Set(["suppliers"]),
  "suppliers.create": new Set(["suppliers"]),
  "suppliers.edit": new Set(["suppliers"]),
  "suppliers.delete": new Set(["suppliers"]),

  // Projects
  "projects.view": new Set(["projects"]),
  "projects.create": new Set(["projects"]),
  "projects.edit": new Set(["projects"]),
  "projects.delete": new Set(["projects"]),
  "projects.status": new Set(["projects"]),
  "projects.assign": new Set(["settings"]),

  // Branches
  "branches.view": new Set(["branches"]),
  "branches.manage": new Set(["branches"]),

  // Approvals
  "approvals.view": new Set(["approvals"]),
  "approvals.manage": new Set(["approvals"]),
  "workflows.manage": new Set(["settings"]),

  // Requisitions
  "requisitions.view": new Set(["requisitions"]),
  "requisitions.create": new Set(["requisitions"]),
  "requisitions.review": new Set(["requisitions"]),
  "requisitions.verify": new Set(["requisitions"]),
  "requisitions.authorize": new Set(["requisitions"]),
  "requisitions.items.create": new Set(["requisitions"]),
  "requisitions.items.edit": new Set(["requisitions"]),
  "requisitions.items.delete": new Set(["requisitions"]),
  "expense_requests.view": new Set(["expense-requests"]),
  "expense_requests.create": new Set(["expense-requests"]),
  "expense_requests.review": new Set(["expense-requests"]),
  "expense_requests.verify": new Set(["expense-requests"]),
  "expense_requests.authorize": new Set(["expense-requests"]),
  "expense_requests.cashout": new Set(["expense-requests"]),

  // Attendance
  "attendance.view": new Set(["attendance"]),
  "attendance.clock": new Set(["attendance"]),
  "attendance.manage": new Set(["attendance"]),
  "attendance.clock_for_others": new Set(["attendance"]),
  "attendance.edit": new Set(["attendance"]),
  "attendance.view_reports": new Set(["attendance"]),

  // Leave
  "leave.view": new Set(["leave"]),
  "leave.create": new Set(["leave"]),
  "leave.manage": new Set(["leave"]),
  "leave.types": new Set(["leave"]),
  "leave.finalize": new Set(["leave"]),

  // Settings
  "settings.manage": new Set(["settings"]),

  // AI
  "ai.view": new Set(["ai"]),
}

/**
 * Returns the set of views that the given permissions grant access to.
 * Merges all views from all provided permissions.
 */
export function viewsFromPermissions(permissions: string[]): Set<View> {
  const allowedViews = new Set<View>()

  if (isMedicalOnlyUser(permissions)) {
    if (
      permissions.some((permission) => medicalAccessPermissions.has(permission))
    ) {
      allowedViews.add("medical-management")
    }
    return allowedViews
  }

  for (const permCode of permissions) {
    const views = PERMISSION_TO_VIEWS[permCode]
    if (views) {
      views.forEach((view) => allowedViews.add(view))
    }
  }

  // The dashboard is available to every non-medical-only role.
  allowedViews.add("dashboard")

  return allowedViews
}

/**
 * Returns true if the given view is accessible with the provided permissions.
 */
export function canAccessView(view: View, permissions: string[]): boolean {
  if (view === "staff-chat") return true

  if (view === "agents") {
    return (
      (permissions.includes("users.view") &&
        permissions.includes("candidates.view")) ||
      permissions.includes("agents.manage")
    )
  }

  const allowedViews = viewsFromPermissions(permissions)
  return allowedViews.has(view)
}

import { NextResponse } from "next/server"

import { createClient } from "@supabase/supabase-js"

import {
  getWorkforceAccess,
  hasWorkforcePermission,
  isIsoDate,
} from "@/lib/server/workforce"

import { getCacheHeaders } from "@/lib/cache-headers"

export const runtime = "nodejs"

const responseHeaders = getCacheHeaders("list")

function isUuid(value: unknown): value is string {
  return (
    typeof value === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
      value,
    )
  )
}

function createAdminClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL

  const key = process.env.SUPABASE_SERVICE_ROLE_KEY

  if (!url || !key) return null

  return createClient(url, key, {
    auth: { autoRefreshToken: false, persistSession: false },
  })
}

// GET /api/leave — list leave requests + balances for current user

export async function GET() {
  try {
    const access = await getWorkforceAccess("leave")

    if ("error" in access)
      return NextResponse.json({ error: access.error }, {
        status: access.status,
        headers: responseHeaders,
      })

    const [
      canViewTeamPermission,
      canCreate,
      canManage,
      canApplyForOthersPermission,
      companyResult,
    ] = await Promise.all([
      hasWorkforcePermission(access, "leave.view"),
      hasWorkforcePermission(access, "leave.create"),
      hasWorkforcePermission(access, "leave.manage"),
      hasWorkforcePermission(access, "leave.apply_for_others"),
      access.supabase
        .from("companies")
        .select("primary_admin_user_id")
        .eq("id", access.companyId)
        .maybeSingle(),
    ])

    if (companyResult.error || !companyResult.data) {
      console.error("Leave company-owner lookup failed", companyResult.error)
      return NextResponse.json(
        { error: "Unable to verify leave management access." },
        { status: 500, headers: responseHeaders },
      )
    }

    const isChairman =
      companyResult.data.primary_admin_user_id === access.userId
    const canManageEntitlements = isChairman
    const canApplyForOthers = isChairman || canApplyForOthersPermission
    const canViewTeam = canViewTeamPermission || isChairman

    const [{ data: canFinalize }, { data: canExport }] = await Promise.all([
      access.supabase.rpc("current_user_has_company_permission", {
        requested_company_id: access.companyId,

        requested_permission: "leave.finalize",
      }),

      access.supabase.rpc("current_user_has_company_permission", {
        requested_company_id: access.companyId,

        requested_permission: "leave.export",
      }),
    ])

    if (!canViewTeam && !canCreate && !canManage && !canApplyForOthers) {
      return NextResponse.json(
        { error: "You do not have permission to view leave requests." },
        { status: 403, headers: responseHeaders },
      )
    }

    const select = [
      "id",
      "employee_id",
      "leave_type",
      "leave_type_id",
      "start_date",
      "end_date",

      "days_count",
      "is_paid",
      "reason",
      "status",

      "supervisor_status",
      "supervisor_note",
      "supervisor_id",
      "supervisor_reviewed_at",

      "manager_status",
      "manager_note",
      "manager_id",
      "manager_reviewed_at",

      "final_status",
      "final_note",
      "final_reviewer_id",
      "final_reviewed_at",

      "review_note",
      "reviewed_by",
      "reviewed_at",
      "created_by",
      "updated_by",
      "created_at",
      "updated_at",
    ].join(", ")

    const query = access.supabase

      .from("leave_requests")

      .select(select)

      .eq("company_id", access.companyId)

      .order("created_at", { ascending: false })

    const { data: rawRequests, error } = await query

    if (error) {
      console.error("Leave requests query failed", error)

      return NextResponse.json({ error: "Unable to load leave requests." }, {
        status: 500,
        headers: responseHeaders,
      })
    }

    const requests = (rawRequests ??
      []) as unknown as Array<Record<string, unknown>>

    const requestIds = requests.map((leaveRequest) => String(leaveRequest.id))

    const workflowResult = requestIds.length
      ? await access.supabase.rpc("get_company_approval_workflow_states", {
          requested_company_id: access.companyId,

          requested_workflow_key: "leave",

          requested_subject_ids: requestIds,
        })
      : { data: [], error: null }

    if (workflowResult.error) {
      console.error("Leave workflow lookup failed", workflowResult.error)

      return NextResponse.json(
        { error: "Unable to load leave approval workflows." },

        { status: 503, headers: responseHeaders },
      )
    }

    const workflowBySubject = new Map(
      (Array.isArray(workflowResult.data) ? workflowResult.data : []).map(
        (state: { subjectId: string }) => [state.subjectId, state],
      ),
    )

    // Resolve display names

    const allUserIds = new Set<string>()

    for (const req of requests) {
      if (req.employee_id) allUserIds.add(req.employee_id as string)

      if (req.supervisor_id) allUserIds.add(req.supervisor_id as string)

      if (req.manager_id) allUserIds.add(req.manager_id as string)

      if (req.final_reviewer_id) allUserIds.add(req.final_reviewer_id as string)

      if (req.created_by) allUserIds.add(req.created_by as string)

      if (req.updated_by) allUserIds.add(req.updated_by as string)
    }

    const { data: profiles, error: profilesError } = allUserIds.size
      ? await access.supabase
          .from("profiles")
          .select("id, display_name")
          .in("id", [...allUserIds])
      : { data: [] }

    if (profilesError) {
      console.error("Leave audit name lookup failed", profilesError)
      return NextResponse.json(
        { error: "Unable to load leave request names." },
        { status: 500, headers: responseHeaders },
      )
    }

    const names = new Map(
      (profiles ?? []).map((p) => [p.id, p.display_name as string]),
    )

    const resolveName = (id: string | null | undefined) =>
      !id
        ? ""
        : names.get(id) || (id === access.userId ? "You" : "Team member")

    // Load leave types for name resolution

    const { data: leaveTypes, error: leaveTypesError } = await access.supabase

      .from("company_leave_types")

      .select("id, name, days_per_year, is_active")

      .eq("company_id", access.companyId)

    if (leaveTypesError) {
      console.error("Leave types query failed", leaveTypesError)
      return NextResponse.json(
        { error: "Unable to load leave types." },
        { status: 500, headers: responseHeaders },
      )
    }

    const leaveTypeNames = new Map(
      (leaveTypes ?? []).map((lt) => [lt.id, lt.name as string]),
    )

    // Load balances for the current user

    const currentYear = new Date().getFullYear()

    const [
      { data: balances, error: balancesError },
      { data: ownMembership, error: ownMembershipError },
    ] = await Promise.all([
      access.supabase
        .from("leave_balances")
        .select(
          "leave_type_id, year, days_allocated, days_used, is_individual_override",
        )
        .eq("company_id", access.companyId)
        .eq("user_id", access.userId)
        .eq("year", currentYear),
      access.supabase
        .from("company_memberships")
        .select("role_id")
        .eq("company_id", access.companyId)
        .eq("user_id", access.userId)
        .eq("status", "active")
        .maybeSingle(),
    ])

    if (balancesError || ownMembershipError) {
      console.error("Leave balance query failed", balancesError)
      return NextResponse.json(
        { error: "Unable to load your leave balances." },
        { status: 500, headers: responseHeaders },
      )
    }

    const { data: ownRoleEntitlements, error: ownRoleEntitlementsError } =
      ownMembership?.role_id
        ? await access.supabase
            .from("leave_role_entitlements")
            .select("leave_type_id, days_allocated")
            .eq("company_id", access.companyId)
            .eq("role_id", ownMembership.role_id)
            .eq("year", currentYear)
        : { data: [], error: null }

    if (ownRoleEntitlementsError) {
      console.error(
        "Leave role entitlement lookup failed",
        ownRoleEntitlementsError,
      )
      return NextResponse.json(
        { error: "Unable to load your role leave entitlements." },
        { status: 500, headers: responseHeaders },
      )
    }

    const ownBalanceByType = new Map(
      (balances ?? []).map((balance) => [balance.leave_type_id, balance]),
    )
    const ownRoleEntitlementByType = new Map(
      (ownRoleEntitlements ?? []).map((entitlement) => [
        entitlement.leave_type_id,
        entitlement.days_allocated,
      ]),
    )
    const effectiveBalances = (leaveTypes ?? [])
      .filter((leaveType) => leaveType.is_active)
      .map((leaveType) => {
        const balance = ownBalanceByType.get(leaveType.id)
        return {
          leave_type_id: leaveType.id,
          year: currentYear,
          days_allocated:
            balance?.is_individual_override
              ? balance.days_allocated
              : ownRoleEntitlementByType.get(leaveType.id) ??
                leaveType.days_per_year,
          days_used: balance?.days_used ?? 0,
        }
      })

    let staff: Array<{ id: string; name: string }> = []
    let teamBalances: Array<{
      user_id: string
      employee_name: string
      leave_type_id: string
      leave_type_name: string
      year: number
      days_allocated: number
      days_used: number
      entitlement_source: "individual" | "role" | "company"
    }> = []
    let roles: Array<{ id: string; name: string }> = []
    let roleEntitlements: Array<{
      role_id: string
      role_name: string
      leave_type_id: string
      leave_type_name: string
      year: number
      days_allocated: number
    }> = []
    if (canManageEntitlements || canApplyForOthers) {
      const admin = createAdminClient()
      if (!admin)
        return NextResponse.json(
          { error: "Server is not configured for staff leave access." },
          { status: 503, headers: responseHeaders },
        )

      const [
        { data: memberships, error: membershipsError },
        { data: savedBalances, error: teamBalanceError },
        { data: savedRoleEntitlements, error: roleEntitlementsError },
      ] = await Promise.all([
        admin
          .from("company_memberships")
          .select("user_id, role_id")
          .eq("company_id", access.companyId)
          .eq("status", "active")
          .neq("user_id", companyResult.data.primary_admin_user_id ?? ""),
        admin
          .from("leave_balances")
          .select(
            "user_id, leave_type_id, year, days_allocated, days_used, is_individual_override",
          )
          .eq("company_id", access.companyId),
        admin
          .from("leave_role_entitlements")
          .select("role_id, leave_type_id, year, days_allocated")
          .eq("company_id", access.companyId),
      ])

      if (membershipsError || teamBalanceError || roleEntitlementsError) {
        console.error(
          "Leave staff entitlement lookup failed",
          membershipsError ?? teamBalanceError ?? roleEntitlementsError,
        )
        return NextResponse.json(
          { error: "Unable to load staff leave access." },
          { status: 500, headers: responseHeaders },
        )
      }

      const staffMemberships = memberships ?? []
      const staffIds = staffMemberships.map((membership) => membership.user_id)
      const { data: staffProfiles, error: staffProfilesError } = staffIds.length
        ? await admin
            .from("profiles")
            .select("id, display_name")
            .in("id", staffIds)
        : { data: [], error: null }

      if (staffProfilesError) {
        console.error("Leave staff profile lookup failed", staffProfilesError)
        return NextResponse.json(
          { error: "Unable to load staff names for leave entitlements." },
          { status: 500, headers: responseHeaders },
        )
      }

      const staffNames = new Map(
        (staffProfiles ?? []).map((profile) => [
          profile.id,
          profile.display_name || "Team member",
        ]),
      )
      staff = staffMemberships.map((membership) => ({
        id: membership.user_id,
        name: staffNames.get(membership.user_id) ?? "Team member",
      }))

      const staffById = new Map(staff.map((employee) => [employee.id, employee]))
      if (canManageEntitlements) {
        const { data: companyRoles, error: rolesError } = await admin
          .from("company_roles")
          .select("id, name")
          .eq("company_id", access.companyId)
          .order("name")
        if (rolesError) {
          console.error("Leave role lookup failed", rolesError)
          return NextResponse.json(
            { error: "Unable to load company roles for leave entitlements." },
            { status: 500, headers: responseHeaders },
          )
        }
        roles = (companyRoles ?? []).map((role) => ({
          id: role.id,
          name: role.name,
        }))
      }

      const roleNameById = new Map(roles.map((role) => [role.id, role.name]))
      const roleEntitlementByKey = new Map(
        (savedRoleEntitlements ?? []).map((entitlement) => [
          `${entitlement.role_id}:${entitlement.leave_type_id}:${entitlement.year}`,
          entitlement.days_allocated,
        ]),
      )
      roleEntitlements = (savedRoleEntitlements ?? [])
        .map((entitlement) => ({
          role_id: entitlement.role_id,
          role_name: roleNameById.get(entitlement.role_id) ?? "Company role",
          leave_type_id: entitlement.leave_type_id,
          leave_type_name:
            leaveTypeNames.get(entitlement.leave_type_id) ?? "Leave",
          year: entitlement.year,
          days_allocated: entitlement.days_allocated,
        }))
        .sort(
          (left, right) =>
            left.year - right.year ||
            left.role_name.localeCompare(right.role_name) ||
            left.leave_type_name.localeCompare(right.leave_type_name),
        )

      const savedBalanceByKey = new Map(
        (savedBalances ?? []).map((balance) => [
          `${balance.user_id}:${balance.leave_type_id}:${balance.year}`,
          balance,
        ]),
      )
      const entitlementYears = new Set<number>([
        currentYear,
        ...(savedBalances ?? []).map((balance) => balance.year),
        ...(savedRoleEntitlements ?? []).map((entitlement) => entitlement.year),
      ])
      teamBalances = staffMemberships.flatMap((membership) =>
        (leaveTypes ?? [])
          .filter((leaveType) => leaveType.is_active)
          .flatMap((leaveType) =>
            [...entitlementYears]
              .filter((year) => {
                if (year === currentYear) return true
                return (
                  savedBalanceByKey.has(
                    `${membership.user_id}:${leaveType.id}:${year}`,
                  ) ||
                  roleEntitlementByKey.has(
                    `${membership.role_id}:${leaveType.id}:${year}`,
                  )
                )
              })
              .map((year) => {
                const balance = savedBalanceByKey.get(
                  `${membership.user_id}:${leaveType.id}:${year}`,
                )
                const roleEntitlement = roleEntitlementByKey.get(
                  `${membership.role_id}:${leaveType.id}:${year}`,
                )
                return {
                  user_id: membership.user_id,
                  employee_name:
                    staffById.get(membership.user_id)?.name ?? "Team member",
                  leave_type_id: leaveType.id,
                  leave_type_name: leaveType.name,
                  year,
                  days_allocated:
                    balance?.is_individual_override
                      ? balance.days_allocated
                      : roleEntitlement ?? leaveType.days_per_year,
                  days_used: balance?.days_used ?? 0,
                  entitlement_source: balance?.is_individual_override
                    ? "individual"
                    : roleEntitlement !== undefined
                      ? "role"
                      : "company",
                }
              }),
          ),
      )
    }

    return NextResponse.json(
      {
        currentUserId: access.userId,

        requests: requests.map((req) => ({
          ...req,

          leave_type_name: req.leave_type_id
            ? leaveTypeNames.get(req.leave_type_id as string) ||
              req.leave_type ||
              ""
            : req.leave_type || "",

          employee_name: resolveName(req.employee_id as string | null),

          supervisor_name: resolveName(req.supervisor_id as string | null),

          manager_name: resolveName(req.manager_id as string | null),

          final_reviewer_name: resolveName(
            req.final_reviewer_id as string | null,
          ),

          reviewer_name: resolveName(req.reviewed_by as string | null),

          created_by_name: resolveName(req.created_by as string | null),

          updated_by_name: resolveName(req.updated_by as string | null),

          approval_workflow: workflowBySubject.get(String(req.id)) ?? null,
        })),

        balances: effectiveBalances,

        staff,

        teamBalances,

        roles,

        roleEntitlements,

        leaveTypes: leaveTypes ?? [],

        permissions: {
          canViewTeam,

          canCreate,

          canManage,

          canApplyForOthers,

          canManageEntitlements,

          canFinalize: Boolean(canFinalize),

          canExport: Boolean(canExport),
        },
      },
      { headers: responseHeaders },
    )
  } catch (err) {
    console.error("Leave requests GET failed", err)

    return NextResponse.json({ error: "Leave management is unavailable." }, {
      status: 503,
      headers: responseHeaders,
    })
  }
}

// POST /api/leave — submit a new leave request

export async function POST(request: Request) {
  try {
    const access = await getWorkforceAccess("leave")

    if ("error" in access)
      return NextResponse.json({ error: access.error }, {
        status: access.status,
        headers: responseHeaders,
      })

    const body = (await request
      .json()
      .catch(() => null)) as Record<string, unknown> | null

    if (!body)
      return NextResponse.json(
        { error: "Enter valid leave request details." },
        { status: 400, headers: responseHeaders },
      )

    const requestedEmployeeId =
      typeof body.employeeId === "string" && body.employeeId.trim()
        ? body.employeeId.trim()
        : access.userId
    if (!isUuid(requestedEmployeeId))
      return NextResponse.json({ error: "Choose a valid staff member." }, {
        status: 400,
        headers: responseHeaders,
      })

    const [
      canCreate,
      canApplyForOthersPermission,
      { data: company, error: companyError },
    ] = await Promise.all([
      hasWorkforcePermission(access, "leave.create"),
      hasWorkforcePermission(access, "leave.apply_for_others"),
      access.supabase
        .from("companies")
        .select("primary_admin_user_id")
        .eq("id", access.companyId)
        .maybeSingle(),
    ])
    if (companyError || !company) {
      console.error("Leave applicant company lookup failed", companyError)
      return NextResponse.json(
        { error: "Unable to verify leave application access." },
        { status: 500, headers: responseHeaders },
      )
    }

    const isChairman = company.primary_admin_user_id === access.userId
    const isOnBehalf = requestedEmployeeId !== access.userId
    if (
      isOnBehalf &&
      requestedEmployeeId === company.primary_admin_user_id
    ) {
      return NextResponse.json(
        { error: "Leave applications on behalf are for staff members, not the Chairman." },
        { status: 400, headers: responseHeaders },
      )
    }

    if (
      (isOnBehalf && !isChairman && !canApplyForOthersPermission) ||
      (!isOnBehalf && !canCreate)
    ) {
      return NextResponse.json(
        {
          error: isOnBehalf
            ? "You do not have permission to apply for other staff."
            : "You do not have permission to submit leave requests.",
        },
        { status: 403, headers: responseHeaders },
      )
    }

    const leaveTypeId =
      typeof body.leaveTypeId === "string" ? body.leaveTypeId.trim() : ""

    const startDate = body.startDate

    const endDate = body.endDate

    const reason = typeof body.reason === "string" ? body.reason.trim() : ""

    if (!isUuid(leaveTypeId))
      return NextResponse.json({ error: "Choose a valid leave type." }, {
        status: 400,
        headers: responseHeaders,
      })

    if (!isIsoDate(startDate) || !isIsoDate(endDate) || endDate < startDate)
      return NextResponse.json(
        {
          error:
            "Enter a valid date range (start date must be on or before end date).",
        },
        { status: 400, headers: responseHeaders },
      )

    if (!reason || reason.length > 2000)
      return NextResponse.json(
        { error: "Enter a reason (up to 2,000 characters)." },
        { status: 400, headers: responseHeaders },
      )

    // Verify the leave type exists and is active for this company

    const { data: leaveTypeRow, error: leaveTypeError } = await access.supabase

      .from("company_leave_types")

      .select("id, name, days_per_year")

      .eq("id", leaveTypeId)

      .eq("company_id", access.companyId)

      .eq("is_active", true)

      .maybeSingle()

    if (leaveTypeError) {
      console.error("Leave type lookup failed", leaveTypeError)
      return NextResponse.json(
        { error: "Unable to verify the selected leave type." },
        { status: 500, headers: responseHeaders },
      )
    }

    if (!leaveTypeRow)
      return NextResponse.json(
        { error: "The selected leave type is not available." },
        { status: 400, headers: responseHeaders },
      )

    const days =
      Math.floor(
        (Date.parse(`${endDate as string}T00:00:00Z`) -
          Date.parse(`${startDate as string}T00:00:00Z`)) /
          86400000,
      ) + 1

    // Check balance if one exists

    const year = new Date(`${startDate as string}T00:00:00Z`).getUTCFullYear()

    const admin = createAdminClient()
    if (!admin)
      return NextResponse.json(
        { error: "Server is not configured to track leave balances." },
        { status: 503, headers: responseHeaders },
      )

    let employeeName = "You"
    if (isOnBehalf) {
      const { data: membership, error: membershipError } = await admin
        .from("company_memberships")
        .select("user_id")
        .eq("company_id", access.companyId)
        .eq("user_id", requestedEmployeeId)
        .eq("status", "active")
        .maybeSingle()
      if (membershipError) {
        console.error("Leave target membership lookup failed", membershipError)
        return NextResponse.json(
          { error: "Unable to verify the selected staff member." },
          { status: 500, headers: responseHeaders },
        )
      }
      if (!membership)
        return NextResponse.json(
          { error: "Choose an active staff member from this company." },
          { status: 400, headers: responseHeaders },
        )

      const { data: targetProfile, error: targetProfileError } = await admin
        .from("profiles")
        .select("display_name")
        .eq("id", requestedEmployeeId)
        .maybeSingle()
      if (targetProfileError) {
        console.error("Leave target profile lookup failed", targetProfileError)
        return NextResponse.json(
          { error: "Unable to load the selected staff member's name." },
          { status: 500, headers: responseHeaders },
        )
      }
      employeeName = targetProfile?.display_name || "Team member"
    }

    const { error: ensureBalanceError } = await admin.rpc(
      "ensure_leave_balance",
      {
        p_company_id: access.companyId,
        p_user_id: requestedEmployeeId,
        p_leave_type_id: leaveTypeId,
        p_year: year,
      },
    )
    if (ensureBalanceError) {
      console.error("Unable to initialize leave balance", ensureBalanceError)
      return NextResponse.json(
        { error: "Unable to verify your leave balance." },
        { status: 500, headers: responseHeaders },
      )
    }

    const { data: balance, error: balanceError } = await admin
      .from("leave_balances")
      .select("days_allocated, days_used")
      .eq("company_id", access.companyId)
      .eq("user_id", requestedEmployeeId)
      .eq("leave_type_id", leaveTypeId)
      .eq("year", year)
      .maybeSingle()

    if (balanceError) {
      console.error("Leave balance query failed", balanceError)
      return NextResponse.json(
        { error: "Unable to verify your leave balance." },
        { status: 500, headers: responseHeaders },
      )
    }

    const remaining = (balance?.days_allocated ?? leaveTypeRow.days_per_year) -
      (balance?.days_used ?? 0)
    if (days > remaining) {
      return NextResponse.json(
        {
          error: `You only have ${remaining} day${
            remaining !== 1 ? "s" : ""
          } remaining for ${leaveTypeRow.name} in ${year}.`,
        },
        { status: 400, headers: responseHeaders },
      )
    }

    const insertClient = isOnBehalf ? admin : access.supabase
    const { data: req, error } = await insertClient

      .from("leave_requests")

      .insert({
        company_id: access.companyId,

        employee_id: requestedEmployeeId,

        leave_type: leaveTypeRow.name,

        leave_type_id: leaveTypeId,

        start_date: startDate,

        end_date: endDate,

        reason,

        status: "pending",

        created_by: access.userId,

        updated_by: access.userId,
      })

      .select(
        "id, employee_id, leave_type, leave_type_id, start_date, end_date, days_count, is_paid, reason, status, supervisor_status, manager_status, final_status, created_at",
      )

      .single()

    if (error || !req) {
      console.error("Leave request insert failed", error)

      return NextResponse.json({ error: "Unable to submit leave request." }, {
        status: 500,
        headers: responseHeaders,
      })
    }

    return NextResponse.json(
      {
        request: {
          ...req,

          leave_type_name: leaveTypeRow.name,

          employee_name: employeeName,

          supervisor_name: "",

          manager_name: "",

          final_reviewer_name: "",

          reviewer_name: "",
        },
      },
      { status: 201, headers: responseHeaders },
    )
  } catch (err) {
    console.error("Leave request POST failed", err)

    return NextResponse.json({ error: "Leave management is unavailable." }, {
      status: 503,
      headers: responseHeaders,
    })
  }
}

// PATCH /api/leave — advance a leave request through the approval chain

export async function PATCH(request: Request) {
  try {
    const access = await getWorkforceAccess("leave")

    if ("error" in access)
      return NextResponse.json({ error: access.error }, {
        status: access.status,
        headers: responseHeaders,
      })

    const parsedBody = (await request
      .json()
      .catch(() => null)) as Record<string, unknown> | null

    if (!parsedBody)
      return NextResponse.json({ error: "Provide approval details." }, {
        status: 400,
        headers: responseHeaders,
      })

    const body: Record<string, unknown> = parsedBody

    if (body.action === "set-role-entitlement") {
      const roleId = body.roleId
      const leaveTypeId = body.leaveTypeId
      const year = body.year
      const daysAllocated = body.daysAllocated

      if (
        !isUuid(roleId) ||
        !isUuid(leaveTypeId) ||
        typeof year !== "number" ||
        !Number.isInteger(year) ||
        year < 2000 ||
        year > 2100 ||
        typeof daysAllocated !== "number" ||
        !Number.isInteger(daysAllocated) ||
        daysAllocated < 0 ||
        daysAllocated > 365
      ) {
        return NextResponse.json(
          { error: "Choose a role, leave type, year, and valid entitlement." },
          { status: 400, headers: responseHeaders },
        )
      }

      const admin = createAdminClient()
      if (!admin)
        return NextResponse.json(
          { error: "Server is not configured for leave entitlement management." },
          { status: 503, headers: responseHeaders },
        )

      const { data: company, error: companyError } = await admin
        .from("companies")
        .select("primary_admin_user_id")
        .eq("id", access.companyId)
        .maybeSingle()
      if (companyError || !company) {
        console.error("Role leave entitlement company lookup failed", companyError)
        return NextResponse.json(
          { error: "Unable to verify leave entitlement access." },
          { status: 500, headers: responseHeaders },
        )
      }
      if (company.primary_admin_user_id !== access.userId)
        return NextResponse.json(
          { error: "Only the company Chairman can set role leave entitlements." },
          { status: 403, headers: responseHeaders },
        )

      const { data: entitlement, error: entitlementError } = await admin.rpc(
        "set_company_role_leave_entitlement",
        {
          requested_company_id: access.companyId,
          requested_role_id: roleId,
          requested_leave_type_id: leaveTypeId,
          requested_year: year,
          requested_days_allocated: daysAllocated,
          requested_updated_by: access.userId,
        },
      )
      if (entitlementError || !entitlement) {
        if (entitlementError?.code === "22023")
          return NextResponse.json(
            { error: entitlementError.message },
            { status: 400, headers: responseHeaders },
          )
        console.error("Role leave entitlement update failed", entitlementError)
        return NextResponse.json(
          { error: "Unable to save the role leave entitlement." },
          { status: 500, headers: responseHeaders },
        )
      }

      return NextResponse.json({ entitlement }, { headers: responseHeaders })
    }

    if (body.action === "set-entitlement") {
      const employeeId = body.employeeId
      const leaveTypeId = body.leaveTypeId
      const year = body.year
      const daysAllocated = body.daysAllocated

      if (
        !isUuid(employeeId) ||
        !isUuid(leaveTypeId) ||
        typeof year !== "number" ||
        !Number.isInteger(year) ||
        year < 2000 ||
        year > 2100 ||
        typeof daysAllocated !== "number" ||
        !Number.isInteger(daysAllocated) ||
        daysAllocated < 0 ||
        daysAllocated > 365
      ) {
        return NextResponse.json(
          { error: "Choose a staff member, leave type, year, and valid entitlement." },
          { status: 400, headers: responseHeaders },
        )
      }

      const admin = createAdminClient()
      if (!admin)
        return NextResponse.json(
          { error: "Server is not configured for leave entitlement management." },
          { status: 503, headers: responseHeaders },
        )

      const { data: company, error: companyError } = await admin
        .from("companies")
        .select("primary_admin_user_id")
        .eq("id", access.companyId)
        .maybeSingle()

      if (companyError || !company) {
        console.error("Leave entitlement company lookup failed", companyError)
        return NextResponse.json(
          { error: "Unable to verify leave entitlement access." },
          { status: 500, headers: responseHeaders },
        )
      }
      if (company.primary_admin_user_id !== access.userId)
        return NextResponse.json(
          { error: "Only the company Chairman can assign staff leave entitlements." },
          { status: 403, headers: responseHeaders },
        )

      const [
        { data: membership, error: membershipError },
        { data: leaveType, error: leaveTypeError },
        { data: currentBalance, error: currentBalanceError },
      ] = await Promise.all([
        admin
          .from("company_memberships")
          .select("user_id")
          .eq("company_id", access.companyId)
          .eq("user_id", employeeId)
          .eq("status", "active")
          .maybeSingle(),
        admin
          .from("company_leave_types")
          .select("id")
          .eq("company_id", access.companyId)
          .eq("id", leaveTypeId)
          .eq("is_active", true)
          .maybeSingle(),
        admin
          .from("leave_balances")
          .select("days_used")
          .eq("company_id", access.companyId)
          .eq("user_id", employeeId)
          .eq("leave_type_id", leaveTypeId)
          .eq("year", year)
          .maybeSingle(),
      ])

      if (membershipError || leaveTypeError || currentBalanceError) {
        console.error(
          "Leave entitlement validation failed",
          membershipError ?? leaveTypeError ?? currentBalanceError,
        )
        return NextResponse.json(
          { error: "Unable to verify the selected staff member's leave entitlement." },
          { status: 500, headers: responseHeaders },
        )
      }
      if (!membership || !leaveType)
        return NextResponse.json(
          { error: "Choose an active staff member and leave type." },
          { status: 400, headers: responseHeaders },
        )
      if (daysAllocated < (currentBalance?.days_used ?? 0))
        return NextResponse.json(
          { error: "Entitled days cannot be lower than days already used." },
          { status: 400, headers: responseHeaders },
        )

      const { data: balance, error: upsertError } = await admin
        .from("leave_balances")
        .upsert(
          {
            company_id: access.companyId,
            user_id: employeeId,
            leave_type_id: leaveTypeId,
            year,
            days_allocated: daysAllocated,
            is_individual_override: true,
            updated_at: new Date().toISOString(),
          },
          { onConflict: "company_id,user_id,leave_type_id,year" },
        )
        .select(
          "user_id, leave_type_id, year, days_allocated, days_used, is_individual_override",
        )
        .single()

      if (upsertError || !balance) {
        console.error("Leave entitlement update failed", upsertError)
        return NextResponse.json(
          { error: "Unable to save the staff leave entitlement." },
          { status: 500, headers: responseHeaders },
        )
      }

      return NextResponse.json({ balance }, { headers: responseHeaders })
    }

    const leaveId = typeof body.leaveId === "string" ? body.leaveId : ""

    if (
      body.workflowKey === "leave" &&
      isUuid(typeof body.subjectId === "string" ? body.subjectId : leaveId)
    ) {
      const { data: updated, error } = await access.supabase.rpc(
        "advance_company_approval_workflow",

        {
          requested_company_id: access.companyId,

          requested_workflow_key: "leave",

          requested_subject_id:
            typeof body.subjectId === "string" ? body.subjectId : leaveId,

          requested_decision: body.decision,

          requested_note: typeof body.note === "string" ? body.note : "",
        },
      )

      if (error) {
        if (error.code === "42501")
          return NextResponse.json(
            { error: error.message },

            { status: 403, headers: responseHeaders },
          )

        if (["22023", "P0002"].includes(error.code ?? ""))
          return NextResponse.json(
            { error: error.message },

            { status: 409, headers: responseHeaders },
          )

        console.error("Leave workflow decision failed", error)

        return NextResponse.json(
          { error: "Unable to process the leave decision." },

          { status: 500, headers: responseHeaders },
        )
      }

      return NextResponse.json({ result: updated }, {
        headers: responseHeaders,
      })
    }

    return NextResponse.json(
      {
        error:
          "Leave approval actions must use the company-configured approval workflow.",
      },

      { status: 409, headers: responseHeaders },
    )
  } catch (err) {
    console.error("Leave PATCH failed", err)

    return NextResponse.json({ error: "Leave management is unavailable." }, {
      status: 503,
      headers: responseHeaders,
    })
  }
}

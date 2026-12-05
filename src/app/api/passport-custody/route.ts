import { NextResponse } from "next/server";
import { getPassportAccess, hasPassportPermission } from "@/lib/server/passports";

export const runtime = "nodejs";
const responseHeaders = { "Cache-Control": "private, no-store" };

export async function GET(request: Request) {
  try {
    const companyId = new URL(request.url).searchParams.get("companyId") ?? undefined;
    const access = await getPassportAccess(companyId);
    if ("error" in access) return NextResponse.json({ error: access.error }, { status: access.status, headers: responseHeaders });
    if (!await hasPassportPermission(access, "passport.view")) {
      return NextResponse.json({ error: "You do not have permission to view passport custody." }, { status: 403, headers: responseHeaders });
    }
    const [{ data: passports, error }, canEdit] = await Promise.all([
      access.supabase.rpc("list_passport_tracking", { requested_company_id: access.companyId }),
      hasPassportPermission(access, "passport.edit"),
    ]);
    if (error) {
      console.error("Passport custody query failed", error);
      return NextResponse.json({ error: "Unable to load passport custody. Apply the latest passport migration if setup is incomplete." }, { status: 500, headers: responseHeaders });
    }

    const [locationIdsResult, withdrawalRequestsResult, workflowResult] = await Promise.all([
      access.supabase.from("candidate_passports")
        .select("id, storage_location_id")
        .eq("company_id", access.companyId),
      access.supabase.from("candidate_passport_withdrawal_requests")
        .select("id, passport_id, candidate_id, requested_by, reason, status, approved_by, released_by, created_at, approved_at, released_at, decision_comment")
        .eq("company_id", access.companyId)
        .order("created_at", { ascending: false }),
      access.supabase.from("company_passport_withdrawal_workflows")
        .select("request_role_id, approval_role_id, initiation_role_id")
        .eq("company_id", access.companyId)
        .maybeSingle(),
    ]);
    const dataError = locationIdsResult.error ?? withdrawalRequestsResult.error ?? workflowResult.error;
    if (dataError) {
      console.error("Passport custody metadata query failed", dataError);
      return NextResponse.json({ error: "Unable to load passport custody workflow data." }, { status: 500, headers: responseHeaders });
    }

    const locationIds = new Map((locationIdsResult.data ?? []).map((passport: { id: string; storage_location_id: string | null }) => [passport.id, passport.storage_location_id]));
    const passportRows = (passports ?? []) as Array<Record<string, unknown> & { id: string }>;
    const canManageStatus = access.canManageStatus && canEdit;
    const workflow = workflowResult.data;
    const workflowConfigured = Boolean(workflow?.request_role_id && workflow.approval_role_id && workflow.initiation_role_id);
    return NextResponse.json({
      passports: passportRows.map((passport) => ({
        ...passport,
        storage_location_id: locationIds.get(passport.id) ?? null,
      })),
      withdrawalRequests: withdrawalRequestsResult.data ?? [],
      permissions: {
        canEdit: canManageStatus,
        canManageStatus,
        canRegisterCustody: canEdit,
        canRequestWithdrawal: workflowConfigured
          && (workflow?.request_role_id === access.roleId || access.isChairman),
        canApproveWithdrawal: workflowConfigured && workflow?.approval_role_id === access.roleId,
        canInitiateWithdrawal: workflowConfigured && workflow?.initiation_role_id === access.roleId,
      },
      workflowConfigured,
    }, { headers: responseHeaders });
  } catch (error) {
    console.error("Passport custody request failed", error);
    return NextResponse.json({ error: "Passport custody is unavailable." }, { status: 503, headers: responseHeaders });
  }
}
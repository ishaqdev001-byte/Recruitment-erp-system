import { createClient } from "@supabase/supabase-js";
import { NextResponse } from "next/server";
import { isUuid } from "@/lib/server/documents";
import { getPassportAccess, hasPassportPermission } from "@/lib/server/passports";

export const runtime = "nodejs";

const headers = { "Cache-Control": "private, no-store" };

function createAdminClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return null;
  return createClient(url, key, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
}

export async function GET(request: Request) {
  try {
    const companyId = new URL(request.url).searchParams.get("companyId") ?? undefined;
    const access = await getPassportAccess(companyId);
    if ("error" in access) {
      return NextResponse.json({ error: access.error }, { status: access.status, headers });
    }

    const [canManageStorage, canManageWorkflow] = await Promise.all([
      hasPassportPermission(access, "passport.storage.manage"),
      hasPassportPermission(access, "passport.withdrawal.manage"),
    ]);
    if (!canManageStorage && !canManageWorkflow) {
      return NextResponse.json({ error: "You do not have permission to manage passport custody settings." }, { status: 403, headers });
    }

    const admin = createAdminClient();
    if (!admin) {
      return NextResponse.json({ error: "Passport custody settings are not configured on the server." }, { status: 503, headers });
    }

    const [branchesResult, locationsResult, rolesResult, workflowResult] = await Promise.all([
      canManageStorage
        ? admin.from("company_branches").select("id, name, status")
            .eq("company_id", access.companyId).eq("status", "active").order("name")
        : Promise.resolve({ data: [], error: null }),
      canManageStorage
        ? admin.from("company_passport_storage_locations")
            .select("id, branch_id, name, is_active, created_at")
            .eq("company_id", access.companyId).order("name")
        : Promise.resolve({ data: [], error: null }),
      canManageWorkflow
        ? admin.from("company_roles").select("id, name")
            .eq("company_id", access.companyId).order("name")
        : Promise.resolve({ data: [], error: null }),
      canManageWorkflow
        ? admin.from("company_passport_withdrawal_workflows")
            .select("request_role_id, approval_role_id, initiation_role_id")
            .eq("company_id", access.companyId).maybeSingle()
        : Promise.resolve({ data: null, error: null }),
    ]);

    const queryError = branchesResult.error
      ?? locationsResult.error
      ?? rolesResult.error
      ?? workflowResult.error;
    if (queryError) {
      console.error("Passport custody settings query failed", queryError);
      return NextResponse.json({ error: "Unable to load passport custody settings." }, { status: 500, headers });
    }

    const branchNames = new Map((branchesResult.data ?? []).map((branch) => [branch.id, branch.name]));
    return NextResponse.json({
      branches: (branchesResult.data ?? []).map((branch) => ({ id: branch.id, name: branch.name })),
      locations: (locationsResult.data ?? []).map((location) => ({
        id: location.id,
        branchId: location.branch_id,
        branchName: branchNames.get(location.branch_id) ?? "Inactive branch",
        name: location.name,
        isActive: location.is_active,
        createdAt: location.created_at,
      })),
      roles: rolesResult.data ?? [],
      workflow: workflowResult.data ?? null,
      permissions: { canManageStorage, canManageWorkflow },
    }, { headers });
  } catch (error) {
    console.error("Passport custody settings request failed", error);
    return NextResponse.json({ error: "Passport custody settings are unavailable." }, { status: 503, headers });
  }
}

export async function POST(request: Request) {
  try {
    const body = await request.json().catch(() => null) as Record<string, unknown> | null;
    const companyId = typeof body?.companyId === "string" ? body.companyId : undefined;
    const access = await getPassportAccess(companyId);
    if ("error" in access) {
      return NextResponse.json({ error: access.error }, { status: access.status, headers });
    }

    if (!body || typeof body.action !== "string") {
      return NextResponse.json({ error: "Choose a valid passport custody settings action." }, { status: 400, headers });
    }

    const admin = createAdminClient();
    if (!admin) {
      return NextResponse.json({ error: "Passport custody settings are not configured on the server." }, { status: 503, headers });
    }

    if (body.action === "create-location") {
      if (!await hasPassportPermission(access, "passport.storage.manage")) {
        return NextResponse.json({ error: "You do not have permission to manage storage locations." }, { status: 403, headers });
      }
      const branchId = typeof body.branchId === "string" ? body.branchId : "";
      const name = typeof body.name === "string" ? body.name.trim() : "";
      if (!isUuid(branchId) || !name || name.length > 120) {
        return NextResponse.json({ error: "Select an active branch and enter a location name up to 120 characters." }, { status: 400, headers });
      }

      const { data: branch, error: branchError } = await admin.from("company_branches")
        .select("id").eq("id", branchId).eq("company_id", access.companyId)
        .eq("status", "active").maybeSingle();
      if (branchError || !branch) {
        if (branchError) console.error("Passport storage branch lookup failed", branchError);
        return NextResponse.json({ error: "Select an active branch belonging to this company." }, { status: 400, headers });
      }

      const { data, error } = await admin.from("company_passport_storage_locations")
        .insert({
          company_id: access.companyId,
          branch_id: branchId,
          name,
          created_by: access.userId,
        })
        .select("id, branch_id, name, is_active, created_at")
        .single();
      if (error) {
        if (error.code === "23505") {
          return NextResponse.json({ error: "That locker name already exists for the selected branch." }, { status: 409, headers });
        }
        console.error("Passport storage location creation failed", error);
        return NextResponse.json({ error: "Unable to create the storage location." }, { status: 500, headers });
      }
      return NextResponse.json({ location: data }, { status: 201, headers });
    }

    if (body.action === "save-workflow") {
      if (!await hasPassportPermission(access, "passport.withdrawal.manage")) {
        return NextResponse.json({ error: "You do not have permission to configure passport withdrawal approvals." }, { status: 403, headers });
      }

      const roleIds = [
        body.requestRoleId,
        body.approvalRoleId,
        body.initiationRoleId,
      ];
      if (roleIds.some((roleId) => typeof roleId !== "string" || !isUuid(roleId))) {
        return NextResponse.json({ error: "Choose a company role for each withdrawal workflow step." }, { status: 400, headers });
      }

      const uniqueRoleIds = [...new Set(roleIds as string[])];
      const { data: roles, error: rolesError } = await admin.from("company_roles")
        .select("id").eq("company_id", access.companyId).in("id", uniqueRoleIds);
      if (rolesError || roles?.length !== uniqueRoleIds.length) {
        if (rolesError) console.error("Passport withdrawal workflow role validation failed", rolesError);
        return NextResponse.json({ error: "Each workflow role must belong to this company." }, { status: 400, headers });
      }

      const { error } = await admin.from("company_passport_withdrawal_workflows")
        .upsert({
          company_id: access.companyId,
          request_role_id: roleIds[0],
          approval_role_id: roleIds[1],
          initiation_role_id: roleIds[2],
          updated_by: access.userId,
          updated_at: new Date().toISOString(),
        }, { onConflict: "company_id" });
      if (error) {
        console.error("Passport withdrawal workflow save failed", error);
        return NextResponse.json({ error: "Unable to save the passport withdrawal workflow." }, { status: 500, headers });
      }
      return NextResponse.json({ success: true }, { headers });
    }

    return NextResponse.json({ error: "Choose a valid passport custody settings action." }, { status: 400, headers });
  } catch (error) {
    console.error("Passport custody settings update failed", error);
    return NextResponse.json({ error: "Passport custody settings are unavailable." }, { status: 503, headers });
  }
}

export async function PATCH(request: Request) {
  try {
    const body = await request.json().catch(() => null) as Record<string, unknown> | null;
    const companyId = typeof body?.companyId === "string" ? body.companyId : undefined;
    const access = await getPassportAccess(companyId);
    if ("error" in access) {
      return NextResponse.json({ error: access.error }, { status: access.status, headers });
    }
    if (!await hasPassportPermission(access, "passport.storage.manage")) {
      return NextResponse.json({ error: "You do not have permission to manage storage locations." }, { status: 403, headers });
    }

    const locationId = typeof body?.locationId === "string" ? body.locationId : "";
    if (!isUuid(locationId) || typeof body?.isActive !== "boolean") {
      return NextResponse.json({ error: "Choose a storage location and active state." }, { status: 400, headers });
    }

    const admin = createAdminClient();
    if (!admin) {
      return NextResponse.json({ error: "Passport custody settings are not configured on the server." }, { status: 503, headers });
    }
    const { data, error } = await admin.from("company_passport_storage_locations")
      .update({ is_active: body.isActive, updated_at: new Date().toISOString() })
      .eq("id", locationId).eq("company_id", access.companyId)
      .select("id, is_active").maybeSingle();
    if (error || !data) {
      if (error) console.error("Passport storage location update failed", error);
      return NextResponse.json({ error: "Unable to update that storage location." }, { status: 500, headers });
    }
    return NextResponse.json({ location: data }, { headers });
  } catch (error) {
    console.error("Passport storage location update failed", error);
    return NextResponse.json({ error: "Passport storage locations are unavailable." }, { status: 503, headers });
  }
}

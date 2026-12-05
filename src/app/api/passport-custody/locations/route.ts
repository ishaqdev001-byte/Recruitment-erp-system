import { createClient } from "@supabase/supabase-js";
import { NextResponse } from "next/server";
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

    const permissionChecks = await Promise.all([
      "passport.view",
      "passport.edit",
      "passport.storage.manage",
      "candidates.register",
      "candidates.create",
      "candidates.edit",
    ].map((permission) => hasPassportPermission(access, permission)));
    if (!permissionChecks.some(Boolean)) {
      return NextResponse.json({ error: "You do not have permission to view passport storage locations." }, { status: 403, headers });
    }

    const admin = createAdminClient();
    if (!admin) {
      return NextResponse.json({ error: "Passport storage locations are not configured on the server." }, { status: 503, headers });
    }

    const { data: locations, error: locationsError } = await admin.from("company_passport_storage_locations")
      .select("id, branch_id, name")
      .eq("company_id", access.companyId)
      .eq("is_active", true)
      .order("name");
    if (locationsError) {
      console.error("Passport storage locations query failed", locationsError);
      return NextResponse.json({ error: "Unable to load active passport storage locations." }, { status: 500, headers });
    }

    const branchIds = [...new Set((locations ?? []).map((location) => location.branch_id))];
    const { data: branches, error: branchesError } = branchIds.length
      ? await admin.from("company_branches").select("id, name, status")
          .eq("company_id", access.companyId).in("id", branchIds)
      : { data: [], error: null };
    if (branchesError) {
      console.error("Passport storage branch names query failed", branchesError);
      return NextResponse.json({ error: "Unable to load passport storage branch names." }, { status: 500, headers });
    }

    const branchNames = new Map(
      (branches ?? [])
        .filter((branch) => branch.status?.toLocaleLowerCase() === "active")
        .map((branch) => [branch.id, branch.name]),
    );
    return NextResponse.json({
      locations: (locations ?? [])
        .filter((location) => branchNames.has(location.branch_id))
        .map((location) => ({
          id: location.id,
          branchId: location.branch_id,
          branchName: branchNames.get(location.branch_id) ?? "",
          name: location.name,
        })),
    }, { headers });
  } catch (error) {
    console.error("Passport storage locations request failed", error);
    return NextResponse.json({ error: "Passport storage locations are unavailable." }, { status: 503, headers });
  }
}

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

function isCandidateLocked(details: Record<string, unknown>) {
  const status = (key: string) => String(details[key] ?? "").trim().toLocaleLowerCase();
  return ["withdrawn", "cancelled", "canceled"].includes(status("stage"))
    || ["withdrawn", "transferred"].includes(status("passportStatus"))
    || ["cancelled", "canceled"].includes(status("visaStatus"))
    || ["cancelled", "canceled"].includes(status("travelStatus"));
}

export async function GET(request: Request) {
  try {
    const companyId = new URL(request.url).searchParams.get("companyId") ?? undefined;
    const access = await getPassportAccess(companyId);
    if ("error" in access) {
      return NextResponse.json({ error: access.error }, { status: access.status, headers });
    }
    if (!await hasPassportPermission(access, "passport.edit")) {
      return NextResponse.json({ error: "You do not have permission to register passports into custody." }, { status: 403, headers });
    }

    const search = new URL(request.url).searchParams.get("search")?.trim().replace(/[%_,()]/g, " ").replace(/\s+/g, " ") ?? "";
    if (search.length < 2) {
      return NextResponse.json({ candidates: [] }, { headers });
    }

    const admin = createAdminClient();
    if (!admin) {
      return NextResponse.json({ error: "Passport custody is not configured on the server." }, { status: 503, headers });
    }

    const [firstNameResult, lastNameResult] = await Promise.all([
      admin.from("candidates")
        .select("id, first_name, last_name, file_number, agent_name, details")
        .eq("company_id", access.companyId)
        .ilike("first_name", `${search}%`)
        .order("first_name").limit(20),
      admin.from("candidates")
        .select("id, first_name, last_name, file_number, agent_name, details")
        .eq("company_id", access.companyId)
        .ilike("last_name", `${search}%`)
        .order("last_name").limit(20),
    ]);
    if (firstNameResult.error || lastNameResult.error) {
      console.error("Passport custody candidate search failed", firstNameResult.error ?? lastNameResult.error);
      return NextResponse.json({ error: "Unable to search company candidates." }, { status: 500, headers });
    }

    const candidates = [...new Map(
      [...(firstNameResult.data ?? []), ...(lastNameResult.data ?? [])]
        .map((candidate) => [candidate.id, candidate]),
    ).values()];
    const candidateIds = candidates.map((candidate) => candidate.id);
    const { data: passports, error: passportsError } = candidateIds.length
      ? await admin.from("candidate_passports")
          .select("candidate_id, passport_status")
          .eq("company_id", access.companyId)
          .in("candidate_id", candidateIds)
      : { data: [], error: null };
    if (passportsError) {
      console.error("Passport custody candidate status lookup failed", passportsError);
      return NextResponse.json({ error: "Unable to verify passport custody status." }, { status: 500, headers });
    }

    const passportStatuses = new Map((passports ?? []).map((passport) => [passport.candidate_id, passport.passport_status]));
    const eligible = candidates.filter((candidate) => {
      const details = candidate.details && typeof candidate.details === "object" && !Array.isArray(candidate.details)
        ? candidate.details as Record<string, unknown>
        : {};
      return !isCandidateLocked(details)
        && Boolean(String(details.passportNumber ?? "").trim())
        && passportStatuses.get(candidate.id) !== "available";
    }).slice(0, 20).map((candidate) => {
      const details = candidate.details && typeof candidate.details === "object" && !Array.isArray(candidate.details)
        ? candidate.details as Record<string, unknown>
        : {};
      return {
        id: candidate.id,
        firstName: candidate.first_name,
        lastName: candidate.last_name,
        fileNumber: candidate.file_number,
        passportNumber: String(details.passportNumber ?? ""),
        passportStatus: String(details.passportStatus ?? "Not Available"),
        agentName: candidate.agent_name ?? "",
      };
    });

    return NextResponse.json({ candidates: eligible }, { headers });
  } catch (error) {
    console.error("Passport custody candidate search failed", error);
    return NextResponse.json({ error: "Passport custody candidate search is unavailable." }, { status: 503, headers });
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
    if (!await hasPassportPermission(access, "passport.edit")) {
      return NextResponse.json({ error: "You do not have permission to register passports into custody." }, { status: 403, headers });
    }

    const candidateId = typeof body?.candidateId === "string" ? body.candidateId : "";
    const storageLocationId = typeof body?.storageLocationId === "string" ? body.storageLocationId : "";
    if (!isUuid(candidateId) || !isUuid(storageLocationId)) {
      return NextResponse.json({ error: "Select a candidate and an active storage location." }, { status: 400, headers });
    }

    const { data, error } = await access.supabase.rpc("register_candidate_passport_to_custody", {
      requested_company_id: access.companyId,
      requested_candidate_id: candidateId,
      requested_storage_location_id: storageLocationId,
    });
    if (error || !data?.length) {
      console.error("Candidate passport custody registration failed", error);
      const status = error?.code === "42501" ? 403 : error?.code === "23505" ? 409 : error?.code === "23514" ? 400 : 500;
      return NextResponse.json({ error: error?.message ?? "Unable to register this passport into custody." }, { status, headers });
    }
    return NextResponse.json({
      success: true,
      passportId: data[0].passport_id,
      trackingNumber: data[0].tracking_number,
    }, { status: 201, headers });
  } catch (error) {
    console.error("Candidate passport custody registration failed", error);
    return NextResponse.json({ error: "Passport custody registration is unavailable." }, { status: 503, headers });
  }
}

import { NextResponse } from "next/server";
import { isUuid } from "@/lib/server/documents";
import { getPassportAccess, hasPassportPermission } from "@/lib/server/passports";

export const runtime = "nodejs";

const headers = { "Cache-Control": "private, no-store" };
const actions = new Set(["request", "approve", "reject", "initiate"]);

export async function POST(request: Request) {
  try {
    const body = await request.json().catch(() => null) as Record<string, unknown> | null;
    const companyId = typeof body?.companyId === "string" ? body.companyId : undefined;
    const access = await getPassportAccess(companyId);
    if ("error" in access) {
      return NextResponse.json({ error: access.error }, { status: access.status, headers });
    }
    if (!await hasPassportPermission(access, "passport.view")) {
      return NextResponse.json({ error: "You do not have permission to access passport withdrawals." }, { status: 403, headers });
    }

    const action = typeof body?.action === "string" ? body.action : "";
    if (!actions.has(action)) {
      return NextResponse.json({ error: "Choose a valid withdrawal workflow action." }, { status: 400, headers });
    }
    const passportId = typeof body?.passportId === "string" ? body.passportId : "";
    const requestId = typeof body?.requestId === "string" ? body.requestId : "";
    const reason = typeof body?.reason === "string" ? body.reason.trim() : "";
    const comment = typeof body?.comment === "string" ? body.comment.trim() : "";
    if (action === "request" && (!isUuid(passportId) || !reason || reason.length > 2000)) {
      return NextResponse.json({ error: "Choose a passport and provide a withdrawal reason up to 2,000 characters." }, { status: 400, headers });
    }
    if (action !== "request" && !isUuid(requestId)) {
      return NextResponse.json({ error: "Choose a valid withdrawal request." }, { status: 400, headers });
    }
    if (comment.length > 2000) {
      return NextResponse.json({ error: "Workflow comments must be 2,000 characters or fewer." }, { status: 400, headers });
    }
    if (action === "reject" && !comment) {
      return NextResponse.json({ error: "Add a reason when rejecting a withdrawal request." }, { status: 400, headers });
    }

    const { data, error } = await access.supabase.rpc("perform_passport_withdrawal_action", {
      requested_company_id: access.companyId,
      requested_action: action,
      requested_passport_id: action === "request" ? passportId : null,
      requested_request_id: action === "request" ? null : requestId,
      requested_reason: reason,
      requested_comment: comment,
    });
    if (error) {
      console.error("Passport withdrawal workflow action failed", error);
      const status = error.code === "42501" ? 403
        : error.code === "P0002" ? 404
          : error.code === "23505" ? 409
            : error.code === "23514" ? 400
              : 500;
      return NextResponse.json({ error: error.message || "Unable to update the passport withdrawal workflow." }, { status, headers });
    }
    return NextResponse.json({ result: data }, { headers });
  } catch (error) {
    console.error("Passport withdrawal workflow request failed", error);
    return NextResponse.json({ error: "Passport withdrawal workflow is unavailable." }, { status: 503, headers });
  }
}

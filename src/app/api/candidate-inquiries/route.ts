import { createClient } from "@supabase/supabase-js"

import { NextResponse } from "next/server"

import { isUuid } from "@/lib/server/documents"

import { createSupabaseServerClient } from "@/lib/supabase/server"

import {
  normalizePassportNumber,
  passportRegistrationDuplicateMessage,
} from "@/lib/passport-number"
import { isRecruitmentAgentRole } from "@/lib/role-access-settings"

export const runtime = "nodejs"

const headers = { "Cache-Control": "private, no-store" }

const sources = new Set([
  "radio",
  "television",
  "friend_referral",
  "walk_in",
  "sign_post",
  "agent",
])

function createAdminClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL

  const key = process.env.SUPABASE_SERVICE_ROLE_KEY

  if (!url || !key) return null

  return createClient(url, key, {
    auth: { autoRefreshToken: false, persistSession: false },
  })
}

async function getInquiryAccess(
  permission: "candidate_inquiries.view" | "candidate_inquiries.create",
) {
  const supabase = await createSupabaseServerClient()

  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser()

  if (authError || !user)
    return { error: "Authentication required.", status: 401 as const }

  const { data: membership, error: membershipError } = await supabase
    .from("company_memberships")

    .select("company_id, branch_id, role:company_roles(name)")
    .eq("user_id", user.id)
    .eq("status", "active")
    .limit(1)
    .maybeSingle()

  if (membershipError || !membership)
    return {
      error: "Active company membership not found.",
      status: 403 as const,
    }

  const membershipRole = Array.isArray(membership.role)
    ? membership.role[0]
    : membership.role
  const isAgent = isRecruitmentAgentRole(membershipRole?.name ?? "")

  const legacyPermission =
    permission === "candidate_inquiries.view"
      ? "candidates.view"
      : "candidates.create"

  const permissionsToCheck = [
    ...new Set([
      permission,
      legacyPermission,
      "candidate_inquiries.create",
      "candidates.create",
      "candidates.register",
      "candidates.edit",
    ]),
  ]
  const permissionResults = await Promise.all(
    permissionsToCheck.map((requestedPermission) =>
      supabase.rpc("current_user_has_company_permission", {
        requested_company_id: membership.company_id,
        requested_permission: requestedPermission,
      }),
    ),
  )

  if (permissionResults.some(({ error }) => error)) {
    return {
      error: "Unable to verify candidate inquiry permissions.",
      status: 503 as const,
    }
  }

  const hasPermission = (requestedPermission: string) => {
    const index = permissionsToCheck.indexOf(requestedPermission)
    return index >= 0 && permissionResults[index].data === true
  }
  const allowed = hasPermission(permission)
  const legacyAllowed = hasPermission(legacyPermission)

  if (!allowed && !legacyAllowed) {
    return {
      error: "You do not have permission to access candidate inquiries.",
      status: 403 as const,
    }
  }

  const { data: inquiryScope, error: scopeError } = await supabase.rpc(
    "current_user_role_setting",
    {
      requested_company_id: membership.company_id,

      requested_setting: "inquiry_scope",

      fallback_value: "company",
    },
  )

  if (scopeError)
    return {
      error: "Unable to verify inquiry access settings.",
      status: 503 as const,
    }

  return {
    supabase,

    companyId: membership.company_id,

    userId: user.id,

    branchId: membership.branch_id ?? null,

    isAgent,

    inquiryScope:
      inquiryScope === "created" ? "created" as const : "company" as const,
    canViewReferralContacts: [
      "candidate_inquiries.create",
      "candidates.create",
      "candidates.register",
      "candidates.edit",
    ].some(hasPermission),
  }
}

export async function GET() {
  try {
    const access = await getInquiryAccess("candidate_inquiries.view")

    if ("error" in access)
      return NextResponse.json({ error: access.error }, {
        status: access.status,
        headers,
      })

    let inquiriesQuery = access.supabase
      .from("candidate_inquiries")
      .select("*")

      .eq("company_id", access.companyId)
      .eq("status", "inquiry")
      .order("created_at", { ascending: false })

    if (access.inquiryScope === "created")
      inquiriesQuery = inquiriesQuery.eq("created_by", access.userId)

    const [
      { data: inquiries, error: inquiryError },
      { data: people, error: peopleError },
    ] = await Promise.all([
      inquiriesQuery,

      access.supabase.rpc("list_candidate_inquiry_people", {
        requested_company_id: access.companyId,
      }),
    ])

    if (inquiryError || peopleError) throw inquiryError ?? peopleError

    const users = people ?? []

    const admin = createAdminClient()

    if (!admin)
      return NextResponse.json(
        {
          error:
            "Agent options require SUPABASE_SERVICE_ROLE_KEY in the server environment.",
        },
        { status: 503, headers },
      )

    const { data: rosterAgents, error: rosterAgentError } = await admin
      .from("company_recruitment_agents")

      .select("id, name, linked_user_id, phone")
      .eq("company_id", access.companyId)
      .eq("status", "active")
      .order("name")

    const creatorIds = [
      ...new Set(
        (inquiries ?? [])
          .map((inquiry) => inquiry.created_by)
          .filter((userId): userId is string => typeof userId === "string"),
      ),
    ]
    const creatorProfilesQuery = creatorIds.length
      ? admin.from("profiles").select("id, display_name").in("id", creatorIds)
      : Promise.resolve({ data: [], error: null })
    const { data: creatorProfiles, error: creatorProfilesError } =
      await creatorProfilesQuery

    if (rosterAgentError || creatorProfilesError)
      throw rosterAgentError ?? creatorProfilesError

    const names = new Map<string, string>(
      users.map((person: { user_id: string; display_name: string }) => [
        person.user_id,
        person.display_name,
      ]),
    )

    for (const profile of creatorProfiles ?? [])
      if (profile.display_name) names.set(profile.id, profile.display_name)

    for (const agent of rosterAgents ?? []) names.set(agent.id, agent.name)

    return NextResponse.json(
      {
        inquiries: (inquiries ?? []).map((inquiry) => ({
          ...inquiry,

          agent_name:
            inquiry.agent_name ||
            (inquiry.agent_id
              ? (names.get(inquiry.agent_id) ?? "")
              : inquiry.agent_user_id
                ? (names.get(inquiry.agent_user_id) ?? "")
                : ""),

          handled_by_name:
            inquiry.handled_by_name ||
            names.get(inquiry.handled_by_user_id) ||
            "Company user",

          created_by_name: inquiry.created_by
            ? names.get(inquiry.created_by) || "Company user"
            : "Unknown user",
        })),

        agents: (rosterAgents ?? []).map((agent) => ({
          user_id: agent.id,

          display_name: agent.name,

          role_name: "Recruitment Agent",

          linked_user_id: agent.linked_user_id,

          ...(access.canViewReferralContacts ? { phone: agent.phone ?? "" } : {}),
        })),

        handlers: users,
      },
      { headers },
    )
  } catch (error) {
    console.error("Candidate inquiries request failed", error)

    return NextResponse.json(
      {
        error:
          "Candidate inquiries are unavailable. Apply the candidate inquiries migration and try again.",
      },
      { status: 503, headers },
    )
  }
}

export async function POST(request: Request) {
  try {
    const access = await getInquiryAccess("candidate_inquiries.create")

    if ("error" in access)
      return NextResponse.json({ error: access.error }, {
        status: access.status,
        headers,
      })

    const body = (await request
      .json()
      .catch(() => null)) as Record<string, unknown> | null

    const firstName =
      typeof body?.firstName === "string" ? body.firstName.trim() : ""

    const lastName =
      typeof body?.lastName === "string" ? body.lastName.trim() : ""

    const phone = typeof body?.phone === "string" ? body.phone.trim() : ""

    const passportNumber =
      typeof body?.passportNumber === "string"
        ? normalizePassportNumber(body.passportNumber)
        : ""

    const discoverySource =
      typeof body?.discoverySource === "string" ? body.discoverySource : ""

    const agentUserId =
      typeof body?.agentId === "string"
        ? body.agentId
        : typeof body?.agentUserId === "string"
          ? body.agentUserId
          : ""

    const countries = Array.isArray(body?.desiredCountries)
      ? body.desiredCountries.map((country) =>
          typeof country === "string" ? country.trim() : "",
        )
      : []

    const requestedJobs = Array.isArray(body?.jobOfInterest)
      ? body.jobOfInterest.map((job) =>
          typeof job === "string" ? job.trim() : "",
        )
      : typeof body?.jobOfInterest === "string"
        ? [body.jobOfInterest.trim()]
        : []

    const jobOfInterest = [
      ...new Map(
        requestedJobs
          .filter(Boolean)
          .map((job) => [job.toLocaleLowerCase(), job]),
      ).values(),
    ]

    const hasExperience = body?.hasExperience

    const experienceDescription =
      typeof body?.experienceDescription === "string"
        ? body.experienceDescription.trim()
        : ""

    const communicationMethod = body?.communicationMethod

    const requestedHandledByUserId =
      typeof body?.handledByUserId === "string" ? body.handledByUserId : ""

    const handledByUserId =
      access.inquiryScope === "created" || access.isAgent
        ? access.userId
        : requestedHandledByUserId

    const remarks = typeof body?.remarks === "string" ? body.remarks.trim() : ""

    if (
      !firstName ||
      firstName.length > 200 ||
      !lastName ||
      lastName.length > 200 ||
      (passportNumber &&
        (passportNumber.length > 100 ||
          !/^[A-Z0-9]+$/.test(passportNumber))) ||
      !phone ||
      phone.length > 100 ||
      !sources.has(discoverySource) ||
      countries.length < 1 ||
      countries.length > 20 ||
      countries.some((country) => !country || country.length > 100) ||
      jobOfInterest.length < 1 ||
      jobOfInterest.length > 20 ||
      jobOfInterest.some((job) => job.length > 200) ||
      typeof hasExperience !== "boolean" ||
      (hasExperience &&
        (!experienceDescription || experienceDescription.length > 2000)) ||
      (communicationMethod !== "call" &&
        communicationMethod !== "text" &&
        communicationMethod !== "both") ||
      !isUuid(handledByUserId) ||
      remarks.length > 4000 ||
      (discoverySource === "agent" && !access.isAgent && !isUuid(agentUserId)) ||
      (discoverySource !== "agent" && Boolean(agentUserId))
    ) {
      const fieldErrors: Record<string, string> = {}
      if (!firstName || firstName.length > 200)
        fieldErrors.firstName = "Enter a first name up to 200 characters."
      if (!lastName || lastName.length > 200)
        fieldErrors.lastName = "Enter a last name up to 200 characters."
      if (
        passportNumber &&
        (passportNumber.length > 100 ||
          !/^[A-Z0-9]+$/.test(passportNumber))
      )
        fieldErrors.passportNumber =
          "Enter a passport number using letters and numbers only."
      if (!phone || phone.length > 100)
        fieldErrors.phone = "Enter a phone number up to 100 characters."
      if (!sources.has(discoverySource))
        fieldErrors.discoverySource = "Choose how the candidate heard about us."
      if (
        countries.length < 1 ||
        countries.length > 20 ||
        countries.some((country) => !country || country.length > 100)
      )
        fieldErrors.desiredCountries =
          "Add between 1 and 20 valid travel countries."
      if (
        jobOfInterest.length < 1 ||
        jobOfInterest.length > 20 ||
        jobOfInterest.some((job) => job.length > 200)
      )
        fieldErrors.jobOfInterest = "Add between 1 and 20 valid jobs."
      if (typeof hasExperience !== "boolean")
        fieldErrors.hasExperience = "Choose whether the candidate has experience."
      if (
        hasExperience &&
        (!experienceDescription || experienceDescription.length > 2000)
      )
        fieldErrors.experienceDescription =
          "Enter an experience description up to 2,000 characters."
      if (
        communicationMethod !== "call" &&
        communicationMethod !== "text" &&
        communicationMethod !== "both"
      )
        fieldErrors.communicationMethod = "Choose a communication method."
      if (!isUuid(handledByUserId))
        fieldErrors.handledByUserId = "Choose a valid team member."
      if (remarks.length > 4000)
        fieldErrors.remarks = "Keep remarks to 4,000 characters or fewer."
      if (
        discoverySource === "agent" &&
        !access.isAgent &&
        !isUuid(agentUserId)
      )
        fieldErrors.agentUserId = "Choose a registered agent."
      if (discoverySource !== "agent" && Boolean(agentUserId))
        fieldErrors.agentUserId = "Choose an agent only for Agent referrals."

      return NextResponse.json(
        {
          error: "Review the highlighted inquiry fields.",
          fieldErrors,
        },
        { status: 400, headers },
      )
    }

    const { data: people, error: peopleError } = await access.supabase.rpc(
      "list_candidate_inquiry_people",
      {
        requested_company_id: access.companyId,
      },
    )

    if (peopleError) throw peopleError

    const actors = people ?? []

    const handler = actors.find(
      (person: { user_id: string }) => person.user_id === handledByUserId,
    )

    const admin = createAdminClient()

    if (!admin)
      return NextResponse.json(
        {
          error:
            "Agent assignment requires SUPABASE_SERVICE_ROLE_KEY in the server environment.",
        },
        { status: 503, headers },
      )

    const { data: rosterAgents, error: rosterAgentError } = await admin
      .from("company_recruitment_agents")

      .select("id, name, linked_user_id")
      .eq("company_id", access.companyId)
      .eq("status", "active")

    if (rosterAgentError) throw rosterAgentError

    const ownAgent = (rosterAgents ?? []).find(
      (agent) => agent.linked_user_id === access.userId,
    )

    const requestedAgentId =
      access.isAgent && discoverySource === "agent"
        ? (ownAgent?.id ?? "")
        : agentUserId

    const agent =
      discoverySource === "agent"
        ? (rosterAgents ?? []).find(
            (item) =>
              item.id === requestedAgentId ||
              item.linked_user_id === requestedAgentId,
          )
        : null

    if (!handler || (discoverySource === "agent" && !agent)) {
      const fieldErrors: Record<string, string> = {}
      if (!handler)
        fieldErrors[access.isAgent ? "discoverySource" : "handledByUserId"] =
          access.isAgent
            ? "Your Recruitment Agent profile is not available for assignment."
            : "Choose an active team member."
      if (discoverySource === "agent" && !agent)
        fieldErrors[access.isAgent ? "discoverySource" : "agentUserId"] =
          access.isAgent
            ? "Your Recruitment Agent profile is not linked to this account."
            : "Choose an active registered agent."

      return NextResponse.json(
        {
          error:
            "Review the highlighted inquiry fields and select active company members.",
          fieldErrors,
        },
        { status: 400, headers },
      )
    }

    let passportWarning: string | undefined
    if (passportNumber) {
      const { data: passportCheck, error: passportCheckError } =
        await access.supabase.rpc(
          "lookup_candidate_passport_registration",
          {
            requested_passport_number: passportNumber,
            requested_exclude_inquiry_id: null,
          },
        )

      if (passportCheckError || !passportCheck?.length) {
        console.error(
          "Candidate inquiry passport check failed",
          passportCheckError,
        )

        return NextResponse.json(
          { error: "Unable to validate this passport number." },
          { status: 503, headers },
        )
      }

      if (passportCheck[0].is_registered) {
        return NextResponse.json(
          {
            error: passportRegistrationDuplicateMessage(passportCheck[0]),
          },
          { status: 409, headers },
        )
      }
      if (passportCheck[0].registered_in_another_company)
        passportWarning =
          "This passport number is already registered in another company. The inquiry was saved."
    }

    const { data: inquiry, error } = await access.supabase
      .from("candidate_inquiries")
      .insert({
        company_id: access.companyId,

        branch_id: access.branchId,

        created_by: access.userId,

        first_name: firstName,

        last_name: lastName,

        phone,

        passport_number: passportNumber || null,

        discovery_source: discoverySource,

        agent_id: agent?.id ?? null,

        agent_user_id: agent?.linked_user_id ?? null,

        agent_name: agent?.name ?? "",

        desired_countries: [...new Set(countries)],

        job_of_interest: jobOfInterest,

        has_experience: hasExperience,

        experience_description: hasExperience ? experienceDescription : "",

        communication_method: communicationMethod,

        handled_by_user_id: handledByUserId,

        handled_by_name: handler.display_name,

        remarks,
      })
      .select("*")
      .single()

    if (error || !inquiry) {
      console.error("Candidate inquiry creation failed", error)

      if (
        error?.code === "23505" &&
        error.message.toLocaleLowerCase().includes("passport")
      ) {
        const { data: duplicateCheck, error: duplicateCheckError } =
          await access.supabase.rpc(
            "lookup_candidate_passport_registration",

            {
              requested_passport_number: passportNumber,

              requested_exclude_inquiry_id: null,
            },
          )

        if (duplicateCheckError) throw duplicateCheckError

        if (duplicateCheck?.[0]?.is_registered) {
          return NextResponse.json(
            {
              error: passportRegistrationDuplicateMessage(duplicateCheck[0]),
            },
            { status: 409, headers },
          )
        }
      }

      if (
        error?.message
          .toLocaleLowerCase()
          .includes("daily candidate number limit")
      ) {
        return NextResponse.json(
          {
            error:
              "This company has reached today's generated candidate number limit. Try again tomorrow.",
          },
          { status: 409, headers },
        )
      }

      return NextResponse.json(
        { error: "Unable to save this candidate inquiry." },
        { status: 403, headers },
      )
    }

    return NextResponse.json(
      { inquiry, ...(passportWarning ? { warning: passportWarning } : {}) },
      {
      status: 201,
      headers,
      },
    )
  } catch (error) {
    console.error("Candidate inquiry creation request failed", error)

    return NextResponse.json(
      { error: "Candidate inquiry service is unavailable." },
      { status: 503, headers },
    )
  }
}

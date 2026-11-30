"use client"

import { useEffect, useState, type FormEvent } from "react"

type Qualification = {
  qualification: string
  institution: string
  year: number | ""
}

type Experience = {
  employer: string
  position: string
  location: string
  startDate: string
  endDate: string
  responsibilities: string
}

type HrProfileSummary = {
  id: string

  staffId: string

  name: string

  position: string

  dateJoined: string

  branchName: string

  lineManagerName: string

  phone: string
}

type HrPaycheck = {
  id: string

  pay_period: string

  payment_date: string

  payment_reference: string

  net_amount: number

  payslipUrl: string
}

type HrProfileDetails = {
  id: string

  staff_id: string

  name: string

  position: string

  phone: string

  status: string

  date_joined: string

  date_of_birth: string | null

  sex: string | null

  local_address: string

  permanent_address: string

  next_of_kin: string

  next_of_kin_phone: string

  emergency_contact_address: string

  passport_number: string

  passport_expiry: string | null

  national_id_number: string

  national_id_expiry: string | null

  academic_qualifications: Qualification[]

  professional_qualifications: Qualification[]

  work_experience: Experience[]

  languages: string[]

  has_criminal_record: boolean

  criminal_case_type: string

  criminal_case_year: number | null

  criminal_case_status: string

  marital_status: string | null

  bio: string

  branchName: string

  lineManagerName: string

  profilePhotoUrl: string | null

  payslips: HrPaycheck[]

  documents: PersonalDocument[]
}

type StaffProfile = {
  id: string

  name: string

  position: string

  phone: string

  dateOfBirth: string

  sex: string

  localAddress: string

  permanentAddress: string

  nextOfKin: string

  nextOfKinPhone: string

  emergencyContactAddress: string

  passportNumber: string

  passportExpiry: string

  nationalIdNumber: string

  nationalIdExpiry: string

  academicQualifications: Qualification[]

  professionalQualifications: Qualification[]

  workExperience: Experience[]

  languages: string[]

  hasCriminalRecord: boolean

  criminalCaseType: string

  criminalCaseYear: number | ""

  criminalCaseStatus: string
}

type EmploymentSummary = {
  position: string
  dateJoined: string
  branchName: string
  lineManagerName: string
  payType: string
  baseSalary: number
  weeklyTransportAllowance: number
  monthlyTransportAllowance: number
}

type PersonalDocument = {
  id: string
  document_type: string
  file_name: string
  file_type: string
  file_size: number
  created_at: string
}

type MyPayslip = {
  id: string
  pay_period: string
  gross_amount: number
  benefits_total: number
  deductions_total: number
  net_amount: number
  payment_date: string
  payment_method: string
  payment_reference: string
  payslipUrl: string
}

type ProfileSection = "personal" | "identification" | "academicQualifications" | "professionalQualifications" | "workExperience" | "languages"

const emptyQualification = (): Qualification => ({
  qualification: "",
  institution: "",
  year: "",
})

const emptyExperience = (): Experience => ({
  employer: "",
  position: "",
  location: "",
  startDate: "",
  endDate: "",
  responsibilities: "",
})

const emptyProfile: StaffProfile = {
  id: "",
  name: "",
  position: "",
  phone: "",
  dateOfBirth: "",
  sex: "",
  localAddress: "",
  permanentAddress: "",

  nextOfKin: "",
  nextOfKinPhone: "",
  emergencyContactAddress: "",
  passportNumber: "",
  passportExpiry: "",

  nationalIdNumber: "",
  nationalIdExpiry: "",
  academicQualifications: [emptyQualification(), emptyQualification()],

  professionalQualifications: [emptyQualification(), emptyQualification()],
  workExperience: [],
  languages: [],

  hasCriminalRecord: false,
  criminalCaseType: "",
  criminalCaseYear: "",
  criminalCaseStatus: "",
}

const fieldStyle = {
  background: "var(--secondary)",
  borderColor: "var(--border)",
  color: "var(--foreground)",
}

const documentTypeOptions = [
  ["passport", "Passport"],
  ["national_id", "National ID"],
  ["academic_qualification", "Academic qualification"],

  ["professional_qualification", "Professional qualification"],
  ["employment_record", "Employment record"],
  ["other", "Other"],
] as const

export default function HumanResources({
  companyId,
  isOwner,
  forcePersonalDetailsUpdate = false,
  onPersonalDetailsComplete,
}: {
  companyId: string
  isOwner: boolean
  forcePersonalDetailsUpdate?: boolean
  onPersonalDetailsComplete?: (complete: boolean) => void
}) {
  const [profile, setProfile] = useState<StaffProfile>(emptyProfile)
  const [employmentSummary, setEmploymentSummary] =
    useState<EmploymentSummary | null>(null)

  const [documents, setDocuments] = useState<PersonalDocument[]>([])

  const [payslips, setPayslips] = useState<MyPayslip[]>([])

  const [hrProfiles, setHrProfiles] = useState<HrProfileSummary[]>([])

  const [selectedHrProfile, setSelectedHrProfile] =
    useState<HrProfileDetails | null>(null)

  const [exportingProfileId, setExportingProfileId] = useState("")

  const [exportError, setExportError] = useState("")

  const [languagesText, setLanguagesText] = useState("")

  const [documentType, setDocumentType] =
    useState<typeof documentTypeOptions[number][0]>("passport")

  const [profileLoading, setProfileLoading] = useState(true)

  const [savedPersonalDetailsComplete, setSavedPersonalDetailsComplete] =
    useState(false)

  const [detailLoading, setDetailLoading] = useState(false)

  const [saving, setSaving] = useState(false)
  const [invalidFields, setInvalidFields] = useState<Set<string>>(new Set())
  const [editingSection, setEditingSection] = useState<ProfileSection | null>(
    "personal",
  )

  const [uploading, setUploading] = useState(false)

  const [showDocuments, setShowDocuments] = useState(false)

  const [error, setError] = useState("")

  const [notice, setNotice] = useState("")

  const loadDocuments = async () => {
    const response = await fetch("/api/workspace/staff/documents", {
      cache: "no-store",
    })

    const result = (await response.json()) as {
      documents?: PersonalDocument[]
      error?: string
    }

    if (!response.ok)
      throw new Error(result.error ?? "Unable to load personal documents.")

    setDocuments(result.documents ?? [])
  }

  const loadPayslips = async () => {
    const response = await fetch("/api/workspace/staff/paychecks", {
      cache: "no-store",
    })

    const result = (await response.json()) as {
      payslips?: MyPayslip[]
      error?: string
    }

    if (!response.ok)
      throw new Error(result.error ?? "Unable to load payslips.")

    setPayslips(result.payslips ?? [])
  }

  useEffect(() => {
    if (isOwner) {
      let cancelled = false

      const loadHrProfiles = async () => {
        setProfileLoading(true)

        setError("")

        try {
          const response = await fetch(
            `/api/workspace/staff/hr-profiles?companyId=${encodeURIComponent(companyId)}`,
            {
              cache: "no-store",
            },
          )

          const result = (await response.json()) as {
            staff?: HrProfileSummary[]
            error?: string
          }

          if (!response.ok)
            throw new Error(result.error ?? "Unable to load HR profiles.")

          if (!cancelled) setHrProfiles(result.staff ?? [])
        } catch (loadError) {
          if (!cancelled)
            setError(
              loadError instanceof Error
                ? loadError.message
                : "Unable to load HR profiles.",
            )
        } finally {
          if (!cancelled) setProfileLoading(false)
        }
      }

      void loadHrProfiles()

      return () => {
        cancelled = true
      }
    }

    let cancelled = false

    const load = async () => {
      setProfileLoading(true)
      setSavedPersonalDetailsComplete(false)

      setError("")

      try {
        const response = await fetch("/api/workspace/staff/profile", {
          cache: "no-store",
        })

        if (!response.ok) {
          const contentType = response.headers.get("content-type")

          if (contentType?.includes("application/json")) {
            const result = (await response.json()) as { error?: string }

            throw new Error(result.error ?? "Unable to load your HR profile.")
          } else {
            const text = await response.text()

            console.error(
              "Non-JSON response from HR profile API:",
              text.substring(0, 500),
            )

            throw new Error(
              "The server returned an unexpected response. Please check if the development server is running correctly.",
            )
          }
        }

        const result = (await response.json()) as {
          profile?: StaffProfile
          employmentSummary?: EmploymentSummary
          personalDetailsComplete?: boolean
          error?: string
        }

        if (cancelled || !result.profile) return

        const normalized = {
          ...emptyProfile,

          ...result.profile,

          academicQualifications: result.profile.academicQualifications?.length
            ? result.profile.academicQualifications
            : [emptyQualification(), emptyQualification()],

          professionalQualifications: result.profile.professionalQualifications
            ?.length
            ? result.profile.professionalQualifications
            : [emptyQualification(), emptyQualification()],

          workExperience: result.profile.workExperience ?? [],

          languages: result.profile.languages ?? [],
        }

        setProfile(normalized)
        setEmploymentSummary(result.employmentSummary ?? null)
        const savedDetailsComplete = Boolean(result.personalDetailsComplete)
        setSavedPersonalDetailsComplete(savedDetailsComplete)
        setEditingSection(
          savedDetailsComplete && !forcePersonalDetailsUpdate
            ? null
            : "personal",
        )

        setLanguagesText(normalized.languages.join(", "))

        await Promise.all([loadDocuments(), loadPayslips()])
      } catch (loadError) {
        if (!cancelled)
          setError(
            loadError instanceof Error
              ? loadError.message
              : "Unable to load your HR profile.",
          )
      } finally {
        if (!cancelled) setProfileLoading(false)
      }
    }

    void load()

    return () => {
      cancelled = true
    }
  }, [companyId, forcePersonalDetailsUpdate, isOwner])

  const viewHrProfile = async (staffId: string) => {
    setDetailLoading(true)

    setError("")

    try {
      const response = await fetch(
        `/api/workspace/staff/hr-profiles/${encodeURIComponent(staffId)}?companyId=${encodeURIComponent(companyId)}`,
        { cache: "no-store" },
      )

      const result = (await response.json()) as {
        staff?: HrProfileDetails
        branchName?: string
        lineManagerName?: string
        profilePhotoUrl?: string | null
        payslips?: HrPaycheck[]
        documents?: PersonalDocument[]
        error?: string
      }

      if (!response.ok || !result.staff)
        throw new Error(result.error ?? "Unable to load this HR profile.")

      setSelectedHrProfile({
        ...result.staff,

        branchName: result.branchName ?? "Unassigned",

        lineManagerName: result.lineManagerName ?? "Not assigned",

        profilePhotoUrl: result.profilePhotoUrl ?? null,

        payslips: result.payslips ?? [],

        documents: result.documents ?? [],
      })
    } catch (loadError) {
      setError(
        loadError instanceof Error
          ? loadError.message
          : "Unable to load this HR profile.",
      )
    } finally {
      setDetailLoading(false)
    }
  }

  const exportHrProfile = async (staff: HrProfileDetails) => {
    setExportingProfileId(staff.id)
    setExportError("")

    try {
      const body = new FormData()
      if (staff.profilePhotoUrl) {
        const photoResponse = await fetch(staff.profilePhotoUrl, {
          cache: "no-store",
        })
        if (!photoResponse.ok)
          throw new Error("Unable to load the staff member's profile photo.")

        const photo = await photoResponse.blob()
        if (photo.type.toLowerCase() === "image/webp") {
          const bitmap = await createImageBitmap(photo)
          const canvas = document.createElement("canvas")
          const scale = Math.min(
            1,
            1200 / bitmap.width,
            1200 / bitmap.height,
          )
          canvas.width = Math.max(1, Math.round(bitmap.width * scale))
          canvas.height = Math.max(1, Math.round(bitmap.height * scale))
          const context = canvas.getContext("2d")
          if (!context) {
            bitmap.close()
            throw new Error("Unable to prepare the profile photo for PDF export.")
          }
          context.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
          bitmap.close()
          const png = await new Promise<Blob>((resolve, reject) => {
            canvas.toBlob((result) => {
              if (result) resolve(result)
              else reject(new Error("Unable to prepare the profile photo for PDF export."))
            }, "image/png")
          })
          body.set("photo", png, "profile-photo.png")
        }
      }

      const response = await fetch(
        `/api/workspace/staff/hr-profiles/${encodeURIComponent(staff.id)}/export?companyId=${encodeURIComponent(companyId)}`,
        { method: "POST", body },
      )
      if (!response.ok) {
        const result = (await response.json()) as { error?: string }
        throw new Error(result.error ?? "Unable to export this HR profile.")
      }

      const file = await response.blob()
      const downloadUrl = URL.createObjectURL(file)
      const link = document.createElement("a")
      link.href = downloadUrl
      link.download = `hr-profile-${staff.staff_id}.pdf`
      link.click()
      window.setTimeout(() => URL.revokeObjectURL(downloadUrl), 1000)
    } catch (exportError) {
      setExportError(
        exportError instanceof Error
          ? exportError.message
          : "Unable to export this HR profile.",
      )
    } finally {
      setExportingProfileId("")
    }
  }

  const setField = <K extends keyof StaffProfile,>(
    key: K,
    value: StaffProfile[K],
  ) => {
    setProfile((current) => ({ ...current, [key]: value }))
  }

  const updateQualification = (
    type: "academicQualifications" | "professionalQualifications",
    index: number,
    key: keyof Qualification,
    value: string,
  ) => {
    setInvalidFields((current) => {
      const next = new Set(current)
      next.delete(`${type}-${index}-${key}`)
      return next
    })
    setProfile((current) => ({
      ...current,
      [type]: current[type].map((item, itemIndex) =>
        itemIndex === index
          ? {
              ...item,
              [key]: key === "year" ? (value ? Number(value) : "") : value,
            }
          : item,
      ),
    }))
  }

  const updateExperience = (
    index: number,
    key: keyof Experience,
    value: string,
  ) => {
    setInvalidFields((current) => {
      const next = new Set(current)
      next.delete(`workExperience-${index}-${key}`)
      return next
    })
    setProfile((current) => ({
      ...current,
      workExperience: current.workExperience.map((item, itemIndex) =>
        itemIndex === index ? { ...item, [key]: value } : item,
      ),
    }))
  }

  const submitProfile = async (
    event: FormEvent<HTMLFormElement>,
    section: ProfileSection,
  ) => {
    event.preventDefault()
    if (saving) return

    const incompleteFields: string[] = []
    const requireValue = (field: string, value: string) => {
      if (!value.trim()) incompleteFields.push(field)
    }
    if (section === "personal") {
      requireValue("name", profile.name)
      requireValue("phone", profile.phone)
      requireValue("dateOfBirth", profile.dateOfBirth)
      requireValue("sex", profile.sex)
      requireValue("localAddress", profile.localAddress)
      requireValue("nextOfKin", profile.nextOfKin)
      requireValue("nextOfKinPhone", profile.nextOfKinPhone)
      requireValue("emergencyContactAddress", profile.emergencyContactAddress)
    } else if (section === "identification") {
      if (profile.passportNumber && !profile.passportExpiry)
        incompleteFields.push("passportExpiry")
      if (!profile.passportNumber && profile.passportExpiry)
        incompleteFields.push("passportNumber")
      if (profile.nationalIdNumber && !profile.nationalIdExpiry)
        incompleteFields.push("nationalIdExpiry")
      if (!profile.nationalIdNumber && profile.nationalIdExpiry)
        incompleteFields.push("nationalIdNumber")
    } else if (
      section === "academicQualifications" ||
      section === "professionalQualifications"
    ) {
      profile[section].forEach((item, index) => {
        const values = [item.qualification, item.institution, String(item.year)]
        if (values.some((value) => value.trim())) {
          if (!item.qualification.trim())
            incompleteFields.push(`${section}-${index}-qualification`)
          if (!item.institution.trim())
            incompleteFields.push(`${section}-${index}-institution`)
          if (!item.year) incompleteFields.push(`${section}-${index}-year`)
        }
      })
    } else if (section === "workExperience") {
      profile.workExperience.forEach((item, index) => {
        if (
          [
            item.employer,
            item.position,
            item.location,
            item.startDate,
            item.endDate,
            item.responsibilities,
          ].some((value) => value.trim())
        ) {
          if (!item.employer.trim())
            incompleteFields.push(`workExperience-${index}-employer`)
          if (!item.position.trim())
            incompleteFields.push(`workExperience-${index}-position`)
          if (!item.location.trim())
            incompleteFields.push(`workExperience-${index}-location`)
          if (!item.startDate)
            incompleteFields.push(`workExperience-${index}-startDate`)
        }
      })
    } else if (section === "languages" && profile.hasCriminalRecord) {
      requireValue("criminalCaseType", profile.criminalCaseType)
      requireValue("criminalCaseYear", String(profile.criminalCaseYear))
      requireValue("criminalCaseStatus", profile.criminalCaseStatus)
    }
    if (incompleteFields.length) {
      setInvalidFields(new Set(incompleteFields))
      setError("Complete the highlighted fields before saving this section.")
      requestAnimationFrame(() => {
        const field = document.querySelector<HTMLElement>(
          `[data-profile-field="${incompleteFields[0]}"]`,
        )
        field?.scrollIntoView({ behavior: "smooth", block: "center" })
        field?.focus()
      })
      return
    }

    setSaving(true)

    setInvalidFields(new Set())
    setError("")

    setNotice("")

    try {
      const payload = {
        ...profile,
        section,
        languages: languagesText
          .split(",")
          .map((language) => language.trim())
          .filter(Boolean),
      }

      const response = await fetch("/api/workspace/staff/profile", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      })

      if (!response.ok) {
        const contentType = response.headers.get("content-type")

        if (contentType?.includes("application/json")) {
          const result = (await response.json()) as { error?: string }

          throw new Error(result.error ?? "Unable to save your HR profile.")
        } else {
          const text = await response.text()

          console.error(
            "Non-JSON response from HR profile save API:",
            text.substring(0, 500),
          )

          throw new Error(
            "The server returned an unexpected response. Please check if the development server is running correctly.",
          )
        }
      }

      const result = (await response.json()) as {
        profile?: StaffProfile
        personalDetailsComplete?: boolean
        reminder?: {
          prompt: "profile_completion" | "information_review" | null
          updateRequired: boolean
        }
        error?: string
      }

      if (result.profile) setProfile(result.profile)
      setEditingSection(null)
      if (section === "personal") {
        const savedDetailsComplete = Boolean(result.personalDetailsComplete)
        setSavedPersonalDetailsComplete(savedDetailsComplete)
        onPersonalDetailsComplete?.(savedDetailsComplete)
      }

      setNotice("Your changes have been saved.")
    } catch (saveError) {
      setError(
        saveError instanceof Error
          ? saveError.message
          : "Unable to save your HR profile.",
      )
    } finally {
      setSaving(false)
    }
  }

  const uploadDocument = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()

    const form = event.currentTarget

    const file = form.elements.namedItem(
      "personal-document",
    ) as HTMLInputElement | null

    if (!file?.files?.[0]) {
      setError("Choose a document file to upload.")

      return
    }

    setUploading(true)

    setError("")

    setNotice("")

    try {
      const payload = new FormData()

      payload.set("documentType", documentType)

      payload.set("file", file.files[0])

      const response = await fetch("/api/workspace/staff/documents", {
        method: "POST",
        body: payload,
      })

      const result = (await response.json()) as { error?: string }

      if (!response.ok)
        throw new Error(result.error ?? "Unable to upload document.")

      form.reset()

      await loadDocuments()

      setNotice("Personal document uploaded.")
    } catch (uploadError) {
      setError(
        uploadError instanceof Error
          ? uploadError.message
          : "Unable to upload document.",
      )
    } finally {
      setUploading(false)
    }
  }

  const deleteDocument = async (document: PersonalDocument) => {
    if (!window.confirm(`Delete ${document.file_name}?`)) return

    setError("")

    try {
      const response = await fetch(
        `/api/workspace/staff/documents/${encodeURIComponent(document.id)}`,
        { method: "DELETE" },
      )

      const result = (await response.json()) as { error?: string }

      if (!response.ok)
        throw new Error(result.error ?? "Unable to delete document.")

      await loadDocuments()

      setNotice("Personal document deleted.")
    } catch (deleteError) {
      setError(
        deleteError instanceof Error
          ? deleteError.message
          : "Unable to delete document.",
      )
    }
  }

  const inputClass =
    "mt-1 w-full rounded border px-3 py-2 text-sm font-normal normal-case tracking-normal outline-none"

  const labelClass = "block text-xs font-700 uppercase tracking-wider"
  const profileFieldStyle = (field: string) => ({
    ...fieldStyle,
    ...(invalidFields.has(field)
      ? {
          borderColor: "#ef4444",
          boxShadow: "0 0 0 1px #ef4444",
        }
      : {}),
  })
  const personalDetailsComplete = Boolean(
    profile.name.trim() &&
      profile.phone.trim() &&
      profile.dateOfBirth &&
      profile.sex &&
      profile.localAddress.trim() &&
      profile.nextOfKin.trim() &&
      profile.nextOfKinPhone.trim() &&
      profile.emergencyContactAddress.trim(),
  )

  if (isOwner) {
    const detailGroups: [string, string | number | null | undefined][] =
      selectedHrProfile
        ? [
            ["Staff ID", selectedHrProfile.staff_id],

            ["Full name", selectedHrProfile.name],

            ["Assigned position", selectedHrProfile.position],

            ["Line manager", selectedHrProfile.lineManagerName],

            ["Branch", selectedHrProfile.branchName],

            ["Date joined", selectedHrProfile.date_joined],

            ["Employment status", selectedHrProfile.status],

            ["Phone number", selectedHrProfile.phone],

            ["Date of birth", selectedHrProfile.date_of_birth],

            ["Sex", selectedHrProfile.sex],

            ["Marital status", selectedHrProfile.marital_status],

            ["Local address", selectedHrProfile.local_address],

            ["Permanent address", selectedHrProfile.permanent_address],

            ["Next of kin", selectedHrProfile.next_of_kin],

            ["Next of kin phone", selectedHrProfile.next_of_kin_phone],

            [
              "Emergency contact address",
              selectedHrProfile.emergency_contact_address,
            ],

            ["Passport number", selectedHrProfile.passport_number],

            ["Passport expiry", selectedHrProfile.passport_expiry],

            ["National ID number", selectedHrProfile.national_id_number],

            ["National ID expiry", selectedHrProfile.national_id_expiry],

            ["Languages", selectedHrProfile.languages.join(", ")],

            [
              "Criminal record declared",
              selectedHrProfile.has_criminal_record ? "Yes" : "No",
            ],

            ["Criminal case type", selectedHrProfile.criminal_case_type],

            ["Criminal case year", selectedHrProfile.criminal_case_year],

            ["Criminal case status", selectedHrProfile.criminal_case_status],

            ["Staff bio", selectedHrProfile.bio],
          ]
        : []

    return (
      <div className="h-full overflow-y-auto">
        <div
          className="flex flex-wrap items-center justify-between gap-3 border-b px-6 py-5"
          style={{ borderColor: "var(--border)" }}
        >
          <div>
            <h1
              className="text-xl font-700"
              style={{ color: "var(--foreground)" }}
            >
              HR Profiles
            </h1>
            <p
              className="mt-1 text-sm"
              style={{ color: "var(--muted-foreground)" }}
            >
              Review staff records and employee-submitted profile details.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <a
              href={`/api/workspace/staff/hr-profiles?companyId=${encodeURIComponent(companyId)}&format=xlsx`}
              className="rounded border px-3 py-2 text-sm font-600"
              style={{
                borderColor: "var(--border)",
                color: "var(--foreground)",
              }}
            >
              Export Excel
            </a>
            <a
              href={`/api/workspace/staff/hr-profiles?companyId=${encodeURIComponent(companyId)}&format=pdf`}
              className="rounded border px-3 py-2 text-sm font-600"
              style={{
                borderColor: "var(--border)",
                color: "var(--foreground)",
              }}
            >
              Export PDF
            </a>
          </div>
        </div>
        <div className="space-y-4 p-6">
          {error && (
            <div
              role="alert"
              className="rounded border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-400"
            >
              {error}
            </div>
          )}
          {profileLoading ? (
            <p
              className="py-10 text-center text-sm"
              style={{ color: "var(--muted-foreground)" }}
            >
              Loading HR profiles…
            </p>
          ) : (
            <div
              className="overflow-x-auto rounded border"
              style={{ borderColor: "var(--border)" }}
            >
              <div className="app-table-scroll">
                <table className="w-max min-w-max border-collapse text-left text-sm">
                  <thead
                    style={{
                      background: "var(--secondary)",
                      color: "var(--muted-foreground)",
                    }}
                  >
                    <tr>
                      {[
                        "Staff ID",
                        "Full name",
                        "Branch",
                        "Date joined",
                        "Position",
                        "Line manager",
                        "Phone",
                        "Action",
                      ].map((heading) => (
                        <th
                          key={heading}
                          className="px-4 py-3 text-xs font-700 uppercase tracking-wide"
                        >
                          {heading}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {hrProfiles.map((staff) => (
                      <tr
                        key={staff.id}
                        className="border-t"
                        style={{
                          borderColor: "var(--border)",
                          color: "var(--foreground)",
                        }}
                      >
                        <td className="px-4 py-3 font-600">{staff.staffId}</td>
                        <td className="px-4 py-3">{staff.name}</td>
                        <td className="px-4 py-3">{staff.branchName}</td>
                        <td className="px-4 py-3">{staff.dateJoined || "—"}</td>
                        <td className="px-4 py-3">{staff.position}</td>
                        <td className="px-4 py-3">{staff.lineManagerName}</td>
                        <td className="px-4 py-3">{staff.phone || "—"}</td>
                        <td className="px-4 py-3">
                          <button
                            type="button"
                            disabled={detailLoading}
                            onClick={() => void viewHrProfile(staff.id)}
                            className="rounded border px-3 py-1.5 text-xs font-600 disabled:opacity-50"
                            style={{
                              borderColor: "var(--border)",
                              color: "var(--primary)",
                            }}
                          >
                            {detailLoading ? "Loading…" : "View"}
                          </button>
                        </td>
                      </tr>
                    ))}
                    {!hrProfiles.length && (
                      <tr>
                        <td
                          colSpan={8}
                          className="px-4 py-10 text-center"
                          style={{ color: "var(--muted-foreground)" }}
                        >
                          No staff profiles are available yet.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
        {selectedHrProfile && (
          <div
            className="fixed inset-0 z-[70] flex items-center justify-center bg-black/60 p-4"
            onMouseDown={(event) => {
              if (event.target === event.currentTarget)
                setSelectedHrProfile(null)
            }}
          >
            <section
              role="dialog"
              aria-modal="true"
              aria-labelledby="hr-profile-title"
              className="max-h-[90vh] w-full max-w-4xl overflow-y-auto rounded-xl border p-5 shadow-2xl sm:p-7"
              style={{
                background: "var(--card)",
                borderColor: "var(--border)",
              }}
            >
              <div className="mb-5 flex items-start justify-between gap-4">
                <div className="flex items-start gap-4">
                  {selectedHrProfile.profilePhotoUrl && (
                    <img
                      src={selectedHrProfile.profilePhotoUrl}
                      alt={`${selectedHrProfile.name} profile`}
                      className="h-20 w-20 rounded-lg border object-cover"
                      style={{ borderColor: "var(--border)" }}
                    />
                  )}
                  <div>
                    <h2
                      id="hr-profile-title"
                      className="text-xl font-700"
                      style={{ color: "var(--foreground)" }}
                    >
                      {selectedHrProfile.name}
                    </h2>
                    <p
                      className="mt-1 text-sm"
                      style={{ color: "var(--muted-foreground)" }}
                    >
                      {selectedHrProfile.staff_id} · {selectedHrProfile.position}{" "}
                      · {selectedHrProfile.branchName}
                    </p>
                  </div>
                </div>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={exportingProfileId === selectedHrProfile.id}
                    onClick={() => void exportHrProfile(selectedHrProfile)}
                    className="rounded border px-3 py-1.5 text-sm font-600 disabled:opacity-50"
                    style={{
                      borderColor: "var(--border)",
                      color: "var(--primary)",
                    }}
                  >
                    {exportingProfileId === selectedHrProfile.id
                      ? "Preparing PDF…"
                      : "Export PDF"}
                  </button>
                  <button
                    type="button"
                    onClick={() => setSelectedHrProfile(null)}
                    className="rounded border px-3 py-1.5 text-sm"
                    style={{
                      borderColor: "var(--border)",
                      color: "var(--foreground)",
                    }}
                  >
                    Close
                  </button>
                </div>
              </div>
              {!selectedHrProfile.profilePhotoUrl && (
                <p className="mb-4 text-sm" style={{ color: "var(--muted-foreground)" }}>
                  No profile photo has been uploaded.
                </p>
              )}
              {exportError && (
                <div
                  role="alert"
                  className="mb-4 rounded border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-400"
                >
                  {exportError}
                </div>
              )}
              <div className="grid gap-3 sm:grid-cols-2">
                {detailGroups.map(([label, value]) => (
                  <div
                    key={label}
                    className="rounded border p-3"
                    style={{ borderColor: "var(--border)" }}
                  >
                    <div
                      className="text-[11px] font-700 uppercase tracking-wide"
                      style={{ color: "var(--muted-foreground)" }}
                    >
                      {label}
                    </div>
                    <div
                      className="mt-1 whitespace-pre-wrap break-words text-sm"
                      style={{ color: "var(--foreground)" }}
                    >
                      {value === null || value === undefined || value === ""
                        ? "Not provided"
                        : value}
                    </div>
                  </div>
                ))}
              </div>
              {([
                "academic_qualifications",
                "professional_qualifications",
              ] as const).map((field) => (
                <section key={field} className="mt-6">
                  <h3
                    className="mb-2 text-sm font-700"
                    style={{ color: "var(--foreground)" }}
                  >
                    {field === "academic_qualifications"
                      ? "Academic qualifications"
                      : "Professional qualifications"}
                  </h3>
                  {!selectedHrProfile[field].length ? (
                    <p
                      className="text-sm"
                      style={{ color: "var(--muted-foreground)" }}
                    >
                      None provided.
                    </p>
                  ) : (
                    <div
                      className="overflow-x-auto rounded border"
                      style={{ borderColor: "var(--border)" }}
                    >
                      <div className="app-table-scroll">
                        <table className="w-full text-left text-sm">
                          <thead>
                            <tr style={{ color: "var(--muted-foreground)" }}>
                              <th className="p-2">Qualification</th>
                              <th className="p-2">Institution</th>
                              <th className="p-2">Year</th>
                            </tr>
                          </thead>
                          <tbody>
                            {selectedHrProfile[field].map((item, index) => (
                              <tr
                                key={`${field}-${index}`}
                                className="border-t"
                                style={{
                                  borderColor: "var(--border)",
                                  color: "var(--foreground)",
                                }}
                              >
                                <td className="p-2">{item.qualification}</td>
                                <td className="p-2">{item.institution}</td>
                                <td className="p-2">{item.year}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  )}
                </section>
              ))}
              <section className="mt-6">
                <h3
                  className="mb-2 text-sm font-700"
                  style={{ color: "var(--foreground)" }}
                >
                  Previous monthly payslips
                </h3>
                {!selectedHrProfile.payslips.length ? (
                  <p
                    className="text-sm"
                    style={{ color: "var(--muted-foreground)" }}
                  >
                    No captured payslips.
                  </p>
                ) : (
                  <div
                    className="overflow-x-auto rounded border"
                    style={{ borderColor: "var(--border)" }}
                  >
                    <div className="app-table-scroll">
                      <table className="w-full min-w-[760px] text-left text-sm">
                        <thead>
                          <tr style={{ color: "var(--muted-foreground)" }}>
                            <th className="p-2">Pay month</th>
                            <th className="p-2">Paycheck number</th>
                            <th className="p-2">Payslip ID</th>
                            <th className="p-2">Payment date</th>
                            <th className="p-2">Net pay</th>
                            <th className="p-2">Payslip</th>
                          </tr>
                        </thead>
                        <tbody>
                          {selectedHrProfile.payslips.map((payslip) => (
                            <tr
                              key={payslip.id}
                              className="border-t"
                              style={{
                                borderColor: "var(--border)",
                                color: "var(--foreground)",
                              }}
                            >
                              <td className="p-2">{payslip.pay_period.slice(0, 7)}</td>
                              <td className="p-2">{payslip.payment_reference || "—"}</td>
                              <td className="p-2 font-mono text-xs">{payslip.id}</td>
                              <td className="p-2">{payslip.payment_date || "—"}</td>
                              <td className="p-2">
                                UGX {Number(payslip.net_amount).toLocaleString("en-UG")}
                              </td>
                              <td className="p-2">
                                <a
                                  href={payslip.payslipUrl}
                                  className="rounded border px-2 py-1 text-xs font-600"
                                  style={{
                                    borderColor: "var(--border)",
                                    color: "var(--primary)",
                                  }}
                                >
                                  Download
                                </a>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}
              </section>
              <section className="mt-6">
                <h3
                  className="mb-2 text-sm font-700"
                  style={{ color: "var(--foreground)" }}
                >
                  Employment experience
                </h3>
                {!selectedHrProfile.work_experience.length ? (
                  <p
                    className="text-sm"
                    style={{ color: "var(--muted-foreground)" }}
                  >
                    None provided.
                  </p>
                ) : (
                  <div className="space-y-3">
                    {selectedHrProfile.work_experience.map((item, index) => (
                      <article
                        key={`experience-${index}`}
                        className="rounded border p-3"
                        style={{ borderColor: "var(--border)" }}
                      >
                        <h4
                          className="text-sm font-700"
                          style={{ color: "var(--foreground)" }}
                        >
                          {item.position} · {item.employer}
                        </h4>
                        <p
                          className="mt-1 text-xs"
                          style={{ color: "var(--muted-foreground)" }}
                        >
                          {item.location} · {item.startDate} –{" "}
                          {item.endDate || "Present"}
                        </p>
                        <p
                          className="mt-2 whitespace-pre-wrap text-sm"
                          style={{ color: "var(--foreground)" }}
                        >
                          {item.responsibilities ||
                            "No responsibilities provided."}
                        </p>
                      </article>
                    ))}
                  </div>
                )}
              </section>
              <section className="mt-6">
                <h3
                  className="mb-2 text-sm font-700"
                  style={{ color: "var(--foreground)" }}
                >
                  Personal documents
                </h3>
                {!selectedHrProfile.documents.length ? (
                  <p
                    className="text-sm"
                    style={{ color: "var(--muted-foreground)" }}
                  >
                    No documents uploaded.
                  </p>
                ) : (
                  <div
                    className="divide-y"
                    style={{ borderColor: "var(--border)" }}
                  >
                    {selectedHrProfile.documents.map((document) => (
                      <div
                        key={document.id}
                        className="flex flex-wrap items-center justify-between gap-3 py-2"
                      >
                        <div>
                          <div
                            className="text-sm font-600"
                            style={{ color: "var(--foreground)" }}
                          >
                            {document.file_name}
                          </div>
                          <div
                            className="text-xs"
                            style={{ color: "var(--muted-foreground)" }}
                          >
                            {document.document_type.replace(/_/g, " ")} ·{" "}
                            {(document.file_size / 1024 / 1024).toFixed(2)} MB
                          </div>
                        </div>
                        <a
                          href={`/api/workspace/staff/hr-profiles/${encodeURIComponent(selectedHrProfile.id)}/documents/${encodeURIComponent(document.id)}?companyId=${encodeURIComponent(companyId)}`}
                          className="rounded border px-3 py-1.5 text-xs font-600"
                          style={{
                            borderColor: "var(--border)",
                            color: "var(--primary)",
                          }}
                        >
                          Download
                        </a>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            </section>
          </div>
        )}
      </div>
    )
  }

  return (
    <div className="h-full overflow-y-auto">
      <div
        className="border-b px-6 py-5"
        style={{ borderColor: "var(--border)" }}
      >
        <h1 className="text-xl font-700" style={{ color: "var(--foreground)" }}>
          Human Resource
        </h1>
        <p
          className="mt-1 text-sm"
          style={{ color: "var(--muted-foreground)" }}
        >
          {personalDetailsComplete
            ? forcePersonalDetailsUpdate
              ? "Update your personal details before continuing to the workspace."
              : "Your employee record"
            : "Complete your personal details to unlock the rest of the workspace."}
        </p>
      </div>
      <div className="mx-auto max-w-5xl space-y-4 p-6">
        {forcePersonalDetailsUpdate && (
          <div
            role="alert"
            className="rounded border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-sm text-amber-200"
          >
            You reported that your contact or address information has changed.
            Update and save your personal details before continuing to use the
            app.
          </div>
        )}
        {error && (
          <div
            role="alert"
            className="rounded border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-400"
          >
            {error}
          </div>
        )}
        {notice && (
          <div
            role="status"
            className="rounded border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 text-sm text-emerald-400"
          >
            {notice}
          </div>
        )}
        {profileLoading ? (
          <p
            className="py-10 text-center text-sm"
            style={{ color: "var(--muted-foreground)" }}
          >
            Loading your HR profile…
          </p>
        ) : !profile.id ? null : (
          <>
            <section
              className="rounded border p-4 sm:p-5"
              style={{
                background: "var(--card)",
                borderColor: "var(--border)",
              }}
              aria-labelledby="employment-details-title"
            >
              <h2
                id="employment-details-title"
                className="mb-4 text-sm font-700"
                style={{ color: "var(--foreground)" }}
              >
                Employment details
              </h2>
              <dl className="grid gap-3 text-sm sm:grid-cols-2">
                {[
                  [
                    "Position",
                    employmentSummary?.position || profile.position || "—",
                  ],
                  ["Branch", employmentSummary?.branchName || "Unassigned"],
                  [
                    "Line manager",
                    employmentSummary?.lineManagerName || "Not assigned",
                  ],
                  ["Date joined", employmentSummary?.dateJoined || "—"],
                  [
                    "Basic salary per month",
                    employmentSummary?.payType === "payroll" &&
                    employmentSummary.baseSalary > 0
                      ? `UGX ${employmentSummary.baseSalary.toLocaleString("en-UG")}`
                      : "Not on payroll",
                  ],
                  [
                    "Transport allowance per week",
                    employmentSummary?.weeklyTransportAllowance
                      ? `UGX ${employmentSummary.weeklyTransportAllowance.toLocaleString("en-UG")}`
                      : "None recorded",
                  ],
                  [
                    "Estimated monthly transport benefit",
                    employmentSummary?.monthlyTransportAllowance
                      ? `UGX ${employmentSummary.monthlyTransportAllowance.toLocaleString(
                          "en-UG",
                          {
                            minimumFractionDigits: 2,
                            maximumFractionDigits: 2,
                          },
                        )}`
                      : "None recorded",
                  ],
                ].map(([label, value]) => (
                  <div key={label}>
                    <dt
                      className="text-xs font-600"
                      style={{ color: "var(--muted-foreground)" }}
                    >
                      {label}
                    </dt>
                    <dd
                      className="mt-1 font-600"
                      style={{ color: "var(--foreground)" }}
                    >
                      {value}
                    </dd>
                  </div>
                ))}
              </dl>
            </section>
            <form
              onSubmit={(event) =>
                void submitProfile(event, editingSection ?? "personal")
              }
              className="space-y-6"
            >
              <section
                className="rounded border p-4 sm:p-5"
                style={{
                  background: "var(--card)",
                  borderColor: "var(--border)",
                }}
              >
                <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
                  <h2
                    className="text-sm font-700"
                    style={{ color: "var(--foreground)" }}
                  >
                    Personal details
                  </h2>
                  {editingSection !== "personal" && (
                    <button
                      type="button"
                      onClick={() => setEditingSection("personal")}
                      className="text-xs font-600"
                      style={{ color: "var(--primary)" }}
                    >
                      Update your personal details
                    </button>
                  )}
                </div>
                {editingSection !== "personal" && (
                  <p
                    className="mb-4 text-sm"
                    style={{ color: "var(--muted-foreground)" }}
                  >
                    {profile.name || "Not completed"}
                    {profile.phone ? ` · ${profile.phone}` : ""}
                  </p>
                )}
                <div
                  hidden={editingSection !== "personal"}
                  className="grid gap-4 sm:grid-cols-2"
                >
                  <label
                    className={labelClass}
                    style={{ color: "var(--muted-foreground)" }}
                  >
                    Full name
                    <input
                      data-profile-field="name"
                      maxLength={200}
                      value={profile.name}
                      onChange={(event) => {
                        setInvalidFields(
                          (current) =>
                            new Set(
                              [...current].filter((field) => field !== "name"),
                            ),
                        )
                        setField("name", event.target.value)
                      }}
                      className={inputClass}
                      style={profileFieldStyle("name")}
                    />
                  </label>
                  <label
                    className={labelClass}
                    style={{ color: "var(--muted-foreground)" }}
                  >
                    Position
                    <input
                      readOnly
                      value={profile.position}
                      className={`${inputClass} opacity-70`}
                      style={fieldStyle}
                    />
                  </label>
                  <label
                    className={labelClass}
                    style={{ color: "var(--muted-foreground)" }}
                  >
                    Phone number
                    <input
                      data-profile-field="phone"
                      maxLength={60}
                      value={profile.phone}
                      onChange={(event) => {
                        setInvalidFields(
                          (current) =>
                            new Set(
                              [...current].filter((field) => field !== "phone"),
                            ),
                        )
                        setField("phone", event.target.value)
                      }}
                      className={inputClass}
                      style={profileFieldStyle("phone")}
                    />
                  </label>
                  <label
                    className={labelClass}
                    style={{ color: "var(--muted-foreground)" }}
                  >
                    Date of birth
                    <input
                      data-profile-field="dateOfBirth"
                      type="date"
                      value={profile.dateOfBirth}
                      onChange={(event) => {
                        setInvalidFields(
                          (current) =>
                            new Set(
                              [...current].filter(
                                (field) => field !== "dateOfBirth",
                              ),
                            ),
                        )
                        setField("dateOfBirth", event.target.value)
                      }}
                      className={inputClass}
                      style={profileFieldStyle("dateOfBirth")}
                    />
                  </label>
                  <label
                    className={labelClass}
                    style={{ color: "var(--muted-foreground)" }}
                  >
                    Sex
                    <select
                      data-profile-field="sex"
                      value={profile.sex}
                      onChange={(event) => {
                        setInvalidFields(
                          (current) =>
                            new Set(
                              [...current].filter((field) => field !== "sex"),
                            ),
                        )
                        setField("sex", event.target.value)
                      }}
                      className={inputClass}
                      style={profileFieldStyle("sex")}
                    >
                      <option value="">Select</option>
                      <option>Female</option>
                      <option>Male</option>
                      <option>Other</option>
                      <option>Prefer not to say</option>
                    </select>
                  </label>
                  <label
                    className={labelClass}
                    style={{ color: "var(--muted-foreground)" }}
                  >
                    Local address
                    <input
                      data-profile-field="localAddress"
                      maxLength={500}
                      value={profile.localAddress}
                      onChange={(event) => {
                        setInvalidFields(
                          (current) =>
                            new Set(
                              [...current].filter(
                                (field) => field !== "localAddress",
                              ),
                            ),
                        )
                        setField("localAddress", event.target.value)
                      }}
                      className={inputClass}
                      style={profileFieldStyle("localAddress")}
                    />
                  </label>
                  <label
                    className={labelClass}
                    style={{ color: "var(--muted-foreground)" }}
                  >
                    Permanent address
                    <input
                      maxLength={500}
                      value={profile.permanentAddress}
                      onChange={(event) =>
                        setField("permanentAddress", event.target.value)
                      }
                      className={inputClass}
                      style={fieldStyle}
                    />
                  </label>
                  <label
                    className={labelClass}
                    style={{ color: "var(--muted-foreground)" }}
                  >
                    Next of kin
                    <input
                      data-profile-field="nextOfKin"
                      maxLength={200}
                      value={profile.nextOfKin}
                      onChange={(event) => {
                        setInvalidFields(
                          (current) =>
                            new Set(
                              [...current].filter(
                                (field) => field !== "nextOfKin",
                              ),
                            ),
                        )
                        setField("nextOfKin", event.target.value)
                      }}
                      className={inputClass}
                      style={profileFieldStyle("nextOfKin")}
                    />
                  </label>
                  <label
                    className={labelClass}
                    style={{ color: "var(--muted-foreground)" }}
                  >
                    Next of kin phone
                    <input
                      data-profile-field="nextOfKinPhone"
                      maxLength={60}
                      value={profile.nextOfKinPhone}
                      onChange={(event) => {
                        setInvalidFields(
                          (current) =>
                            new Set(
                              [...current].filter(
                                (field) => field !== "nextOfKinPhone",
                              ),
                            ),
                        )
                        setField("nextOfKinPhone", event.target.value)
                      }}
                      className={inputClass}
                      style={profileFieldStyle("nextOfKinPhone")}
                    />
                  </label>
                  <label
                    className={`${labelClass} sm:col-span-2`}
                    style={{ color: "var(--muted-foreground)" }}
                  >
                    Emergency contact address
                    <input
                      data-profile-field="emergencyContactAddress"
                      maxLength={500}
                      value={profile.emergencyContactAddress}
                      onChange={(event) => {
                        setInvalidFields(
                          (current) =>
                            new Set(
                              [...current].filter(
                                (field) => field !== "emergencyContactAddress",
                              ),
                            ),
                        )
                        setField("emergencyContactAddress", event.target.value)
                      }}
                      className={inputClass}
                      style={profileFieldStyle("emergencyContactAddress")}
                    />
                  </label>
                </div>
              </section>

              <section
                className="rounded border p-4 sm:p-5"
                style={{
                  background: "var(--card)",
                  borderColor: "var(--border)",
                }}
              >
                <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
                  <h2
                    className="text-sm font-700"
                    style={{ color: "var(--foreground)" }}
                  >
                    Identification
                  </h2>
                  {editingSection !== "identification" && (
                    <button
                      type="button"
                      disabled={forcePersonalDetailsUpdate}
                      onClick={() => setEditingSection("identification")}
                      className="text-xs font-600"
                      style={{ color: "var(--primary)" }}
                    >
                      Update your identification
                    </button>
                  )}
                </div>
                <p
                  className="mb-4 text-sm"
                  style={{ color: "var(--muted-foreground)" }}
                >
                  {profile.passportNumber || profile.nationalIdNumber
                    ? "Identification details saved"
                    : "No identification details added yet"}
                </p>
                <div hidden={editingSection !== "identification"}>
                  <div className="grid gap-4 sm:grid-cols-2">
                    <label
                      className={labelClass}
                      style={{ color: "var(--muted-foreground)" }}
                    >
                      Passport number
                      <input
                        data-profile-field="passportNumber"
                        maxLength={30}
                        value={profile.passportNumber}
                        onChange={(event) => {
                          setInvalidFields(
                            (current) =>
                              new Set(
                                [...current].filter(
                                  (field) => field !== "passportNumber",
                                ),
                              ),
                          )
                          setField("passportNumber", event.target.value)
                        }}
                        className={inputClass}
                        style={profileFieldStyle("passportNumber")}
                      />
                    </label>
                    <label
                      className={labelClass}
                      style={{ color: "var(--muted-foreground)" }}
                    >
                      Passport expiry date
                      <input
                        data-profile-field="passportExpiry"
                        type="date"
                        value={profile.passportExpiry}
                        onChange={(event) => {
                          setInvalidFields(
                            (current) =>
                              new Set(
                                [...current].filter(
                                  (field) => field !== "passportExpiry",
                                ),
                              ),
                          )
                          setField("passportExpiry", event.target.value)
                        }}
                        className={inputClass}
                        style={profileFieldStyle("passportExpiry")}
                      />
                    </label>
                    <label
                      className={labelClass}
                      style={{ color: "var(--muted-foreground)" }}
                    >
                      National ID number
                      <input
                        data-profile-field="nationalIdNumber"
                        maxLength={40}
                        value={profile.nationalIdNumber}
                        onChange={(event) => {
                          setInvalidFields(
                            (current) =>
                              new Set(
                                [...current].filter(
                                  (field) => field !== "nationalIdNumber",
                                ),
                              ),
                          )
                          setField("nationalIdNumber", event.target.value)
                        }}
                        className={inputClass}
                        style={profileFieldStyle("nationalIdNumber")}
                      />
                    </label>
                    <label
                      className={labelClass}
                      style={{ color: "var(--muted-foreground)" }}
                    >
                      National ID expiry date
                      <input
                        data-profile-field="nationalIdExpiry"
                        type="date"
                        value={profile.nationalIdExpiry}
                        onChange={(event) => {
                          setInvalidFields(
                            (current) =>
                              new Set(
                                [...current].filter(
                                  (field) => field !== "nationalIdExpiry",
                                ),
                              ),
                          )
                          setField("nationalIdExpiry", event.target.value)
                        }}
                        className={inputClass}
                      />
                    </label>
                  </div>
                </div>
              </section>

              {([
                "academicQualifications",
                "professionalQualifications",
              ] as const).map((type) => (
                <section
                  key={type}
                  className="rounded border p-4 sm:p-5"
                  style={{
                    background: "var(--card)",
                    borderColor: "var(--border)",
                  }}
                >
                  <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
                    <h2
                      className="text-sm font-700"
                      style={{ color: "var(--foreground)" }}
                    >
                      {type === "academicQualifications"
                        ? "Academic qualifications"
                        : "Professional qualifications"}
                    </h2>
                    {editingSection === type ? (
                      <button
                        type="button"
                        onClick={() =>
                          setProfile((current) => ({
                            ...current,
                            [type]: [...current[type], emptyQualification()],
                          }))
                        }
                        className="rounded border px-3 py-1.5 text-xs font-600"
                        style={{
                          borderColor: "var(--border)",
                          color: "var(--foreground)",
                        }}
                      >
                        Add qualification
                      </button>
                    ) : (
                      <button
                        type="button"
                        disabled={forcePersonalDetailsUpdate}
                        onClick={() => setEditingSection(type)}
                        className="text-xs font-600"
                        style={{ color: "var(--primary)" }}
                      >
                        Update your{" "}
                        {type === "academicQualifications"
                          ? "academic qualifications"
                          : "professional qualifications"}
                      </button>
                    )}
                  </div>
                  {editingSection !== type && (
                    <p
                      className="mb-3 text-sm"
                      style={{ color: "var(--muted-foreground)" }}
                    >
                      {profile[type].filter((item) => item.qualification).length
                        ? `${profile[type].filter((item) => item.qualification).length} saved`
                        : "No qualifications added yet"}
                    </p>
                  )}
                  <div hidden={editingSection !== type} className="space-y-4">
                    {profile[type].map((qualification, index) => (
                      <div
                        key={`${type}-${index}`}
                        className="grid gap-3 border-t pt-4 sm:grid-cols-[1.2fr_1fr_120px_auto]"
                        style={{ borderColor: "var(--border)" }}
                      >
                        <label
                          className={labelClass}
                          style={{ color: "var(--muted-foreground)" }}
                        >
                          Qualification
                          <input
                            data-profile-field={`${type}-${index}-qualification`}
                            maxLength={200}
                            value={qualification.qualification}
                            onChange={(event) =>
                              updateQualification(
                                type,
                                index,
                                "qualification",
                                event.target.value,
                              )
                            }
                            className={inputClass}
                            style={profileFieldStyle(
                              `${type}-${index}-qualification`,
                            )}
                          />
                        </label>
                        <label
                          className={labelClass}
                          style={{ color: "var(--muted-foreground)" }}
                        >
                          Institution
                          <input
                            data-profile-field={`${type}-${index}-institution`}
                            maxLength={200}
                            value={qualification.institution}
                            onChange={(event) =>
                              updateQualification(
                                type,
                                index,
                                "institution",
                                event.target.value,
                              )
                            }
                            className={inputClass}
                            style={profileFieldStyle(
                              `${type}-${index}-institution`,
                            )}
                          />
                        </label>
                        <label
                          className={labelClass}
                          style={{ color: "var(--muted-foreground)" }}
                        >
                          Year
                          <input
                            data-profile-field={`${type}-${index}-year`}
                            type="number"
                            min={1900}
                            max={new Date().getFullYear()}
                            value={qualification.year}
                            onChange={(event) =>
                              updateQualification(
                                type,
                                index,
                                "year",
                                event.target.value,
                              )
                            }
                            className={inputClass}
                            style={profileFieldStyle(`${type}-${index}-year`)}
                          />
                        </label>
                        {profile[type].length > 2 && (
                          <button
                            type="button"
                            onClick={() =>
                              setProfile((current) => ({
                                ...current,
                                [type]: current[type].filter(
                                  (_, itemIndex) => itemIndex !== index,
                                ),
                              }))
                            }
                            className="self-end rounded border px-3 py-2 text-xs"
                            style={{
                              borderColor: "var(--border)",
                              color: "var(--muted-foreground)",
                            }}
                          >
                            Remove
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                </section>
              ))}

              <section
                className="rounded border p-4 sm:p-5"
                style={{
                  background: "var(--card)",
                  borderColor: "var(--border)",
                }}
              >
                <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h2
                      className="text-sm font-700"
                      style={{ color: "var(--foreground)" }}
                    >
                      Employment experience
                    </h2>
                    <p
                      className="mt-1 text-xs"
                      style={{ color: "var(--muted-foreground)" }}
                    >
                      Enter your most recent employment first.
                    </p>
                  </div>
                  {editingSection === "workExperience" ? (
                    <button
                      type="button"
                      onClick={() =>
                        setProfile((current) => ({
                          ...current,
                          workExperience: [
                            emptyExperience(),
                            ...current.workExperience,
                          ],
                        }))
                      }
                      className="rounded border px-3 py-1.5 text-xs font-600"
                      style={{
                        borderColor: "var(--border)",
                        color: "var(--foreground)",
                      }}
                    >
                      Add experience
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={forcePersonalDetailsUpdate}
                      onClick={() => setEditingSection("workExperience")}
                      className="text-xs font-600"
                      style={{ color: "var(--primary)" }}
                    >
                      Update your employment experience
                    </button>
                  )}
                </div>
                {editingSection !== "workExperience" && (
                  <p
                    className="mb-3 text-sm"
                    style={{ color: "var(--muted-foreground)" }}
                  >
                    {profile.workExperience.length
                      ? `${profile.workExperience.length} saved`
                      : "No employment experience added yet"}
                  </p>
                )}
                <div
                  hidden={editingSection !== "workExperience"}
                  className="space-y-4"
                >
                  {profile.workExperience.map((experience, index) => (
                    <div
                      key={`experience-${index}`}
                      className="grid gap-3 border-t pt-4 sm:grid-cols-2"
                      style={{ borderColor: "var(--border)" }}
                    >
                      <label
                        className={labelClass}
                        style={{ color: "var(--muted-foreground)" }}
                      >
                        {index === 0 ? "Most recent employer" : "Employer"}
                        <input
                          data-profile-field={`workExperience-${index}-employer`}
                          maxLength={200}
                          value={experience.employer}
                          onChange={(event) =>
                            updateExperience(
                              index,
                              "employer",
                              event.target.value,
                            )
                          }
                          className={inputClass}
                          style={profileFieldStyle(
                            `workExperience-${index}-employer`,
                          )}
                        />
                      </label>
                      <label
                        className={labelClass}
                        style={{ color: "var(--muted-foreground)" }}
                      >
                        Position
                        <input
                          data-profile-field={`workExperience-${index}-position`}
                          maxLength={150}
                          value={experience.position}
                          onChange={(event) =>
                            updateExperience(
                              index,
                              "position",
                              event.target.value,
                            )
                          }
                          className={inputClass}
                          style={profileFieldStyle(
                            `workExperience-${index}-position`,
                          )}
                        />
                      </label>
                      <label
                        className={labelClass}
                        style={{ color: "var(--muted-foreground)" }}
                      >
                        Location
                        <input
                          data-profile-field={`workExperience-${index}-location`}
                          maxLength={200}
                          value={experience.location}
                          onChange={(event) =>
                            updateExperience(
                              index,
                              "location",
                              event.target.value,
                            )
                          }
                          className={inputClass}
                          style={profileFieldStyle(
                            `workExperience-${index}-location`,
                          )}
                        />
                      </label>
                      <div className="grid grid-cols-2 gap-3">
                        <label
                          className={labelClass}
                          style={{ color: "var(--muted-foreground)" }}
                        >
                          Start date
                          <input
                            data-profile-field={`workExperience-${index}-startDate`}
                            type="date"
                            value={experience.startDate}
                            onChange={(event) =>
                              updateExperience(
                                index,
                                "startDate",
                                event.target.value,
                              )
                            }
                            className={inputClass}
                            style={profileFieldStyle(
                              `workExperience-${index}-startDate`,
                            )}
                          />
                        </label>
                        <label
                          className={labelClass}
                          style={{ color: "var(--muted-foreground)" }}
                        >
                          End date
                          <input
                            type="date"
                            value={experience.endDate}
                            onChange={(event) =>
                              updateExperience(
                                index,
                                "endDate",
                                event.target.value,
                              )
                            }
                            className={inputClass}
                            style={fieldStyle}
                          />
                        </label>
                      </div>
                      <label
                        className={`${labelClass} sm:col-span-2`}
                        style={{ color: "var(--muted-foreground)" }}
                      >
                        Responsibilities
                        <textarea
                          rows={2}
                          maxLength={2000}
                          value={experience.responsibilities}
                          onChange={(event) =>
                            updateExperience(
                              index,
                              "responsibilities",
                              event.target.value,
                            )
                          }
                          className={`${inputClass} resize-y`}
                          style={fieldStyle}
                        />
                      </label>
                      <button
                        type="button"
                        onClick={() =>
                          setProfile((current) => ({
                            ...current,
                            workExperience: current.workExperience.filter(
                              (_, itemIndex) => itemIndex !== index,
                            ),
                          }))
                        }
                        className="justify-self-start rounded border px-3 py-1.5 text-xs"
                        style={{
                          borderColor: "var(--border)",
                          color: "var(--muted-foreground)",
                        }}
                      >
                        Remove experience
                      </button>
                    </div>
                  ))}
                </div>
              </section>

              <section
                className="rounded border p-4 sm:p-5"
                style={{
                  background: "var(--card)",
                  borderColor: "var(--border)",
                }}
              >
                <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
                  <h2
                    className="text-sm font-700"
                    style={{ color: "var(--foreground)" }}
                  >
                    Languages and declarations
                  </h2>
                  {editingSection !== "languages" && (
                    <button
                      type="button"
                      disabled={forcePersonalDetailsUpdate}
                      onClick={() => setEditingSection("languages")}
                      className="text-xs font-600"
                      style={{ color: "var(--primary)" }}
                    >
                      Update your languages and declarations
                    </button>
                  )}
                </div>
                {editingSection !== "languages" && (
                  <p
                    className="mb-4 text-sm"
                    style={{ color: "var(--muted-foreground)" }}
                  >
                    {languagesText || "No languages recorded"}
                  </p>
                )}
                <div hidden={editingSection !== "languages"}>
                  <label
                    className={labelClass}
                    style={{ color: "var(--muted-foreground)" }}
                  >
                    Languages known
                    <input
                      value={languagesText}
                      onChange={(event) => setLanguagesText(event.target.value)}
                      className={inputClass}
                      style={fieldStyle}
                      placeholder="English, Luganda, Kiswahili"
                    />
                  </label>
                  <fieldset className="mt-5">
                    <legend
                      className="text-xs font-700 uppercase tracking-wider"
                      style={{ color: "var(--muted-foreground)" }}
                    >
                      Any criminal records?
                    </legend>
                    <div className="mt-2 flex gap-2">
                      {[false, true].map((value) => (
                        <button
                          key={String(value)}
                          type="button"
                          aria-pressed={profile.hasCriminalRecord === value}
                          onClick={() => setField("hasCriminalRecord", value)}
                          className="rounded border px-4 py-2 text-sm"
                          style={{
                            borderColor:
                              profile.hasCriminalRecord === value
                                ? "var(--primary)"
                                : "var(--border)",
                            color:
                              profile.hasCriminalRecord === value
                                ? "var(--primary)"
                                : "var(--muted-foreground)",
                          }}
                        >
                          {value ? "Yes" : "No"}
                        </button>
                      ))}
                    </div>
                  </fieldset>
                  {profile.hasCriminalRecord && (
                    <div className="mt-4 grid gap-4 sm:grid-cols-3">
                      <label
                        className={labelClass}
                        style={{ color: "var(--muted-foreground)" }}
                      >
                        Type of case
                        <input
                          data-profile-field="criminalCaseType"
                          maxLength={200}
                          value={profile.criminalCaseType}
                          onChange={(event) =>
                            setField("criminalCaseType", event.target.value)
                          }
                          className={inputClass}
                          style={profileFieldStyle("criminalCaseType")}
                        />
                      </label>
                      <label
                        className={labelClass}
                        style={{ color: "var(--muted-foreground)" }}
                      >
                        Year
                        <input
                          data-profile-field="criminalCaseYear"
                          type="number"
                          min={1900}
                          max={new Date().getFullYear()}
                          value={profile.criminalCaseYear}
                          onChange={(event) =>
                            setField(
                              "criminalCaseYear",
                              event.target.value
                                ? Number(event.target.value)
                                : "",
                            )
                          }
                          className={inputClass}
                          style={profileFieldStyle("criminalCaseYear")}
                        />
                      </label>
                      <label
                        className={labelClass}
                        style={{ color: "var(--muted-foreground)" }}
                      >
                        Current case status
                        <input
                          data-profile-field="criminalCaseStatus"
                          maxLength={200}
                          value={profile.criminalCaseStatus}
                          onChange={(event) =>
                            setField("criminalCaseStatus", event.target.value)
                          }
                          className={inputClass}
                          style={profileFieldStyle("criminalCaseStatus")}
                        />
                      </label>
                    </div>
                  )}
                </div>
              </section>

              <div className="flex flex-wrap items-center justify-between gap-3">
                <button
                  type="button"
                  onClick={() => setShowDocuments((visible) => !visible)}
                  className="rounded border px-4 py-2.5 text-sm font-600"
                  style={{
                    borderColor: "var(--border)",
                    color: "var(--foreground)",
                  }}
                >
                  {showDocuments
                    ? "Hide personal documents"
                    : "Update personal documents"}
                </button>
                {editingSection && (
                  <button
                    type="submit"
                    disabled={saving}
                    className="rounded px-5 py-2.5 text-sm font-600 disabled:opacity-50"
                    style={{
                      background: "var(--primary)",
                      color: "var(--primary-foreground)",
                    }}
                  >
                    {saving
                      ? "Saving…"
                      : `Save ${
                          editingSection === "personal"
                            ? "personal details"
                            : editingSection === "identification"
                              ? "identification"
                              : editingSection === "academicQualifications"
                                ? "academic qualifications"
                                : editingSection ===
                                    "professionalQualifications"
                                  ? "professional qualifications"
                                  : editingSection === "workExperience"
                                    ? "employment experience"
                                    : "languages and declarations"
                        }`}
                  </button>
                )}
                {savedPersonalDetailsComplete &&
                  editingSection === null && (
                    <button
                      type="button"
                      onClick={() => onPersonalDetailsComplete?.(true)}
                      className="rounded border px-5 py-2.5 text-sm font-600"
                      style={{
                        borderColor: "var(--border)",
                        color: "var(--primary)",
                      }}
                    >
                      Return to workspace
                    </button>
                  )}
              </div>
            </form>

            {showDocuments && (
              <section
                className="rounded border p-4 sm:p-5"
                style={{
                  background: "var(--card)",
                  borderColor: "var(--border)",
                }}
              >
                <h2
                  className="mb-4 text-sm font-700"
                  style={{ color: "var(--foreground)" }}
                >
                  Personal documents
                </h2>
                <form
                  onSubmit={uploadDocument}
                  className="grid gap-3 sm:grid-cols-[1fr_1.5fr_auto] sm:items-end"
                >
                  <label
                    className={labelClass}
                    style={{ color: "var(--muted-foreground)" }}
                  >
                    Document type
                    <select
                      value={documentType}
                      onChange={(event) =>
                        setDocumentType(
                          event.target.value as typeof documentType,
                        )
                      }
                      className={inputClass}
                      style={fieldStyle}
                    >
                      {documentTypeOptions.map(([value, label]) => (
                        <option key={value} value={value}>
                          {label}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label
                    className={labelClass}
                    style={{ color: "var(--muted-foreground)" }}
                  >
                    Select file
                    <input
                      required
                      name="personal-document"
                      type="file"
                      accept=".pdf,.jpg,.jpeg,.png,.webp,application/pdf,image/jpeg,image/png,image/webp"
                      className={`${inputClass} file:mr-3 file:rounded file:border-0 file:px-3 file:py-1`}
                      style={fieldStyle}
                    />
                  </label>
                  <button
                    type="submit"
                    disabled={uploading}
                    className="rounded px-4 py-2.5 text-sm font-600 disabled:opacity-50"
                    style={{
                      background: "var(--primary)",
                      color: "var(--primary-foreground)",
                    }}
                  >
                    {uploading ? "Uploading…" : "Upload"}
                  </button>
                </form>
                <div
                  className="mt-4 divide-y"
                  style={{ borderColor: "var(--border)" }}
                >
                  {documents.map((document) => (
                    <div
                      key={document.id}
                      className="flex flex-wrap items-center justify-between gap-3 py-3"
                    >
                      <div className="min-w-0">
                        <div
                          className="truncate text-sm font-600"
                          style={{ color: "var(--foreground)" }}
                        >
                          {document.file_name}
                        </div>
                        <div
                          className="mt-0.5 text-xs"
                          style={{ color: "var(--muted-foreground)" }}
                        >
                          {documentTypeOptions.find(
                            ([value]) => value === document.document_type,
                          )?.[1] ?? document.document_type}{" "}
                          · {(document.file_size / 1024 / 1024).toFixed(2)} MB
                        </div>
                      </div>
                      <div className="flex gap-2">
                        <a
                          href={`/api/workspace/staff/documents/${encodeURIComponent(document.id)}`}
                          className="rounded border px-3 py-1.5 text-xs font-600"
                          style={{
                            borderColor: "var(--border)",
                            color: "var(--foreground)",
                          }}
                        >
                          Download
                        </a>
                        <button
                          type="button"
                          onClick={() => void deleteDocument(document)}
                          className="rounded border px-3 py-1.5 text-xs"
                          style={{ borderColor: "#ef444440", color: "#ef4444" }}
                        >
                          Delete
                        </button>
                      </div>
                    </div>
                  ))}
                  {!documents.length && (
                    <p
                      className="py-5 text-center text-sm"
                      style={{ color: "var(--muted-foreground)" }}
                    >
                      No personal documents uploaded.
                    </p>
                  )}
                </div>
              </section>
            )}

            <section
              className="rounded border p-4 sm:p-5"
              style={{
                background: "var(--card)",
                borderColor: "var(--border)",
              }}
            >
              <h2
                className="mb-3 text-sm font-700"
                style={{ color: "var(--foreground)" }}
              >
                My payslips
              </h2>
              <div
                className="divide-y"
                style={{ borderColor: "var(--border)" }}
              >
                {payslips.map((payslip) => (
                  <div
                    key={payslip.id}
                    className="flex flex-wrap items-center justify-between gap-3 py-3"
                  >
                    <div>
                      <div
                        className="text-sm font-600"
                        style={{ color: "var(--foreground)" }}
                      >
                        {new Date(
                          `${payslip.pay_period}T00:00:00`,
                        ).toLocaleDateString("en-GB", {
                          month: "long",
                          year: "numeric",
                        })}
                      </div>
                      <div
                        className="mt-0.5 text-xs"
                        style={{ color: "var(--muted-foreground)" }}
                      >
                        Net pay UGX{" "}
                        {Number(payslip.net_amount).toLocaleString("en-UG", {
                          minimumFractionDigits: 2,
                        })}{" "}
                        · paid{" "}
                        {new Date(
                          `${payslip.payment_date}T00:00:00`,
                        ).toLocaleDateString("en-GB")}
                      </div>
                    </div>
                    <a
                      href={payslip.payslipUrl}
                      className="rounded border px-3 py-1.5 text-xs font-600"
                      style={{
                        borderColor: "var(--border)",
                        color: "var(--foreground)",
                      }}
                    >
                      Download payslip
                    </a>
                  </div>
                ))}
                {!payslips.length && (
                  <p
                    className="py-5 text-sm"
                    style={{ color: "var(--muted-foreground)" }}
                  >
                    No payslips available yet.
                  </p>
                )}
              </div>
            </section>
          </>
        )}
      </div>
    </div>
  )
}

import { useEffect, useMemo, useState, type FormEvent } from "react";
import { Pencil, Plus, Search, X } from "lucide-react";
import { matchesSearch } from "@/lib/search";

type PassportStatus = "available" | "with_agent" | "withdrawn" | "transferred";
type PassportRecord = {
  id: string;
  candidate_id: string;
  tracking_number: number;
  passport_number: string;
  issue_date: string | null;
  expiry_date: string | null;
  passport_status: PassportStatus;
  storage_branch: string;
  storage_location: string;
  storage_location_id: string | null;
  withdrawn_at: string | null;
  withdrawal_requested_by: string;
  transferred_at: string | null;
  transfer_destination: string;
  inquiry_id: string | null;
  status_changed_at: string;
  candidate_name: string;
  file_number: string;
  agent_name: string;
  company_name: string;
};
type StorageLocation = {
  id: string;
  branchId: string;
  branchName: string;
  name: string;
};
type WithdrawalRequest = {
  id: string;
  passport_id: string;
  candidate_id: string;
  requested_by: string;
  reason: string;
  status: "pending_approval" | "pending_initiation" | "rejected" | "completed";
  created_at: string;
  approved_at: string | null;
  released_at: string | null;
  decision_comment: string;
};
type StatusForm = {
  status: PassportStatus;
  storageLocationId: string;
  transferredAt: string;
  transferDestination: string;
};

const statuses: { value: PassportStatus; label: string }[] = [
  { value: "available", label: "Available" },
  { value: "with_agent", label: "With Agent" },
  { value: "withdrawn", label: "Withdrawn" },
  { value: "transferred", label: "Transferred" },
];
const statusColor: Record<PassportStatus, string> = { available: "#168358", with_agent: "#2878a8", withdrawn: "#b7791f", transferred: "#7653a6" };
const fieldStyle = { background: "var(--secondary)", borderColor: "var(--border)", color: "var(--foreground)" };
const localDate = () => {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
};
const companyInitials = (companyName: string) => {
  const words = companyName.toLocaleUpperCase().replace(/[^A-Z0-9]+/g, " ").trim().split(/\s+/).filter(Boolean);
  return (words.length > 1 ? words.slice(0, 3).map((word) => word[0]).join("") : (words[0] ?? "ORG").slice(0, 3)) || "ORG";
};
const passportId = (companyName: string, trackingNumber: number) => {
  const groupNumber = 1 + Math.floor((trackingNumber - 1) / 10);
  return `${companyInitials(companyName)} ${String(groupNumber).padStart(3, "0")}-${String(trackingNumber).padStart(3, "0")}`;
};

export default function PassportCustodyWorkspace({ companyId, companyName }: { companyId: string; companyName: string }) {
  const [records, setRecords] = useState<PassportRecord[]>([]);
  const [storageLocations, setStorageLocations] = useState<StorageLocation[]>([]);
  const [withdrawalRequests, setWithdrawalRequests] = useState<WithdrawalRequest[]>([]);
  const [canEdit, setCanEdit] = useState(false);
  const [canRegisterCustody, setCanRegisterCustody] = useState(false);
  const [canRequestWithdrawal, setCanRequestWithdrawal] = useState(false);
  const [canApproveWithdrawal, setCanApproveWithdrawal] = useState(false);
  const [canInitiateWithdrawal, setCanInitiateWithdrawal] = useState(false);
  const [workflowConfigured, setWorkflowConfigured] = useState(false);
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [editingRecord, setEditingRecord] = useState<PassportRecord | null>(null);
  const [form, setForm] = useState<StatusForm>({ status: "available", storageLocationId: "", transferredAt: "", transferDestination: "" });
  const [showRegisterModal, setShowRegisterModal] = useState(false);
  const [candidateSearch, setCandidateSearch] = useState("");
  const [matchingCandidates, setMatchingCandidates] = useState<Array<{
    id: string;
    firstName: string;
    lastName: string;
    fileNumber: string;
    passportNumber: string;
    passportStatus: string;
    agentName: string;
  }>>([]);
  const [candidateSearchLoading, setCandidateSearchLoading] = useState(false);
  const [candidateSearchError, setCandidateSearchError] = useState("");
  const [selectedCandidateId, setSelectedCandidateId] = useState("");
  const [registerLocationId, setRegisterLocationId] = useState("");
  const [actionRequest, setActionRequest] = useState<WithdrawalRequest | null>(null);
  const [actionKind, setActionKind] = useState<"approve" | "reject" | "initiate" | null>(null);
  const [actionComment, setActionComment] = useState("");
  const [requestingRecord, setRequestingRecord] = useState<PassportRecord | null>(null);
  const [withdrawalReason, setWithdrawalReason] = useState("");
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      setLoading(true);
      setError("");
      try {
        const [response, locationsResponse] = await Promise.all([
          fetch(`/api/passport-custody?companyId=${encodeURIComponent(companyId)}`, { cache: "no-store" }),
          fetch(`/api/passport-custody/locations?companyId=${encodeURIComponent(companyId)}`, { cache: "no-store" }),
        ]);
        const payload = await response.json() as {
          passports?: PassportRecord[];
          withdrawalRequests?: WithdrawalRequest[];
          workflowConfigured?: boolean;
          permissions?: {
            canEdit?: boolean;
            canRegisterCustody?: boolean;
            canRequestWithdrawal?: boolean;
            canApproveWithdrawal?: boolean;
            canInitiateWithdrawal?: boolean;
          };
          error?: string;
        };
        const locationsPayload = await locationsResponse.json() as { locations?: StorageLocation[]; error?: string };
        if (!response.ok) throw new Error(payload.error ?? "Unable to load passport custody.");
        if (!locationsResponse.ok) throw new Error(locationsPayload.error ?? "Unable to load passport storage locations.");
        if (cancelled) return;
        setRecords(payload.passports ?? []);
        setWithdrawalRequests(payload.withdrawalRequests ?? []);
        setWorkflowConfigured(Boolean(payload.workflowConfigured));
        setStorageLocations(locationsPayload.locations ?? []);
        setCanEdit(Boolean(payload.permissions?.canEdit));
        setCanRegisterCustody(Boolean(payload.permissions?.canRegisterCustody));
        setCanRequestWithdrawal(Boolean(payload.permissions?.canRequestWithdrawal));
        setCanApproveWithdrawal(Boolean(payload.permissions?.canApproveWithdrawal));
        setCanInitiateWithdrawal(Boolean(payload.permissions?.canInitiateWithdrawal));
      } catch (loadError) {
        if (!cancelled) setError(loadError instanceof Error ? loadError.message : "Unable to load passport custody.");
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    void load();
    return () => { cancelled = true; };
  }, [companyId, reloadKey]);

  useEffect(() => {
    if (!showRegisterModal || candidateSearch.trim().length < 2) {
      setMatchingCandidates([]);
      setCandidateSearchError("");
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      setCandidateSearchLoading(true);
      setCandidateSearchError("");
      try {
        const response = await fetch(`/api/passport-custody/candidates?companyId=${encodeURIComponent(companyId)}&search=${encodeURIComponent(candidateSearch.trim())}`, { cache: "no-store" });
        const payload = await response.json() as { candidates?: typeof matchingCandidates; error?: string };
        if (!response.ok) throw new Error(payload.error ?? "Unable to search candidates.");
        if (!cancelled) setMatchingCandidates(payload.candidates ?? []);
      } catch (searchError) {
        if (!cancelled) setCandidateSearchError(searchError instanceof Error ? searchError.message : "Unable to search candidates.");
      } finally {
        if (!cancelled) setCandidateSearchLoading(false);
      }
    }, 250);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [candidateSearch, companyId, showRegisterModal]);

  const filtered = useMemo(() => records.filter((record) => {
    const id = passportId(companyName, record.tracking_number);
    return matchesSearch(search, id, record.candidate_name, record.file_number, record.passport_number, record.agent_name, record.storage_branch, record.storage_location, record.passport_status);
  }), [companyName, search, records]);
  const counts = {
    available: records.filter((record) => record.passport_status === "available").length,
    withdrawn: records.filter((record) => record.passport_status === "withdrawn").length,
    transferred: records.filter((record) => record.passport_status === "transferred").length,
    withAgent: records.filter((record) => record.passport_status === "with_agent").length,
  };
  const restorationTime = editingRecord
    ? Date.parse(editingRecord.status_changed_at) + 30 * 24 * 60 * 60 * 1000
    : 0;
  const restorationDaysRemaining = Math.max(0, Math.ceil((restorationTime - Date.now()) / (24 * 60 * 60 * 1000)));
  const restorationBlocked = Boolean(
    editingRecord
    && ["withdrawn", "transferred"].includes(editingRecord.passport_status)
    && form.status === "available"
    && restorationTime > Date.now(),
  );
  const canRestore = (record: PassportRecord) =>
    ["withdrawn", "transferred"].includes(record.passport_status)
    && Date.parse(record.status_changed_at) + 30 * 24 * 60 * 60 * 1000 <= Date.now();

  const openStatusEditor = (record: PassportRecord, nextStatus: PassportStatus = ["withdrawn", "transferred"].includes(record.passport_status) ? "available" : record.passport_status) => {
    setEditingRecord(record);
    setForm({
      status: nextStatus,
      storageLocationId: record.storage_location_id ?? "",
      transferredAt: record.transferred_at ?? localDate(),
      transferDestination: record.transfer_destination,
    });
    setError("");
  };

  const saveStatus = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!editingRecord) return;
    setSaving(true);
    setError("");
    try {
      const response = await fetch(`/api/passport-custody/${encodeURIComponent(editingRecord.id)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...form, companyId }),
      });
      const payload = await response.json() as { error?: string };
      if (!response.ok) throw new Error(payload.error ?? "Unable to update passport status.");
      setEditingRecord(null);
      setReloadKey((key) => key + 1);
      setNotice("Passport status updated.");
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : "Unable to update passport status.");
    } finally {
      setSaving(false);
    }
  };

  const registerCandidate = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!selectedCandidateId || !registerLocationId) return;
    setSaving(true);
    setError("");
    setNotice("");
    try {
      const response = await fetch("/api/passport-custody/candidates", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ companyId, candidateId: selectedCandidateId, storageLocationId: registerLocationId }),
      });
      const payload = await response.json() as { trackingNumber?: number; error?: string };
      if (!response.ok) throw new Error(payload.error ?? "Unable to register this passport into custody.");
      const candidate = matchingCandidates.find((item) => item.id === selectedCandidateId);
      setShowRegisterModal(false);
      setCandidateSearch("");
      setMatchingCandidates([]);
      setSelectedCandidateId("");
      setRegisterLocationId("");
      if (typeof payload.trackingNumber === "number") {
        setNotice(`${candidate ? `${candidate.firstName} ${candidate.lastName}` : "Candidate"} added to custody as ${passportId(companyName, payload.trackingNumber)}.`);
      }
      setReloadKey((key) => key + 1);
    } catch (registerError) {
      setError(registerError instanceof Error ? registerError.message : "Unable to register this passport into custody.");
    } finally {
      setSaving(false);
    }
  };

  const requestWithdrawal = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!requestingRecord) return;
    setSaving(true);
    setError("");
    try {
      const response = await fetch("/api/passport-custody/withdrawals", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          companyId,
          action: "request",
          passportId: requestingRecord.id,
          reason: withdrawalReason,
        }),
      });
      const payload = await response.json() as { error?: string };
      if (!response.ok) throw new Error(payload.error ?? "Unable to submit the withdrawal request.");
      setRequestingRecord(null);
      setWithdrawalReason("");
      setNotice("Withdrawal request submitted for approval.");
      setReloadKey((key) => key + 1);
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Unable to submit the withdrawal request.");
    } finally {
      setSaving(false);
    }
  };

  const performWithdrawalAction = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!actionRequest || !actionKind) return;
    setSaving(true);
    setError("");
    try {
      const response = await fetch("/api/passport-custody/withdrawals", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          companyId,
          action: actionKind,
          requestId: actionRequest.id,
          comment: actionComment,
        }),
      });
      const payload = await response.json() as { error?: string };
      if (!response.ok) throw new Error(payload.error ?? "Unable to update the withdrawal request.");
      setActionRequest(null);
      setActionKind(null);
      setActionComment("");
      setNotice(actionKind === "approve"
        ? "Withdrawal request approved."
        : actionKind === "reject"
          ? "Withdrawal request rejected."
          : "Passport withdrawal initiated.");
      setReloadKey((key) => key + 1);
    } catch (actionError) {
      setError(actionError instanceof Error ? actionError.message : "Unable to update the withdrawal request.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className="flex min-h-full flex-col" aria-labelledby="passport-custody-title">
      <header className="flex flex-wrap items-center justify-between gap-4 border-b px-6 py-4" style={{ borderColor: "var(--border)" }}>
        <div><h1 id="passport-custody-title" className="text-xl font-700" style={{ color: "var(--foreground)" }}>Passport Custody</h1><p className="mt-1 text-sm" style={{ color: "var(--muted-foreground)" }}>Tracking, storage, withdrawals, and transfers</p></div>
        <button type="button" disabled={!canRegisterCustody} onClick={() => { setShowRegisterModal(true); setError(""); setNotice(""); }} className="inline-flex items-center gap-2 border px-3 py-2 text-sm font-600 disabled:cursor-not-allowed disabled:opacity-50" style={{ borderColor: "var(--border)", color: "var(--foreground)" }}><Plus size={16} aria-hidden="true" />Register candidate</button>
      </header>

      <div className="grid grid-cols-2 border-b sm:grid-cols-4" style={{ borderColor: "var(--border)" }}>
        {[
          { label: "Total passports in custody", value: counts.available, color: "#168358" },
          { label: "Total withdrawals", value: counts.withdrawn, color: "#b7791f" },
          { label: "Transferred passports", value: counts.transferred, color: "#7653a6" },
          { label: "Passports with agents", value: counts.withAgent, color: "#2878a8" },
        ].map((metric) => <div key={metric.label} className="border-b px-5 py-4 last:border-0 sm:border-b-0 sm:border-r" style={{ borderColor: "var(--border)" }}><div className="mono text-lg font-700" style={{ color: metric.color }}>{loading ? "—" : metric.value}</div><div className="mt-1 text-xs" style={{ color: "var(--muted-foreground)" }}>{metric.label}</div></div>)}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 border-b px-6 py-3" style={{ borderColor: "var(--border)", background: "var(--card)" }}>
        <label className="flex w-full max-w-lg items-center gap-2 border px-3" style={{ background: "var(--secondary)", borderColor: "var(--border)" }}><Search size={15} aria-hidden="true" style={{ color: "var(--muted-foreground)" }} /><input aria-label="Search passports" placeholder="Search passport ID, holder, passport, or agent" value={search} onChange={(event) => setSearch(event.target.value)} className="min-w-0 flex-1 bg-transparent py-2 text-sm outline-none" style={{ color: "var(--foreground)" }} /></label>
        <span className="text-xs" style={{ color: "var(--muted-foreground)" }}>{filtered.length} passports</span>
      </div>

      {error && <div role="alert" className="mx-6 mt-4 border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-400">{error}</div>}
      {notice && <div role="status" className="mx-6 mt-4 border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 text-sm text-emerald-600">{notice}</div>}
      {!workflowConfigured && <div className="mx-6 mt-4 border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-sm text-amber-700">Passport withdrawal is not configured yet. A Chairman or authorized administrator must set the request, approval, and initiation roles in Settings → Passport Custody.</div>}
      <div className="flex min-h-0 flex-1 p-6" style={{ minHeight: "20rem" }}>
        <div className="app-table-scroll min-h-0 flex-1 border" style={{ borderColor: "var(--border)", background: "var(--card)" }}>
          <table className="w-full min-w-220 text-sm">
            <thead><tr className="border-b text-left" style={{ borderColor: "var(--border)" }}>{["Passport ID", "Holder's name", "Passport number", "Agent", "Storage location", "Status", "Actions"].map((heading) => <th key={heading} className="whitespace-nowrap px-3 py-3 text-xs font-700 uppercase tracking-wide" style={{ color: "var(--muted-foreground)" }}>{heading}</th>)}</tr></thead>
            <tbody>
              {loading && <tr><td colSpan={7} className="px-4 py-10 text-center text-sm" style={{ color: "var(--muted-foreground)" }}>Loading passport records…</td></tr>}
              {!loading && !error && filtered.length === 0 && <tr><td colSpan={7} className="px-4 py-10 text-center text-sm" style={{ color: "var(--muted-foreground)" }}>{records.length ? "No passports match this search." : "No passports registered yet. Add passport details when registering a candidate."}</td></tr>}
              {!loading && filtered.map((record) => <tr key={record.id} className="border-b last:border-0" style={{ borderColor: "var(--border)" }}>
                <td className="whitespace-nowrap px-3 py-3 mono text-xs font-700" style={{ color: "var(--primary)" }}>{passportId(companyName, record.tracking_number)}</td>
                <td className="whitespace-nowrap px-3 py-3"><div className="text-xs font-600" style={{ color: "var(--foreground)" }}>{record.candidate_name}</div>{record.inquiry_id && <span className="mt-1 inline-block rounded border px-1.5 py-0.5 text-[10px]" style={{ borderColor: "var(--border)", color: "var(--muted-foreground)" }}>Inquiry linked</span>}</td>
                <td className="whitespace-nowrap px-3 py-3 mono text-xs" style={{ color: "var(--foreground)" }}>{record.passport_number}</td>
                <td className="whitespace-nowrap px-3 py-3 text-xs" style={{ color: "var(--foreground)" }}>{record.agent_name || "—"}</td>
                <td className="whitespace-nowrap px-3 py-3 text-xs" style={{ color: "var(--muted-foreground)" }}>{record.passport_status === "available" ? `Locker - ${record.storage_branch}${record.storage_location ? ` · ${record.storage_location}` : ""}` : record.passport_status === "with_agent" ? `With ${record.agent_name || "agent"}` : record.passport_status === "withdrawn" ? `Withdrawn ${record.withdrawn_at ?? ""}` : `Transferred to ${record.transfer_destination}`}</td>
                <td className="whitespace-nowrap px-3 py-3"><div className="flex items-center gap-2">{record.passport_status === "withdrawn" ? <span className="text-xs font-600" style={{ color: statusColor.withdrawn }}>Withdrawn</span> : <select aria-label={`Status for ${record.candidate_name}`} disabled={!canEdit} value={record.passport_status} onChange={(event) => openStatusEditor(record, event.target.value as PassportStatus)} className="border px-2 py-1 text-xs disabled:cursor-not-allowed disabled:opacity-70" style={fieldStyle}>{statuses.filter((status) => status.value !== "withdrawn").map((status) => <option key={status.value} value={status.value}>{status.label}</option>)}</select>}{canEdit && (record.passport_status !== "withdrawn" || canRestore(record)) && <button type="button" aria-label={`Edit ${record.candidate_name} passport status`} title="Edit passport status details" onClick={() => openStatusEditor(record)} className="p-1.5" style={{ color: statusColor[record.passport_status] }}><Pencil size={14} aria-hidden="true" /></button>}</div></td>
                <td className="whitespace-nowrap px-3 py-3"><div className="flex items-center gap-2">{canRequestWithdrawal && record.passport_status === "available" && <button type="button" onClick={() => { setRequestingRecord(record); setWithdrawalReason(""); setError(""); }} className="border px-2 py-1 text-xs font-600" style={{ borderColor: "var(--border)", color: "var(--foreground)" }}>Request withdrawal</button>}{!canRequestWithdrawal || record.passport_status !== "available" ? <span className="text-xs" style={{ color: "var(--muted-foreground)" }}>—</span> : null}</div></td>
              </tr>)}
            </tbody>
          </table>
        </div>
      </div>

      {editingRecord && <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4" onMouseDown={(event) => { if (event.target === event.currentTarget) setEditingRecord(null); }}>
        <form onSubmit={saveStatus} className="max-h-[90dvh] w-full max-w-lg overflow-y-auto border p-6" style={{ background: "var(--card)", borderColor: "var(--border)" }}>
          <div className="mb-5 flex items-start justify-between"><div><h2 className="text-lg font-700" style={{ color: "var(--foreground)" }}>Update passport status</h2><p className="mt-1 text-sm" style={{ color: "var(--muted-foreground)" }}>{editingRecord.candidate_name} · {editingRecord.passport_number}</p></div><button type="button" onClick={() => setEditingRecord(null)} aria-label="Close status form" className="p-1" style={{ color: "var(--muted-foreground)" }}><X size={18} aria-hidden="true" /></button></div>
          <label className="block text-xs font-700 uppercase tracking-wider" style={{ color: "var(--muted-foreground)" }}>Status<select value={form.status} onChange={(event) => setForm((current) => ({ ...current, status: event.target.value as PassportStatus }))} className="mt-1 w-full border px-3 py-2 text-sm font-normal normal-case tracking-normal outline-none" style={fieldStyle}>{statuses.filter((status) => status.value !== "withdrawn" && (!editingRecord || !["withdrawn", "transferred"].includes(editingRecord.passport_status) || status.value === "available")).map((status) => <option key={status.value} value={status.value} disabled={status.value === "available" && Boolean(editingRecord && ["withdrawn", "transferred"].includes(editingRecord.passport_status) && restorationTime > Date.now())}>{status.label}</option>)}</select></label>
          {restorationBlocked && <p role="status" className="mt-3 border border-amber-500/30 bg-amber-500/10 p-3 text-sm text-amber-700">This passport can be restored to Available after the 30-day window. {restorationDaysRemaining} {restorationDaysRemaining === 1 ? "day" : "days"} remain.</p>}
          {form.status === "available" && <label className="mt-4 block text-xs font-700 uppercase tracking-wider" style={{ color: "var(--muted-foreground)" }}>Branch locker / storage location<select required value={form.storageLocationId} onChange={(event) => setForm((current) => ({ ...current, storageLocationId: event.target.value }))} className="mt-1 w-full border px-3 py-2 text-sm font-normal normal-case tracking-normal outline-none" style={fieldStyle}><option value="">Select an active location</option>{storageLocations.map((location) => <option key={location.id} value={location.id}>{location.branchName} · {location.name}</option>)}</select>{storageLocations.length === 0 && <span className="mt-1 block text-xs text-amber-600">No active locations are configured. Ask a settings manager to add one.</span>}</label>}
          {form.status === "with_agent" && <p className="mt-4 border p-3 text-sm" style={{ borderColor: "var(--border)", color: "var(--muted-foreground)" }}>Assigned agent: <strong style={{ color: "var(--foreground)" }}>{editingRecord.agent_name || "No agent assigned"}</strong></p>}
          {form.status === "transferred" && <div className="mt-4 grid gap-4 sm:grid-cols-2"><label className="block text-xs font-700 uppercase tracking-wider" style={{ color: "var(--muted-foreground)" }}>Transfer date<input required type="date" max={localDate()} value={form.transferredAt} onChange={(event) => setForm((current) => ({ ...current, transferredAt: event.target.value }))} className="mt-1 w-full border px-3 py-2 text-sm font-normal normal-case tracking-normal outline-none" style={fieldStyle} /></label><label className="block text-xs font-700 uppercase tracking-wider" style={{ color: "var(--muted-foreground)" }}>Transferred to<input required maxLength={300} value={form.transferDestination} onChange={(event) => setForm((current) => ({ ...current, transferDestination: event.target.value }))} placeholder="Person, company, or authority" className="mt-1 w-full border px-3 py-2 text-sm font-normal normal-case tracking-normal outline-none" style={fieldStyle} /></label></div>}
          <div className="mt-6 flex gap-3"><button type="submit" disabled={saving || restorationBlocked || (form.status === "available" && !form.storageLocationId)} className="flex-1 py-2 text-sm font-600 disabled:opacity-50" style={{ background: "var(--primary)", color: "var(--primary-foreground)" }}>{saving ? "Saving…" : "Save status"}</button><button type="button" onClick={() => setEditingRecord(null)} className="flex-1 border py-2 text-sm" style={{ borderColor: "var(--border)", color: "var(--muted-foreground)" }}>Cancel</button></div>
        </form>
      </div>}

      {withdrawalRequests.length > 0 && <section className="mx-6 mb-6 border" style={{ borderColor: "var(--border)", background: "var(--card)" }}>
        <div className="border-b px-4 py-3" style={{ borderColor: "var(--border)" }}>
          <h2 className="font-700" style={{ color: "var(--foreground)" }}>Passport withdrawal workflow</h2>
          <p className="mt-1 text-xs" style={{ color: "var(--muted-foreground)" }}>Requests move through approval and initiation before the passport is marked withdrawn.</p>
        </div>
        <div className="divide-y" style={{ borderColor: "var(--border)" }}>
          {withdrawalRequests.map((withdrawal) => {
            const record = records.find((item) => item.id === withdrawal.passport_id);
            const statusLabel = withdrawal.status === "pending_approval" ? "Waiting for approval"
              : withdrawal.status === "pending_initiation" ? "Approved · waiting for initiation"
                : withdrawal.status === "completed" ? "Withdrawn"
                  : "Rejected";
            return (
              <div key={withdrawal.id} className="flex flex-wrap items-start justify-between gap-4 p-4">
                <div className="min-w-0 flex-1">
                  <div className="text-sm font-600" style={{ color: "var(--foreground)" }}>{record?.candidate_name ?? "Candidate"} · {record?.passport_number ?? "Passport"}</div>
                  <div className="mt-1 text-xs" style={{ color: "var(--muted-foreground)" }}>{statusLabel} · requested {new Date(withdrawal.created_at).toLocaleString()}</div>
                  <p className="mt-2 whitespace-pre-wrap text-sm" style={{ color: "var(--foreground)" }}>{withdrawal.reason}</p>
                  {withdrawal.decision_comment && <p className="mt-2 text-xs" style={{ color: "var(--muted-foreground)" }}>Latest comment: {withdrawal.decision_comment}</p>}
                </div>
                <div className="flex flex-wrap gap-2">
                  {canApproveWithdrawal && withdrawal.status === "pending_approval" && <>
                    <button type="button" onClick={() => { setActionRequest(withdrawal); setActionKind("approve"); setActionComment(""); }} className="border px-3 py-1.5 text-xs font-600" style={{ borderColor: "var(--border)", color: "#168358" }}>Approve</button>
                    <button type="button" onClick={() => { setActionRequest(withdrawal); setActionKind("reject"); setActionComment(""); }} className="border px-3 py-1.5 text-xs font-600" style={{ borderColor: "var(--border)", color: "#b91c1c" }}>Reject</button>
                  </>}
                  {canInitiateWithdrawal && withdrawal.status === "pending_initiation" && <button type="button" onClick={() => { setActionRequest(withdrawal); setActionKind("initiate"); setActionComment(""); }} className="border px-3 py-1.5 text-xs font-600" style={{ borderColor: "var(--border)", color: "var(--primary)" }}>Initiate withdrawal</button>}
                </div>
              </div>
            );
          })}
        </div>
      </section>}

      {showRegisterModal && <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4" onMouseDown={(event) => { if (event.target === event.currentTarget) setShowRegisterModal(false); }}>
        <form onSubmit={registerCandidate} className="max-h-[90dvh] w-full max-w-xl overflow-y-auto border p-6" style={{ background: "var(--card)", borderColor: "var(--border)" }}>
          <div className="mb-5 flex items-start justify-between">
            <div><h2 className="text-lg font-700" style={{ color: "var(--foreground)" }}>Register passport into custody</h2><p className="mt-1 text-sm" style={{ color: "var(--muted-foreground)" }}>Find a candidate whose passport is not currently held by the company, then choose its locker.</p></div>
            <button type="button" onClick={() => setShowRegisterModal(false)} aria-label="Close custody registration" className="p-1" style={{ color: "var(--muted-foreground)" }}><X size={18} aria-hidden="true" /></button>
          </div>
          <label className="block text-xs font-700 uppercase tracking-wide" style={{ color: "var(--muted-foreground)" }}>
            Search candidate
            <input autoFocus value={candidateSearch} onChange={(event) => { setCandidateSearch(event.target.value); setSelectedCandidateId(""); }} placeholder="Type at least two characters of a name" className="mt-1 w-full border px-3 py-2 text-sm font-normal normal-case tracking-normal" style={fieldStyle} />
          </label>
          {candidateSearchError && <p role="alert" className="mt-2 text-sm text-red-500">{candidateSearchError}</p>}
          {candidateSearchLoading && <p className="mt-2 text-xs" style={{ color: "var(--muted-foreground)" }}>Searching candidates…</p>}
          {candidateSearch.trim().length >= 2 && !candidateSearchLoading && !candidateSearchError && matchingCandidates.length === 0 && <p className="mt-2 text-sm" style={{ color: "var(--muted-foreground)" }}>No eligible candidates found.</p>}
          {matchingCandidates.length > 0 && <div className="mt-2 max-h-48 divide-y overflow-y-auto border" style={{ borderColor: "var(--border)" }}>
            {matchingCandidates.map((candidate) => (
              <button key={candidate.id} type="button" onClick={() => setSelectedCandidateId(candidate.id)} className="block w-full px-3 py-2 text-left text-sm" style={{ background: selectedCandidateId === candidate.id ? "var(--secondary)" : "transparent", color: "var(--foreground)" }}>
                <span className="font-600">{candidate.firstName} {candidate.lastName}</span>
                <span className="ml-2 text-xs" style={{ color: "var(--muted-foreground)" }}>{candidate.fileNumber || "No file number"} · {candidate.passportNumber} · {candidate.passportStatus}</span>
              </button>
            ))}
          </div>}
          {selectedCandidateId && <p className="mt-2 text-xs text-emerald-600">Candidate selected.</p>}
          <label className="mt-4 block text-xs font-700 uppercase tracking-wide" style={{ color: "var(--muted-foreground)" }}>
            Storage location
            <select required value={registerLocationId} onChange={(event) => setRegisterLocationId(event.target.value)} className="mt-1 w-full border px-3 py-2 text-sm font-normal normal-case tracking-normal" style={fieldStyle}>
              <option value="">Select an active branch locker</option>
              {storageLocations.map((location) => <option key={location.id} value={location.id}>{location.branchName} · {location.name}</option>)}
            </select>
          </label>
          {storageLocations.length === 0 && <p className="mt-1 text-xs text-amber-600">No active storage locations are configured. Ask a settings manager to add one.</p>}
          <div className="mt-6 flex gap-3">
            <button type="submit" disabled={saving || !selectedCandidateId || !registerLocationId} className="flex-1 py-2 text-sm font-600 disabled:opacity-50" style={{ background: "var(--primary)", color: "var(--primary-foreground)" }}>{saving ? "Registering…" : "Register into custody"}</button>
            <button type="button" onClick={() => setShowRegisterModal(false)} className="flex-1 border py-2 text-sm" style={{ borderColor: "var(--border)", color: "var(--muted-foreground)" }}>Cancel</button>
          </div>
        </form>
      </div>}

      {requestingRecord && <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4" onMouseDown={(event) => { if (event.target === event.currentTarget) setRequestingRecord(null); }}>
        <form onSubmit={requestWithdrawal} className="w-full max-w-lg border p-6" style={{ background: "var(--card)", borderColor: "var(--border)" }}>
          <div className="mb-4 flex items-start justify-between"><div><h2 className="text-lg font-700" style={{ color: "var(--foreground)" }}>Request passport withdrawal</h2><p className="mt-1 text-sm" style={{ color: "var(--muted-foreground)" }}>{requestingRecord.candidate_name} · {requestingRecord.passport_number}</p></div><button type="button" onClick={() => setRequestingRecord(null)} aria-label="Close withdrawal request" className="p-1" style={{ color: "var(--muted-foreground)" }}><X size={18} aria-hidden="true" /></button></div>
          <label className="block text-xs font-700 uppercase tracking-wide" style={{ color: "var(--muted-foreground)" }}>Reason for withdrawal<textarea required maxLength={2000} value={withdrawalReason} onChange={(event) => setWithdrawalReason(event.target.value)} rows={4} className="mt-1 w-full border px-3 py-2 text-sm font-normal normal-case tracking-normal" style={fieldStyle} /></label>
          <div className="mt-5 flex gap-3"><button type="submit" disabled={saving || !withdrawalReason.trim()} className="flex-1 py-2 text-sm font-600 disabled:opacity-50" style={{ background: "var(--primary)", color: "var(--primary-foreground)" }}>{saving ? "Submitting…" : "Submit request"}</button><button type="button" onClick={() => setRequestingRecord(null)} className="flex-1 border py-2 text-sm" style={{ borderColor: "var(--border)", color: "var(--muted-foreground)" }}>Cancel</button></div>
        </form>
      </div>}

      {actionRequest && actionKind && <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4" onMouseDown={(event) => { if (event.target === event.currentTarget) { setActionRequest(null); setActionKind(null); } }}>
        <form onSubmit={performWithdrawalAction} className="w-full max-w-lg border p-6" style={{ background: "var(--card)", borderColor: "var(--border)" }}>
          <div className="mb-4 flex items-start justify-between"><div><h2 className="text-lg font-700" style={{ color: "var(--foreground)" }}>{actionKind === "approve" ? "Approve withdrawal" : actionKind === "reject" ? "Reject withdrawal" : "Initiate passport withdrawal"}</h2><p className="mt-1 text-sm" style={{ color: "var(--muted-foreground)" }}>{records.find((record) => record.id === actionRequest.passport_id)?.candidate_name ?? "Candidate"} · {actionRequest.reason}</p></div><button type="button" onClick={() => { setActionRequest(null); setActionKind(null); }} aria-label="Close withdrawal action" className="p-1" style={{ color: "var(--muted-foreground)" }}><X size={18} aria-hidden="true" /></button></div>
          <label className="block text-xs font-700 uppercase tracking-wide" style={{ color: "var(--muted-foreground)" }}>{actionKind === "reject" ? "Rejection reason" : "Comment (optional)"}<textarea required={actionKind === "reject"} maxLength={2000} value={actionComment} onChange={(event) => setActionComment(event.target.value)} rows={3} className="mt-1 w-full border px-3 py-2 text-sm font-normal normal-case tracking-normal" style={fieldStyle} /></label>
          {actionKind === "initiate" && <p className="mt-3 text-xs" style={{ color: "var(--muted-foreground)" }}>This final step marks the passport withdrawn and locks candidate workflow actions.</p>}
          <div className="mt-5 flex gap-3"><button type="submit" disabled={saving || (actionKind === "reject" && !actionComment.trim())} className="flex-1 py-2 text-sm font-600 disabled:opacity-50" style={{ background: "var(--primary)", color: "var(--primary-foreground)" }}>{saving ? "Saving…" : "Confirm"}</button><button type="button" onClick={() => { setActionRequest(null); setActionKind(null); }} className="flex-1 border py-2 text-sm" style={{ borderColor: "var(--border)", color: "var(--muted-foreground)" }}>Cancel</button></div>
        </form>
      </div>}
    </section>
  );
}
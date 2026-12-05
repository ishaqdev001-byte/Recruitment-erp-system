import { useEffect, useState, type FormEvent } from "react";

type Branch = { id: string; name: string };
type Location = {
  id: string;
  branchId: string;
  branchName: string;
  name: string;
  isActive: boolean;
};
type Role = { id: string; name: string };
type Workflow = {
  request_role_id: string | null;
  approval_role_id: string | null;
  initiation_role_id: string | null;
};
type SettingsPayload = {
  branches?: Branch[];
  locations?: Location[];
  roles?: Role[];
  workflow?: Workflow | null;
  error?: string;
};

const fieldStyle = {
  background: "var(--secondary)",
  borderColor: "var(--border)",
  color: "var(--foreground)",
};

export default function PassportCustodySettings({
  companyId,
  canManageStorage,
  canManageWorkflow,
}: {
  companyId: string;
  canManageStorage: boolean;
  canManageWorkflow: boolean;
}) {
  const [branches, setBranches] = useState<Branch[]>([]);
  const [locations, setLocations] = useState<Location[]>([]);
  const [roles, setRoles] = useState<Role[]>([]);
  const [branchId, setBranchId] = useState("");
  const [locationName, setLocationName] = useState("");
  const [workflow, setWorkflow] = useState({
    requestRoleId: "",
    approvalRoleId: "",
    initiationRoleId: "",
  });
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const loadSettings = async () => {
    setLoading(true);
    setError("");
    try {
      const response = await fetch(`/api/settings/passport-custody?companyId=${encodeURIComponent(companyId)}`, { cache: "no-store" });
      const payload = await response.json() as SettingsPayload;
      if (!response.ok) throw new Error(payload.error ?? "Unable to load passport custody settings.");
      setBranches(payload.branches ?? []);
      setLocations(payload.locations ?? []);
      setRoles(payload.roles ?? []);
      setWorkflow({
        requestRoleId: payload.workflow?.request_role_id ?? "",
        approvalRoleId: payload.workflow?.approval_role_id ?? "",
        initiationRoleId: payload.workflow?.initiation_role_id ?? "",
      });
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : "Unable to load passport custody settings.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadSettings();
  }, [companyId]);

  const addLocation = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setSaving(true);
    setError("");
    setNotice("");
    try {
      const response = await fetch("/api/settings/passport-custody", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ companyId, action: "create-location", branchId, name: locationName }),
      });
      const payload = await response.json() as { error?: string };
      if (!response.ok) throw new Error(payload.error ?? "Unable to create the storage location.");
      setLocationName("");
      setNotice("Storage location created.");
      await loadSettings();
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : "Unable to create the storage location.");
    } finally {
      setSaving(false);
    }
  };

  const setLocationActive = async (location: Location) => {
    setSaving(true);
    setError("");
    setNotice("");
    try {
      const response = await fetch("/api/settings/passport-custody", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ companyId, locationId: location.id, isActive: !location.isActive }),
      });
      const payload = await response.json() as { error?: string };
      if (!response.ok) throw new Error(payload.error ?? "Unable to update the storage location.");
      setNotice(location.isActive ? "Storage location deactivated." : "Storage location reactivated.");
      await loadSettings();
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : "Unable to update the storage location.");
    } finally {
      setSaving(false);
    }
  };

  const saveWorkflow = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setSaving(true);
    setError("");
    setNotice("");
    try {
      const response = await fetch("/api/settings/passport-custody", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          companyId,
          action: "save-workflow",
          requestRoleId: workflow.requestRoleId,
          approvalRoleId: workflow.approvalRoleId,
          initiationRoleId: workflow.initiationRoleId,
        }),
      });
      const payload = await response.json() as { error?: string };
      if (!response.ok) throw new Error(payload.error ?? "Unable to save the withdrawal workflow.");
      setNotice("Passport withdrawal workflow saved.");
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : "Unable to save the withdrawal workflow.");
    } finally {
      setSaving(false);
    }
  };

  const roleSelect = (
    label: string,
    value: string,
    onChange: (value: string) => void,
  ) => (
    <label className="block text-xs font-700 uppercase tracking-wide" style={{ color: "var(--muted-foreground)" }}>
      {label}
      <select
        required
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className="mt-1 w-full border px-3 py-2 text-sm font-normal normal-case tracking-normal"
        style={fieldStyle}
      >
        <option value="">Select a role</option>
        {roles.map((role) => <option key={role.id} value={role.id}>{role.name}</option>)}
      </select>
    </label>
  );

  return (
    <section className="mx-auto max-w-5xl space-y-6 p-6">
      <header>
        <h2 className="text-xl font-700" style={{ color: "var(--foreground)" }}>Passport Custody Settings</h2>
        <p className="mt-1 text-sm" style={{ color: "var(--muted-foreground)" }}>
          Configure branch lockers and the three-step passport withdrawal process.
        </p>
      </header>

      {error && <div role="alert" className="border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-500">{error}</div>}
      {notice && <div role="status" className="border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 text-sm text-emerald-600">{notice}</div>}
      {loading && <p className="text-sm" style={{ color: "var(--muted-foreground)" }}>Loading passport custody settings…</p>}

      {canManageStorage && !loading && (
        <section className="space-y-4 border p-5" style={{ borderColor: "var(--border)", background: "var(--card)" }}>
          <div>
            <h3 className="font-700" style={{ color: "var(--foreground)" }}>Branch storage locations</h3>
            <p className="mt-1 text-sm" style={{ color: "var(--muted-foreground)" }}>
              Locations are tied to an active company branch. Deactivate a location to remove it from new passport selections without changing historical records.
            </p>
          </div>
          <form onSubmit={addLocation} className="grid gap-3 md:grid-cols-[1fr_1fr_auto]">
            <select
              required
              aria-label="Storage branch"
              value={branchId}
              onChange={(event) => setBranchId(event.target.value)}
              className="border px-3 py-2 text-sm"
              style={fieldStyle}
            >
              <option value="">Select branch</option>
              {branches.map((branch) => <option key={branch.id} value={branch.id}>{branch.name}</option>)}
            </select>
            <input
              required
              maxLength={120}
              aria-label="Locker or storage location"
              placeholder="Locker name or location"
              value={locationName}
              onChange={(event) => setLocationName(event.target.value)}
              className="border px-3 py-2 text-sm"
              style={fieldStyle}
            />
            <button type="submit" disabled={saving || !branches.length} className="px-4 py-2 text-sm font-600 disabled:opacity-50" style={{ background: "var(--primary)", color: "var(--primary-foreground)" }}>
              Add location
            </button>
          </form>
          {!branches.length && <p className="text-sm text-amber-600">Add an active company branch before creating storage locations.</p>}
          <div className="divide-y border" style={{ borderColor: "var(--border)" }}>
            {locations.length === 0 && <p className="p-4 text-sm" style={{ color: "var(--muted-foreground)" }}>No storage locations have been configured.</p>}
            {locations.map((location) => (
              <div key={location.id} className="flex flex-wrap items-center justify-between gap-3 p-3">
                <div>
                  <div className="text-sm font-600" style={{ color: "var(--foreground)" }}>{location.name}</div>
                  <div className="text-xs" style={{ color: "var(--muted-foreground)" }}>{location.branchName}</div>
                </div>
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void setLocationActive(location)}
                  className="border px-3 py-1.5 text-xs font-600 disabled:opacity-50"
                  style={{ borderColor: "var(--border)", color: location.isActive ? "#b45309" : "#168358" }}
                >
                  {location.isActive ? "Deactivate" : "Reactivate"}
                </button>
              </div>
            ))}
          </div>
        </section>
      )}

      {canManageWorkflow && !loading && (
        <section className="space-y-4 border p-5" style={{ borderColor: "var(--border)", background: "var(--card)" }}>
          <div>
            <h3 className="font-700" style={{ color: "var(--foreground)" }}>Withdrawal approval sequence</h3>
            <p className="mt-1 text-sm" style={{ color: "var(--muted-foreground)" }}>
              Each request must be made, approved, then initiated by the selected company roles. The same person cannot request and approve, or approve and initiate, the same withdrawal.
            </p>
          </div>
          <form onSubmit={saveWorkflow} className="space-y-4">
            <div className="grid gap-4 md:grid-cols-3">
              {roleSelect("1. Request withdrawal", workflow.requestRoleId, (value) => setWorkflow((current) => ({ ...current, requestRoleId: value })))}
              {roleSelect("2. Approve withdrawal", workflow.approvalRoleId, (value) => setWorkflow((current) => ({ ...current, approvalRoleId: value })))}
              {roleSelect("3. Initiate passport release", workflow.initiationRoleId, (value) => setWorkflow((current) => ({ ...current, initiationRoleId: value })))}
            </div>
            <button type="submit" disabled={saving || !roles.length} className="px-4 py-2 text-sm font-600 disabled:opacity-50" style={{ background: "var(--primary)", color: "var(--primary-foreground)" }}>
              Save withdrawal sequence
            </button>
          </form>
        </section>
      )}
    </section>
  );
}

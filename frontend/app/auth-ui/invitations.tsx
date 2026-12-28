"use client";

import Link from "next/link";
import { useState } from "react";
import { AuthError, explain, type Role } from "./api";
import { useAccount } from "./account";
import { type PageResult, useRecords } from "./records";
import {
  EmailInput,
  Feedback,
  field,
  submit,
  useAction,
  useConfirmationFocus,
} from "./ui";

type Invitation = {
  id: string;
  membershipId: string;
  email: string;
  displayName: string;
  roles: Role[];
  status: string;
  expiresAt: string;
};
type PendingProfile = { id: string; displayName: string; slug: string };
const path = "/business/memberships/invitations";

export function Invitations() {
  const { account } = useAccount();
  const roles = account.currentMembership.roles;
  if (!roles.includes("OWNER") && !roles.includes("MANAGER")) {
    return (
      <div className="stack">
        <h1>Invitations</h1>
        <p role="alert">You do not have permission to manage invitations.</p>
        <Link href="/dashboard">Back to your account</Link>
      </div>
    );
  }
  return <InvitationManager owner={roles.includes("OWNER")} />;
}

function InvitationManager({ owner }: { owner: boolean }) {
  const { write, expire } = useAccount();
  const list = useRecords<Invitation, PageResult<Invitation>>(path, expire);
  const action = useAction();
  const [message, setMessage] = useState("");
  const [staffSelected, setStaffSelected] = useState(false);
  const [confirm, setConfirm] = useState<{
    row: Invitation;
    operation: "resend" | "revoke" | "sessions";
  }>();
  const confirmationHeading = useConfirmationFocus(Boolean(confirm));
  const roles = owner
    ? ["MANAGER", "RECEPTIONIST", "STAFF"]
    : ["RECEPTIONIST", "STAFF"];

  return (
    <div className="stack">
      <h1>Invitations</h1>
      <div className="settings-grid">
        <section className="panel stack" aria-labelledby="invite-title">
          <h2 id="invite-title">Invite a team member</h2>
          <form
            className="stack"
            onSubmit={(event) =>
              submit(event, action, async (fields, form) => {
                const selected = fields.getAll("roles").map(String);
                if (!selected.length)
                  throw new AuthError(400, "INVALID_AUTH_INPUT");
                const staffProfileId = field(fields, "staffProfileId");
                if (selected.includes("STAFF") && !staffProfileId)
                  throw new AuthError(400, "INVALID_AUTH_INPUT");
                await write(path, {
                  email: field(fields, "email"),
                  displayName: field(fields, "displayName"),
                  roles: selected,
                  ...(selected.includes("STAFF") && { staffProfileId }),
                });
                form.reset();
                setStaffSelected(false);
                setMessage("Invitation created.");
                await list.load();
              })
            }
          >
            <label>
              Display name
              <input
                name="displayName"
                autoComplete="off"
                required
                minLength={2}
                maxLength={120}
              />
            </label>
            <EmailInput />
            <fieldset className="stack">
              <legend>Roles</legend>
              {roles.map((role) => (
                <label key={role} className="row">
                  {role === "STAFF" ? (
                    <input
                      name="roles"
                      type="checkbox"
                      value={role}
                      checked={staffSelected}
                      onChange={(event) =>
                        setStaffSelected(event.target.checked)
                      }
                    />
                  ) : (
                    <input name="roles" type="checkbox" value={role} />
                  )}
                  {role.charAt(0) + role.slice(1).toLowerCase()}
                </label>
              ))}
            </fieldset>
            {staffSelected && <PendingProfilePicker />}
            <button disabled={action.disabled}>Send invitation</button>
          </form>
        </section>
        <section className="panel stack" aria-labelledby="invites-title">
          <h2 id="invites-title">Business invitations</h2>
          {list.error ? (
            <div className="stack">
              <p role="alert">{explain(list.error)}</p>
              <button className="secondary" onClick={() => void list.load()}>
                Try again
              </button>
            </div>
          ) : list.loading && !list.data ? (
            <p role="status">Loading invitations…</p>
          ) : list.data?.items.length === 0 ? (
            <p>No invitations for this business.</p>
          ) : null}
          <ul className="records">
            {list.data?.items.map((row) => (
              <li key={row.id} className="stack">
                <div>
                  <h3>{row.displayName}</h3>
                  <p>{row.email}</p>
                  <p className="muted">
                    {row.status} · {row.roles.join(", ")}
                  </p>
                  <p className="muted">
                    Expires{" "}
                    <time dateTime={row.expiresAt}>
                      {new Date(row.expiresAt).toLocaleString()}
                    </time>
                  </p>
                </div>
                <div className="row">
                  {(row.status === "PENDING" || row.status === "EXPIRED") && (
                    <button
                      disabled={action.disabled}
                      className="secondary"
                      onClick={() => setConfirm({ row, operation: "resend" })}
                    >
                      Resend invitation
                    </button>
                  )}
                  {row.status === "PENDING" && (
                    <button
                      disabled={action.disabled}
                      className="secondary"
                      onClick={() => setConfirm({ row, operation: "revoke" })}
                    >
                      Revoke invitation
                    </button>
                  )}
                  {row.status === "ACCEPTED" &&
                    (owner ||
                      row.roles.every(
                        (role) => role === "RECEPTIONIST" || role === "STAFF",
                      )) && (
                      <button
                        disabled={action.disabled}
                        className="secondary"
                        onClick={() =>
                          setConfirm({ row, operation: "sessions" })
                        }
                      >
                        Revoke business sessions
                      </button>
                    )}
                </div>
              </li>
            ))}
          </ul>
          {list.data?.nextCursor && (
            <button
              disabled={list.loading}
              className="secondary"
              onClick={() => void list.load(list.data?.nextCursor ?? undefined)}
            >
              Load more invitations
            </button>
          )}
        </section>
      </div>
      {confirm && (
        <section className="panel stack" aria-labelledby="invitation-confirm">
          <h2 id="invitation-confirm" ref={confirmationHeading} tabIndex={-1}>
            {confirm.operation === "resend"
              ? "Resend invitation"
              : confirm.operation === "revoke"
                ? "Revoke invitation"
                : "Revoke business sessions"}
          </h2>
          <p>
            {confirm.row.displayName} · {confirm.row.email}
          </p>
          {confirm.operation === "sessions" && (
            <p className="muted">
              This action applies only to this business and requires recent
              verification.{" "}
              <Link href="/dashboard/settings/security">
                Verify your identity
              </Link>
            </p>
          )}
          <div className="row">
            <button
              disabled={action.disabled}
              onClick={() =>
                void action.run(async () => {
                  if (confirm.operation === "resend")
                    await write(`${path}/${confirm.row.id}/resend`);
                  else if (confirm.operation === "revoke")
                    await write(`${path}/${confirm.row.id}`, {}, "DELETE");
                  else
                    await write(
                      `/admin/memberships/${confirm.row.membershipId}/sessions`,
                      {},
                      "DELETE",
                    );
                  setMessage(
                    confirm.operation === "resend"
                      ? "Invitation reissued. The previous link is no longer valid."
                      : confirm.operation === "revoke"
                        ? "Invitation revoked."
                        : "Business sessions revoked.",
                  );
                  setConfirm(undefined);
                  await list.load();
                })
              }
            >
              Confirm
            </button>
            <button
              className="secondary"
              disabled={action.busy}
              onClick={() => setConfirm(undefined)}
            >
              Cancel
            </button>
          </div>
        </section>
      )}
      {message && (
        <p className="notice" role="status">
          {message}
        </p>
      )}
      <Feedback action={action} />
    </div>
  );
}

function PendingProfilePicker() {
  const { expire } = useAccount();
  const profiles = useRecords<PendingProfile, PageResult<PendingProfile>>(
    "/admin/staff?status=PENDING",
    expire,
  );
  return (
    <div className="stack">
      <label>
        Pending staff profile
        <select name="staffProfileId" defaultValue="" required>
          <option value="">Select a profile</option>
          {profiles.data?.items.map((profile) => (
            <option key={profile.id} value={profile.id}>
              {profile.displayName} ({profile.slug})
            </option>
          ))}
        </select>
      </label>
      {profiles.loading && <p role="status">Loading staff profiles…</p>}
      {profiles.error ? (
        <>
          <p role="alert">{explain(profiles.error)}</p>
          <button
            type="button"
            className="secondary"
            onClick={() => void profiles.load()}
          >
            Retry staff lookup
          </button>
        </>
      ) : profiles.data?.items.length === 0 ? (
        <p className="muted">
          Create a pending staff profile before sending a staff invitation.
        </p>
      ) : profiles.data?.nextCursor ? (
        <button
          type="button"
          className="secondary"
          disabled={profiles.loading}
          onClick={() =>
            void profiles.load(profiles.data?.nextCursor ?? undefined)
          }
        >
          Load more staff profiles
        </button>
      ) : null}
    </div>
  );
}

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Copy, MessageCircle, RefreshCw, UserPlus, X } from "lucide-react";
import { useState } from "react";

import { api, errorMessage } from "../../api/client";
import { useAuth } from "../../auth/AuthProvider";
import { AdaptiveSheet } from "../../components/ui/AdaptiveSheet";
import { Button } from "../../components/ui/Button";
import { Select, TextInput } from "../../components/ui/Field";
import { StatusBadge } from "../../components/ui/StatusBadge";
import { PageHeader } from "../../components/ui/PageHeader";
import { copy, roleLabel } from "../../lib/copy";
import { waShareLink } from "../../lib/customerLinks";
import { buildCustomerMessage } from "../../lib/templates";
import { useCopy } from "../../lib/useCopy";
import { formatDate } from "../../lib/utils";
import { useMessageTemplateOverrides, useWorkspace } from "./hooks";

interface Member {
  user_id: string;
  full_name: string;
  email: string | null;
  role: string;
  is_active: boolean;
  joined_at: string;
  deactivated_at: string | null;
}

interface Invite {
  id: string;
  role: string;
  invitee_label: string | null;
  restricted_email: string | null;
  status: string;
  expires_at: string;
  created_at: string;
}

interface TeamPayload {
  members: Member[];
  invites: Invite[];
  active_seats: number;
  max_active_seats: number;
}

interface CreatedInvite {
  invite_id: string;
  role: string;
  expires_at: string;
  invite_url: string;
  whatsapp_share_url: string;
  raw_token: string;
}

export function TeamPage() {
  const { merchantId } = useWorkspace();
  const { membership } = useAuth();
  const queryClient = useQueryClient();
  const [inviteOpen, setInviteOpen] = useState(false);
  const [created, setCreated] = useState<CreatedInvite | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState("");

  const team = useQuery({
    queryKey: ["team", merchantId],
    queryFn: async () => {
      const { data, error: apiError } = await api.GET("/api/v1/m/{merchant_id}/team", {
        params: { path: { merchant_id: merchantId } },
      });
      if (apiError) throw apiError;
      return data as unknown as TeamPayload;
    },
  });

  const mutate = async (key: string, run: () => Promise<unknown>) => {
    setBusy(key);
    setError("");
    try {
      await run();
      await queryClient.invalidateQueries();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(null);
    }
  };

  const revoke = (inviteId: string) =>
    mutate(inviteId, async () => {
      const { error: apiError } = await api.POST(
        "/api/v1/m/{merchant_id}/team/invites/{invite_id}/revoke",
        { params: { path: { merchant_id: merchantId, invite_id: inviteId } } },
      );
      if (apiError) throw apiError;
    });

  const regenerate = (inviteId: string) =>
    mutate(inviteId, async () => {
      const { data, error: apiError } = await api.POST(
        "/api/v1/m/{merchant_id}/team/invites/{invite_id}/regenerate",
        { params: { path: { merchant_id: merchantId, invite_id: inviteId } } },
      );
      if (apiError) throw apiError;
      setCreated(data as unknown as CreatedInvite);
    });

  const changeRole = (userId: string, role: string) =>
    mutate(userId + role, async () => {
      const { error: apiError } = await api.PATCH(
        "/api/v1/m/{merchant_id}/team/members/{target_user_id}",
        {
          params: { path: { merchant_id: merchantId, target_user_id: userId } },
          body: { role: role as "staff" },
        },
      );
      if (apiError) throw apiError;
    });

  const deactivate = (userId: string) =>
    mutate(userId, async () => {
      const { error: apiError } = await api.DELETE(
        "/api/v1/m/{merchant_id}/team/members/{target_user_id}",
        { params: { path: { merchant_id: merchantId, target_user_id: userId } } },
      );
      if (apiError) throw apiError;
    });

  return (
    <div className="space-y-3">
      <PageHeader
        title={copy.team}
        back
        backTo="/app/orders"
        actions={
          <Button leading={<UserPlus className="h-4 w-4" />} onClick={() => setInviteOpen(true)}>
            Invite
          </Button>
        }
      />

      <p className="text-[13px] text-ink-secondary">
        {team.data?.active_seats ?? 0} of {team.data?.max_active_seats ?? 1} seats used
      </p>
      {error ? (
        <p className="spatial-banner rounded-xl bg-danger-50 border-danger-200 px-3 py-2 text-[13px] text-danger-700">{error}</p>
      ) : null}

      {created ? (
        <InviteCard
          invite={created}
          shopName={membership?.display_name ?? "our shop"}
          onDone={() => setCreated(null)}
        />
      ) : null}

      <section className="spatial-card rounded-2xl shadow-e3">
        <h2 className="border-b border-border-subtle px-4 py-3 text-base font-semibold">People</h2>
        <ul className="divide-y divide-border-subtle">
          {(team.data?.members ?? []).map((member) => (
            <li key={member.user_id} className="flex items-center gap-2 px-4 py-3">
              <div className="min-w-0 flex-1">
                <p className="truncate text-[15px] font-medium">
                  {member.full_name}
                  {!member.is_active ? (
                    <span className="ml-1 text-xs text-ink-muted">(removed)</span>
                  ) : null}
                </p>
                <p className="truncate text-[13px] text-ink-secondary">{member.email ?? ""}</p>
              </div>
              {member.is_active ? (
                <>
                  <Select
                    aria-label="Role"
                    className="h-9 w-28 text-[13px]"
                    value={member.role}
                    onChange={(event) => void changeRole(member.user_id, event.target.value)}
                  >
                    <option value="owner">Owner</option>
                    <option value="manager">Manager</option>
                    <option value="staff">Staff</option>
                  </Select>
                  <button
                    aria-label="Remove member"
                    disabled={busy === member.user_id}
                    onClick={() => void deactivate(member.user_id)}
                    className="grid h-11 w-11 shrink-0 place-items-center rounded-full text-danger-700 hover:bg-danger-50"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </>
              ) : (
                <StatusBadge status="revoked" />
              )}
            </li>
          ))}
        </ul>
      </section>

      <section className="spatial-card rounded-2xl shadow-e3">
        <h2 className="border-b border-border-subtle px-4 py-3 text-base font-semibold">
          Invites
        </h2>
        {(team.data?.invites ?? []).length === 0 ? (
          <p className="px-4 py-3 text-[15px] text-ink-secondary">No invites yet.</p>
        ) : (
          <ul className="divide-y divide-border-subtle">
            {(team.data?.invites ?? []).map((invite) => (
              <li key={invite.id} className="flex items-center gap-2 px-4 py-3">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[15px]">
                    {roleLabel(invite.role)} invite
                    {invite.invitee_label ? ` · ${invite.invitee_label}` : ""}
                  </p>
                  <p className="truncate text-[13px] text-ink-secondary">
                    {invite.restricted_email ?? "Anyone with the link"} · expires{" "}
                    {formatDate(invite.expires_at)}
                  </p>
                </div>
                <StatusBadge status={invite.status} />
                {invite.status === "pending" ? (
                  <>
                    <button
                      aria-label="New link"
                      disabled={busy === invite.id}
                      onClick={() => void regenerate(invite.id)}
                      className="spatial-icon-key grid h-11 w-11 place-items-center rounded-full text-ink-secondary"
                    >
                      <RefreshCw className="h-4 w-4" />
                    </button>
                    <button
                      aria-label="Revoke"
                      disabled={busy === invite.id}
                      onClick={() => void revoke(invite.id)}
                      className="grid h-11 w-11 place-items-center rounded-full text-danger-700 hover:bg-danger-50"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  </>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </section>

      <CreateInviteSheet
        open={inviteOpen}
        onOpenChange={setInviteOpen}
        onCreated={(invite) => setCreated(invite)}
      />
    </div>
  );
}

function InviteCard({
  invite,
  shopName,
  onDone,
}: {
  invite: CreatedInvite;
  shopName: string;
  onDone: () => void;
}) {
  const { merchantId } = useWorkspace();
  const templateOverrides = useMessageTemplateOverrides(merchantId);
  const { copied, copy } = useCopy();
  return (
    <section className="rounded-2xl border border-brand-200 bg-brand-50 p-4">
      <p className="text-[13px] font-medium text-brand-700">Share this invite once</p>
      <p className="mt-1 break-all rounded-lg bg-surface p-2 text-[13px]">{invite.invite_url}</p>
      <div className="mt-2 flex gap-2">
        <a
          href={waShareLink(
            buildCustomerMessage(
              "staff_invite",
              "en",
              {
                shop_name: shopName,
                role_label: roleLabel(invite.role),
                invite_url: invite.invite_url,
              },
              templateOverrides,
            ),
          )}
          target="_blank"
          rel="noreferrer"
          className="flex h-10 flex-1 items-center justify-center gap-1.5 rounded-xl bg-whatsapp-600 text-[13px] font-medium text-white"
        >
          <MessageCircle className="h-4 w-4" /> WhatsApp
        </a>
        <Button
          variant="secondary"
          className="h-10 flex-1"
          leading={copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
          onClick={() => void copy(invite.invite_url)}
        >
          {copied ? "Copied!" : "Copy"}
        </Button>
        <Button variant="ghost" className="h-10" onClick={onDone}>
          Done
        </Button>
      </div>
    </section>
  );
}

function CreateInviteSheet({
  open,
  onOpenChange,
  onCreated,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCreated: (invite: CreatedInvite) => void;
}) {
  const { merchantId } = useWorkspace();
  const { membership } = useAuth();
  const [role, setRole] = useState("staff");
  const [email, setEmail] = useState("");
  const [label, setLabel] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const submit = async () => {
    setBusy(true);
    setError("");
    try {
      const { data, error: apiError } = await api.POST(
        "/api/v1/m/{merchant_id}/team/invites",
        {
          params: { path: { merchant_id: merchantId } },
          body: {
            role: role as "staff",
            restricted_email: email || null,
            invitee_label: label || null,
          },
        },
      );
      if (apiError) throw apiError;
      onOpenChange(false);
      setEmail("");
      setLabel("");
      onCreated(data as unknown as CreatedInvite);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <AdaptiveSheet
      open={open}
      onOpenChange={onOpenChange}
      title="Invite a team member"
      description="Send the link by message. It expires in 72 hours and works once."
      footer={
        <Button className="w-full" size="lg" loading={busy} onClick={() => void submit()}>
          Create invite link
        </Button>
      }
    >
      <div className="space-y-3">
        <Select label="Role" value={role} onChange={(event) => setRole(event.target.value)}>
          <option value="staff">Staff - bills, orders, customer payments</option>
          {membership?.role === "owner" ? (
            <option value="manager">Manager - run the shop, manage staff</option>
          ) : null}
          {membership?.role === "owner" ? <option value="owner">Owner - everything</option> : null}
        </Select>
        <TextInput
          label="Lock to email"
          required={role === "owner"}
          hint={role === "owner" ? "owners only" : "optional"}
          type="email"
          value={email}
          onChange={(event) => setEmail(event.target.value)}
        />
        <TextInput
          label="Memo"
          hint="e.g. Ramesh - Counter"
          value={label}
          onChange={(event) => setLabel(event.target.value)}
        />
        {error ? (
          <p className="spatial-banner rounded-xl bg-danger-50 border-danger-200 px-3 py-2 text-[13px] text-danger-700">{error}</p>
        ) : null}
      </div>
    </AdaptiveSheet>
  );
}

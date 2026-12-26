"use client";

import { useState } from "react";

import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import { approveAccount } from "@/lib/api/admin";

type Props = {
  kind: "distributor" | "dealer";
  id: string;
  name: string;
  phone: string;
  onClose: () => void;
};

const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789";

/** A 10-character password with no look-alike letters (0/O, 1/l/I), easy to read out on WhatsApp. */
function suggestPassword(): string {
  const bytes = new Uint32Array(10);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => ALPHABET[b % ALPHABET.length]).join("");
}

/** WhatsApp chat link for an Indian mobile number (no message in the link: the password stays out of URLs). */
function whatsAppChat(phone: string): string | null {
  const digits = phone.replace(/\D/g, "");
  const ten = digits.length === 12 && digits.startsWith("91") ? digits.slice(2) : digits.length === 11 && digits.startsWith("0") ? digits.slice(1) : digits;
  return ten.length === 10 ? `https://wa.me/91${ten}` : null;
}

/**
 * Admin approves a distributor or dealer and sets the password (a strong one is suggested;
 * it can be changed). Afterwards: a WhatsApp-ready message with the login ID and password,
 * to copy and send (26 Dec 2026: no email link).
 */
export function ApproveAccountModal({ kind, id, name, phone, onClose }: Props) {
  const [password, setPassword] = useState(suggestPassword);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<{ loginId: string } | null>(null);
  const [copied, setCopied] = useState(false);

  const tooShort = password.length < 8 || /\s/.test(password);
  const message = done
    ? `Hello ${name}, your Technofluid Lubricants account is ready.\n\nWebsite: ${window.location.origin}/login\nLogin ID: ${done.loginId}\nPassword: ${password}\n\nPlease keep your password private.`
    : "";
  const chat = whatsAppChat(phone);

  const approve = async () => {
    setBusy(true);
    setError(null);
    try {
      const r = await approveAccount(kind, id, password);
      setDone({ loginId: r.loginId });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't approve. Please try again.");
    } finally {
      setBusy(false);
    }
  };

  const copy = async () => {
    await navigator.clipboard.writeText(message);
    setCopied(true);
  };

  return (
    <Modal
      isOpen
      title={done ? "Approved: send the login on WhatsApp" : `Approve ${name}`}
      onClose={onClose}
      footer={
        done ? (
          <Button onClick={onClose}>Done</Button>
        ) : (
          <>
            <Button variant="secondary" onClick={onClose} disabled={busy}>
              Cancel
            </Button>
            <Button onClick={() => void approve()} isLoading={busy} disabled={tooShort}>
              Approve and create login
            </Button>
          </>
        )
      }
    >
      {done ? (
        <div className="space-y-3">
          <p className="text-sm text-textSecondary">Copy this message and send it to {name} on WhatsApp. The password isn&apos;t shown again after you close this.</p>
          <pre className="whitespace-pre-wrap rounded-xl border border-border bg-page p-3 text-sm text-textPrimary">{message}</pre>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" onClick={() => void copy()}>
              {copied ? "Copied" : "Copy message"}
            </Button>
            {chat ? (
              <a href={chat} target="_blank" rel="noreferrer" className="inline-flex items-center rounded-xl border border-border bg-surface px-2.5 py-1.5 text-xs font-semibold text-textPrimary hover:bg-page">
                Open WhatsApp chat
              </a>
            ) : (
              <span className="text-xs text-textSecondary">No valid mobile number on record to open a chat.</span>
            )}
          </div>
        </div>
      ) : (
        <div className="space-y-3">
          <p className="text-sm text-textSecondary">
            This creates {name}&apos;s login. Their login ID is their email. A strong password is suggested; you can change it.
          </p>
          <div>
            <label htmlFor="approve-password" className="mb-1.5 block text-sm font-medium text-textPrimary">
              Password
            </label>
            <div className="flex gap-2">
              <input
                id="approve-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                autoComplete="off"
                className="w-full rounded-xl border border-border bg-surface px-3 py-2 font-mono text-sm text-textPrimary outline-none focus:border-accent"
              />
              <Button variant="secondary" size="sm" onClick={() => setPassword(suggestPassword())}>
                New
              </Button>
            </div>
            {tooShort ? <p className="mt-1 text-xs text-danger">At least 8 characters, no spaces.</p> : null}
          </div>
          {error ? (
            <p className="text-sm font-medium text-danger" role="alert">
              {error}
            </p>
          ) : null}
        </div>
      )}
    </Modal>
  );
}

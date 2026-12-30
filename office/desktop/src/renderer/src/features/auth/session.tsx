import { onAuthStateChanged, signInWithEmailAndPassword, signOut as fbSignOut, type User } from "firebase/auth";
import { FirebaseError } from "firebase/app";
import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { auth } from "@/lib/firebase";
import { accessOf } from "@technofluid/core";
import { type Access } from "@/lib/access";
import { watchOfficeRole, watchStaffProfile, type StaffProfile } from "@/services/staffService";

/**
 * Who is signed in, and whether they may use Technofluid Office.
 *
 * States:
 *  - loading   → still asking Firebase
 *  - signedOut → show the sign-in screen
 *  - blocked   → signed in, but not an approved, active office account
 *  - ready     → signed in with an office role; `access` = its role's rights + their own
 */
export type Session =
  | { status: "loading" }
  | { status: "signedOut" }
  | { status: "blocked"; user: User; reason: string }
  | { status: "ready"; user: User; profile: StaffProfile; role: string; access: Access };

interface SessionApi {
  session: Session;
  signIn(email: string, password: string): Promise<void>;
  signOut(): Promise<void>;
}

const SessionContext = createContext<SessionApi | null>(null);

export function SessionProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null | undefined>(undefined);
  const [profile, setProfile] = useState<StaffProfile | null | undefined>(undefined);
  const [profileError, setProfileError] = useState<string | null>(null);
  // The role's document: undefined = loading, null = none (a built-in role not yet saved).
  const [roleDoc, setRoleDoc] = useState<{ id: string; doc: Record<string, unknown> | null } | undefined>(undefined);
  // Only an approved, active account may read its role (the rules say so too).
  const roleId = profile && !profile.deleted && profile.isActive && profile.status === "approved" ? profile.role : null;

  useEffect(() => onAuthStateChanged(auth, (u) => setUser(u)), []);

  useEffect(() => {
    setProfile(undefined);
    setProfileError(null);
    if (!user) return;
    return watchStaffProfile(
      user.uid,
      (p) => setProfile(p),
      (err) => setProfileError(err.message),
    );
  }, [user]);

  useEffect(() => {
    setRoleDoc(undefined);
    if (!user || !roleId || roleId === "admin" || roleId === "salesperson" || roleId === "distributor" || roleId === "dealer") return;
    return watchOfficeRole(
      roleId,
      (doc) => setRoleDoc({ id: roleId, doc }),
      (err) => setProfileError(err.message),
    );
  }, [user, roleId]);

  const session = useMemo<Session>(() => {
    if (user === undefined) return { status: "loading" };
    if (user === null) return { status: "signedOut" };
    if (profileError) return { status: "blocked", user, reason: "Your account details could not be loaded. Check your connection and try again." };
    if (profile === undefined) return { status: "loading" };
    if (profile === null || profile.deleted) {
      return { status: "blocked", user, reason: "This account is not set up for Technofluid Office. Ask the admin to add you." };
    }
    if (profile.status !== "approved" || !profile.isActive) {
      return { status: "blocked", user, reason: "This account is not active. Ask the admin to activate it." };
    }
    const websiteOnly = profile.role === "salesperson" || profile.role === "distributor" || profile.role === "dealer";
    if (!websiteOnly && profile.role !== "admin" && roleDoc?.id !== profile.role) return { status: "loading" };
    const access = websiteOnly ? null : accessOf(profile.role, profile.role === "admin" ? null : roleDoc?.doc, profile.extraRights);
    if (!access) {
      return {
        status: "blocked",
        user,
        reason: websiteOnly
          ? "Technofluid Office is for office staff. Your account uses the Technofluid website instead."
          : "Your role has been removed. Ask the admin to give you a role.",
      };
    }
    return { status: "ready", user, profile, role: profile.role, access };
  }, [user, profile, profileError, roleDoc]);

  const api = useMemo<SessionApi>(
    () => ({
      session,
      async signIn(email, password) {
        try {
          await signInWithEmailAndPassword(auth, email.trim(), password);
        } catch (error) {
          throw new Error(friendlyAuthError(error));
        }
      },
      async signOut() {
        await fbSignOut(auth);
      },
    }),
    [session],
  );

  return <SessionContext.Provider value={api}>{children}</SessionContext.Provider>;
}

export function useSession(): SessionApi {
  const ctx = useContext(SessionContext);
  if (!ctx) throw new Error("useSession must be used inside <SessionProvider>");
  return ctx;
}

/** The signed-in office user. Only call inside screens rendered after the session is ready. */
export function useStaff(): Extract<Session, { status: "ready" }> {
  const { session } = useSession();
  if (session.status !== "ready") throw new Error("useStaff used before sign-in completed");
  return session;
}

function friendlyAuthError(error: unknown): string {
  const code = error instanceof FirebaseError ? error.code : "";
  switch (code) {
    case "auth/invalid-credential":
    case "auth/wrong-password":
    case "auth/user-not-found":
    case "auth/invalid-email":
      return "That email and password don't match. Check them and try again.";
    case "auth/too-many-requests":
      return "Too many attempts. Wait a few minutes, then try again.";
    case "auth/network-request-failed":
      return "No internet connection. Connect and try again.";
    case "auth/user-disabled":
      return "This account has been switched off. Ask the admin.";
    default:
      return "Sign-in failed. Please try again.";
  }
}

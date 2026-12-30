import { FirebaseError } from "firebase/app";
import { deleteField, doc, onSnapshot, serverTimestamp, setDoc, type Unsubscribe } from "firebase/firestore";
import { db } from "@/lib/firebase";

/**
 * GST auto-fill settings (moved here from the website's Admin Settings, 29 Dec 2026). The switch,
 * the provider and its link are in admin_settings/gst (every approved login reads the switch).
 * The keys go to admin_settings_private/gst, which no app can read back: only the verifyGST Cloud
 * Function reads them. "Key is set" is shown from flags kept beside the switch.
 */

export type GstProvider = "appyflow" | "custom";

export interface GstSettings {
  enabled: boolean;
  provider: GstProvider;
  customName: string;
  customEndpoint: string;
  hasAppyflowKey: boolean;
  hasCustomKey: boolean;
}

const DEFAULTS: GstSettings = { enabled: true, provider: "appyflow", customName: "", customEndpoint: "", hasAppyflowKey: false, hasCustomKey: false };

export function watchGstSettings(onChange: (s: GstSettings) => void, onError: (e: Error) => void): Unsubscribe {
  return onSnapshot(
    doc(db, "admin_settings", "gst"),
    (snap) => {
      const d = snap.data();
      if (!d) return onChange(DEFAULTS);
      const custom = (d.customProvider ?? {}) as Record<string, unknown>;
      onChange({
        enabled: d.enabled !== false,
        provider: d.provider === "custom" ? "custom" : "appyflow",
        customName: typeof custom.name === "string" ? custom.name : "",
        customEndpoint: typeof custom.endpoint === "string" ? custom.endpoint : "",
        // Older settings kept the key itself here: it counts as set.
        hasAppyflowKey: d.hasAppyflowKey === true || (typeof d.appyflowKey === "string" && d.appyflowKey.trim() !== ""),
        hasCustomKey: d.hasCustomKey === true || (typeof custom.apiKey === "string" && custom.apiKey.trim() !== ""),
      });
    },
    onError,
  );
}

/** Saves the settings; a key is sent only when one was typed (blank keeps the current one). */
export async function saveGstSettings(s: GstSettings, keys: { appyflowKey: string; customKey: string }, by: { uid: string }): Promise<void> {
  const appy = keys.appyflowKey.trim();
  const custom = keys.customKey.trim();
  try {
    if (appy || custom) {
      await setDoc(doc(db, "admin_settings_private", "gst"), { ...(appy ? { appyflowKey: appy } : {}), ...(custom ? { customApiKey: custom } : {}), updatedAt: serverTimestamp(), updatedBy: by.uid }, { merge: true });
    }
    await setDoc(
      doc(db, "admin_settings", "gst"),
      {
        enabled: s.enabled,
        provider: s.provider,
        customProvider: { name: s.customName.trim(), endpoint: s.customEndpoint.trim(), apiKey: deleteField() },
        hasAppyflowKey: s.hasAppyflowKey || Boolean(appy),
        hasCustomKey: s.hasCustomKey || Boolean(custom),
        // Keys never stay where every login can read them.
        appyflowKey: deleteField(),
        updatedAt: serverTimestamp(),
        updatedBy: by.uid,
      },
      { merge: true },
    );
  } catch (e) {
    if (e instanceof FirebaseError && e.code === "permission-denied") throw new Error("Only an Admin can change these settings.");
    throw new Error("Could not save. Please try again.");
  }
}

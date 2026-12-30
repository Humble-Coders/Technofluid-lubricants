import * as admin from "firebase-admin";
import {requireWorker, withinDailyCap} from "../auth/requireWorker";
import {FieldValue} from "firebase-admin/firestore";
import {onCall} from "../logging/log";
import {HttpsError} from "firebase-functions/v2/https";
import { defineSecret } from "firebase-functions/params";
import { GST_REGEX, fetchGstFromApi } from "./appyflowClient.js";
import { fetchGstFromCustomApi } from "./customProviderClient.js";
import type { GstVerifyRequest, GstVerifiedData, GstCacheDoc } from "./types.js";

// ─── Secret ──────────────────────────────────────────────────────────────────
// Set with: firebase functions:secrets:set APPYFLOW_API_KEY

const APPYFLOW_API_KEY = defineSecret("APPYFLOW_API_KEY");

// ─── Settings ─────────────────────────────────────────────────────────────────

type GstApiSettings = {
  enabled: boolean;
  provider: "appyflow" | "custom";
  appyflowKey?: string;
  customProvider?: {
    endpoint?: string;
    apiKey?: string;
  };
};

async function getGstApiSettings(): Promise<GstApiSettings> {
  const snap = await admin
    .firestore()
    .collection("admin_settings")
    .doc("gst")
    .get();

  if (!snap.exists) {
    return { enabled: true, provider: "appyflow" };
  }

  const data = snap.data() as Partial<GstApiSettings>;
  // The keys live apart, where no app can read them back (29 Dec 2026, office Settings).
  // Keys left in the readable doc by old website settings are ignored (30 Dec 2026, H2).
  const priv = (await admin.firestore().collection("admin_settings_private").doc("gst").get()).data() ?? {};
  const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : undefined);
  return {
    enabled: data.enabled !== false,
    provider: data.provider ?? "appyflow",
    appyflowKey: str(priv.appyflowKey),
    customProvider: {
      endpoint: data.customProvider?.endpoint,
      apiKey: str(priv.customApiKey),
    },
  };
}

// ─── Cache ────────────────────────────────────────────────────────────────────

const CACHE_COLLECTION = "gst_cache";

async function getFromCache(
  gstNumber: string
): Promise<GstVerifiedData | null> {
  const snap = await admin
    .firestore()
    .collection(CACHE_COLLECTION)
    .doc(gstNumber)
    .get();

  if (!snap.exists) return null;

  const { cachedAt, ...data } = snap.data() as GstCacheDoc;
  return data as GstVerifiedData;
}

async function writeToCache(
  gstNumber: string,
  data: GstVerifiedData
): Promise<void> {
  await admin
    .firestore()
    .collection(CACHE_COLLECTION)
    .doc(gstNumber)
    .set({
      ...data,
      cachedAt: FieldValue.serverTimestamp(),
    });
}

/** Paid provider lookups per login per day (cached GSTINs don't count). */
const LOOKUPS_PER_DAY = 150;

// ─── Callable ─────────────────────────────────────────────────────────────────

export const verifyGST = onCall(
  { region: "us-central1", secrets: [APPYFLOW_API_KEY] },
  async (request): Promise<GstVerifiedData> => {
    // Office staff and salespeople only: each lookup costs money (30 Dec 2026, M5).
    const worker = await requireWorker(request);

    const { gstNumber } = request.data as GstVerifyRequest;

    if (!gstNumber?.trim()) {
      throw new HttpsError("invalid-argument", "GST number is required.");
    }

    const normalized = gstNumber.trim().toUpperCase();

    if (!GST_REGEX.test(normalized)) {
      throw new HttpsError(
        "invalid-argument",
        "Invalid GST number format. Expected format: 22AAAAA0000A1Z5"
      );
    }

    // 1. Check admin settings
    const settings = await getGstApiSettings();

    if (!settings.enabled) {
      throw new HttpsError(
        "failed-precondition",
        "GST verification is currently disabled. Please enter firm details manually."
      );
    }

    // 2. Cache hit
    const cached = await getFromCache(normalized);
    if (cached) return cached;

    // 3. Fetch from configured provider (a paid call: capped per login per day)
    if (!(await withinDailyCap("gst_lookup_limits", worker.uid, LOOKUPS_PER_DAY))) {
      throw new HttpsError("resource-exhausted", "That's a lot of GST lookups today. Please enter the details by hand, or try again tomorrow.");
    }
    let data: GstVerifiedData;

    if (settings.provider === "custom") {
      data = await fetchGstFromCustomApi(
        normalized,
        settings.customProvider?.endpoint ?? "",
        settings.customProvider?.apiKey ?? ""
      );
    } else {
      // Use the key saved in Firestore settings; fall back to the Firebase Secret
      const apiKey = settings.appyflowKey?.trim() || APPYFLOW_API_KEY.value();
      data = await fetchGstFromApi(normalized, apiKey);
    }

    // 4. Persist to cache (fire-and-forget)
    writeToCache(normalized, data).catch((err) =>
      console.error("gst_cache write failed:", err)
    );

    return data;
  }
);

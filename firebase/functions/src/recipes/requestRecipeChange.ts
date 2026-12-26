import * as admin from "firebase-admin";
import {onCall} from "../logging/log";
import {FieldValue} from "firebase-admin/firestore";
import {HttpsError} from "firebase-functions/v2/https";

import {requireRight} from "../auth/rights";
import {
  applyRecipe,
  bad,
  keepAlternates,
  parseAlternatesInput,
  parseRecipeInput,
  parseTarget,
  readTarget,
  reasonText,
  REQUESTS,
  targetFields,
  sameList,
  sameRecipe,
} from "./recipeModel";

/**
 * Ask for a product's recipe to change (Admin or Stock & Production).
 *
 *  - Stock & Production: the request waits for an Admin (status "pending").
 *    Only one request per product can wait at a time.
 *  - Admin: approved and applied at once; any request still waiting for the
 *    same product is marked "superseded".
 *  - Until approved, production keeps using the current recipe.
 *  - The percents must add up to 100%. Alternate materials ({for, code, percent})
 *    may be sent by an Admin only; anyone else's change keeps the current ones.
 */
export const requestRecipeChange = onCall({region: "us-central1"}, async (request) => {
  const caller = await requireRight(request, "recipes");
  const target = parseTarget(request.data);
  const key = targetFields(target);
  const recipe = parseRecipeInput(request.data?.recipe);
  const reason = reasonText(request.data?.reason, caller.role === "admin");

  const db = admin.firestore();
  const ref = db.collection(REQUESTS).doc();
  const by = {uid: caller.uid, name: caller.name};

  return db.runTransaction(async (tx) => {
    const pool = await readTarget(tx, db, target);
    const waiting = await tx.get(
      "productKey" in target ?
        db.collection(REQUESTS).where("productKey", "==", target.productKey).where("status", "==", "pending") :
        db.collection(REQUESTS).where("itemId", "==", target.itemId).where("status", "==", "pending"),
    );
    const isAdmin = caller.role === "admin";
    const sent = request.data?.alternates;
    const kept = keepAlternates(pool.alternates, recipe);
    const alternates = sent === undefined ? kept : parseAlternatesInput(sent, recipe);
    if (!isAdmin && !sameList(alternates, kept)) bad("Only an Admin can set alternate materials.");
    if (sameRecipe(recipe, pool.recipe) && sameList(alternates, pool.alternates)) {
      bad("That's the same as the current recipe.");
    }

    const now = FieldValue.serverTimestamp();
    if (!isAdmin && !waiting.empty) {
      throw new HttpsError(
        "failed-precondition",
        `A recipe change for this ${"productKey" in target ? "product" : "item"} is already waiting for approval.`,
      );
    }

    tx.create(ref, {
      ...key,
      productName: pool.name,
      skus: pool.skus,
      currentRecipe: pool.recipe,
      proposedRecipe: recipe,
      currentAlternates: pool.alternates,
      proposedAlternates: alternates,
      reason,
      status: isAdmin ? "approved" : "pending",
      requestedBy: by,
      requestedAt: now,
      decidedBy: isAdmin ? by : null,
      decidedAt: isAdmin ? now : null,
      decisionNote: isAdmin ? "Changed by an Admin. Applied at once." : null,
    });

    if (isAdmin) {
      applyRecipe(tx, db, pool, recipe, by, ref.id, alternates);
      for (const doc of waiting.docs) {
        tx.update(doc.ref, {
          status: "superseded",
          decidedBy: by,
          decidedAt: now,
          decisionNote: "Replaced by a newer recipe change.",
        });
      }
    }
    return {requestId: ref.id, status: isAdmin ? "approved" : "pending"};
  });
});

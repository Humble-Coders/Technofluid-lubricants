import {HttpsError} from "firebase-functions/v2/https";
import {onCall} from "../logging/log";
import {retryEntity} from "../entities/retryEntitySync";
import {retryMoneyEntry} from "../money/entries";
import {retryPurchase} from "../purchases/cancelPurchase";
import {retrySale} from "../sales/cancelSale";

/**
 * "Try again" for anything that didn't reach the books (30 Dec 2026: the four retry functions
 * merged into one, to cut what is built and stored). Input {kind, ...the same id as before}:
 *  - entity   {entityId}   needs Customers & suppliers
 *  - money    {entryId}    needs Money
 *  - sale     {saleId}     needs Sales
 *  - purchase {purchaseId} needs Purchases
 * Each answers exactly as its old function did.
 */
export const retrySync = onCall({region: "us-central1"}, async (request) => {
  const kind = (request.data as {kind?: unknown} | undefined)?.kind;
  if (kind === "entity") return retryEntity(request);
  if (kind === "money") return retryMoneyEntry(request);
  if (kind === "sale") return retrySale(request);
  if (kind === "purchase") return retryPurchase(request);
  throw new HttpsError("invalid-argument", "What should be tried again?");
});

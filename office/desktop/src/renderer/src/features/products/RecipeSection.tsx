import { Clock, Pencil, RotateCcw } from "lucide-react";
import { useMemo, useState } from "react";
import { amountsFromPercents, parseAlternates, parseRecipe, percentsFromAmounts } from "@technofluid/core";
import { Badge, Button } from "@/components/ui";
import { useStaff } from "@/features/auth/session";
import { RecipeAmounts, type AmountLine, type Amounts } from "@/features/recipes/RecipeAmounts";
import { RecipeChangeDialog } from "@/features/recipes/RecipeChangeDialog";
import { useRecipeRequests } from "@/hooks/useRecipeRequests";
import { useStockItems } from "@/hooks/useStock";
import { materialFinder } from "@/features/stock/reviewModel";
import { isMix } from "@/services/stockService";
import { canChangeRecipe } from "@/lib/access";
import type { Product } from "@/services/productService";

/** The recipe opens as 100 L, so the litres read as the percentages (Sharnya, 10 Dec 2026). */
const START_LITRES = 100;

/**
 * A product's recipe in its side panel, with "Change recipe" for Admin and Stock &
 * Production and the latest change request's status (waiting / approved / rejected).
 * The recipe shows in litres and in kg side by side (Gaurav, 10 Dec 2026), as a calculator:
 * any figure can be typed and the other unit follows (a batch typed in kg is split by the
 * percentages in kg); nothing is saved from here. Amounts that make a different recipe can be
 * taken into "Change recipe".
 */
export function RecipeSection({ product: p }: { product: Product }) {
  // Starts again whenever the product or its saved recipe changes.
  return <RecipeSectionInner key={`${p.sku}|${p.recipe.join(",")}`} product={p} />;
}

function RecipeSectionInner({ product: p }: { product: Product }) {
  const { role, access } = useStaff();
  const allowed = canChangeRecipe(access);
  const [open, setOpen] = useState(false);
  const requests = useRecipeRequests(allowed && p.productKey ? { productKey: p.productKey } : null);
  const latest = requests.status === "ready" ? requests.data[0] : undefined;
  const alternates = parseAlternates(p.recipeAlternates ?? []);
  const stock = useStockItems();
  const find = useMemo(() => materialFinder(stock.status === "ready" ? stock.data : []), [stock]);
  const ingredients = useMemo(() => parseRecipe(p.recipe), [p.recipe]);
  const saved = ingredients.map((i) => (i.percentBp === null ? null : i.percentBp / 100));
  const lines: AmountLine[] = ingredients.map((i, n) => {
    const m = find(i.code);
    return { key: `${n}-${i.code}`, code: i.code, densityKgPerL: m?.densityKgPerL ?? null, unknown: !m };
  });
  // Compared with how the saved recipe opens (so a recipe that doesn't make 100% isn't flagged by itself).
  const [start] = useState<Amounts>(() => ({ basis: "L", qty: amountsFromPercents(saved, START_LITRES) }));
  const [amounts, setAmounts] = useState<Amounts>(start);
  const startPercents = percentsFromAmounts(start.qty);
  // The recipe these amounts make, by the unit the batch was typed in.
  const now = percentsFromAmounts(amounts.qty);
  const differs = now.some((x, i) => x !== startPercents[i]);
  const reset = () => setAmounts(start);
  const sum = (xs: readonly number[]) => xs.reduce((t, l) => t + l, 0);
  const changed = differs || amounts.basis !== start.basis || Math.abs(sum(amounts.qty) - sum(start.qty)) > 0.0005;
  const mixes = ingredients.map((i) => ({ code: i.code, m: find(i.code) })).filter((x) => x.m && isMix(x.m.kind));
  const [proposal, setProposal] = useState<string[] | null>(null);

  return (
    <section>
      <div className="mb-2 flex min-h-7 items-center gap-2">
        <h3 className="min-w-0 flex-1 text-label font-semibold text-ink">Recipe</h3>
        {allowed ? (
          <Button size="sm" variant="ghost" onClick={() => setOpen(true)} icon={<Pencil />} className="-mr-2.5">
            Change recipe
          </Button>
        ) : null}
      </div>
      {p.recipe.length === 0 ? (
        <p className="text-label text-ink-muted">No recipe recorded.</p>
      ) : (
        <div className="space-y-2">
          <RecipeAmounts lines={lines} amounts={amounts} recipePercents={saved} onChange={(next) => setAmounts(next)} />
          {changed ? (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-caption">
              <span className="text-ink-muted">{differs ? `These amounts make a different recipe (% by ${amounts.basis}). Nothing is saved.` : "Worked out for this batch. Nothing is saved."}</span>
              <button type="button" onClick={reset} className="inline-flex items-center gap-1 font-medium text-accent hover:underline">
                <RotateCcw className="size-3" aria-hidden /> Back to the recipe
              </button>
              {differs && allowed ? (
                <button
                  type="button"
                  onClick={() => setProposal(ingredients.map((ing, i) => `${ing.code}/${now[i] ?? ""}`))}
                  className="font-medium text-accent hover:underline"
                >
                  Use as new recipe…
                </button>
              ) : null}
            </div>
          ) : null}
          {mixes.length || alternates.length ? (
            <ul className="space-y-1 text-caption text-ink-muted">
              {mixes.map(({ code, m }) => (
                <li key={`mix-${code}`} className="flex flex-wrap items-center gap-1.5">
                  <span className="font-mono text-ink">{code}</span>
                  <Badge tone="neutral">
                    {m!.kind === "premix" ? "Premix" : "Blend"} · {m!.stockMode === "stocked" ? "kept in stock" : "mixed on the spot"}
                  </Badge>
                </li>
              ))}
              {alternates.map((a) => (
                <li key={`alt-${a.main}-${a.ingredient.code}`}>
                  Instead of <span className="font-mono text-ink">{a.main}</span>: <span className="font-mono text-ink">{a.ingredient.code}</span>
                  {a.ingredient.percentBp === null ? " (no %)" : ` at ${a.ingredient.percentBp / 100}%`}
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      )}
      {latest ? (
        <p className="mt-3 flex flex-wrap items-center gap-1.5 text-caption text-ink-muted">
          {latest.status === "approved" ? (
            <span>Last change approved ·</span>
          ) : (
            <Badge tone={latest.status === "pending" ? "warning" : latest.status === "rejected" ? "danger" : "neutral"}>
              {latest.status === "pending" ? <Clock /> : null}
              {latest.status === "pending" ? "Change waiting for approval" : latest.status === "rejected" ? "Last change rejected" : "Last change replaced"}
            </Badge>
          )}
          <span>
            asked by {latest.requestedBy}
            {latest.status === "rejected" && latest.decisionNote ? `: “${latest.decisionNote}”` : ""}
          </span>
        </p>
      ) : null}
      {open || proposal ? (
        <RecipeChangeDialog
          target={{ productKey: p.productKey }}
          productName={[p.name, p.grade].filter(Boolean).join(" ")}
          currentRecipe={proposal ?? p.recipe}
          currentAlternates={p.recipeAlternates}
          onClose={() => {
            setOpen(false);
            setProposal(null);
          }}
        />
      ) : null}
    </section>
  );
}

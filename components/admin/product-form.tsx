"use client";

import { useState } from "react";
import { Box, Layers, Warehouse } from "lucide-react";
import { Link } from "@/i18n/navigation";
import { marginOf } from "@/lib/admin/margin";
import { saveProductAction } from "@/lib/admin/actions";
import { pickI18n } from "@/lib/i18n";
import type { Locale } from "@/i18n/routing";
import type { BrandItem, CategoryItem } from "@/lib/queries";
import { cn } from "@/lib/utils";
import { LangFields } from "@/components/admin/lang-fields";
import { Hint } from "@/components/admin/hint";
import { EurFromCzk } from "@/components/admin/eur-from-czk";
import { ProductSpecs, type SpecRow } from "@/components/admin/product-specs";
import {
  ProductVariants,
  type VariantRow,
} from "@/components/admin/product-variants";
import { UpsellPicker } from "@/components/admin/upsell-picker";

const input =
  "w-full rounded-lg border border-cream-dark bg-white px-3 py-2 text-sm outline-none focus:border-forest";
const label = "flex flex-col gap-1.5 text-sm";
const legend = "text-xs font-semibold uppercase tracking-wide text-gray-soft";
const card = "space-y-4 rounded-xl border border-cream-dark bg-white p-4";
const cardTitle = "font-display font-semibold text-ink";

type ProductRow = {
  id: string;
  slug: string;
  sku: string | null;
  name_i18n: Record<string, string> | null;
  short_description_i18n: Record<string, string> | null;
  description_i18n: Record<string, string> | null;
  price_czk: number;
  price_eur: number | null;
  compare_at_czk: number | null;
  compare_at_eur: number | null;
  purchase_price_czk?: number | null;
  weight_kg?: number | null;
  length_cm?: number | null;
  width_cm?: number | null;
  height_cm?: number | null;
  stock_qty: number;
  is_new?: boolean;
  supplier_stock?: boolean;
  low_stock_threshold?: number | null;
  category_id: string | null;
  brand_id: string | null;
  is_published: boolean;
  is_featured: boolean;
  vat_rate?: number;
};

const minor = (v: number | null | undefined) =>
  v == null ? "" : String(v / 100);

export function ProductForm({
  product,
  categories,
  brands,
  locale,
  attributes = [],
  specKeys = [],
  keyValues = {},
  variants = [],
  imagesSlot,
  allProducts = [],
  upsellIds = [],
  vatPayer = false,
}: {
  product?: ProductRow;
  categories: CategoryItem[];
  brands: BrandItem[];
  locale: Locale;
  attributes?: SpecRow[];
  specKeys?: string[];
  keyValues?: Record<string, string[]>;
  variants?: VariantRow[];
  imagesSlot?: React.ReactNode;
  allProducts?: { id: string; name: string }[];
  upsellIds?: string[];
  /** Obchod je plátce DPH (DIČ v Nastavení) → marže z ceny bez DPH. */
  vatPayer?: boolean;
}) {
  const n = product?.name_i18n ?? {};
  const sd = product?.short_description_i18n ?? {};
  const d = product?.description_i18n ?? {};

  const [mode, setMode] = useState<"simple" | "variants">(
    variants.length > 0 ? "variants" : "simple",
  );
  const hasVariants = mode === "variants";

  const typeBtn = (active: boolean) =>
    cn(
      "flex flex-1 items-center gap-3 rounded-xl border-2 p-4 text-left transition-colors",
      active
        ? "border-forest bg-forest/5"
        : "border-cream-dark bg-white hover:border-forest/40",
    );

  return (
    <form action={saveProductAction} className="max-w-6xl">
      {product && <input type="hidden" name="id" value={product.id} />}
      <input type="hidden" name="locale" value={locale} />

      {/* Typ produktu */}
      <div className="mb-6 flex flex-col gap-3 sm:flex-row">
        <button
          type="button"
          onClick={() => setMode("simple")}
          className={typeBtn(!hasVariants)}
        >
          <Box
            className={cn(
              "size-6 shrink-0",
              !hasVariants ? "text-forest" : "text-gray-soft",
            )}
          />
          <span>
            <span className="block font-semibold text-ink">Jednoduchý produkt</span>
            <span className="block text-xs text-gray-soft">
              Jedna cena a sklad.
            </span>
          </span>
        </button>
        <button
          type="button"
          onClick={() => setMode("variants")}
          className={typeBtn(hasVariants)}
        >
          <Layers
            className={cn(
              "size-6 shrink-0",
              hasVariants ? "text-forest" : "text-gray-soft",
            )}
          />
          <span>
            <span className="block font-semibold text-ink">
              Produkt s variantami
            </span>
            <span className="block text-xs text-gray-soft">
              Např. výkon, velikost — vlastní cena, sklad, obrázek i parametry.
            </span>
          </span>
        </button>
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        {/* Levý sloupec — obsah */}
        <div className="space-y-6 lg:col-span-2">
          <div className="rounded-xl border border-cream-dark bg-paper p-4">
            <Hint>
              Přepni jazyk a vyplň překlad. Čeština je základ, EN/DE se zobrazí
              zákazníkům podle jejich jazyka (chybějící překlad se doplní z
              češtiny).
            </Hint>
            <div className="mt-4">
              <LangFields
                fields={[
                  { name: "name", label: "Název", values: n },
                  {
                    name: "short_description",
                    label: "Krátký popis (perex)",
                    type: "textarea",
                    rows: 2,
                    values: sd,
                  },
                  {
                    name: "description",
                    label: "Popis",
                    type: "rich",
                    values: d,
                  },
                ]}
              />
            </div>
          </div>

          {imagesSlot}

          {/* Parametry společné pro celý produkt (u variant platí pro všechny). */}
          <ProductSpecs
            initial={attributes}
            keys={specKeys}
            keyValues={keyValues}
            variantMode={hasVariants}
          />

          {/* Varianty — jen v režimu „s variantami"; jinak je vyčistíme. */}
          {hasVariants ? (
            <ProductVariants initial={variants} />
          ) : (
            <input type="hidden" name="variants" value="[]" />
          )}

          <UpsellPicker
            allProducts={allProducts}
            selected={upsellIds}
            currentId={product?.id}
          />
        </div>

        {/* Pravý sloupec — postranní panel */}
        <div className="space-y-6">
          {/* Ceny */}
          <div className={card}>
            <p className={cardTitle}>Ceny</p>
            {hasVariants ? (
              <div className="space-y-3">
                <p className="text-xs text-gray-soft">
                  Ceny a sklad se zadávají u jednotlivých variant níže. Zde
                  můžeš nechat volitelně původní cenu (pro zobrazení slevy).
                </p>
                <div className="grid gap-4 sm:grid-cols-2">
                  <label className={label}>
                    <span className={legend}>Původní Kč (sleva)</span>
                    <input name="compare_at_czk" inputMode="decimal" defaultValue={minor(product?.compare_at_czk)} className={input} />
                  </label>
                  <label className={label}>
                    <span className={legend}>Původní € (sleva)</span>
                    <input name="compare_at_eur" inputMode="decimal" defaultValue={minor(product?.compare_at_eur)} className={input} />
                  </label>
                </div>
              </div>
            ) : (
              <>
                <div className="grid gap-4 sm:grid-cols-2">
                  <label className={label}>
                    <span className={legend}>Cena Kč</span>
                    <input name="price_czk" inputMode="decimal" defaultValue={minor(product?.price_czk)} className={input} />
                  </label>
                  <label className={label}>
                    <span className={legend}>Cena €</span>
                    <input name="price_eur" inputMode="decimal" defaultValue={minor(product?.price_eur)} className={input} />
                  </label>
                  <label className={label}>
                    <span className={legend}>Původní Kč (sleva)</span>
                    <input name="compare_at_czk" inputMode="decimal" defaultValue={minor(product?.compare_at_czk)} className={input} />
                  </label>
                  <label className={label}>
                    <span className={legend}>Původní € (sleva)</span>
                    <input name="compare_at_eur" inputMode="decimal" defaultValue={minor(product?.compare_at_eur)} className={input} />
                  </label>
                </div>
                <EurFromCzk
                  pairs={[
                    ["price_czk", "price_eur"],
                    ["compare_at_czk", "compare_at_eur"],
                  ]}
                />
              </>
            )}
          </div>

          {/* Nákupní cena (pro hodnotu zásob a marži v sekci Sklad) */}
          <div className={card}>
            <p className={cardTitle}>Nákup</p>
            <PurchasePriceField
              initialPurchase={minor(product?.purchase_price_czk)}
              initialPrice={minor(product?.price_czk)}
              initialVat={String(product?.vat_rate ?? 21)}
              vatPayer={vatPayer}
              hasVariants={variants.length > 0}
            />
            <label className="flex flex-col gap-1.5">
              <span className="text-xs font-semibold uppercase tracking-wide text-gray-soft">Hmotnost kg (vč. obalu)</span>
              <input
                name="weight_kg"
                inputMode="decimal"
                placeholder="např. 0,8"
                defaultValue={product?.weight_kg ?? ""}
                className={input}
              />
              <span className="text-xs text-gray-soft">Pro cenu dopravy a hmotnost zásilky. Prázdné = nepočítá se.</span>
            </label>
            <div className="flex flex-col gap-1.5">
              <span className="text-xs font-semibold uppercase tracking-wide text-gray-soft">Rozměry cm (D × Š × V, vč. obalu)</span>
              <div className="grid grid-cols-3 gap-2">
                {(
                  [
                    ["length_cm", "délka", product?.length_cm],
                    ["width_cm", "šířka", product?.width_cm],
                    ["height_cm", "výška", product?.height_cm],
                  ] as const
                ).map(([name, ph, v]) => (
                  <input key={name} name={name} inputMode="decimal" placeholder={ph} defaultValue={v ?? ""} className={input} />
                ))}
              </div>
              <span className="text-xs text-gray-soft">
                Zobrazí se u produktu, pomůžou vybrat krabici při balení a v pokladně skryjí Z-BOX / InPost box, když se zboží nevejde.
              </span>
            </div>
            {product && (
              <Link href={`/admin/stock/${product.id}`} className="inline-flex items-center gap-2 text-sm font-semibold text-forest hover:underline">
                <Warehouse className="size-4" /> Sklad a pohyby produktu
              </Link>
            )}
          </div>

          {/* Zařazení */}
          <div className={card}>
            <p className={cardTitle}>Zařazení</p>
            <div className="grid gap-4 sm:grid-cols-2">
              <label className={label}>
                <span className={legend}>Slug</span>
                <input name="slug" required defaultValue={product?.slug ?? ""} className={input} />
              </label>
              <label className={label}>
                <span className={legend}>SKU</span>
                <input name="sku" defaultValue={product?.sku ?? ""} className={input} />
              </label>
              <label className={label}>
                <span className={legend}>Kategorie</span>
                <select name="category_id" defaultValue={product?.category_id ?? ""} className={input}>
                  <option value="">—</option>
                  {categories.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.parent_id ? "— " : ""}
                      {pickI18n(c.name_i18n, locale, c.name)}
                    </option>
                  ))}
                </select>
              </label>
              <label className={label}>
                <span className={legend}>Značka</span>
                <select name="brand_id" defaultValue={product?.brand_id ?? ""} className={input}>
                  <option value="">—</option>
                  {brands.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name}
                    </option>
                  ))}
                </select>
              </label>
              {!hasVariants && (
                <label className={label}>
                  <span className={legend}>Skladem (ks)</span>
                  <input name="stock_qty" type="number" min={0} defaultValue={product?.stock_qty ?? 0} className={input} />
                </label>
              )}
            </div>
            {hasVariants && (
              <p className="text-xs text-gray-soft">
                Sklad se řídí variantami (součet jejich skladů).
              </p>
            )}
            <label className={label}>
              <span className={legend}>Upozornit na docházející sklad při (ks)</span>
              <input
                name="low_stock_threshold"
                type="number"
                min={0}
                defaultValue={product?.low_stock_threshold ?? ""}
                placeholder="prázdné = nehlídat"
                className={input}
              />
              <span className="text-xs text-gray-soft">
                Klesne-li sklad (u variant součet) na tuto hodnotu nebo pod ni, přijde obchodu e-mail. Jednou, znovu až po naskladnění.
              </span>
            </label>
          </div>

          {/* DPH */}
          <div className={card}>
            <p className={cardTitle}>DPH</p>
            <label className={label}>
              <span className={legend}>Sazba DPH</span>
              <select name="vat_rate" defaultValue={String(product?.vat_rate ?? 21)} className={input}>
                <option value="21">21 % (základní)</option>
                <option value="12">12 % (snížená — krmiva, knihy…)</option>
                <option value="0">0 % (osvobozeno)</option>
              </select>
            </label>
            <p className="text-xs text-gray-soft">
              Ceny jsou včetně DPH. Sazba se propíše do položek objednávky a na fakturu.
            </p>
          </div>

          {/* Stav */}
          <div className={card}>
            <p className={cardTitle}>Stav</p>
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" name="is_published" defaultChecked={product?.is_published ?? false} className="size-4 accent-forest" />
              Publikováno
            </label>
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" name="is_featured" defaultChecked={product?.is_featured ?? false} className="size-4 accent-forest" />
              Doporučujeme
            </label>
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" name="is_new" defaultChecked={product?.is_new ?? false} className="size-4 accent-forest" />
              Novinka
            </label>
            <label className="flex items-start gap-2 text-sm">
              <input type="checkbox" name="supplier_stock" defaultChecked={product?.supplier_stock ?? false} className="mt-0.5 size-4 accent-forest" />
              <span>
                Skladem u dodavatele — dodání do 5 pracovních dnů
                <span className="block text-xs text-gray-soft">
                  Zákazník může objednat, i když je vlastní sklad na nule. Objednané kusy pak sklad ukáže v záporu, dokud je nenaskladníte.
                </span>
              </span>
            </label>
          </div>

          <button type="submit" className="w-full rounded-lg bg-forest px-6 py-2.5 text-sm font-semibold text-white hover:bg-forest-light">
            Uložit produkt
          </button>
        </div>
      </div>
    </form>
  );
}

/* ── Nákupní cena + živý náhled marže ──────────────────────────────────── */

const parseKc = (v: string): number | null => {
  const n = parseFloat(v.replace(/\s/g, "").replace(",", "."));
  return Number.isFinite(n) && n >= 0 ? n : null;
};
const fmtKc = (v: number) =>
  new Intl.NumberFormat("cs-CZ", { style: "currency", currency: "CZK", maximumFractionDigits: 2 }).format(v);

function PurchasePriceField({
  initialPurchase,
  initialPrice,
  initialVat,
  vatPayer,
  hasVariants,
}: {
  initialPurchase: string;
  initialPrice: string;
  initialVat: string;
  vatPayer: boolean;
  hasVariants: boolean;
}) {
  const [purchase, setPurchase] = useState(initialPurchase);
  const [price, setPrice] = useState(initialPrice);
  const [vat, setVat] = useState(initialVat);

  // Cena a sazba DPH jsou jinde ve formuláři (neřízená pole) → poslouchat změny celého formuláře.
  const watchForm = (el: HTMLDivElement | null) => {
    const form = el?.closest("form");
    if (!form) return;
    const onChange = (e: Event) => {
      const t = e.target as HTMLInputElement | HTMLSelectElement;
      if (t.name === "price_czk") setPrice(t.value);
      if (t.name === "vat_rate") setVat(t.value);
    };
    form.addEventListener("input", onChange);
    form.addEventListener("change", onChange);
    return () => {
      form.removeEventListener("input", onChange);
      form.removeEventListener("change", onChange);
    };
  };

  const m = marginOf(parseKc(price), parseKc(purchase), Number(vat) || 0, vatPayer);
  const tone = m == null ? "" : m.margin < 0 ? "text-error" : m.pct < 20 ? "text-earth" : "text-success";

  return (
    <div ref={watchForm} className="flex flex-col gap-1.5">
      <label className="flex flex-col gap-1.5">
        <span className="text-xs font-semibold uppercase tracking-wide text-gray-soft">Nákupní cena Kč (bez DPH, za kus)</span>
        <input
          name="purchase_price_czk"
          inputMode="decimal"
          value={purchase}
          onChange={(e) => setPurchase(e.target.value)}
          placeholder="nepovinné"
          className="w-full rounded-lg border border-cream-dark bg-white px-3 py-2 text-sm outline-none focus:border-forest"
        />
      </label>
      {m ? (
        <p className="text-sm">
          Marže <span className={`font-mono font-semibold ${tone}`}>{fmtKc(m.margin)}</span> na kus ·{" "}
          <span className={`font-mono font-semibold ${tone}`}>{String(m.pct).replace(".", ",")} %</span> z ceny
          {vatPayer ? ` bez DPH (${fmtKc(m.net)})` : ""}
          {m.markup != null && <span className="text-gray-soft"> · přirážka {String(m.markup).replace(".", ",")} %</span>}
        </p>
      ) : (
        <p className="text-xs text-gray-soft">
          {parseKc(purchase) == null ? "Vyplň nákupní cenu a uvidíš marži." : "Pro výpočet marže vyplň prodejní cenu Kč."}
        </p>
      )}
      <p className="text-xs text-gray-soft">
        Používá se pro marži v Analytice a hodnotu zásob ve Skladu.
        {hasVariants && " Varianty s jinou nákupní cenou ji mají vlastní (sloupec „Nákup Kč“ u variant), prázdná = tato cena."}
      </p>
    </div>
  );
}

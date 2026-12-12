import { createClient } from "@/lib/supabase/server";
import { getComgateConfig } from "@/lib/comgate/client";
import {
  compareForLocale,
  discountPercent,
  formatPrice,
  localeCurrency,
  pickI18n,
  priceForLocale,
} from "@/lib/i18n";
import type { Locale } from "@/i18n/routing";

export type I18n = Record<string, string> | null;

export type ProductImage = { url: string; alt: string | null; sort_order: number };

export type VariantAttr = {
  key: string;
  value: string;
  key_i18n: I18n;
  value_i18n: I18n;
};

export type ProductVariant = {
  id: string;
  name: string;
  name_i18n: I18n;
  sku: string | null;
  price_czk: number | null;
  price_eur: number | null;
  stock_qty: number;
  image_url: string | null;
  attributes: VariantAttr[] | null;
  sort_order: number;
};

export type ProductListItem = {
  id: string;
  slug: string;
  name: string;
  name_i18n: I18n;
  short_description_i18n?: I18n;
  price_czk: number;
  price_eur: number | null;
  compare_at_czk: number | null;
  compare_at_eur: number | null;
  stock_qty: number;
  /** Skladem u dodavatele — lze objednat i bez vlastního skladu (dodání do 5 pracovních dnů). */
  supplier_stock: boolean;
  is_featured: boolean;
  is_new: boolean;
  brand: { name: string; slug: string } | null;
  image: { url: string; alt: string | null } | null; // primární obrázek
  variants: {
    price_czk: number | null;
    price_eur: number | null;
    stock_qty: number;
  }[];
};

export type ProductDetail = Omit<ProductListItem, "brand" | "variants"> & {
  brand: {
    name: string;
    slug: string;
    logo_url: string | null;
    description_i18n: I18n;
  } | null;
  sku: string | null;
  short_description: string | null;
  short_description_i18n: I18n;
  description: string | null;
  description_i18n: I18n;
  category_id: string | null;
  category: { slug: string; name_i18n: I18n } | null;
  /** Hmotnost (kg) a rozměry (cm) vč. obalu — null = nezadáno. */
  weight_kg: number | null;
  length_cm: number | null;
  width_cm: number | null;
  height_cm: number | null;
  product_attribute: {
    key: string;
    value: string;
    key_i18n: I18n;
    value_i18n: I18n;
    sort_order: number;
  }[];
  images: ProductImage[];
  variants: ProductVariant[];
};

/** Primární obrázek = nejnižší sort_order. */
function pickImage(
  images: ProductImage[] | null | undefined,
): { url: string; alt: string | null } | null {
  if (!images || images.length === 0) return null;
  const first = [...images].sort((a, b) => a.sort_order - b.sort_order)[0];
  return { url: first.url, alt: first.alt };
}

type RawListRow = Omit<ProductListItem, "image" | "variants"> & {
  product_image: ProductImage[] | null;
  product_variant:
    | { price_czk: number | null; price_eur: number | null; stock_qty: number }[]
    | null;
};

/** Doplní `image` (primární) + `variants` a odstraní surová pole. */
function normalizeList(data: unknown): ProductListItem[] {
  return ((data ?? []) as RawListRow[]).map(
    ({ product_image, product_variant, ...rest }) => ({
      ...rest,
      image: pickImage(product_image),
      variants: product_variant ?? [],
    }),
  );
}

export type CategoryItem = {
  id: string;
  slug: string;
  name: string;
  name_i18n: I18n;
  description_i18n?: I18n;
  parent_id?: string | null;
  icon?: string | null;
  icon_url?: string | null;
};

export type BrandItem = { id: string; slug: string; name: string };

export type ProductFilters = {
  category?: string;
  brand?: string;
  q?: string;
  sort?: string;
  inStock?: boolean;
  onSale?: boolean;
  priceMin?: number; // v minor units (haléře/eurocenty)
  priceMax?: number; // v minor units
  attrs?: { key: string; value: string }[]; // filtr podle parametrů (product_attribute)
};

export type AttrFacet = {
  key: string;
  label: string;
  values: { value: string; label: string; count: number }[];
};


/** Cenové rozpětí publikovaných produktů v dané kategorii (pro filtr). */
export async function getPriceRange(
  locale: Locale,
  category?: string,
): Promise<{ min: number; max: number }> {
  const supabase = await createClient();
  const priceCol = localeCurrency[locale] === "CZK" ? "price_czk" : "price_eur";
  let query = supabase
    .from("product")
    .select(priceCol)
    .eq("is_published", true)
    .gt(priceCol, 0);
  if (category) {
    const ids = await categoryAndDescendantIds(category);
    if (ids.length === 0) return { min: 0, max: 0 };
    query = query.in("category_id", ids);
  }
  const { data } = await query;
  const prices = ((data ?? []) as Record<string, number>[])
    .map((r) => r[priceCol])
    .filter((n) => typeof n === "number" && n > 0);
  if (prices.length === 0) return { min: 0, max: 0 };
  // Zaokrouhleno na celé jednotky měny (haléře → Kč), pro hezčí meze filtru
  return {
    min: Math.floor(Math.min(...prices) / 100) * 100,
    max: Math.ceil(Math.max(...prices) / 100) * 100,
  };
}

const LIST_COLS =
  "id,slug,name,name_i18n,short_description_i18n,price_czk,price_eur,compare_at_czk,compare_at_eur,stock_qty,supplier_stock,is_featured,is_new, brand:brand_id(name,slug), product_image(url,alt,sort_order), product_variant(price_czk,price_eur,stock_qty)";

export async function getProducts(opts?: {
  featured?: boolean;
  isNew?: boolean;
}): Promise<ProductListItem[]> {
  const supabase = await createClient();
  let query = supabase
    .from("product")
    .select(LIST_COLS)
    .eq("is_published", true)
    .order("created_at", { ascending: false });
  if (opts?.featured) query = query.eq("is_featured", true);
  if (opts?.isNew) query = query.eq("is_new", true);
  const { data } = await query;
  return normalizeList(data);
}

/** Produkty podle ID (oblíbené v účtu) — v zadaném pořadí, jen publikované. */
export async function getProductsByIds(ids: string[]): Promise<ProductListItem[]> {
  if (ids.length === 0) return [];
  const supabase = await createClient();
  const { data } = await supabase
    .from("product")
    .select(LIST_COLS)
    .eq("is_published", true)
    .in("id", ids);
  const list = normalizeList(data);
  const order = new Map(ids.map((id, i) => [id, i]));
  return list.sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0));
}

/** Nejnovější produkty pro záložní výběr do carouselu. */
export async function getNewProducts(limit = 4): Promise<ProductListItem[]> {
  const supabase = await createClient();
  const { data } = await supabase
    .from("product")
    .select(LIST_COLS)
    .eq("is_published", true)
    .order("created_at", { ascending: false })
    .limit(limit);
  return normalizeList(data);
}

/** Produkty ve slevě (compare_at nastaveno) */
export async function getSaleProducts(limit = 4): Promise<ProductListItem[]> {
  const supabase = await createClient();
  const { data } = await supabase
    .from("product")
    .select(LIST_COLS)
    .eq("is_published", true)
    .not("compare_at_czk", "is", null)
    .order("created_at", { ascending: false })
    .limit(limit);
  return normalizeList(data);
}

export async function getProductBySlug(
  slug: string,
): Promise<ProductDetail | null> {
  const supabase = await createClient();
  const { data } = await supabase
    .from("product")
    .select(
      "id,slug,name,name_i18n,sku,short_description,short_description_i18n,description,description_i18n,price_czk,price_eur,compare_at_czk,compare_at_eur,stock_qty,supplier_stock,is_featured,is_new,category_id,weight_kg,length_cm,width_cm,height_cm, brand:brand_id(name,slug,logo_url,description_i18n), category:category_id(slug,name_i18n), product_attribute(key,value,key_i18n,value_i18n,sort_order), product_image(url,alt,sort_order), product_variant(id,name,name_i18n,sku,price_czk,price_eur,stock_qty,image_url,attributes,sort_order)",
    )
    .eq("slug", slug)
    .eq("is_published", true)
    .maybeSingle();
  if (!data) return null;

  const { product_image, product_variant, ...rest } =
    data as unknown as ProductDetail & {
      product_image: ProductImage[] | null;
      product_variant: ProductVariant[] | null;
    };
  const images = [...(product_image ?? [])].sort(
    (a, b) => a.sort_order - b.sort_order,
  );
  const variants = [...(product_variant ?? [])].sort(
    (a, b) => a.sort_order - b.sort_order,
  );
  return { ...rest, image: pickImage(images), images, variants };
}

/**
 * Nejnižší cena produktu za posledních 30 dní (pro zobrazení u slev dle Omnibus).
 * Vrací minor units pro CZK i EUR; null pokud není historie.
 */
export async function getLowestPrice30d(
  productId: string,
): Promise<{ czk: number | null; eur: number | null }> {
  const supabase = await createClient();
  const since = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();
  const { data } = await supabase
    .from("product_price_history")
    .select("price_czk, price_eur")
    .eq("product_id", productId)
    .gte("recorded_at", since);
  const rows = data ?? [];
  if (rows.length === 0) return { czk: null, eur: null };
  const czk = Math.min(...rows.map((r) => r.price_czk));
  const eurs = rows
    .map((r) => r.price_eur)
    .filter((n): n is number => typeof n === "number");
  return { czk, eur: eurs.length ? Math.min(...eurs) : null };
}

export async function getRootCategories(): Promise<CategoryItem[]> {
  const supabase = await createClient();
  const { data } = await supabase
    .from("category")
    .select("id,slug,name,name_i18n,sort_order,icon,icon_url")
    .is("parent_id", null)
    .eq("is_published", true)
    .order("sort_order");
  return (data ?? []) as unknown as CategoryItem[];
}

/** Všechny publikované kategorie (rodičovské i pod) — pro filtry a strom */
export async function getAllCategories(): Promise<CategoryItem[]> {
  const supabase = await createClient();
  const { data } = await supabase
    .from("category")
    .select("id,slug,name,name_i18n,parent_id,sort_order,icon,icon_url")
    .eq("is_published", true)
    .order("sort_order");
  return (data ?? []) as unknown as CategoryItem[];
}

/** Nadřazené kategorie od kořene k rodiči (pro drobečkovou navigaci); chrání před cyklem. */
export function categoryAncestors(all: CategoryItem[], parentId: string | null): CategoryItem[] {
  const byId = new Map(all.map((c) => [c.id, c]));
  const chain: CategoryItem[] = [];
  let cur = parentId ? byId.get(parentId) : undefined;
  while (cur && chain.length < 10 && !chain.includes(cur)) {
    chain.unshift(cur);
    cur = cur.parent_id ? byId.get(cur.parent_id) : undefined;
  }
  return chain;
}

export async function getCategoryBySlug(
  slug: string,
): Promise<CategoryItem | null> {
  const supabase = await createClient();
  const { data } = await supabase
    .from("category")
    .select("id,slug,name,name_i18n,description_i18n,parent_id")
    .eq("slug", slug)
    .eq("is_published", true)
    .maybeSingle();
  return (data as unknown as CategoryItem) ?? null;
}

export type ShippingMethodItem = {
  id: string;
  code: string;
  name_i18n: I18n;
  carrier: string;
  price_czk: number;
  price_eur: number | null;
  /** Nad tuto hmotnost košíku (kg) platí heavy_price_* (null = jedna cena). */
  heavy_from_kg: number | null;
  heavy_price_czk: number | null;
  heavy_price_eur: number | null;
  /** Vlastní ceny pro jiné země než CZ (`{"SK": {price_czk, …}}`). */
  country_prices: unknown;
  /** Země, kde se doprava nabízí (null = všude). */
  countries: string[] | null;
  pickup_point: boolean;
};

export type PaymentMethodItem = {
  id: string;
  code: string;
  name_i18n: I18n;
  provider: string;
  fee_czk: number;
  fee_eur: number | null;
  /** Země, kde se platba nabízí (null = všude) — dobírka jen CZ/SK. */
  countries: string[] | null;
};

/** Aktivní dopravní metody (RLS: public read jen is_active=true). */
export async function getShippingMethods(): Promise<ShippingMethodItem[]> {
  const supabase = await createClient();
  const { data } = await supabase
    .from("shipping_method")
    .select("id,code,name_i18n,carrier,price_czk,price_eur,heavy_from_kg,heavy_price_czk,heavy_price_eur,country_prices,countries,pickup_point,sort_order")
    .eq("is_active", true)
    .order("sort_order");
  return (data ?? []) as unknown as ShippingMethodItem[];
}

/** Aktivní platební metody. Comgate se skryje, dokud nejsou přístupy (nemá smysl nabízet nefunkční). */
export async function getPaymentMethods(): Promise<PaymentMethodItem[]> {
  const supabase = await createClient();
  const { data } = await supabase
    .from("payment_method")
    .select("id,code,name_i18n,provider,fee_czk,fee_eur,countries,sort_order")
    .eq("is_active", true)
    .order("sort_order");
  const methods = (data ?? []) as unknown as PaymentMethodItem[];
  // Comgate nabízet jen s vyplněnými klíči (Nastavení → Integrace), jinak by platba selhala.
  if (!methods.some((m) => m.provider === "comgate")) return methods;
  const comgateReady = Boolean(await getComgateConfig());
  return comgateReady ? methods : methods.filter((m) => m.provider !== "comgate");
}

export async function getBrands(): Promise<BrandItem[]> {
  const supabase = await createClient();
  const { data } = await supabase
    .from("brand")
    .select("id,slug,name,sort_order")
    .eq("is_published", true)
    .order("sort_order");
  return (data ?? []) as unknown as BrandItem[];
}

export type MenuCategory = {
  slug: string;
  name: string;
  icon: string | null;
  iconUrl: string | null;
  subcategories: { slug: string; name: string }[];
  product: {
    slug: string;
    name: string;
    imageUrl: string | null;
    priceLabel: string;
  } | null;
};

/** Data pro megamenu: kořenové kategorie + podkategorie + náhodný produkt z kategorie. */
export async function getMenuData(locale: Locale): Promise<MenuCategory[]> {
  const supabase = await createClient();
  const [{ data: cats }, { data: prods }] = await Promise.all([
    supabase
      .from("category")
      .select("id,slug,name,name_i18n,parent_id,sort_order,icon,icon_url")
      .eq("is_published", true)
      .order("sort_order"),
    supabase
      .from("product")
      .select(
        "id,slug,name,name_i18n,price_czk,price_eur,category_id, product_image(url,sort_order)",
      )
      .eq("is_published", true),
  ]);

  const categories = (cats ?? []) as {
    id: string;
    slug: string;
    name: string;
    name_i18n: I18n;
    parent_id: string | null;
    icon: string | null;
    icon_url: string | null;
  }[];
  type ProdRow = {
    slug: string;
    name: string;
    name_i18n: I18n;
    price_czk: number;
    price_eur: number | null;
    category_id: string | null;
    product_image: { url: string; sort_order: number }[] | null;
  };
  const products = (prods ?? []) as unknown as ProdRow[];

  return categories
    .filter((c) => !c.parent_id)
    .map((root) => {
      const subs = categories.filter((c) => c.parent_id === root.id);
      const catIds = new Set([root.id, ...subs.map((s) => s.id)]);
      const inCat = products.filter(
        (p) => p.category_id && catIds.has(p.category_id),
      );
      const pick = inCat.length
        ? inCat[Math.floor(Math.random() * inCat.length)]
        : null;
      const img = pick?.product_image?.length
        ? [...pick.product_image].sort((a, b) => a.sort_order - b.sort_order)[0]
            .url
        : null;

      return {
        slug: root.slug,
        name: pickI18n(root.name_i18n, locale, root.name),
        icon: root.icon,
        iconUrl: root.icon_url,
        subcategories: subs.map((s) => ({
          slug: s.slug,
          name: pickI18n(s.name_i18n, locale, s.name),
        })),
        product: pick
          ? {
              slug: pick.slug,
              name: pickI18n(pick.name_i18n, locale, pick.name),
              imageUrl: img,
              priceLabel: formatPrice(priceForLocale(pick, locale), locale),
            }
          : null,
      };
    });
}

/** kategorie + její přímé podkategorie (pro filtrování produktů) */
async function categoryAndDescendantIds(slug: string): Promise<string[]> {
  const supabase = await createClient();
  const { data: cat } = await supabase
    .from("category")
    .select("id")
    .eq("slug", slug)
    .maybeSingle();
  if (!cat) return [];
  const { data: children } = await supabase
    .from("category")
    .select("id")
    .eq("parent_id", cat.id);
  return [cat.id, ...(children ?? []).map((c) => c.id)];
}

function toTsQuery(q: string): string {
  return q
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => `${w}:*`)
    .join(" & ");
}

type CatalogAttrRow = {
  key: string;
  value: string;
  key_i18n: I18n;
  value_i18n: I18n;
};
type CatalogRow = RawListRow & {
  created_at: string | null;
  product_attribute: CatalogAttrRow[] | null;
};

/**
 * Filtrovaný katalog + živé facety parametrů.
 *
 * Facety se počítají z aktuálně vyfiltrované sady (kategorie + všechny ostatní
 * filtry). Počet u každé hodnoty je „živý" — bere ostatní aktivní filtry i
 * ostatní parametry, ale ne vlastní výběr daného parametru (aby šlo přepínat).
 * Sémantika parametrů: OR uvnitř jednoho klíče, AND napříč klíči.
 */
export async function getCatalog(
  locale: Locale,
  filters: ProductFilters,
): Promise<{ products: ProductListItem[]; facets: AttrFacet[]; brands: BrandItem[] }> {
  const supabase = await createClient();
  const priceCol = localeCurrency[locale] === "CZK" ? "price_czk" : "price_eur";
  const empty = { products: [], facets: [], brands: [] };

  let query = supabase
    .from("product")
    .select(
      `${LIST_COLS},created_at, product_attribute(key,value,key_i18n,value_i18n)`,
    )
    .eq("is_published", true);

  let catIds: string[] | null = null;
  if (filters.category) {
    catIds = await categoryAndDescendantIds(filters.category);
    if (catIds.length === 0) return empty;
    query = query.in("category_id", catIds);
  }
  if (filters.brand) {
    const { data: brand } = await supabase
      .from("brand")
      .select("id")
      .eq("slug", filters.brand)
      .maybeSingle();
    if (!brand) return empty;
    query = query.eq("brand_id", brand.id);
  }
  if (filters.inStock) query = query.or("stock_qty.gt.0,supplier_stock.eq.true");
  if (typeof filters.priceMin === "number")
    query = query.gte(priceCol, filters.priceMin);
  if (typeof filters.priceMax === "number")
    query = query.lte(priceCol, filters.priceMax);
  if (filters.q && filters.q.trim()) {
    const tsq = toTsQuery(filters.q);
    if (tsq) query = query.textSearch("search_vector", tsq, { config: "simple" });
  }

  const { data } = await query;
  // Základní sada = vše kromě filtru parametrů (na ní stavíme facety)
  let base = (data ?? []) as CatalogRow[];
  if (filters.onSale) {
    base = base.filter((r) => {
      const cmp = compareForLocale(r, locale);
      return cmp !== null && cmp > priceForLocale(r, locale);
    });
  }

  const attrMap = (r: CatalogRow) => {
    const m = new Map<string, Set<string>>();
    for (const a of r.product_attribute ?? []) {
      if (!a.key || !a.value) continue;
      if (!m.has(a.key)) m.set(a.key, new Set());
      m.get(a.key)!.add(a.value);
    }
    return m;
  };

  // Vybrané parametry: key -> Set<value>
  const selected = new Map<string, Set<string>>();
  for (const { key, value } of filters.attrs ?? []) {
    if (!selected.has(key)) selected.set(key, new Set());
    selected.get(key)!.add(value);
  }

  // Produkt odpovídá výběru (OR uvnitř klíče, AND napříč klíči), volitelně bez jednoho klíče
  const matches = (r: CatalogRow, exceptKey: string | null) => {
    const m = attrMap(r);
    for (const [key, vals] of selected) {
      if (key === exceptKey) continue;
      const has = m.get(key);
      if (!has || ![...vals].some((v) => has.has(v))) return false;
    }
    return true;
  };

  // ── Výsledné produkty ──
  const finalRows = base.filter((r) => matches(r, null));
  const off = (r: CatalogRow) =>
    discountPercent(priceForLocale(r, locale), compareForLocale(r, locale)) ?? 0;
  if (filters.sort === "price-asc")
    finalRows.sort((a, b) => priceForLocale(a, locale) - priceForLocale(b, locale));
  else if (filters.sort === "price-desc")
    finalRows.sort((a, b) => priceForLocale(b, locale) - priceForLocale(a, locale));
  else if (filters.sort === "name")
    finalRows.sort((a, b) => (a.name ?? "").localeCompare(b.name ?? "", locale));
  else if (filters.sort === "discount") finalRows.sort((a, b) => off(b) - off(a));
  else
    finalRows.sort((a, b) => (b.created_at ?? "").localeCompare(a.created_at ?? ""));

  const products = normalizeList(
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    finalRows.map(({ created_at, product_attribute, ...r }) => r),
  );

  // ── Živé facety ──
  const keyLabel = new Map<string, string>();
  const valLabel = new Map<string, string>(); // `${key} ${value}`
  const allValues = new Map<string, Set<string>>();
  for (const r of base) {
    for (const a of r.product_attribute ?? []) {
      if (!a.key || !a.value) continue;
      if (!keyLabel.has(a.key))
        keyLabel.set(a.key, pickI18n(a.key_i18n, locale, a.key));
      const vk = `${a.key} ${a.value}`;
      if (!valLabel.has(vk)) valLabel.set(vk, pickI18n(a.value_i18n, locale, a.value));
      if (!allValues.has(a.key)) allValues.set(a.key, new Set());
      allValues.get(a.key)!.add(a.value);
    }
  }

  const facets: AttrFacet[] = [];
  for (const [key, values] of allValues) {
    if (values.size < 1) continue; // ukázat všechny parametry v kategorii
    const scope = base.filter((r) => matches(r, key)); // živé počty dle ostatních filtrů
    const counts = new Map<string, number>();
    for (const r of scope) {
      const has = attrMap(r).get(key);
      if (has) for (const v of has) counts.set(v, (counts.get(v) ?? 0) + 1);
    }
    const sel = selected.get(key) ?? new Set<string>();
    const vals = [...values]
      .map((value) => ({
        value,
        label: valLabel.get(`${key} ${value}`) ?? value,
        count: counts.get(value) ?? 0,
      }))
      .filter((v) => v.count > 0 || sel.has(v.value))
      .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label, locale));
    if (vals.length > 0)
      facets.push({ key, label: keyLabel.get(key) ?? key, values: vals });
  }
  facets.sort(
    (a, b) => b.values.length - a.values.length || a.label.localeCompare(b.label, locale),
  );

  // ── Značky přítomné v této kategorii (filtr ukáže jen relevantní značky) ──
  // Nezávislé na zvolené značce, aby šlo mezi značkami přepínat.
  let brandQ = supabase
    .from("product")
    .select("brand:brand_id(id,slug,name)")
    .eq("is_published", true)
    .not("brand_id", "is", null);
  if (catIds) brandQ = brandQ.in("category_id", catIds);
  const { data: brandRows } = await brandQ;
  const brandMap = new Map<string, BrandItem>();
  for (const r of (brandRows ?? []) as unknown as { brand: BrandItem | null }[])
    if (r.brand) brandMap.set(r.brand.id, r.brand);
  const brands = [...brandMap.values()].sort((a, b) =>
    a.name.localeCompare(b.name, locale),
  );

  return {
    products,
    // Všechny parametry v kategorii (za tlačítkem Rozšířené filtry); hodnoty ale
    // omezíme na rozumný počet, aby seznam nebyl nekonečný.
    facets: facets.map((f) => ({ ...f, values: f.values.slice(0, 20) })),
    brands,
  };
}

/** Podobné produkty — stejná kategorie, mimo aktuální produkt. */
export async function getRelatedProducts(
  productId: string,
  categoryId: string | null,
  limit = 4,
): Promise<ProductListItem[]> {
  if (!categoryId) return [];
  const supabase = await createClient();
  const { data } = await supabase
    .from("product")
    .select(LIST_COLS)
    .eq("is_published", true)
    .eq("category_id", categoryId)
    .neq("id", productId)
    .order("is_featured", { ascending: false })
    .order("created_at", { ascending: false })
    .limit(limit);
  return normalizeList(data);
}

/** Ručně vybrané upsell produkty (jen publikované). */
export async function getUpsellProducts(
  productId: string,
  limit = 6,
): Promise<ProductListItem[]> {
  const supabase = await createClient();
  const { data } = await supabase
    .from("product_upsell")
    .select(`sort_order, product:upsell_product_id(${LIST_COLS})`)
    .eq("product_id", productId)
    .order("sort_order")
    .limit(limit);
  const rows = (data ?? []) as unknown as { product: unknown | null }[];
  const products = rows.map((r) => r.product).filter((p) => !!p);
  return normalizeList(products);
}

export type SearchSuggestion = {
  slug: string;
  name: string;
  category: string | null;
  imageUrl: string | null;
  price: number;
};

/** Lehké návrhy pro našeptávač — pár produktů dle FTS (prefix), s obrázkem, kategorií a cenou. */
export async function searchSuggestions(
  locale: Locale,
  q: string,
  limit = 6,
): Promise<SearchSuggestion[]> {
  const query = q.trim();
  if (query.length < 2) return [];

  const supabase = await createClient();
  const tsq = toTsQuery(query);

  let req = supabase
    .from("product")
    .select(
      "slug,name,name_i18n,price_czk,price_eur, category:category_id(name,name_i18n), product_image(url,alt,sort_order)",
    )
    .eq("is_published", true)
    .limit(limit);
  if (tsq) req = req.textSearch("search_vector", tsq, { config: "simple" });

  const { data } = await req;
  const rows = (data ?? []) as unknown as {
    slug: string;
    name: string;
    name_i18n: I18n;
    price_czk: number;
    price_eur: number | null;
    category: { name: string; name_i18n: I18n } | null;
    product_image: ProductImage[] | null;
  }[];

  return rows.map((r) => ({
    slug: r.slug,
    name: pickI18n(r.name_i18n, locale, r.name),
    category: r.category
      ? pickI18n(r.category.name_i18n, locale, r.category.name)
      : null,
    imageUrl: pickImage(r.product_image)?.url ?? null,
    price: priceForLocale(r, locale),
  }));
}

const deaccent = (s: string) =>
  s.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();

/** Návrhy kategorií pro našeptávač — shoda v názvu (bez ohledu na diakritiku). */
export async function searchCategories(
  locale: Locale,
  q: string,
  limit = 4,
): Promise<{ slug: string; name: string }[]> {
  const query = deaccent(q.trim());
  if (query.length < 2) return [];
  const cats = await getAllCategories();
  return cats
    .map((c) => ({ slug: c.slug, name: pickI18n(c.name_i18n, locale, c.name) }))
    .filter((c) => deaccent(c.name).includes(query))
    .slice(0, limit);
}

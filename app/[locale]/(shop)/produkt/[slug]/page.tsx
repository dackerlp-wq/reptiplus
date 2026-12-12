import { getTranslations, setRequestLocale } from "next-intl/server";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ArrowLeft, ChevronRight, Truck, ShieldCheck } from "lucide-react";
import { Link } from "@/i18n/navigation";
import { ProductGallery } from "@/components/reptiplus/product-gallery";
import { ProductBuyBox } from "@/components/reptiplus/product-buy-box";
import { ProductReviews } from "@/components/reptiplus/product-reviews";
import { ProductCard } from "@/components/reptiplus/product-card";
import { UpsellList } from "@/components/reptiplus/upsell-list";
import type { Locale } from "@/i18n/routing";
import { categoryAncestors, getAllCategories, type ProductListItem } from "@/lib/queries";
import {
  getProductBySlug,
  getRelatedProducts,
  getUpsellProducts,
  getLowestPrice30d,
} from "@/lib/queries";
import { getProductReviews, hasPurchasedProduct } from "@/lib/reviews/queries";
import { createClient } from "@/lib/supabase/server";
import {
  compareForLocale,
  localeCurrency,
  pickI18n,
  priceForLocale,
} from "@/lib/i18n";
import { absoluteUrl, localizedAlternates } from "@/lib/seo";
import { JsonLd } from "@/components/seo/json-ld";
import { ViewItemTracker } from "@/components/reptiplus/track";
import { EcomailProductView } from "@/components/reptiplus/ecomail-basket";
import { syncProductViewed } from "@/lib/ecomail/sync";
import { after } from "next/server";

const plain = (html: string) =>
  html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: Locale; slug: string }>;
}): Promise<Metadata> {
  const { locale, slug } = await params;
  const product = await getProductBySlug(slug);
  if (!product) return {};
  const name = pickI18n(product.name_i18n, locale, product.name);
  const description = plain(
    pickI18n(product.short_description_i18n, locale, product.short_description) ||
      pickI18n(product.description_i18n, locale, product.description),
  ).slice(0, 300);
  const images = product.images.slice(0, 4).map((i) => i.url);
  const alternates = localizedAlternates(locale, `produkt/${slug}`);
  return {
    title: name,
    description,
    alternates,
    openGraph: {
      type: "website",
      title: name,
      description,
      url: alternates.canonical,
      ...(images.length ? { images } : {}),
    },
    ...(images.length
      ? { twitter: { card: "summary_large_image", images } }
      : {}),
  };
}

export default async function ProductPage({
  params,
}: {
  params: Promise<{ locale: Locale; slug: string }>;
}) {
  const { locale, slug } = await params;
  setRequestLocale(locale);
  const t = await getTranslations("Product");

  const product = await getProductBySlug(slug);
  if (!product) notFound();

  const supabase = await createClient();
  const [reviewsData, { data: authData }, related, upsell, lowest30, allCategories] =
    await Promise.all([
      getProductReviews(product.id),
      supabase.auth.getUser(),
      getRelatedProducts(product.id, product.category_id, 4),
      getUpsellProducts(product.id, 4),
      getLowestPrice30d(product.id),
      getAllCategories(),
    ]);
  // Řetězec kategorií (kořen → … → kategorie produktu) pro drobečkovou navigaci.
  const categoryChain = product.category_id
    ? [...categoryAncestors(allCategories, product.category_id), ...allCategories.filter((c) => c.id === product.category_id)]
    : [];
  const categoryCrumbs = (categoryChain.length > 0
    ? categoryChain.map((c) => ({ slug: c.slug, name: pickI18n(c.name_i18n, locale, c.name) }))
    : product.category
      ? [{ slug: product.category.slug, name: pickI18n(product.category.name_i18n, locale) }]
      : []);

  // Přihlášený zákazník, který produkt koupil → recenze se zveřejní bez schvalování.
  const purchased = authData.user ? await hasPurchasedProduct(authData.user.id, product.id) : false;

  const productSection = (title: string, items: ProductListItem[]) =>
    items.length > 0 ? (
      <section className="mt-14">
        <h2 className="mb-6 font-display text-2xl font-bold">{title}</h2>
        <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-4">
          {items.map((p) => (
            <ProductCard key={p.id} product={p} locale={locale} />
          ))}
        </div>
      </section>
    ) : null;

  const name = pickI18n(product.name_i18n, locale, product.name);
  const shortDescription = pickI18n(
    product.short_description_i18n,
    locale,
    product.short_description,
  )
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  const description = pickI18n(
    product.description_i18n,
    locale,
    product.description,
  );
  const priceMinor = priceForLocale(product, locale);
  const compareMinor = compareForLocale(product, locale);
  // Parametry seskupené podle názvu — víc hodnot pod jedním parametrem se
  // zobrazí jako jeden řádek (např. „Obsah vitamínů: hořčík, vápník").
  const attrGroups: { key: string; label: string; value: string }[] = [];
  const attrIndex = new Map<string, number>();
  for (const a of [...(product.product_attribute ?? [])].sort(
    (x, y) => x.sort_order - y.sort_order,
  )) {
    const label = pickI18n(a.key_i18n, locale, a.key);
    const val = pickI18n(a.value_i18n, locale, a.value);
    const idx = attrIndex.get(a.key);
    if (idx === undefined) {
      attrIndex.set(a.key, attrGroups.length);
      attrGroups.push({ key: a.key, label, value: val });
    } else {
      const g = attrGroups[idx];
      if (!g.value.split(/\s*,\s*/).includes(val)) g.value = `${g.value}, ${val}`;
    }
  }

  // Rozměry a hmotnost z karty produktu jako poslední parametry.
  const num = (n: number) => new Intl.NumberFormat(locale).format(Number(n));
  if (product.length_cm && product.width_cm && product.height_cm)
    attrGroups.push({
      key: "_dimensions",
      label: t("dimensions"),
      value: `${num(product.length_cm)} × ${num(product.width_cm)} × ${num(product.height_cm)} cm`,
    });
  if (product.weight_kg) attrGroups.push({ key: "_weight", label: t("weight"), value: `${num(product.weight_kg)} kg` });

  const isCzk = localeCurrency[locale] === "CZK";
  const buyVariants = product.variants.map((v) => ({
    id: v.id,
    name: pickI18n(v.name_i18n, locale, v.name),
    price: (isCzk ? v.price_czk : v.price_eur) ?? priceMinor,
    stock: v.stock_qty,
    imageUrl: v.image_url,
    attributes: (v.attributes ?? []).map((a) => ({
      key: pickI18n(a.key_i18n, locale, a.key),
      value: pickI18n(a.value_i18n, locale, a.value),
    })),
  }));

  const brandName = product.brand?.name ?? "";
  const brandDesc = product.brand
    ? pickI18n(product.brand.description_i18n, locale, "")
    : "";
  const brandLogo = product.brand?.logo_url ?? null;

  // ── Structured data (schema.org) ───────────────────────────────────
  const currency = localeCurrency[locale];
  const canonical = absoluteUrl(`/${locale}/produkt/${slug}`);
  const inStock =
    product.stock_qty > 0 || product.variants.some((v) => v.stock_qty > 0);
  const availability = inStock
    ? "https://schema.org/InStock"
    : product.supplier_stock
      ? "https://schema.org/BackOrder"
      : "https://schema.org/OutOfStock";
  const ldImages = product.images.map((i) => i.url);
  const offer =
    buyVariants.length > 0
      ? {
          "@type": "AggregateOffer",
          priceCurrency: currency,
          lowPrice: (
            Math.min(...buyVariants.map((v) => v.price)) / 100
          ).toFixed(2),
          highPrice: (
            Math.max(...buyVariants.map((v) => v.price)) / 100
          ).toFixed(2),
          offerCount: buyVariants.length,
          availability,
          url: canonical,
        }
      : {
          "@type": "Offer",
          priceCurrency: currency,
          price: (priceMinor / 100).toFixed(2),
          availability,
          itemCondition: "https://schema.org/NewCondition",
          url: canonical,
        };
  const ldDesc = plain(description).slice(0, 500);
  const productLd = {
    "@context": "https://schema.org",
    "@type": "Product",
    name,
    ...(ldDesc ? { description: ldDesc } : {}),
    ...(ldImages.length ? { image: ldImages } : {}),
    ...(product.sku ? { sku: product.sku } : {}),
    ...(brandName ? { brand: { "@type": "Brand", name: brandName } } : {}),
    offers: offer,
    ...(reviewsData.count > 0
      ? {
          aggregateRating: {
            "@type": "AggregateRating",
            ratingValue: reviewsData.average.toFixed(1),
            reviewCount: reviewsData.count,
          },
        }
      : {}),
  };
  const catalogName =
    { cs: "Produkty", en: "Products", de: "Produkte" }[locale] ?? "Produkty";
  const crumbs = [
    { name: "Reptiplus", item: absoluteUrl(`/${locale}`) },
    { name: catalogName, item: absoluteUrl(`/${locale}/produkty`) },
    ...categoryCrumbs.map((c) => ({ name: c.name, item: absoluteUrl(`/${locale}/kategorie/${c.slug}`) })),
    { name, item: canonical },
  ];
  const breadcrumbLd = {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: crumbs.map((c, i) => ({
      "@type": "ListItem",
      position: i + 1,
      name: c.name,
      item: c.item,
    })),
  };

  // Ecomail: zobrazení produktu — anonymně přes JS tracker (po souhlasu), u přihlášeného i serverová událost u kontaktu.
  const ecomailProduct = {
    productId: product.id,
    name,
    price: priceMinor / 100,
    url: canonical,
    img_url: product.images[0]?.url,
    category: categoryCrumbs[categoryCrumbs.length - 1]?.name,
  };
  const viewerEmail = authData.user?.email;
  if (viewerEmail) {
    after(() => syncProductViewed({ email: viewerEmail, productId: product.id, name, price: priceMinor / 100, currency, url: canonical, category: ecomailProduct.category ?? null }));
  }

  return (
    <div className="mx-auto max-w-7xl px-4 py-10">
      <JsonLd data={[productLd, breadcrumbLd]} />
      <EcomailProductView product={ecomailProduct} />
      <ViewItemTracker
        item={{
          id: product.id,
          name,
          price: priceMinor,
          brand: brandName || undefined,
          category: product.category
            ? pickI18n(product.category.name_i18n, locale)
            : undefined,
        }}
        currency={currency}
      />
      <nav aria-label="Breadcrumb" className="mb-8 flex flex-wrap items-center gap-1.5 text-sm text-gray-soft">
        <Link href="/produkty" className="inline-flex items-center gap-2 font-medium transition-colors hover:text-forest">
          <ArrowLeft className="size-4" /> {catalogName}
        </Link>
        {categoryCrumbs.map((c) => (
          <span key={c.slug} className="contents">
            <ChevronRight className="size-4 shrink-0" />
            <Link href={`/kategorie/${c.slug}`} className="hover:text-forest">
              {c.name}
            </Link>
          </span>
        ))}
        <ChevronRight className="size-4 shrink-0" />
        <span className="truncate text-ink">{name}</span>
      </nav>

      {/* Horní část — galerie + nákup */}
      <div className="grid gap-10 lg:grid-cols-2">
        <ProductGallery images={product.images} name={name} />

        <div>
          {product.brand && (
            <span className="text-sm font-medium uppercase tracking-wide text-gray-soft">
              {product.brand.name}
            </span>
          )}
          <h1 className="mt-2 font-display text-4xl font-bold">{name}</h1>
          {product.is_new ? (
            <span className="mt-3 inline-block rounded-md bg-forest px-2 py-1 text-xs font-semibold text-white">
              {t("newBadge")}
            </span>
          ) : null}

          {shortDescription && (
            <p className="mt-3 text-lg leading-relaxed text-charcoal/80">
              {shortDescription}
            </p>
          )}

          <div className="mt-5">
            <ProductBuyBox
              productId={product.id}
              productName={name}
              brand={brandName || undefined}
              category={
                product.category
                  ? pickI18n(product.category.name_i18n, locale)
                  : undefined
              }
              locale={locale}
              basePrice={priceMinor}
              baseCompare={compareMinor}
              baseStock={product.stock_qty}
              supplierStock={product.supplier_stock}
              lowest30={isCzk ? lowest30.czk : lowest30.eur}
              variants={buyVariants}
              userEmail={authData.user?.email ?? undefined}
              labels={{
                variant: t("variant"),
                addToCart: t("addToCart"),
                added: t("added"),
                goToCart: t("goToCart"),
                outOfStock: t("outOfStock"),
                supplierStock: t("supplierStock"),
                inStock: t("inStock"),
                lowStock: t("lowStock"),
                lowest30: t("lowest30d"),
              }}
            />
          </div>

          {product.sku && (
            <p className="mt-4 text-xs text-gray-soft">
              {t("sku")}: <span className="font-mono">{product.sku}</span>
            </p>
          )}

          {/* Služby */}
          <div className="mt-6 divide-y divide-cream-dark overflow-hidden rounded-xl border border-cream-dark bg-white">
            <ServiceRow icon={Truck} title={t("delivery")} text={t("deliveryText")} />
            <ServiceRow
              icon={ShieldCheck}
              title={t("securePayment")}
              text={t("securePaymentText")}
            />
          </div>
        </div>
      </div>

      {/* Popis + parametry */}
      {(description || attrGroups.length > 0) && (
        <div className="mt-14 grid gap-10 lg:grid-cols-[1fr_20rem]">
          <div>
            {description && (
              <section>
                <h2 className="mb-4 font-display text-2xl font-bold">
                  {t("description")}
                </h2>
                <div
                  className="rich-content text-charcoal/90"
                  dangerouslySetInnerHTML={{ __html: description }}
                />
              </section>
            )}
          </div>

          {attrGroups.length > 0 && (
            <aside>
              <h2 className="mb-4 font-display text-2xl font-bold">
                {t("parameters")}
              </h2>
              <dl className="divide-y divide-cream-dark rounded-xl border border-cream-dark bg-white">
                {attrGroups.map((attr) => (
                  <div
                    key={attr.key}
                    className="flex justify-between gap-4 px-4 py-3 text-sm"
                  >
                    <dt className="shrink-0 text-gray-soft">{attr.label}</dt>
                    <dd className="text-right font-medium text-ink">
                      {attr.value}
                    </dd>
                  </div>
                ))}
              </dl>
            </aside>
          )}
        </div>
      )}

      {/* Doporučujeme k tomuto (upsell) — kompaktně, jen jako doplněk */}
      <UpsellList title={t("upsell")} items={upsell} locale={locale} />

      {/* Výrobce */}
      {product.brand && (
        <section className="mt-14 rounded-2xl border border-cream-dark bg-paper p-6 md:p-8">
          <h2 className="mb-5 font-display text-2xl font-bold">
            {t("manufacturer")}
          </h2>
          <div className="flex flex-col gap-6 md:flex-row md:items-start">
            {brandLogo && (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={brandLogo}
                alt={brandName}
                className="h-16 w-auto shrink-0 object-contain"
              />
            )}
            <div>
              <p className="font-display text-lg font-semibold text-ink">
                {brandName}
              </p>
              {brandDesc && (
                <div
                  className="rich-content mt-2 text-charcoal/80"
                  dangerouslySetInnerHTML={{ __html: brandDesc }}
                />
              )}
            </div>
          </div>
        </section>
      )}

      {/* Hodnocení a recenze */}
      <ProductReviews
        productId={product.id}
        reviews={reviewsData.reviews}
        average={reviewsData.average}
        count={reviewsData.count}
        isLoggedIn={!!authData.user}
        purchased={purchased}
      />

      {/* Podobné produkty */}
      {productSection(t("related"), related)}
    </div>
  );
}

function ServiceRow({
  icon: Icon,
  title,
  text,
}: {
  icon: React.ComponentType<{ className?: string }>;
  title: string;
  text: string;
}) {
  return (
    <div className="flex items-start gap-3 px-4 py-3">
      <Icon className="mt-0.5 size-5 shrink-0 text-forest" />
      <div className="text-sm">
        <p className="font-medium text-ink">{title}</p>
        <p className="text-gray-soft">{text}</p>
      </div>
    </div>
  );
}

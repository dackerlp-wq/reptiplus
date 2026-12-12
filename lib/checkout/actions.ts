"use server";

import { itemsDims, itemsWeightKg } from "@/lib/shipping/weight";
import { itemsFitBox, LOCKERS } from "@/lib/shipping/package-rules";
import { availableIn, FREE_SHIPPING_COUNTRIES, isShipCountry, shippingPriceFor } from "@/lib/shipping/price";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { headers } from "next/headers";
import { createClient } from "@/lib/supabase/server";
import { createServiceClient } from "@/lib/supabase/service";
import { getCart, getCartId } from "@/lib/cart/cart";
import { localeCurrency } from "@/lib/i18n";
import { syncOrderCreated } from "@/lib/ecomail/sync";
import { confirmSubscriptionForEmail, requestSubscription } from "@/lib/newsletter/service";
import { freeShippingThreshold, getShippingSettings } from "@/lib/settings";
import { validateDiscount, type DiscountError } from "@/lib/checkout/discount";
import { startComgatePayment } from "@/lib/orders/comgate";
import { isComgateVariant, type ComgateVariant } from "@/lib/comgate/client";
import { sendOrderConfirmation } from "@/lib/orders/confirmation";
import { logOrderEvent } from "@/lib/orders/events";
import { checkLowStock } from "@/lib/stock-alerts/low-stock";
import { routing, type Locale } from "@/i18n/routing";

const s = (fd: FormData, k: string) => String(fd.get(k) ?? "").trim();
const isEmail = (v: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v);

function safeLocale(v: string): Locale {
  return (routing.locales as readonly string[]).includes(v)
    ? (v as Locale)
    : routing.defaultLocale;
}

/** Náhodné, těžko uhodnutelné číslo objednávky: RPyyMMdd-XXXX */
function genOrderNumber(): string {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, "0");
  const date = `${String(d.getFullYear()).slice(2)}${p(d.getMonth() + 1)}${p(d.getDate())}`;
  const rnd = Array.from({ length: 4 }, () =>
    "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"[Math.floor(Math.random() * 32)],
  ).join("");
  return `RP${date}-${rnd}`;
}

/* ── Ověření slevového kódu (živý náhled v pokladně) ───────────────────── */
export type DiscountState =
  | { status: "idle" }
  | { status: "ok"; code: string; amount: number }
  | { status: "error"; error: DiscountError };

export async function applyDiscountAction(
  _prev: DiscountState,
  fd: FormData,
): Promise<DiscountState> {
  const locale = safeLocale(s(fd, "locale"));
  const code = s(fd, "discount_code");
  if (!code) return { status: "idle" };

  const currency = localeCurrency[locale];
  const cart = await getCart(locale);
  if (cart.lines.length === 0) return { status: "error", error: "NOT_FOUND" };

  const res = await validateDiscount(createServiceClient(), code, cart.subtotal, currency);
  return res.ok
    ? { status: "ok", code: res.code, amount: res.amount }
    : { status: "error", error: res.error };
}

/* ── Ověření dárkového poukazu (živý náhled v pokladně) ────────────────── */
/* ── Dohledání objednávky (host, přes číslo + e-mail) ──────────────────── */
export type LookupState = { error?: string } | undefined;

export async function lookupOrderAction(
  _prev: LookupState,
  fd: FormData,
): Promise<LookupState> {
  const locale = safeLocale(s(fd, "locale"));
  const number = s(fd, "number");
  const email = s(fd, "email");
  if (!number || !email) return { error: "MISSING" };

  const svc = createServiceClient();
  const { data } = await svc
    .from("order")
    .select("number, email")
    .eq("number", number)
    .maybeSingle();

  // Vyžadujeme shodu čísla i e-mailu → číslo samotné nestačí k dohledání.
  if (!data || data.email.toLowerCase() !== email.toLowerCase())
    return { error: "NOT_FOUND" };

  redirect(`/${locale}/objednavka/${data.number}`);
}

/* ── Vytvoření objednávky ──────────────────────────────────────────────── */
export type OrderState = { error?: string } | undefined;

export async function createOrderAction(
  _prev: OrderState,
  fd: FormData,
): Promise<OrderState> {
  const locale = safeLocale(s(fd, "locale"));
  const currency = localeCurrency[locale];

  if (fd.get("checkout_terms") !== "on") return { error: "TERMS" };

  // 1) Validace vstupů
  const email = s(fd, "email");
  if (!isEmail(email)) return { error: "EMAIL" };

  const ship = {
    full_name: s(fd, "shipping_full_name"),
    street: s(fd, "shipping_street"),
    city: s(fd, "shipping_city"),
    postal_code: s(fd, "shipping_postal_code"),
    country: s(fd, "shipping_country") || "CZ",
    phone: s(fd, "shipping_phone"),
  };
  if (!ship.full_name || !ship.street || !ship.city || !ship.postal_code)
    return { error: "ADDRESS" };

  const billingSame = fd.get("billing_same") !== "off";
  // Firemní údaje (na fakturu) patří k fakturační adrese — i když je shodná s dodací.
  const companyFields = {
    company: s(fd, "billing_company") || undefined,
    ico: s(fd, "billing_ico") || undefined,
    dic: s(fd, "billing_dic") || undefined,
  };
  const bill = {
    ...(billingSame
      ? ship
      : {
          full_name: s(fd, "billing_full_name"),
          street: s(fd, "billing_street"),
          city: s(fd, "billing_city"),
          postal_code: s(fd, "billing_postal_code"),
          country: s(fd, "billing_country") || "CZ",
          phone: s(fd, "billing_phone"),
        }),
    ...companyFields,
  };
  if (!billingSame && (!bill.full_name || !bill.street || !bill.city || !bill.postal_code))
    return { error: "BILLING" };

  const shippingCode = s(fd, "shipping_method");
  const paymentCode = s(fd, "payment_method");
  if (!shippingCode) return { error: "SHIPPING" };
  if (!paymentCode) return { error: "PAYMENT" };

  const svc = createServiceClient();

  // 2) Košík (autoritativní ceny ze serveru)
  const cart = await getCart(locale);
  if (cart.lines.length === 0) return { error: "EMPTY" };
  const cartId = await getCartId(false);

  // 3) Doprava + platba z DB (nikdy z klienta)
  const feeCol = currency === "CZK" ? "fee_czk" : "fee_eur";

  const { data: shipRow } = await svc
    .from("shipping_method")
    .select("code, pickup_point, price_czk, price_eur, heavy_from_kg, heavy_price_czk, heavy_price_eur, country_prices, countries")
    .eq("code", shippingCode)
    .eq("is_active", true)
    .maybeSingle();
  if (!shipRow) return { error: "SHIPPING" };
  // Doprava zdarma od částky (nastavení obchodu) — počítá se z mezisoučtu zboží.
  const freeFrom = freeShippingThreshold(await getShippingSettings(), currency);
  // Cena podle hmotnosti košíku (product.weight_kg) — stejně jako v pokladně.
  const weightKg = await itemsWeightKg(cart.lines.map((l) => ({ productId: l.productId, qty: l.qty })));

  // Výdejní místo (Zásilkovna) — povinné, pokud metoda vyžaduje pickup.
  const requiresPickup =
    (shipRow as unknown as { pickup_point?: boolean }).pickup_point === true;
  const pickupId = s(fd, "pickup_point_id");
  if (requiresPickup && !pickupId) return { error: "PICKUP" };
  // Cílová země: u výdejního místa země pobočky (z widgetu), jinak dodací adresa. Jen doručované země.
  const pickupCountry = s(fd, "pickup_point_country").toUpperCase();
  const destCountry = requiresPickup ? pickupCountry || String(ship.country ?? "CZ") : String(ship.country ?? "CZ");
  if (!isShipCountry(destCountry) || !availableIn(shipRow, destCountry)) return { error: "SHIPPING" };
  // Z-BOX / InPost schránka: zboží se do ní musí vejít (rozměry produktů) — pokladna je v tom případě nenabízí.
  if (requiresPickup) {
    const isZbox = s(fd, "pickup_point_group") === "zbox";
    const isInpost = Boolean(s(fd, "pickup_carrier_point")) && pickupId === "3060";
    if (isZbox || isInpost) {
      const dims = await itemsDims(cart.lines.map((l) => ({ productId: l.productId, qty: l.qty })));
      if (!itemsFitBox(dims, isZbox ? LOCKERS.zbox : LOCKERS.inpost)) return { error: "LOCKER" };
    }
  }
  const shippingFee =
    freeFrom != null && cart.subtotal >= freeFrom && FREE_SHIPPING_COUNTRIES.includes(destCountry)
      ? 0
      : shippingPriceFor(shipRow, weightKg, currency, destCountry);
  if (requiresPickup) {
    Object.assign(ship, {
      pickup_point_id: pickupId,
      pickup_point_name: s(fd, "pickup_point_name"),
      pickup_point_address: s(fd, "pickup_point_address"),
      ...(pickupCountry ? { pickup_point_country: pickupCountry } : {}),
      // Z-BOX má přísnější rozměry — panel balení podle toho kontroluje balík.
      ...(s(fd, "pickup_point_group") ? { pickup_point_group: s(fd, "pickup_point_group").slice(0, 20) } : {}),
      // Výdejní místo externího dopravce: pickup_point_id = ID dopravce, tohle = kód místa u dopravce.
      ...(s(fd, "pickup_carrier_point") ? { pickup_carrier_point: s(fd, "pickup_carrier_point") } : {}),
    });
  }

  const { data: payRow } = await svc
    .from("payment_method")
    .select(`code, provider, countries, ${feeCol}`)
    .eq("code", paymentCode)
    .eq("is_active", true)
    .maybeSingle();
  if (!payRow) return { error: "PAYMENT" };
  // Platba musí být dostupná pro cílovou zemi (dobírka jen CZ/SK).
  if (!availableIn(payRow as { countries?: string[] | null }, destCountry)) return { error: "PAYMENT" };
  const paymentFee =
    (payRow as unknown as Record<string, number | null>)[feeCol] ?? 0;
  const paymentProvider = String(
    (payRow as unknown as Record<string, unknown>).provider ?? "",
  );
  // Varianta Comgate vybraná v pokladně (Apple Pay, Google Pay, karta, banka) — jen z whitelistu.
  const comgateMethodRaw = s(fd, "comgate_method");
  const comgateMethod: ComgateVariant = isComgateVariant(comgateMethodRaw) ? comgateMethodRaw : "ALL";

  // 4) Sleva (znovu ověřená na serveru)
  let discountId: string | null = null;
  let discountAmount = 0;
  const discountCode = s(fd, "discount_code");
  if (discountCode) {
    const res = await validateDiscount(svc, discountCode, cart.subtotal, currency);
    if (!res.ok) return { error: "DISCOUNT" };
    discountId = res.discountId;
    discountAmount = res.amount;
  }

  // 5) Součty
  const subtotal = cart.subtotal;
  const total = Math.max(0, subtotal + shippingFee + paymentFee - discountAmount);

  // 6) Zákazník (pokud přihlášen), případně nový účet založený rovnou v pokladně.
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  let customerId = user?.id ?? "";
  if (!user && fd.get("create_account") === "on") {
    const password = String(fd.get("account_password") ?? "");
    if (password.length < 6) return { error: "ACCOUNT_PASSWORD" };
    const { data: signUp, error: signUpError } = await supabase.auth.signUp({
      email,
      password,
      options: { data: { full_name: ship.full_name } },
    });
    if (signUpError) {
      return { error: /registered|exists/i.test(signUpError.message) ? "ACCOUNT_EXISTS" : "ACCOUNT" };
    }
    // Při zapnutém potvrzování e-mailu vrací Supabase pro už existující e-mail
    // „falešného" uživatele bez identit — účet nezakládáme, ať se přihlásí.
    if (!signUp.user || (signUp.user.identities?.length ?? 0) === 0) return { error: "ACCOUNT_EXISTS" };
    customerId = signUp.user.id;
    // Jméno a dodací adresa rovnou do nového účtu (profil vzniká DB triggerem).
    await svc.from("customer").update({ full_name: ship.full_name }).eq("id", customerId);
    await svc.from("address").insert({
      customer_id: customerId,
      type: "shipping",
      full_name: ship.full_name,
      street: ship.street,
      city: ship.city,
      postal_code: ship.postal_code,
      country: ship.country,
      phone: ship.phone || null,
      is_default: true,
    });
  }

  const items = cart.lines.map((l) => ({
    product_id: l.productId,
    variant_id: l.variantId ?? "",
    // Název včetně varianty (např. „Arcadia T5 – 39 W") → e-maily, admin, faktura.
    name: l.variantName ? `${l.name} – ${l.variantName}` : l.name,
    sku: l.sku ?? "",
    unit_price: l.unitPrice,
    qty: l.qty,
    line_total: l.lineTotal,
  }));

  const customerMarketing = ship.country === "CZ";
  const newsletterAllowed = customerMarketing
    ? !fd.has("newsletter_opt_out")
    : fd.get("newsletter") === "on";

  // 7) Atomické vytvoření. Retry při kolizi čísla objednávky.
  let number = "";
  for (let attempt = 0; attempt < 3; attempt++) {
    number = genOrderNumber();
    const { data, error } = await svc.rpc("place_checkout_order", {
      ecomail_allowed: newsletterAllowed,
      payload: {
        number,
        customer_id: customerId,
        email,
        subtotal,
        shipping: shippingFee,
        discount: discountAmount,
        total,
        currency,
        payment_fee: paymentFee,
        discount_code_id: discountId ?? "",
        shipping_method: shippingCode,
        payment_method: paymentCode,
        billing_address: bill,
        shipping_address: ship,
        note: s(fd, "note"),
        cart_id: cartId ?? "",
        locale,
        items,
      },
    });

    if (!error) {
      const orderNumber = data ?? number;

      // Absolutní URL webu (doména, kde zákazník objednal — .cz / .eu / .shop;
      // env je jen fallback pro kontext bez requestu). Použije se pro e-maily
      // i pro návratové URL platební brány.
      const h = await headers();
      const host = h.get("host");
      const proto = h.get("x-forwarded-proto") ?? "https";
      const siteUrl = host
        ? `${proto}://${host}`
        : process.env.NEXT_PUBLIC_SITE_URL || "https://reptiplus.cz";

      // Potvrzovací e-maily (zákazník + obchod) a historie — selhání nesmí shodit objednávku.
      const { data: created } = await svc.from("order").select("id").eq("number", orderNumber).maybeSingle();
      if (created) {
        await logOrderEvent(created.id, "system", "Objednávka vytvořena v pokladně.", { source: "checkout", locale });
        await sendOrderConfirmation(created.id, { notifyShop: true });
        // Výslovné přihlášení mimo ČR: ověřený účet přímo, host přes potvrzovací e-mail.
        if (!customerMarketing && newsletterAllowed) {
          try {
            if (user?.email && user.email_confirmed_at && user.email.toLowerCase() === email.toLowerCase()) {
              await confirmSubscriptionForEmail(email, locale, user.id);
            } else {
              await requestSubscription(email, locale, { source: "checkout", customerId: customerId || null });
            }
          } catch (e) {
            console.error("[checkout] newsletter opt-in selhal:", e);
          }
        }
        await syncOrderCreated(created.id);
      }
      // Hlídání docházejícího skladu (limit na produktu) — nikdy nevyhazuje.
      await checkLowStock(items.map((i) => i.product_id));

      // Uložit nové adresy do účtu (jen na přání a jen přihlášeným).
      if (user) {
        type SavedAddr = typeof ship & Partial<typeof companyFields>;
        const toSave: { type: "shipping" | "billing"; a: SavedAddr }[] = [];
        if (fd.get("save_shipping") === "on") toSave.push({ type: "shipping", a: ship });
        if (!billingSame && fd.get("save_billing") === "on") toSave.push({ type: "billing", a: bill });
        for (const { type, a } of toSave) {
          try {
            const { data: dup } = await svc
              .from("address")
              .select("id")
              .eq("customer_id", user.id)
              .eq("type", type)
              .eq("street", a.street)
              .eq("postal_code", a.postal_code)
              .maybeSingle();
            if (dup) continue;
            const { count } = await svc
              .from("address")
              .select("id", { count: "exact", head: true })
              .eq("customer_id", user.id)
              .eq("type", type);
            await svc.from("address").insert({
              customer_id: user.id,
              type,
              full_name: a.full_name,
              company: a.company ?? null,
              ico: a.ico ?? null,
              dic: a.dic ?? null,
              street: a.street,
              city: a.city,
              postal_code: a.postal_code,
              country: a.country,
              phone: a.phone || null,
              is_default: (count ?? 0) === 0,
            });
          } catch (e) {
            console.error("[checkout] uložení adresy do účtu selhalo:", e);
          }
        }
      }

      revalidatePath("/", "layout");

      // Online platba přes Comgate → přesměruj zákazníka na platební bránu.
      // redirect() musí být MIMO try/catch — vyhazuje interní NEXT_REDIRECT,
      // který by se jinak chytil do catch a přesměrování by se zrušilo.
      if (paymentProvider === "comgate" && total > 0) {
        const gatewayUrl = created
          ? await startComgatePayment({
              orderId: created.id,
              number: orderNumber,
              total,
              currency,
              email,
              fullName: ship.full_name,
              locale,
              siteUrl,
              method: comgateMethod,
            })
          : null;
        redirect(gatewayUrl ?? `/${locale}/objednavka/${orderNumber}?platba=chyba`);
      }

      redirect(`/${locale}/objednavka/${orderNumber}`);
    }

    const msg = error.message ?? "";
    if (msg.includes("INSUFFICIENT_STOCK")) return { error: "STOCK" };
    if (msg.includes("VOUCHER_INVALID")) return { error: "VOUCHER" };
    // 23505 = unique_violation (kolize čísla) → zkusit znovu
    if (!msg.includes("duplicate key") && error.code !== "23505") {
      return { error: "SERVER" };
    }
  }
  return { error: "SERVER" };
}

/** Structured postal address shared by the customer forms and checkout. */
export interface AddressValue {
  address_line1: string;
  address_line2: string;
  locality: string;
  city: string;
  state: string;
  country: string;
  pincode: string;
}

export const ADDRESS_KEYS = [
  "address_line1",
  "address_line2",
  "locality",
  "city",
  "state",
  "country",
  "pincode",
] as const;

export function emptyAddress(defaults?: Partial<AddressValue>): AddressValue {
  return {
    address_line1: "",
    address_line2: "",
    locality: "",
    city: "",
    state: "",
    country: "India",
    pincode: "",
    ...defaults,
  };
}

/** Last comma segment of a free-text store location ("Kothrud, Pune" -> "Pune"). */
export function cityFromLocationLabel(label?: string | null): string {
  const parts = (label ?? "")
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean);
  return parts.at(-1) ?? "";
}

/** One-line display address; falls back to the legacy free-text field. */
export function formatAddress(
  value: Partial<AddressValue> | null | undefined,
  legacy?: string | null,
): string {
  const line = [
    value?.address_line1,
    value?.address_line2,
    value?.locality,
    value?.city,
    value?.state,
    value?.pincode,
  ]
    .map((part) => part?.trim())
    .filter(Boolean)
    .join(", ");
  const country = value?.country?.trim();
  const withCountry = country && country.toLowerCase() !== "india" ? `, ${country}` : "";
  return line ? `${line}${withCountry}` : (legacy?.trim() ?? "");
}

/** API payload for the structured fields: blank parts become NULL. */
export function addressBody(value: AddressValue) {
  return {
    address_line1: value.address_line1.trim() || null,
    address_line2: value.address_line2.trim() || null,
    locality: value.locality.trim() || null,
    city: value.city.trim() || null,
    state: value.state.trim() || null,
    country: value.country.trim() || "India",
    pincode: value.pincode.trim() || null,
  };
}

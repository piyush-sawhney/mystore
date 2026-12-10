import { TextInput } from "./Field";
import type { AddressValue } from "../../lib/address";

export function AddressFields({
  value,
  onChange,
  compact = false,
  required = false,
}: {
  value: AddressValue;
  onChange: (value: AddressValue) => void;
  /** Smaller labels when nested inside an already-dense form. */
  compact?: boolean;
  /** Mark line 1, city and pincode as required (checkout). */
  required?: boolean;
}) {
  const set =
    (key: keyof AddressValue) =>
    (event: React.ChangeEvent<HTMLInputElement>) =>
      onChange({ ...value, [key]: event.target.value });
  const star = required ? " *" : "";

  return (
    <div className="space-y-2">
      <TextInput
        label={`${compact ? "Address 1" : "Address line 1"}${star}`}
        placeholder="House / shop no., street"
        autoComplete="address-line1"
        required={required}
        value={value.address_line1}
        onChange={set("address_line1")}
      />
      <TextInput
        label={compact ? "Address 2" : "Address line 2"}
        hint="optional"
        placeholder="Landmark, building"
        autoComplete="address-line2"
        value={value.address_line2}
        onChange={set("address_line2")}
      />
      <TextInput
        label="Locality / Area"
        placeholder="Kothrud"
        value={value.locality}
        onChange={set("locality")}
      />
      <div className="grid grid-cols-2 gap-2">
        <TextInput
          label={`City${star}`}
          autoComplete="address-level2"
          required={required}
          value={value.city}
          onChange={set("city")}
        />
        <TextInput
          label="State"
          autoComplete="address-level1"
          value={value.state}
          onChange={set("state")}
        />
      </div>
      <div className="grid grid-cols-2 gap-2">
        <TextInput
          label="Country"
          autoComplete="country-name"
          value={value.country}
          onChange={set("country")}
        />
        <TextInput
          label={`Pincode${star}`}
          inputMode="numeric"
          autoComplete="postal-code"
          required={required}
          maxLength={12}
          value={value.pincode}
          onChange={set("pincode")}
        />
      </div>
    </div>
  );
}

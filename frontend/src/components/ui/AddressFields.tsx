import { TextInput } from "./Field";
import type { AddressValue } from "../../lib/address";

export function AddressFields({
  value,
  onChange,
  compact = false,
}: {
  value: AddressValue;
  onChange: (value: AddressValue) => void;
  /** Smaller labels when nested inside an already-dense form. */
  compact?: boolean;
}) {
  const set =
    (key: keyof AddressValue) =>
    (event: React.ChangeEvent<HTMLInputElement>) =>
      onChange({ ...value, [key]: event.target.value });

  return (
    <div className="space-y-2">
      <TextInput
        label={compact ? "Address 1" : "Address line 1"}
        placeholder="House / shop no., street"
        autoComplete="address-line1"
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
          label="City"
          autoComplete="address-level2"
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
          label="Pincode"
          inputMode="numeric"
          autoComplete="postal-code"
          maxLength={12}
          value={value.pincode}
          onChange={set("pincode")}
        />
      </div>
    </div>
  );
}

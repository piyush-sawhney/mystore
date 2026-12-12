-- Readable variant labels: "Pack size: 2" instead of a bare "2".
--
-- Only labels still in the old auto format (the raw option values joined with
-- " / ") are rewritten, so any merchant-written label is left untouched. The
-- axis names come from the item, so no business domain is assumed here.

UPDATE catalog_item_variants v
SET label = left(
    concat_ws(
        ' · ',
        CASE
            WHEN v.option1 IS NOT NULL THEN
                CASE
                    WHEN (i.variant_options -> 0 ->> 'name') IS NOT NULL
                    THEN (i.variant_options -> 0 ->> 'name') || ': ' || v.option1
                    ELSE v.option1
                END
        END,
        CASE
            WHEN v.option2 IS NOT NULL THEN
                CASE
                    WHEN (i.variant_options -> 1 ->> 'name') IS NOT NULL
                    THEN (i.variant_options -> 1 ->> 'name') || ': ' || v.option2
                    ELSE v.option2
                END
        END,
        CASE
            WHEN v.option3 IS NOT NULL THEN
                CASE
                    WHEN (i.variant_options -> 2 ->> 'name') IS NOT NULL
                    THEN (i.variant_options -> 2 ->> 'name') || ': ' || v.option3
                    ELSE v.option3
                END
        END
    ),
    260
)
FROM catalog_items i
WHERE i.id = v.item_id
  AND jsonb_array_length(i.variant_options) > 0
  AND v.label = concat_ws(' / ', v.option1, v.option2, v.option3);

-- Order lines snapshot the label. Refresh only the ones that still carry the
-- old auto label, so a merchant's custom text (or a renamed variant) is not
-- rewritten in historical orders.
UPDATE order_items oi
SET variant_label = v.label
FROM catalog_item_variants v
WHERE v.id = oi.variant_id
  AND v.merchant_id = oi.merchant_id
  AND v.label <> oi.variant_label
  AND oi.variant_label = concat_ws(' / ', v.option1, v.option2, v.option3);

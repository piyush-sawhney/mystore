# Demo accounts

Every demo shop is created by `backend/scripts/seed_demo.py` through the real API,
then backdated. All demo logins use the password `DemoPass123!`.

```bash
cd backend
uv run python scripts/seed_demo.py           # add missing demo shops
uv run python scripts/seed_demo.py --reset   # wipe and rebuild demo shops
uv run python scripts/seed_demo.py --docs    # regenerate this file
```

## Feature matrix

| Demo shop | Login | Plan | GST | Bookings | Date windows | Plans | Variants | Add-ons | Stock | Digital | Team |
| --- | --- | --- | :-: | :-: | :-: | :-: | :-: | :-: | :-: | :-: | :-: |
| Jyotish Kendra | `demo-astrologer` | base_yr_v1 (yearly) | – | ✓ | – | – | ✓ | ✓ | ✓ | – | – |
| Sweet Crumb Bakery | `demo-bakery` | base_qtr_v1 (quarterly) | – | – | ✓ | – | ✓ | ✓ | ✓ | – | – |
| Kulhad Chai Corner | `demo-chai` | base_qtr_v1 (quarterly) | – | – | – | – | – | ✓ | ✓ | – | – |
| Arogya Family Clinic | `demo-clinic` | trial_90_plus_90 (free) | – | ✓ | – | ✓ | – | ✓ | ✓ | – | – |
| Trend Threads | `demo-garments` | base_yr_v1 (yearly) | ✓ | – | – | – | ✓ | ✓ | ✓ | – | – |
| Kumar Hardware & Electricals | `demo-hardware` | micro_free (free) | ✓ | ✓ | – | – | ✓ | ✓ | ✓ | – | – |
| Peace Within Healing | `demo-healer` | micro_free (free) | – | ✓ | – | ✓ | ✓ | ✓ | ✓ | – | – |
| Sharma Kirana Store | `demo-kirana` | base_yr_v1 (yearly) | ✓ | – | – | – | ✓ | ✓ | ✓ | – | – |
| Fresh Fold Laundry | `demo-laundry` | trial_90_plus_90 (free) | – | – | – | ✓ | ✓ | ✓ | ✓ | – | – |
| QuickFix Mobile Repair | `demo-mobile` | micro_free (free) | – | – | – | – | ✓ | ✓ | ✓ | – | – |
| Glow by Aarohi | `demo-nails` | trial_90_plus_90 (free) | – | ✓ | – | – | ✓ | ✓ | ✓ | – | – |
| Shree Medicals | `demo-pharmacy` | base_yr_v1 (yearly) | ✓ | – | – | ✓ | ✓ | ✓ | ✓ | – | – |
| Boost Social Studio | `demo-promoter` | base_qtr_v1 (quarterly) | ✓ | ✓ | – | ✓ | ✓ | ✓ | ✓ | – | – |
| Style Zone Salon | `demo-salon` | base_yr_v1 (yearly) | ✓ | ✓ | – | ✓ | ✓ | ✓ | ✓ | – | – |
| Jain Stationery Mart | `demo-stationery` | micro_free (free) | – | – | – | – | ✓ | ✓ | ✓ | – | – |
| Chawla Supermart | `demo-superstore` | base_yr_v1 (yearly) | ✓ | – | – | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| Perfect Fit Tailors | `demo-tailor` | trial_90_plus_90 (free) | – | – | – | – | ✓ | ✓ | ✓ | – | – |
| Ghar Ka Tiffin | `demo-tiffin` | base_qtr_v1 (quarterly) | ✓ | – | – | ✓ | ✓ | ✓ | ✓ | – | – |
| Bright Minds Coaching | `demo-tuition` | base_yr_v1 (yearly) | – | ✓ | – | ✓ | ✓ | ✓ | – | – | – |
| Yadav Fruit & Vegetable Cart | `demo-vegetables` | micro_free (free) | – | – | – | – | ✓ | ✓ | ✓ | – | – |

## Shop details

### Jyotish Kendra

`demo-astrologer` · astrologer@demo.mystore.dev · **base_yr_v1** (yearly, active) · GST off

- **One-time items**: 5
- **Variants**: Gemstone Ring (Stone)
- **Time slots**: Satyanarayan Pooja (120 min) · Griha Pravesh Pooja (90 min) · Vastu Visit (60 min) · Gemstone Consultation (20 min) · Matchmaking (30 min) · Kundli Reading (45 min)
- **Add-ons**: Satyanarayan Pooja (Pooja add-ons)
- **Stock tracked**: 1 items
- **History**: 18 customers · 52 orders · 78 bookings · 0 plans

### Sweet Crumb Bakery

`demo-bakery` · bakery@demo.mystore.dev · **base_qtr_v1** (quarterly, active) · GST off

- **One-time items**: 11
- **Variants**: Black Forest Cake (Weight) · Chocolate Truffle (Weight) · Fresh Cream Vanilla (Weight) · Red Velvet Cake (Weight)
- **Date windows**: Custom Photo Cake (max 5/day)
- **Add-ons**: Chocolate Truffle (Cake add-ons) · Custom Photo Cake (Flavour, Gift wrap) · Gift Cookie Tin (Gift wrap)
- **Stock tracked**: 6 items
- **History**: 16 customers · 32 orders · 6 bookings · 0 plans

### Kulhad Chai Corner

`demo-chai` · chai@demo.mystore.dev · **base_qtr_v1** (quarterly, active) · GST off

- **One-time items**: 9
- **Add-ons**: Masala Chai (Add-ons, Sugar) · Samosa (Snack add-ons)
- **Stock tracked**: 3 items
- **History**: 16 customers · 19 orders · 0 bookings · 0 plans

### Arogya Family Clinic

`demo-clinic` · clinic@demo.mystore.dev · **trial_90_plus_90** (free, trialing) · GST off

- **One-time items**: 5
- **Time slots**: General Consultation (20 min) · Home Visit (60 min) · Follow-up Visit (10 min)
- **Subscriptions**: Monthly Health Plan (monthly)
- **Add-ons**: General Consultation (Consultation add-ons)
- **Stock tracked**: 1 items
- **History**: 13 customers · 20 orders · 19 bookings · 3 plans

### Trend Threads

`demo-garments` · garments@demo.mystore.dev · **base_yr_v1** (yearly, active) · GST on

- **One-time items**: 6
- **Variants**: Silk Kurta (Size) · Cotton Kurta (Size × Colour) · Graphic Tee (Size × Colour)
- **Add-ons**: Cotton Kurta (Alteration) · Graphic Tee (Gift wrap)
- **Stock tracked**: 3 items
- **History**: 16 customers · 29 orders · 0 bookings · 0 plans

### Kumar Hardware & Electricals

`demo-hardware` · hardware@demo.mystore.dev · **micro_free** (free, downgraded) · GST on

- **One-time items**: 9
- **Variants**: Switch Socket (Pack) · PVC Pipe 1 inch (Length) · Door Hinge (Pack)
- **Time slots**: Wiring Visit (60 min) · Fan Installation (30 min)
- **Add-ons**: Wiring Visit (Service add-ons)
- **Stock tracked**: 4 items
- **History**: 13 customers · 62 orders · 27 bookings · 0 plans

### Peace Within Healing

`demo-healer` · healer@demo.mystore.dev · **micro_free** (free, downgraded) · GST off

- **One-time items**: 4
- **Variants**: Crystal Set (Set)
- **Time slots**: Reiki Session (60 min) · Chakra Balancing (45 min) · Distance Healing (30 min)
- **Subscriptions**: Monthly Healing Circle (monthly)
- **Add-ons**: Reiki Session (Session add-ons)
- **Stock tracked**: 1 items
- **History**: 14 customers · 33 orders · 40 bookings · 5 plans

### Sharma Kirana Store

`demo-kirana` · kirana@demo.mystore.dev · **base_yr_v1** (yearly, active) · GST on

- **One-time items**: 22
- **Variants**: Sugar (Weight) · Basmati Rice (Weight) · Dove Soap (Pack) · Toor Dal (Weight) · Namkeen Mixture (Weight) · Sunflower Oil (Pack) · Atta (Weight)
- **Add-ons**: Basmati Rice (Delivery)
- **Stock tracked**: 11 items
- **History**: 18 customers · 45 orders · 0 bookings · 0 plans

### Fresh Fold Laundry

`demo-laundry` · laundry@demo.mystore.dev · **trial_90_plus_90** (free, trialing) · GST off

- **One-time items**: 6
- **Variants**: Wash & Fold (Weight) · Curtain Dry Clean (Size)
- **Subscriptions**: Monthly Laundry Plan (monthly)
- **Add-ons**: Wash & Fold (Add-ons)
- **Stock tracked**: 3 items
- **History**: 19 customers · 18 orders · 0 bookings · 2 plans

### QuickFix Mobile Repair

`demo-mobile` · mobile@demo.mystore.dev · **micro_free** (free, downgraded) · GST off

- **One-time items**: 9
- **Variants**: Screen Replacement (Model)
- **Add-ons**: Screen Replacement (Repair add-ons)
- **Stock tracked**: 4 items
- **History**: 15 customers · 18 orders · 0 bookings · 0 plans

### Glow by Aarohi

`demo-nails` · nails@demo.mystore.dev · **trial_90_plus_90** (free, trialing) · GST off

- **One-time items**: 2
- **Variants**: Nail Extensions (Style) · Bridal Mehendi (Coverage) · Gel Polish (Shade)
- **Time slots**: Nail Extensions (90 min) · Party Mehendi (30 min) · Bridal Mehendi (180 min) · Gel Polish (45 min)
- **Add-ons**: Gel Polish (Nail add-ons)
- **Stock tracked**: 1 items
- **History**: 17 customers · 20 orders · 35 bookings · 0 plans

### Shree Medicals

`demo-pharmacy` · pharmacy@demo.mystore.dev · **base_yr_v1** (yearly, active) · GST on

- **One-time items**: 10
- **Variants**: Paracetamol 500 mg (Pack) · Cough Syrup (Size)
- **Subscriptions**: Monthly Medicine Refill (monthly)
- **Add-ons**: Paracetamol 500 mg (Delivery)
- **Stock tracked**: 3 items
- **History**: 18 customers · 40 orders · 0 bookings · 5 plans

### Boost Social Studio

`demo-promoter` · promoter@demo.mystore.dev · **base_qtr_v1** (quarterly, active) · GST on

- **One-time items**: 2
- **Variants**: Monthly Growth Pack (Months) · Reel Promotion (Reach Pack)
- **Time slots**: Instagram Story Promo (20 min) · Reel Promotion (30 min) · YouTube Shoutout (60 min)
- **Subscriptions**: Monthly Growth Pack (monthly)
- **Add-ons**: Reel Promotion (Promo add-ons)
- **Stock tracked**: 1 items
- **History**: 16 customers · 20 orders · 26 bookings · 5 plans

### Style Zone Salon

`demo-salon` · salon@demo.mystore.dev · **base_yr_v1** (yearly, active) · GST on

- **One-time items**: 3
- **Variants**: Haircut (Style)
- **Time slots**: Face Massage (20 min) · Haircut (45 min) · Clean-up (30 min) · Hair Colour (60 min)
- **Subscriptions**: Monthly Grooming Membership (monthly)
- **Add-ons**: Hair Colour (Colour add-ons) · Haircut (Hair add-ons)
- **Stock tracked**: 2 items
- **History**: 17 customers · 40 orders · 46 bookings · 10 plans

### Jain Stationery Mart

`demo-stationery` · stationery@demo.mystore.dev · **micro_free** (free, downgraded) · GST off

- **One-time items**: 10
- **Variants**: Gel Pen (Pack)
- **Add-ons**: Gift Wrapping Paper (Gift wrap)
- **Stock tracked**: 4 items
- **History**: 13 customers · 18 orders · 0 bookings · 0 plans

### Chawla Supermart

`demo-superstore` · superstore@demo.mystore.dev · **base_yr_v1** (yearly, active) · GST on

- **One-time items**: 18
- **Variants**: Sunflower Oil (Pack) · Soap (Pack)
- **Add-ons**: Celebration Gift Box (Add-ons) · Festive Sweet Box (Gift wrap)
- **Digital delivery**: Digital Menu Card Template
- **Stock tracked**: 6 items
- **History**: 18 customers · 55 orders · 0 bookings · 3 plans

### Perfect Fit Tailors

`demo-tailor` · tailor@demo.mystore.dev · **trial_90_plus_90** (free, trialing) · GST off

- **One-time items**: 9
- **Variants**: Blouse Stitching (Size)
- **Add-ons**: Shirt Stitching (Add-ons)
- **Stock tracked**: 1 items
- **History**: 15 customers · 18 orders · 0 bookings · 0 plans

### Ghar Ka Tiffin

`demo-tiffin` · tiffin@demo.mystore.dev · **base_qtr_v1** (quarterly, active) · GST on

- **One-time items**: 8
- **Variants**: Extra Roti (Count)
- **Subscriptions**: Monthly Lunch Plan (monthly)
- **Add-ons**: Veg Thali (Thali preferences)
- **Stock tracked**: 3 items
- **History**: 17 customers · 24 orders · 0 bookings · 4 plans

### Bright Minds Coaching

`demo-tuition` · tuition@demo.mystore.dev · **base_yr_v1** (yearly, active) · GST off

- **One-time items**: 2
- **Variants**: Maths - Class 10 (Batch) · Spoken English (Batch)
- **Time slots**: Maths - Class 10 (60 min) · Science - Class 10 (60 min) · Spoken English (45 min) · Olympiad Prep (90 min)
- **Subscriptions**: Maths - Class 10 (monthly) · Science - Class 10 (monthly)
- **Add-ons**: Maths - Class 10 (Class add-ons)
- **History**: 14 customers · 24 orders · 35 bookings · 10 plans

### Yadav Fruit & Vegetable Cart

`demo-vegetables` · vegetables@demo.mystore.dev · **micro_free** (free, downgraded) · GST off

- **One-time items**: 13
- **Variants**: Tomato (Weight) · Potato (Weight) · Brinjal (Weight) · Onion (Weight) · Alphonso Mango (Weight) · Shimla Apple (Weight)
- **Add-ons**: Tomato (Prep)
- **Stock tracked**: 4 items
- **History**: 18 customers · 18 orders · 0 bookings · 0 plans

## Notes

- **Bookings**: shops with `Time Slot` items also get future appointments, so the
  Schedule page and the Home timeline have something to show on day one.
- **Subscriptions**: recurring items spawn `recurring_plans` when an order is
  confirmed. The superstore has a plan due today, so `Bills due -> Generate all`
  can be tried immediately.
- **Variants & add-ons**: option groups are shared across a shop's items.
  Variant axes (weight, size, colour, ...) price each combination; add-ons are
  single-choice or multi-select groups with their own price per option, and
  required groups (sugar, flavour, ...) must be picked before checkout.
- **Pricing**: some items carry an MRP above the selling price, so the
  storefront shows the strike-through price alongside it.
- **Stock**: stocked items carry stock levels and an append-only stock ledger.
- **GST**: only shops marked `✓` charge tax; the rest keep GST off so the
  simple bill flow is also represented.
- **Full-feature shop**: `demo-superstore` additionally has digital delivery,
  ask-price and starts-from items, add-ons, staff, blocked time, invoices and
  recurring bills.
